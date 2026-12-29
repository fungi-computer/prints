import { AppMethodRefusal } from "@fungi.computer/agar/backend-definition";
import * as z from "zod";
import {
  episodeIds,
  episodePageSize,
  maxShots,
  storedShotSchema,
  type NewShot,
} from "./episode-contracts.js";
import { rewritePath, type MovedPath } from "./moved-paths.js";
import {
  addTake,
  episodeTakes,
  readTake,
  removeTake,
  restartTake,
  takePage,
  type Take,
} from "./takes.js";

/**
 * Episodes, their shots and each shot's takes. An episode is one collection
 * folder, so its name is the last part of `path`; a take's id is its media
 * request id, which is also its print's.
 */
export function ensureEpisodeTables(sql: SqlStorage): void {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS episodes (episode_id TEXT PRIMARY KEY, computer_id TEXT NOT NULL, path TEXT NOT NULL, song_path TEXT, created_at INTEGER NOT NULL, UNIQUE(computer_id,path)) STRICT",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS episode_shots (shot_id TEXT PRIMARY KEY, episode_id TEXT NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, input_json TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, picked_request_id TEXT) STRICT",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS episode_shots_order ON episode_shots(episode_id,position)",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS shot_takes (request_id TEXT PRIMARY KEY, shot_id TEXT NOT NULL, number INTEGER NOT NULL, created_at INTEGER NOT NULL, failure_reason TEXT, failure_message TEXT) STRICT",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS shot_takes_shot ON shot_takes(shot_id,number)",
  );
  // Which row each keyed save made or changed, so its repeat writes nothing.
  sql.exec(
    "CREATE TABLE IF NOT EXISTS episode_saves (save_key TEXT PRIMARY KEY, computer_id TEXT NOT NULL, input_digest TEXT NOT NULL, result_id TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT",
  );
}

/** The admitted Computer and its library folder; nothing outside them is seen. */
export type Library = Readonly<{ computerId: string; selected: string }>;

type EpisodeRow = {
  episode_id: string;
  path: string;
  song_path: string | null;
};
type ShotRow = {
  shot_id: string;
  episode_id: string;
  position: number;
  name: string;
  input_json: string;
  revision: number;
  readable: number;
};
const shotColumns =
  "shot_id,episode_id,position,name,input_json,revision,json_valid(input_json) AS readable";
/** A saved length, read without loading the shot; 0 when it cannot be read. */
const savedSeconds =
  "CASE WHEN json_valid(input_json) THEN MAX(0,CAST(COALESCE(json_extract(input_json,'$.settings.durationSeconds'),0) AS INTEGER)) ELSE 0 END";

/** The picked take's file on the episode's Computer; null once it is gone. */
const pickedPath =
  "(SELECT f.path FROM print_files f WHERE f.computer_id=e.computer_id AND f.print_id=s.picked_request_id AND f.state='present' LIMIT 1)";
/** The picked clip's length, else the length asked for. */
const shotSeconds = `CASE WHEN ${pickedPath} IS NULL THEN ${savedSeconds} ELSE COALESCE((SELECT CAST(ROUND(p.duration_seconds) AS INTEGER) FROM prints p WHERE p.print_id=s.picked_request_id),${savedSeconds}) END`;

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * One canonical text per shot content: keys keep the input schema's order, and
 * an empty list is the same as none.
 */
function encoded(shot: Omit<NewShot, "shotId" | "name">): string {
  const { references, audioReferences, ...settings } = shot.settings;
  return JSON.stringify({
    style: shot.style,
    characters: shot.characters?.length ? shot.characters : undefined,
    settings: {
      ...settings,
      references: references?.length ? references : undefined,
      audioReferences: audioReferences?.length ? audioReferences : undefined,
    },
  });
}

const noEpisode = () =>
  new AppMethodRefusal(
    "not_found",
    "There is no such episode in this library.",
  );
const noShot = () =>
  new AppMethodRefusal("not_found", "There is no such shot in this library.");

function episodeRow(
  sql: SqlStorage,
  library: Library,
  episodeId: string,
): EpisodeRow {
  const prefix = `${library.selected}/`;
  const row = sql
    .exec<EpisodeRow>(
      "SELECT episode_id,path,song_path FROM episodes WHERE episode_id=? AND computer_id=? AND substr(path,1,length(?))=?",
      episodeId,
      library.computerId,
      prefix,
      prefix,
    )
    .toArray()[0];
  if (row === undefined) throw noEpisode();
  return row;
}

const anyShot = (sql: SqlStorage, shotId: string) =>
  sql
    .exec<ShotRow>(
      `SELECT ${shotColumns} FROM episode_shots WHERE shot_id=?`,
      shotId,
    )
    .toArray()[0];

/** One shot, refused unless its episode is in this library. */
function shotRow(sql: SqlStorage, library: Library, shotId: string): ShotRow {
  const row = anyShot(sql, shotId);
  const prefix = `${library.selected}/`;
  if (
    row === undefined ||
    sql
      .exec(
        "SELECT 1 FROM episodes WHERE episode_id=? AND computer_id=? AND substr(path,1,length(?))=?",
        row.episode_id,
        library.computerId,
        prefix,
        prefix,
      )
      .toArray().length === 0
  )
    throw noShot();
  return row;
}

const shotsOf = (sql: SqlStorage, episodeId: string) =>
  sql
    .exec<ShotRow>(
      `SELECT ${shotColumns} FROM episode_shots WHERE episode_id=? ORDER BY position`,
      episodeId,
    )
    .toArray();

/** Newest first. Reads no shot's content beyond its length. */
export function episodePage(
  sql: SqlStorage,
  library: Library,
  after: Readonly<{ createdAt: number; episodeId: string }> | null,
) {
  const prefix = `${library.selected}/`;
  const rows = sql
    .exec<{
      episode_id: string;
      path: string;
      created_at: number;
      shot_count: number;
      picked_count: number;
      total_seconds: number;
    }>(
      `SELECT e.episode_id,e.path,e.created_at,COUNT(s.shot_id) AS shot_count,COUNT(${pickedPath}) AS picked_count,COALESCE(SUM(${shotSeconds}),0) AS total_seconds FROM episodes e LEFT JOIN episode_shots s ON s.episode_id=e.episode_id WHERE e.computer_id=? AND substr(e.path,1,length(?))=? AND (? IS NULL OR e.created_at<? OR (e.created_at=? AND e.episode_id<?)) GROUP BY e.episode_id ORDER BY e.created_at DESC,e.episode_id DESC LIMIT ?`,
      library.computerId,
      prefix,
      prefix,
      after?.createdAt ?? null,
      after?.createdAt ?? null,
      after?.createdAt ?? null,
      after?.episodeId ?? null,
      episodePageSize + 1,
    )
    .toArray();
  const page = rows.slice(0, episodePageSize);
  const last = page.at(-1);
  return {
    episodes: page.map((row) => ({
      episodeId: row.episode_id,
      name: nameOf(row.path),
      shotCount: row.shot_count,
      pickedCount: row.picked_count,
      totalSeconds: row.total_seconds,
      thumbnails: sql
        .exec<{ path: string }>(
          `SELECT path FROM (SELECT ${pickedPath} AS path,s.position FROM episode_shots s JOIN episodes e ON e.episode_id=s.episode_id WHERE s.episode_id=?) WHERE path IS NOT NULL ORDER BY position LIMIT 3`,
          row.episode_id,
        )
        .toArray()
        .map((thumbnail) => thumbnail.path),
    })),
    next:
      rows.length > episodePageSize && last
        ? { createdAt: last.created_at, episodeId: last.episode_id }
        : null,
  };
}

/** What a shot shows: the first of these that applies. */
function shotStatus(
  takes: readonly Take[],
  picked: boolean,
): "making" | "picked" | "refused" | "failed" | "choose" | "empty" {
  if (takes.some((take) => take.status === "making")) return "making";
  if (picked) return "picked";
  const latest = takes.at(-1)?.status;
  if (latest === "refused" || latest === "failed") return latest;
  return takes.some((take) => take.status === "ready") ? "choose" : "empty";
}

export function readEpisode(
  sql: SqlStorage,
  library: Library,
  episodeId: string,
) {
  const row = episodeRow(sql, library, episodeId);
  const takes = new Map<string, Take[]>();
  for (const take of episodeTakes(sql, episodeId))
    takes.set(take.shotId, [...(takes.get(take.shotId) ?? []), take]);
  return {
    episodeId: row.episode_id,
    name: nameOf(row.path),
    folder: row.path.slice(library.selected.length + 1),
    songPath: row.song_path,
    shots: sql
      .exec<{
        shot_id: string;
        name: string;
        seconds: number;
        revision: number;
        picked_request_id: string | null;
        picked_path: string | null;
      }>(
        `SELECT s.shot_id,s.name,s.revision,s.picked_request_id,${shotSeconds} AS seconds,${pickedPath} AS picked_path FROM episode_shots s JOIN episodes e ON e.episode_id=s.episode_id WHERE s.episode_id=? ORDER BY s.position`,
        episodeId,
      )
      .toArray()
      .map((shot) => {
        const own = takes.get(shot.shot_id) ?? [];
        const picked =
          shot.picked_request_id === null || shot.picked_path === null
            ? null
            : { takeId: shot.picked_request_id, path: shot.picked_path };
        const status = shotStatus(own, picked !== null);
        return {
          shotId: shot.shot_id,
          name: shot.name,
          seconds: shot.seconds,
          revision: shot.revision,
          status,
          takeCount: own.length,
          picked,
          reason:
            status === "refused" || status === "failed"
              ? (own.at(-1)?.message ?? null)
              : null,
          poster:
            picked?.path ??
            own.filter((take) => take.status === "ready").at(-1)?.path ??
            null,
        };
      }),
  };
}

export function readShot(sql: SqlStorage, library: Library, shotId: string) {
  const row = shotRow(sql, library, shotId);
  const content = row.readable
    ? storedShotSchema.safeParse(JSON.parse(row.input_json))
    : undefined;
  if (!content?.success)
    throw new AppMethodRefusal(
      "invalid",
      `This shot's saved content can't be read. Save it again with revision ${String(row.revision)}, or delete it.`,
    );
  return {
    ...content.data,
    shotId: row.shot_id,
    episodeId: row.episode_id,
    position: row.position,
    name: row.name,
    revision: row.revision,
  };
}

/** One shot with its pick and one page of its takes, newest first. */
export function readShotTakes(
  sql: SqlStorage,
  library: Library,
  shotId: string,
  before: number | null,
) {
  const shot = readShot(sql, library, shotId);
  const picked = sql
    .exec<{ take_id: string }>(
      `SELECT s.picked_request_id AS take_id FROM episode_shots s JOIN episodes e ON e.episode_id=s.episode_id WHERE s.shot_id=? AND ${pickedPath} IS NOT NULL`,
      shotId,
    )
    .toArray()[0];
  const page = takePage(sql, shotId, before);
  return {
    ...shot,
    picked: picked?.take_id ?? null,
    takes: page.takes.map((take) => ({
      takeId: take.takeId,
      number: take.number,
      status: take.status,
      createdAt: take.createdAt,
      path: take.path,
      message: take.message,
    })),
    next: page.next,
  };
}

/** Where a shot sits, readable or not. */
export function shotPlace(sql: SqlStorage, library: Library, shotId: string) {
  const { name, position, episode_id } = shotRow(sql, library, shotId);
  return {
    name,
    position,
    episode: nameOf(episodeRow(sql, library, episode_id).path),
  };
}

/**
 * The shot a new take would be made from, refused unless it is still the one the
 * caller read: its card described that one.
 */
export function shotToMake(
  sql: SqlStorage,
  library: Library,
  shotId: string,
  revision: number,
) {
  const shot = readShot(sql, library, shotId);
  if (shot.revision !== revision)
    throw new AppMethodRefusal(
      "conflict",
      "This shot changed. Read it again before making a take; a take already started is listed there.",
    );
  const { path } = episodeRow(sql, library, shot.episodeId);
  return { ...shot, folder: path, episode: nameOf(path) };
}

/**
 * Tie a window's job to the shot it makes a take of. A job already tied is being
 * tried again. Call inside the transaction that remembers the job.
 */
export function rememberWindowTake(
  sql: SqlStorage,
  library: Library,
  take: Readonly<{ shotId: string; revision: number }>,
  job: Readonly<{ requestId: string; destination: string }>,
): void {
  const known = readTake(sql, job.requestId);
  if (known?.shotId === take.shotId) {
    restartTake(sql, job.requestId);
    return;
  }
  const { folder } = shotToMake(sql, library, take.shotId, take.revision);
  if (job.destination.slice(0, job.destination.lastIndexOf("/")) !== folder)
    throw new AppMethodRefusal(
      "invalid",
      "A take is saved in its episode's collection. Nothing was started.",
    );
  addTake(sql, take.shotId, job.requestId);
}

const noTake = () =>
  new AppMethodRefusal("not_found", "There is no such take of this shot.");

/** Choose a shot's take, or none. */
export function pickTake(
  sql: SqlStorage,
  library: Library,
  shotId: string,
  takeId: string | null,
): void {
  shotRow(sql, library, shotId);
  if (takeId !== null) {
    const take = readTake(sql, takeId);
    if (take?.shotId !== shotId) throw noTake();
    if (take.status !== "ready")
      throw new AppMethodRefusal(
        "invalid",
        "That take has no clip to pick. Pick a finished take.",
      );
  }
  sql.exec(
    "UPDATE episode_shots SET picked_request_id=? WHERE shot_id=?",
    takeId,
    shotId,
  );
}

/** Remove a take that came to nothing. A clip is deleted as a print instead. */
export function forgetTake(
  sql: SqlStorage,
  library: Library,
  takeId: string,
): void {
  const take = readTake(sql, takeId);
  if (take === null) return;
  shotRow(sql, library, take.shotId);
  if (take.printed)
    throw new AppMethodRefusal(
      "invalid",
      "This take has a clip. Delete the clip to remove it.",
    );
  if (take.status === "making")
    throw new AppMethodRefusal(
      "invalid",
      "This take is still being made. Stop it first.",
    );
  removeTake(sql, takeId);
}

/** Add one shot at the end. The same id with the same content adds nothing. */
function addShot(
  sql: SqlStorage,
  episodeId: string,
  shotId: string,
  shot: Omit<NewShot, "shotId">,
): void {
  const input = encoded(shot);
  const existing = anyShot(sql, shotId);
  if (existing !== undefined) {
    if (
      existing.episode_id === episodeId &&
      existing.name === shot.name &&
      existing.input_json === input
    )
      return;
    throw new AppMethodRefusal(
      "conflict",
      "That shot is already saved with other content. To change it, read it and pass its revision.",
    );
  }
  const count = sql
    .exec<{ total: number }>(
      "SELECT COUNT(*) AS total FROM episode_shots WHERE episode_id=?",
      episodeId,
    )
    .one().total;
  if (count >= maxShots)
    throw new AppMethodRefusal(
      "invalid",
      `An episode holds at most ${String(maxShots)} shots. Nothing was saved.`,
    );
  sql.exec(
    "INSERT INTO episode_shots(shot_id,episode_id,position,name,input_json) VALUES (?,?,?,?,?)",
    shotId,
    episodeId,
    count,
    shot.name,
    input,
  );
}

/**
 * Make an episode (no id), or set one's song and add shots. Call inside one
 * transaction: a refusal leaves nothing behind.
 */
export function saveEpisode(
  sql: SqlStorage,
  library: Library,
  episode: Readonly<{
    episodeId?: string | undefined;
    name?: string | undefined;
    songPath?: string | null | undefined;
    shots: readonly NewShot[];
  }>,
): string {
  const { name, songPath } = episode;
  let episodeId = episode.episodeId;
  if (episodeId !== undefined) {
    const row = episodeRow(sql, library, episodeId);
    if (name !== undefined && name !== nameOf(row.path))
      throw new AppMethodRefusal(
        "invalid",
        `To rename this episode, call moveFiles with paths ["${row.path}"] and name "${name}". It works before the folder exists too.`,
      );
  } else {
    if (name === undefined)
      throw new AppMethodRefusal(
        "invalid",
        "Give the new episode a name. Nothing was saved.",
      );
    const path = `${library.selected}/${name}`;
    if (
      sql
        .exec(
          "SELECT 1 FROM episodes WHERE computer_id=? AND path=?",
          library.computerId,
          path,
        )
        .toArray().length
    )
      throw new AppMethodRefusal(
        "conflict",
        `An episode named ${name} already exists.`,
      );
    episodeId = episodeIds.episode.generate();
    sql.exec(
      "INSERT INTO episodes(episode_id,computer_id,path,created_at) VALUES (?,?,?,?)",
      episodeId,
      library.computerId,
      path,
      Date.now(),
    );
  }
  if (songPath !== undefined)
    sql.exec(
      "UPDATE episodes SET song_path=? WHERE episode_id=?",
      songPath,
      episodeId,
    );
  for (const { shotId = episodeIds.shot.generate(), ...shot } of episode.shots)
    addShot(sql, episodeId, shotId, shot);
  return episodeId;
}

/**
 * Add a shot (no revision) or replace one (its revision). Saving what is already
 * saved changes nothing. Every change, a new name too, is a new revision.
 */
export function saveShot(
  sql: SqlStorage,
  library: Library,
  shot: Omit<NewShot, "shotId"> & {
    shotId: string;
    episodeId?: string | undefined;
    revision?: number | undefined;
  },
): void {
  const { shotId, episodeId, revision, ...content } = shot;
  if (revision === undefined) {
    if (episodeId === undefined)
      throw new AppMethodRefusal(
        "invalid",
        "Pass episodeId to add a shot, or shotId and revision to change one.",
      );
    episodeRow(sql, library, episodeId);
    addShot(sql, episodeId, shotId, content);
    return;
  }
  const row = shotRow(sql, library, shotId);
  if (episodeId !== undefined && episodeId !== row.episode_id) throw noShot();
  const input = encoded(content);
  if (input === row.input_json && content.name === row.name) return;
  if (revision !== row.revision)
    throw new AppMethodRefusal(
      "conflict",
      "This shot changed. Read it again before saving.",
    );
  sql.exec(
    "UPDATE episode_shots SET name=?,input_json=?,revision=revision+1 WHERE shot_id=?",
    content.name,
    input,
    shotId,
  );
}

/** Put every shot in the given order. Call inside one transaction. */
export function orderShots(
  sql: SqlStorage,
  library: Library,
  episodeId: string,
  shotIds: readonly string[],
): void {
  episodeRow(sql, library, episodeId);
  const current = new Set(shotsOf(sql, episodeId).map((shot) => shot.shot_id));
  const given = new Set(shotIds);
  if (
    given.size !== shotIds.length ||
    given.size !== current.size ||
    !shotIds.every((shotId) => current.has(shotId))
  )
    throw new AppMethodRefusal(
      "conflict",
      "The shot list changed. Read the episode again and pass every shot once.",
    );
  shotIds.forEach((shotId, position) => {
    sql.exec(
      "UPDATE episode_shots SET position=? WHERE shot_id=?",
      position,
      shotId,
    );
  });
}

/** Forget a shot and its takes. Their clips stay in the Library. */
export function deleteShot(
  sql: SqlStorage,
  library: Library,
  shotId: string,
): void {
  const row = shotRow(sql, library, shotId);
  sql.exec("DELETE FROM shot_takes WHERE shot_id=?", shotId);
  sql.exec("DELETE FROM episode_shots WHERE shot_id=?", shotId);
  sql.exec(
    "UPDATE episode_shots SET position=position-1 WHERE episode_id=? AND position>?",
    row.episode_id,
    row.position,
  );
}

/** Forget an episode. Its clips, song and collection stay. */
export function deleteEpisode(
  sql: SqlStorage,
  library: Library,
  episodeId: string,
): void {
  episodeRow(sql, library, episodeId);
  // Its shots' keyed saves go too. One naming the episode stays until it ages
  // out, so a repeat of the call that made it cannot make it again.
  sql.exec(
    "DELETE FROM episode_saves WHERE result_id IN (SELECT shot_id FROM episode_shots WHERE episode_id=?)",
    episodeId,
  );
  sql.exec(
    "DELETE FROM shot_takes WHERE shot_id IN (SELECT shot_id FROM episode_shots WHERE episode_id=?)",
    episodeId,
  );
  sql.exec("DELETE FROM episode_shots WHERE episode_id=?", episodeId);
  sql.exec("DELETE FROM episodes WHERE episode_id=?", episodeId);
}

/**
 * The name of an episode that already claims a place these moves would fill.
 * One that moves along with its own folder is no claim.
 */
export function episodeClaiming(
  sql: SqlStorage,
  computerId: string,
  moves: readonly Readonly<{ from: string; to: string }>[],
): string | null {
  for (const { from, to } of moves) {
    const row = sql
      .exec(
        "SELECT path FROM episodes WHERE computer_id=? AND (path=? OR substr(path,1,length(?))=?) AND NOT (path=? OR substr(path,1,length(?))=?) LIMIT 1",
        computerId,
        to,
        `${to}/`,
        `${to}/`,
        from,
        `${from}/`,
        `${from}/`,
      )
      .toArray()[0];
    if (row !== undefined)
      return nameOf(z.object({ path: z.string() }).parse(row).path);
  }
  return null;
}

/**
 * How long a keyed save is remembered. Its repeat is a retry of one call, and an
 * approval can hold one open for a day; a week is what the Hub keeps its own
 * Agent command rows.
 */
const savedCallMs = 7 * 24 * 60 * 60 * 1000;

/**
 * Run a keyed save once. Its repeat writes nothing and reads the row as it is
 * now, so one deleted since stays deleted. The record holds no content. Call
 * inside one transaction.
 */
export function savedOnce<Reply>(
  sql: SqlStorage,
  call: Readonly<{
    key: string | undefined;
    computerId: string;
    digest: string;
  }>,
  save: () => string,
  read: (resultId: string) => Reply,
): Reply {
  if (call.key === undefined) return read(save());
  sql.exec(
    "DELETE FROM episode_saves WHERE created_at<?",
    Date.now() - savedCallMs,
  );
  const row = sql
    .exec<{ computer_id: string; input_digest: string; result_id: string }>(
      "SELECT computer_id,input_digest,result_id FROM episode_saves WHERE save_key=?",
      call.key,
    )
    .toArray()[0];
  if (row !== undefined) {
    if (row.computer_id !== call.computerId || row.input_digest !== call.digest)
      throw new AppMethodRefusal(
        "conflict",
        "This call's key was already used for a different save. Nothing was saved.",
      );
    return read(row.result_id);
  }
  const resultId = save();
  sql.exec(
    "INSERT INTO episode_saves(save_key,computer_id,input_digest,result_id,created_at) VALUES (?,?,?,?,?)",
    call.key,
    call.computerId,
    call.digest,
    resultId,
    Date.now(),
  );
  return read(resultId);
}

/** Point this Computer's episodes, songs and shot references where moves put them. */
export function followEpisodeMoves(
  sql: SqlStorage,
  computerId: string,
  moves: readonly MovedPath[],
): void {
  if (moves.length === 0) return;
  for (const { from, to } of moves) {
    const args = [to, from, from, from, from, computerId];
    // A move onto a claimed place was refused before it ran. An episode saved
    // while the Computer was moving keeps its own folder.
    sql.exec(rewritePath("OR IGNORE episodes", "AND computer_id = ?"), ...args);
    sql.exec(
      rewritePath("episodes", "AND computer_id = ?", "song_path"),
      ...args,
    );
  }
  /** Where the moves, in order, leave a path. */
  const movedTo = (path: string) =>
    moves.reduce(
      (at, { from, to }) =>
        at === from || at.startsWith(`${from}/`)
          ? `${to}${at.slice(from.length)}`
          : at,
      path,
    );
  // One read of the shots for the whole batch.
  const changed = new Set<string>();
  for (const list of ["references", "audioReferences"]) {
    const rows = sql
      .exec<{ shot_id: string; key: string; path: string | null }>(
        `SELECT s.shot_id,r.fullkey || '.path' AS key,json_extract(r.value,'$.path') AS path FROM episode_shots s JOIN episodes e ON e.episode_id=s.episode_id, json_each(CASE WHEN json_valid(s.input_json) THEN s.input_json ELSE '{}' END,'$.settings.${list}') r WHERE e.computer_id=?`,
        computerId,
      )
      .toArray();
    for (const row of rows) {
      if (row.path === null) continue;
      const path = movedTo(row.path);
      if (path === row.path) continue;
      sql.exec(
        "UPDATE episode_shots SET input_json=json_set(input_json,?,?) WHERE shot_id=?",
        row.key,
        path,
        row.shot_id,
      );
      changed.add(row.shot_id);
    }
  }
  // A new revision, so a save made before a move cannot put the old path back.
  for (const shotId of changed)
    sql.exec(
      "UPDATE episode_shots SET revision=revision+1 WHERE shot_id=?",
      shotId,
    );
}

/**
 * Whether a rename in place that found no source is an episode whose folder was
 * never made. Its destination's folder is the source's own, so "not found" can
 * only mean the source.
 */
export function renamesUnmadeEpisode(
  sql: SqlStorage,
  computerId: string,
  { from, to }: MovedPath,
): boolean {
  const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
  return (
    parentOf(from) === parentOf(to) &&
    sql
      .exec(
        "SELECT 1 FROM episodes WHERE computer_id=? AND (path=? OR substr(path,1,length(?))=?) LIMIT 1",
        computerId,
        from,
        `${from}/`,
        `${from}/`,
      )
      .toArray().length > 0
  );
}

/** What deleting this shot would delete, for its approval card. */
export function shotDeletion(
  sql: SqlStorage,
  library: Library,
  shotId: string,
) {
  const shot = shotRow(sql, library, shotId);
  return {
    shot: shot.name,
    episode: nameOf(episodeRow(sql, library, shot.episode_id).path),
  };
}
