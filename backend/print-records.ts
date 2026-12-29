import * as z from "zod";
import { printRecordSchema } from "../src/print-record-schema.js";
import type { MediaGenerationInput } from "@fungi.computer/agar/media";
import type { CompleteGenerationRequest } from "../src/media-completion-contract.js";
import { ensureEpisodeTables, followEpisodeMoves } from "./episodes.js";
import { pickFinishedTake } from "./takes.js";
import { rewritePath, type MovedPath } from "./moved-paths.js";
import { printStyle, recordPrintStyle } from "./prompt-styles.js";
import {
  ensurePromptCharacterTables,
  printCharacters,
  recordPrintCharacters,
} from "./prompt-characters.js";

const text = (maximum: number) => z.string().min(1).max(maximum);
export type PrintRecord = Readonly<{
  printId: string;
  computerId: string;
  kind: "image" | "video" | "audio";
  prompt: string;
  model: string;
  width: number | null;
  height: number | null;
  steps: number | null;
  durationSeconds: number | null;
  format: string;
  bytes: number;
  costMilliunits: number;
  actorKind: "member" | "agent";
  actorId: string;
  derivedFrom: string | null;
  createdAt: number;
  source: "recorded" | "file";
  schemaVersion: number;
}>;

const PRINTS_SCHEMA_VERSION = 1;

/** The request as typed: the prompt before composition, and how many of the
 * recorded references were the person's own (the rest came from characters). */
export type TypedInput = Readonly<{ prompt: string; references: number }>;

const typedRowSchema = z.strictObject({
  prompt: printRecordSchema.shape.prompt,
  own_references: z.number().int().nonnegative(),
});

/** The typed request recorded with every print. */
export function printTyped(sql: SqlStorage, printId: string): TypedInput {
  const decoded = typedRowSchema.parse(
    sql
      .exec(
        "SELECT prompt, own_references FROM print_typed WHERE print_id=?",
        printId,
      )
      .one(),
  );
  return { prompt: decoded.prompt, references: decoded.own_references };
}

/**
 * The words the person typed, or null for a print recorded before Prints kept
 * them (it has no typed row, so `printTyped` would refuse it).
 */
export function typedPrompt(sql: SqlStorage, printId: string): string | null {
  const [row] = sql
    .exec(
      "SELECT prompt, own_references FROM print_typed WHERE print_id=?",
      printId,
    )
    .toArray();
  return row === undefined ? null : typedRowSchema.parse(row).prompt;
}

/**
 * Whether a person stopped this video before it finished. The supplier may then
 * have billed less than the price it was admitted at.
 */
export function printStopped(sql: SqlStorage, printId: string): boolean {
  return (
    sql
      .exec("SELECT print_id FROM stopped_prints WHERE print_id=?", printId)
      .toArray().length > 0
  );
}

/** The current index columns, including measured audio durations. */
const PRINTS_COLUMNS = `
      print_id TEXT PRIMARY KEY,
      computer_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('image','video','audio')),
      prompt TEXT NOT NULL,
      model TEXT NOT NULL,
      width INTEGER,
      height INTEGER,
      steps INTEGER,
      duration_seconds REAL,
      format TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      cost_milliunits INTEGER NOT NULL,
      actor_kind TEXT NOT NULL CHECK(actor_kind IN ('member','agent')),
      actor_id TEXT NOT NULL,
      derived_from TEXT,
      created_at INTEGER NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('recorded','file')),
      schema_version INTEGER NOT NULL
    `;

const PRINT_COLUMN_NAMES =
  "print_id,computer_id,kind,prompt,model,width,height,steps,duration_seconds,format,bytes,cost_milliunits,actor_kind,actor_id,derived_from,created_at,source,schema_version";

/**
 * Move existing rows to the current audio-capable shape with fractional measured
 * durations. SQLite cannot widen a CHECK or change a column's type in place.
 */
function migratePrintsIndex(sql: SqlStorage): void {
  const existing = sql
    .exec<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='prints'",
    )
    .toArray()[0];
  if (existing === undefined) return;
  const columns = z
    .array(z.object({ name: z.string(), type: z.string() }))
    .parse(sql.exec("PRAGMA table_info(prints)").toArray());
  if (
    existing.sql.includes("'audio'") &&
    columns.some(
      (column) => column.name === "duration_seconds" && column.type === "REAL",
    )
  )
    return;
  sql.exec(`CREATE TABLE prints_audio (${PRINTS_COLUMNS}) STRICT`);
  sql.exec(
    `INSERT INTO prints_audio (${PRINT_COLUMN_NAMES}) SELECT ${PRINT_COLUMN_NAMES} FROM prints`,
  );
  sql.exec("DROP TABLE prints");
  sql.exec("ALTER TABLE prints_audio RENAME TO prints");
}

export function ensurePrintsIndexTables(sql: SqlStorage): void {
  ensurePromptCharacterTables(sql);
  ensureEpisodeTables(sql);
  sql.exec(`CREATE TABLE IF NOT EXISTS prints (${PRINTS_COLUMNS}) STRICT`);
  migratePrintsIndex(sql);
  sql.exec(
    "CREATE INDEX IF NOT EXISTS prints_computer_created ON prints(computer_id,created_at DESC,print_id DESC)",
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS print_references (
      print_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      path TEXT NOT NULL,
      computer_id TEXT,
      ref_print_id TEXT,
      PRIMARY KEY(print_id, position)
    ) STRICT`,
  );
  // Existing local indexes retain path-only (selected-Computer) references.
  // Add the optional selector before accepting cross-Computer generations.
  if (
    !sql
      .exec<{ name: string }>("PRAGMA table_info(print_references)")
      .toArray()
      .some((column) => column.name === "computer_id")
  )
    sql.exec("ALTER TABLE print_references ADD COLUMN computer_id TEXT");
  sql.exec(
    `CREATE TABLE IF NOT EXISTS print_typed (
      print_id TEXT PRIMARY KEY,
      prompt TEXT NOT NULL,
      own_references INTEGER NOT NULL
    ) STRICT`,
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS stopped_prints (print_id TEXT PRIMARY KEY) STRICT",
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS favorites (
      computer_id TEXT NOT NULL,
      path TEXT NOT NULL,
      PRIMARY KEY(computer_id, path)
    ) STRICT`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS print_files (
      computer_id TEXT NOT NULL,
      path TEXT NOT NULL,
      print_id TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('present','missing')),
      seen_at INTEGER NOT NULL,
      PRIMARY KEY(computer_id, path)
    ) STRICT`,
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS print_files_print ON print_files(computer_id,print_id)",
  );
}

type PrintRow = Readonly<{
  print_id: string;
  computer_id: string;
  kind: string;
  prompt: string;
  model: string;
  width: number | null;
  height: number | null;
  steps: number | null;
  duration_seconds: number | null;
  format: string;
  bytes: number;
  cost_milliunits: number;
  actor_kind: string;
  actor_id: string;
  derived_from: string | null;
  created_at: number;
  source: string;
  schema_version: number;
}>;

const printRowSchema = z.strictObject({
  print_id: printRecordSchema.shape.printId,
  computer_id: printRecordSchema.shape.computerId,
  kind: printRecordSchema.shape.kind,
  prompt: printRecordSchema.shape.prompt,
  model: printRecordSchema.shape.model,
  width: printRecordSchema.shape.width,
  height: printRecordSchema.shape.height,
  steps: printRecordSchema.shape.steps,
  duration_seconds: printRecordSchema.shape.durationSeconds,
  format: printRecordSchema.shape.format,
  bytes: printRecordSchema.shape.bytes,
  cost_milliunits: printRecordSchema.shape.costMilliunits,
  actor_kind: printRecordSchema.shape.actorKind,
  actor_id: printRecordSchema.shape.actorId,
  derived_from: printRecordSchema.shape.derivedFrom,
  created_at: printRecordSchema.shape.createdAt,
  source: printRecordSchema.shape.source,
  schema_version: printRecordSchema.shape.schemaVersion,
});

function printRecordOf(row: PrintRow): PrintRecord {
  const decoded = printRowSchema.parse(row);
  return {
    printId: decoded.print_id,
    computerId: decoded.computer_id,
    kind: decoded.kind,
    prompt: decoded.prompt,
    model: decoded.model,
    width: decoded.width,
    height: decoded.height,
    steps: decoded.steps,
    durationSeconds: decoded.duration_seconds,
    format: decoded.format,
    bytes: decoded.bytes,
    costMilliunits: decoded.cost_milliunits,
    actorKind: decoded.actor_kind,
    actorId: decoded.actor_id,
    derivedFrom: decoded.derived_from,
    createdAt: decoded.created_at,
    source: decoded.source,
    schemaVersion: decoded.schema_version,
  };
}

export function readPrint(
  sql: SqlStorage,
  printId: string,
): PrintRecord | null {
  const row = sql
    .exec<PrintRow>("SELECT * FROM prints WHERE print_id=?", printId)
    .toArray()[0];
  return row === undefined ? null : printRecordOf(row);
}

/** What a saved file is, from its encoding. */
function kindOfFormat(format: string): PrintRecord["kind"] {
  if (format === "mp4") return "video";
  if (format === "mp3") return "audio";
  return "image";
}

/** The one completed-print writer used by browser and Connector commands. */
export function recordCompletedPrint(
  sql: SqlStorage,
  input: Readonly<{
    printId: string;
    computerId: string;
    actor: Readonly<{ kind: "member" | "agent"; id: string }>;
    settings: MediaGenerationInput["settings"];
    result: CompleteGenerationRequest["result"];
    derivedFrom?: CompleteGenerationRequest["derivedFrom"];
    references?: CompleteGenerationRequest["references"];
    /** What the person asked for, before a style or saved characters were woven in. */
    typed: TypedInput;
    /** Name of the style block the prompt was composed with, if any. */
    style?: string | undefined;
    /** Names of the saved characters the prompt was composed with, in order. */
    characters?: readonly string[] | undefined;
    /** A person stopped the run; a video is then billed for what was used. */
    stopped?: boolean;
  }>,
): PrintRecord {
  const { printId, computerId, settings } = input;
  const createdAt = Date.now();
  const kind = kindOfFormat(input.result.format);
  sql.exec(
    `INSERT INTO prints
        (print_id,computer_id,kind,prompt,model,width,height,steps,duration_seconds,
         format,bytes,cost_milliunits,actor_kind,actor_id,derived_from,created_at,
         source,schema_version)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    printId,
    computerId,
    kind,
    settings.prompt,
    input.result.model,
    input.result.width ?? null,
    input.result.height ?? null,
    settings.steps ?? null,
    settings.durationSeconds ?? null,
    input.result.format,
    input.result.bytes,
    input.result.costMilliunits,
    input.actor.kind,
    input.actor.id,
    input.derivedFrom ?? null,
    createdAt,
    "recorded",
    PRINTS_SCHEMA_VERSION,
  );
  sql.exec(
    `INSERT INTO print_files (computer_id,path,print_id,state,seen_at) VALUES (?,?,?,'present',?)
       ON CONFLICT(computer_id,path) DO UPDATE SET print_id=excluded.print_id,state=excluded.state,seen_at=excluded.seen_at`,
    computerId,
    input.result.destination.path,
    printId,
    createdAt,
  );
  sql.exec(
    "INSERT INTO print_typed (print_id,prompt,own_references) VALUES (?,?,?)",
    printId,
    input.typed.prompt,
    input.typed.references,
  );
  if (input.stopped === true && kind === "video")
    sql.exec("INSERT INTO stopped_prints (print_id) VALUES (?)", printId);
  if (input.style !== undefined) recordPrintStyle(sql, printId, input.style);
  const referencePaths = settings.references ?? [];
  const referencePrintIds = input.references ?? [];
  referencePaths.forEach((reference, position) => {
    sql.exec(
      "INSERT INTO print_references (print_id,position,path,computer_id,ref_print_id) VALUES (?,?,?,?,?)",
      printId,
      position,
      reference.path,
      reference.computerId ?? null,
      referencePrintIds[position] ?? null,
    );
  });
  recordPrintCharacters(sql, printId, input.characters ?? []);
  pickFinishedTake(sql, printId);
  const print = readPrint(sql, printId);
  if (print === null)
    throw new Error("Prints index lost its own completed row");
  return print;
}

/** Read only this Installation's index on the admitted Computer, at any depth under `folder`. */
export function indexedOutput(
  sql: SqlStorage,
  computerId: string,
  printId: string,
  folder: string,
): Readonly<{ print: PrintRecord; path: string }> | null {
  const prefix = `${folder}/`;
  const row = sql
    .exec<PrintRow & { file_path: string }>(
      "SELECT p.*, f.path AS file_path FROM prints p JOIN print_files f ON f.print_id=p.print_id AND f.computer_id=p.computer_id WHERE p.computer_id=? AND p.print_id=? AND f.state='present' AND substr(f.path,1,length(?))=?",
      computerId,
      printId,
      prefix,
      prefix,
    )
    .toArray()[0];
  if (!row) return null;
  const { file_path, ...print } = row;
  return {
    print: printRecordOf(print),
    path: text(4096).parse(file_path),
  };
}
/** The reference images a print was generated from, in request order. */
export function printReferences(
  sql: SqlStorage,
  printId: string,
): readonly Readonly<{
  path: string;
  computerId?: string;
  printId: string | null;
}>[] {
  return sql
    .exec<{
      path: string;
      computer_id: string | null;
      ref_print_id: string | null;
    }>(
      "SELECT path, computer_id, ref_print_id FROM print_references WHERE print_id=? ORDER BY position",
      printId,
    )
    .toArray()
    .map((row) => {
      const reference = {
        path: text(4096).parse(row.path),
        printId: text(256).nullable().parse(row.ref_print_id),
      };
      if (row.computer_id === null) return reference;
      return { ...reference, computerId: text(256).parse(row.computer_id) };
    });
}

/** Read one indexed output by its file path anywhere under this Installation's library. */
export function indexedOutputAtPath(
  sql: SqlStorage,
  computerId: string,
  filePath: string,
  folder: string,
): Readonly<{ print: PrintRecord; path: string }> | null {
  const prefix = `${folder}/`;
  const row = sql
    .exec<PrintRow & { file_path: string }>(
      "SELECT p.*, f.path AS file_path FROM prints p JOIN print_files f ON f.print_id=p.print_id AND f.computer_id=p.computer_id WHERE p.computer_id=? AND f.path=? AND f.state='present' AND substr(f.path,1,length(?))=?",
      computerId,
      filePath,
      prefix,
      prefix,
    )
    .toArray()[0];
  if (!row) return null;
  const { file_path, ...print } = row;
  return { print: printRecordOf(print), path: text(4096).parse(file_path) };
}

export function indexedOutputs(
  sql: SqlStorage,
  computerId: string,
  folder: string,
  after: Readonly<{ createdAt: number; printId: string }> | null,
  limit: number,
  /** Walk every level under `folder`; otherwise only its own files. */
  recursive: boolean,
) {
  const prefix = `${folder}/`;
  // Walk prints in creation order to avoid a full sort. A sparse folder can
  // require visiting more prints before its page fills.
  const rows = sql
    .exec<PrintRow & { file_path: string }>(
      `SELECT p.*, f.path AS file_path FROM prints p CROSS JOIN print_files f ON f.print_id=p.print_id AND f.computer_id=p.computer_id WHERE p.computer_id=? AND f.state='present' AND substr(f.path,1,length(?))=? AND (?=1 OR instr(substr(f.path,length(?)+1),'/')=0) AND (? IS NULL OR p.created_at<? OR (p.created_at=? AND p.print_id<?)) ORDER BY p.created_at DESC,p.print_id DESC LIMIT ?`,
      computerId,
      prefix,
      prefix,
      recursive ? 1 : 0,
      prefix,
      after?.createdAt ?? null,
      after?.createdAt ?? null,
      after?.createdAt ?? null,
      after?.printId ?? null,
      limit + 1,
    )
    .toArray();
  const items = rows.slice(0, limit).map(({ file_path, ...print }) => {
    const record = printRecordOf(print);
    return {
      print: record,
      path: text(4096).parse(file_path),
      references: printReferences(sql, record.printId),
      characters: printCharacters(sql, record.printId),
      style: printStyle(sql, record.printId),
      typed: printTyped(sql, record.printId),
      stopped: printStopped(sql, record.printId),
    };
  });
  const last = items.at(-1)?.print;
  return {
    items,
    next:
      rows.length > limit && last
        ? { createdAt: last.createdAt, printId: last.printId }
        : null,
  };
}

/** Which of these files the Team has favorited, on this Computer. */
export function favoritePaths(
  sql: SqlStorage,
  computerId: string,
  paths: readonly string[],
): ReadonlySet<string> {
  const favorites = new Set<string>();
  for (const path of paths)
    if (
      sql
        .exec(
          "SELECT 1 FROM favorites WHERE computer_id=? AND path=?",
          computerId,
          path,
        )
        .toArray().length > 0
    )
      favorites.add(path);
  return favorites;
}

/** Favorite or unfavorite files for the whole Team; repeating either is harmless. */
export function setFavorites(
  sql: SqlStorage,
  computerId: string,
  paths: readonly string[],
  favorite: boolean,
): void {
  for (const path of paths)
    sql.exec(
      favorite
        ? "INSERT OR IGNORE INTO favorites(computer_id,path) VALUES (?,?)"
        : "DELETE FROM favorites WHERE computer_id=? AND path=?",
      computerId,
      path,
    );
}

export type FavoritesPage = Readonly<{ paths: string[]; next: string | null }>;

/** One page of favorited paths on this Computer, in path order, after `after`. */
export function listFavorites(
  sql: SqlStorage,
  computerId: string,
  folder: string,
  after: string | null,
  limit: number,
): FavoritesPage {
  const prefix = `${folder}/`;
  const rows = sql
    .exec<{ path: string }>(
      "SELECT path FROM favorites WHERE computer_id=? AND substr(path,1,length(?))=? AND (? IS NULL OR path>?) ORDER BY path LIMIT ?",
      computerId,
      prefix,
      prefix,
      after,
      after,
      limit + 1,
    )
    .toArray();
  const page = rows.slice(0, limit).map((row) => text(4096).parse(row.path));
  return {
    paths: page,
    next: rows.length > limit ? (page.at(-1) ?? null) : null,
  };
}

/**
 * Follow moves the Computer has already made: this Computer's indexed files,
 * references that name this Computer, saved character references, favorites,
 * episode collections and episode songs keep pointing at the same bytes. An
 * exact path or a moved folder's whole subtree is rewritten. The Computer proved
 * each destination absent, so a stale row there is dropped rather than allowed
 * to collide. Call inside one transaction.
 */
export function rewriteMovedPaths(
  sql: SqlStorage,
  computerId: string,
  moves: readonly MovedPath[],
): void {
  for (const { from, to } of moves) {
    const under = `${to}/`;
    sql.exec(
      "DELETE FROM print_files WHERE computer_id=? AND (path=? OR substr(path,1,length(?))=?)",
      computerId,
      to,
      under,
      under,
    );
    sql.exec(
      "DELETE FROM favorites WHERE computer_id=? AND (path=? OR substr(path,1,length(?))=?)",
      computerId,
      to,
      under,
      under,
    );
    const args = [to, from, from, from, from];
    sql.exec(
      rewritePath("print_files", "AND computer_id = ?"),
      ...args,
      computerId,
    );
    sql.exec(
      rewritePath("favorites", "AND computer_id = ?"),
      ...args,
      computerId,
    );
    // A reference without a Computer names the one its print was made on.
    sql.exec(
      rewritePath(
        "print_references",
        "AND (computer_id = ? OR (computer_id IS NULL AND print_id IN (SELECT print_id FROM prints WHERE computer_id = ?)))",
      ),
      ...args,
      computerId,
      computerId,
    );
    sql.exec(
      rewritePath(
        "prompt_character_references",
        "AND (computer_id = ? OR computer_id IS NULL)",
      ),
      ...args,
      computerId,
    );
  }
  followEpisodeMoves(sql, computerId, moves);
}

/**
 * Forget files the Computer has already deleted: this Computer's indexed file
 * rows and favorites for each exact path. The print record and its references
 * stay, so a saved character that points at a deleted image shows a missing
 * image. Call inside one transaction.
 */
export function forgetRemovedPaths(
  sql: SqlStorage,
  computerId: string,
  paths: readonly string[],
): void {
  for (const path of paths) {
    sql.exec(
      "DELETE FROM print_files WHERE computer_id=? AND path=?",
      computerId,
      path,
    );
    sql.exec(
      "DELETE FROM favorites WHERE computer_id=? AND path=?",
      computerId,
      path,
    );
  }
}
