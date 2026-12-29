import { AppMethodRefusal } from "@fungi.computer/agar/backend-definition";
import { generationHoldMs } from "../src/generation-limit.js";

/**
 * The rows of `shot_takes`: one paid video job for one shot. A take keeps no
 * copy of anything: its id is the media request id, which is also the job's and
 * the print's, so what became of it is read from those.
 */

/** The most takes one read returns. A shot has no limit on takes. */
export const takePageSize = 24;

export type TakeStatus =
  "ready" | "making" | "refused" | "stopped" | "failed" | "unfinished";

type TakeRow = {
  request_id: string;
  shot_id: string;
  number: number;
  created_at: number;
  failure_reason: string | null;
  failure_message: string | null;
  printed: number;
  path: string | null;
};

export type Take = Readonly<{
  takeId: string;
  shotId: string;
  number: number;
  createdAt: number;
  status: TakeStatus;
  /** A print exists, though its file may be gone. */
  printed: boolean;
  path: string | null;
  message: string | null;
}>;

/** The clip's file on the episode's own Computer, if it is still there. */
const takePath =
  "(SELECT f.path FROM print_files f WHERE f.computer_id=e.computer_id AND f.print_id=t.request_id AND f.state='present' LIMIT 1)";
const takeColumns = `t.request_id,t.shot_id,t.number,t.created_at,t.failure_reason,t.failure_message,EXISTS(SELECT 1 FROM prints p WHERE p.print_id=t.request_id) AS printed,${takePath} AS path`;
const takeJoin =
  "shot_takes t JOIN episode_shots s ON s.shot_id=t.shot_id JOIN episodes e ON e.episode_id=s.episode_id";
/** A take whose clip was deleted is not shown. */
const shown = `(NOT EXISTS(SELECT 1 FROM prints p WHERE p.print_id=t.request_id) OR ${takePath} IS NOT NULL)`;

function statusOf(row: TakeRow): TakeStatus {
  // A stopped job that still delivers is ready.
  if (row.path !== null) return "ready";
  if (row.failure_reason === "SAFETY_FILTER_REFUSED") return "refused";
  if (row.failure_reason === "CANCELLED") return "stopped";
  if (row.failure_reason !== null) return "failed";
  return Date.now() - row.created_at < generationHoldMs
    ? "making"
    : "unfinished";
}

/** Stopping is not a refund: the video pricing rule bills what was delivered. */
const stoppedMessage =
  "Stopped. If it had already been sent, you may still be charged for what the supplier delivered.";

function takeOf(row: TakeRow): Take {
  const status = statusOf(row);
  return {
    takeId: row.request_id,
    shotId: row.shot_id,
    number: row.number,
    createdAt: row.created_at,
    status,
    printed: row.printed === 1,
    path: row.path,
    message: status === "stopped" ? stoppedMessage : row.failure_message,
  };
}

/** One take, deleted clip or not. */
export function readTake(sql: SqlStorage, takeId: string): Take | null {
  const row = sql
    .exec<TakeRow>(
      `SELECT ${takeColumns} FROM ${takeJoin} WHERE t.request_id=?`,
      takeId,
    )
    .toArray()[0];
  return row === undefined ? null : takeOf(row);
}

/** Every shown take of an episode's shots, oldest first. */
export function episodeTakes(
  sql: SqlStorage,
  episodeId: string,
): readonly Take[] {
  return sql
    .exec<TakeRow>(
      `SELECT ${takeColumns} FROM ${takeJoin} WHERE s.episode_id=? AND ${shown} ORDER BY t.shot_id,t.number`,
      episodeId,
    )
    .toArray()
    .map(takeOf);
}

/** One page of a shot's takes, newest first. */
export function takePage(
  sql: SqlStorage,
  shotId: string,
  before: number | null,
) {
  const rows = sql
    .exec<TakeRow>(
      `SELECT ${takeColumns} FROM ${takeJoin} WHERE t.shot_id=? AND (? IS NULL OR t.number<?) AND ${shown} ORDER BY t.number DESC LIMIT ?`,
      shotId,
      before,
      before,
      takePageSize + 1,
    )
    .toArray();
  const takes = rows.slice(0, takePageSize).map(takeOf);
  return {
    takes,
    next: rows.length > takePageSize ? (takes.at(-1)?.number ?? null) : null,
  };
}

/**
 * Record a shot's new take. Call inside the transaction that captures its job,
 * so there is never one without the other.
 */
export function addTake(sql: SqlStorage, shotId: string, takeId: string): void {
  const existing = sql
    .exec<{ shot_id: string }>(
      "SELECT shot_id FROM shot_takes WHERE request_id=?",
      takeId,
    )
    .toArray()[0];
  if (existing !== undefined) {
    if (existing.shot_id === shotId) return;
    throw new AppMethodRefusal(
      "conflict",
      "That requestId is already another shot's take. Nothing was made.",
    );
  }
  sql.exec(
    "INSERT INTO shot_takes(request_id,shot_id,number,created_at) SELECT ?,?,COALESCE(MAX(number),0)+1,? FROM shot_takes WHERE shot_id=?",
    takeId,
    shotId,
    Date.now(),
    shotId,
  );
}

export function removeTake(sql: SqlStorage, takeId: string): void {
  sql.exec("DELETE FROM shot_takes WHERE request_id=?", takeId);
}

/** A new attempt is on its way: what stopped the last one no longer does. */
export function restartTake(sql: SqlStorage, takeId: string): void {
  sql.exec(
    "UPDATE shot_takes SET failure_reason=NULL,failure_message=NULL,created_at=? WHERE request_id=? AND NOT EXISTS(SELECT 1 FROM prints WHERE print_id=request_id)",
    Date.now(),
    takeId,
  );
}

/** Keep why a take has no clip, in the host's own words. */
export function failTake(
  sql: SqlStorage,
  takeId: string,
  reason: string,
  message: string,
): void {
  sql.exec(
    "UPDATE shot_takes SET failure_reason=?,failure_message=? WHERE request_id=?",
    reason,
    message.slice(0, 512),
    takeId,
  );
}

/** A person stopped a run that had said nothing yet. */
export function stopTake(sql: SqlStorage, takeId: string): void {
  sql.exec(
    "UPDATE shot_takes SET failure_reason='CANCELLED' WHERE request_id=? AND failure_reason IS NULL",
    takeId,
  );
}

/** A new request took an old one's place: the take and any pick go with it. */
export function replaceTake(
  sql: SqlStorage,
  takeId: string,
  successorId: string,
): void {
  // A request that delivered keeps its take; its replacement is not one.
  sql.exec(
    "UPDATE episode_shots SET picked_request_id=? WHERE picked_request_id=? AND NOT EXISTS(SELECT 1 FROM prints WHERE print_id=?)",
    successorId,
    takeId,
    takeId,
  );
  sql.exec(
    "UPDATE shot_takes SET request_id=?,failure_reason=NULL,failure_message=NULL,created_at=? WHERE request_id=? AND NOT EXISTS(SELECT 1 FROM prints WHERE print_id=?)",
    successorId,
    Date.now(),
    takeId,
    takeId,
  );
}

/**
 * The first take to finish is picked, or the next one when the pick's clip is
 * gone. A later take never changes a pick.
 */
export function pickFinishedTake(sql: SqlStorage, takeId: string): void {
  sql.exec(
    "UPDATE episode_shots SET picked_request_id=? WHERE shot_id=(SELECT shot_id FROM shot_takes WHERE request_id=?) AND (picked_request_id IS NULL OR NOT EXISTS(SELECT 1 FROM prints p JOIN print_files f ON f.computer_id=p.computer_id AND f.print_id=p.print_id WHERE p.print_id=episode_shots.picked_request_id AND f.state='present'))",
    takeId,
    takeId,
  );
}
