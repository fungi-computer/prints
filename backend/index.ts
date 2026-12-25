import { appBackend, type PrintsMethodContext } from "./methods.js";
import { ensureMethodGenerationTables } from "./method-pending.js";
import { DurableObject } from "cloudflare:workers";
import { ensurePrintsIndexTables } from "./print-records.js";
import { ensurePromptStyleTables } from "./prompt-styles.js";

export type PrintsEnv = PrintsMethodContext["env"];

/**
 * Runs inside the existing admitted App instance; no Team settings of its
 * own. It serves only declared App methods: the host attests the member and
 * the Computer in each call's caller context, and a Computer id in a method's
 * input is accepted only when it names that Computer.
 */
class PrintsFacet extends DurableObject<PrintsEnv, unknown> {
  declare public readonly env: PrintsEnv;
  declare public readonly ctx: DurableObjectState;
  constructor(ctx: DurableObjectState, env: PrintsEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS dismissed_notices (id INTEGER PRIMARY KEY AUTOINCREMENT, computer_id TEXT NOT NULL, notice_key TEXT NOT NULL, UNIQUE(computer_id, notice_key)) STRICT",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS member_tile_sizes (member_id TEXT PRIMARY KEY, tile_size TEXT NOT NULL CHECK (tile_size IN ('s','m','l'))) STRICT",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS media_library_folders (computer_id TEXT PRIMARY KEY, path TEXT NOT NULL) STRICT",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS pending_generations (actor_id TEXT NOT NULL, request_id TEXT NOT NULL, computer_id TEXT NOT NULL, record_json TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT 0, dismissed INTEGER NOT NULL DEFAULT 0, stopped INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(actor_id,request_id)) STRICT",
    );
    // Rows remembered before the limit have no start time (0 reads as long
    // finished) and are neither dismissed nor stopped.
    const known = sql
      .exec<{ name: string }>("PRAGMA table_info(pending_generations)")
      .toArray()
      .map((column) => column.name);
    for (const column of ["created_at", "dismissed", "stopped"])
      if (!known.includes(column))
        sql.exec(
          `ALTER TABLE pending_generations ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`,
        );
    sql.exec(
      "CREATE INDEX IF NOT EXISTS pending_dismissals ON pending_generations(created_at) WHERE dismissed=1",
    );
    sql.exec(
      "CREATE INDEX IF NOT EXISTS pending_actor_holds ON pending_generations(actor_id,created_at)",
    );
    sql.exec(
      "CREATE INDEX IF NOT EXISTS pending_recent ON pending_generations(created_at)",
    );
    // The one request that took the place of each request that was over.
    sql.exec(
      "CREATE TABLE IF NOT EXISTS generation_successors (actor_id TEXT NOT NULL, request_id TEXT NOT NULL, successor_id TEXT NOT NULL, PRIMARY KEY(actor_id,request_id)) STRICT",
    );
    // A current table can still contain older speech requests. Rewrite them
    // once, committing the marker with the records it covers.
    sql.exec(
      "CREATE TABLE IF NOT EXISTS prints_migrations (name TEXT PRIMARY KEY) STRICT",
    );
    if (
      sql
        .exec("SELECT name FROM prints_migrations WHERE name='pending_voice'")
        .toArray().length === 0
    )
      ctx.storage.transactionSync(() => {
        sql.exec(`UPDATE pending_generations
          SET record_json=json_remove(json_set(record_json,'$.input.settings.voice',json_extract(record_json,'$.input.settings.voiceId')),'$.input.settings.voiceId')
          WHERE CASE WHEN json_valid(record_json) THEN json_type(record_json,'$.input.settings.voiceId') IS NOT NULL ELSE 0 END`);
        sql.exec(
          "INSERT INTO prints_migrations(name) VALUES ('pending_voice')",
        );
      });
    ensurePrintsIndexTables(sql);
    ensurePromptStyleTables(sql);
    ensureMethodGenerationTables(sql);
  }
}

export const Prints = appBackend.implement(PrintsFacet);
