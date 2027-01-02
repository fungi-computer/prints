import {
  AppMethodFault,
  AppMethodRefusal,
} from "@fungi.computer/agar/backend-definition";
import { defineAppMethod } from "@fungi.computer/agar/backend-definition";
import { voiceKeepReplySchema } from "@fungi.computer/darkroom/media-binding";
import { bindingCall } from "./binding-call.js";
import {
  methodRefusalSchema,
  noComputerSelectedMessage,
  methodRefusalDetail,
} from "./method-contracts.js";
import {
  mediaLibraryInputSchema,
  mediaLibraryMethod,
  mediaLibraryResponseSchema,
} from "@fungi.computer/agar/media";
import { getMediaModel } from "@fungi.computer/darkroom";
import type { AppMethodCallContext } from "@fungi.computer/puffball/app-method-runtime";
import * as Schema from "effect/Schema";
import * as z from "zod";
import { defaultMediaLibraryPath } from "../library-folder.js";
import { generationHoldMs } from "../src/generation-limit.js";
import { completeGenerationRequestSchema } from "../src/media-completion-contract.js";
import {
  failGenerationInputSchema,
  forgetTakeInputSchema,
  forgetGenerationInputSchema,
  listGenerationsInputSchema,
  normalizePendingGeneration,
  type PendingGeneration,
  pendingGenerationSchema,
  rememberGenerationInputSchema,
  replaceGenerationInputSchema,
  startGenerationInputSchema,
} from "../src/media-recovery-contract.js";
import {
  computerInputSchema,
  dismissNoticesInputSchema,
  mediaFolderSchema,
  mediaNoticesSchema,
  selectFolderInputSchema,
} from "../src/media-settings.js";
import { memberMethods } from "../src/member-methods.js";
import {
  saveTileSizeInputSchema,
  tileSizeReplySchema,
} from "../src/tile-size.js";
import {
  deleteCharacterInputSchema,
  agentSaveCharacterInputSchema,
  saveCharacterInputSchema,
  keepCharacterVoiceInputSchema,
} from "../src/prompt-character-mutations.js";
import {
  deleteStyleInputSchema,
  readPrintStyleInputSchema,
  saveStyleInputSchema,
} from "../src/prompt-styles.js";
import type { PrintsMethodContext } from "./methods.js";
import { completeGeneration } from "./prints-index.js";
import { forgetTake, rememberWindowTake } from "./episodes.js";
import { libraryOf } from "./library-selection.js";
import { failTake, replaceTake, restartTake, stopTake } from "./takes.js";
import type { PrintRecord } from "./print-records.js";
import {
  deletePromptCharacter,
  listPromptCharacters,
  savePromptCharacter,
  rememberPromptCharacterVoice,
} from "./prompt-characters.js";
import {
  deletePromptStyle,
  listPromptStyles,
  printStyleAt,
  savePromptStyle,
} from "./prompt-styles.js";

/**
 * Every operation Prints' own window and the Hub Media library perform for a
 * signed-in member. The host attests the member and the Computer in the caller
 * context; the input may only repeat that Computer, never choose another. The
 * input is decoded by the same Effect schemas the callers encode with.
 */
const wire = z.record(z.string(), z.unknown());
const reply = z.record(z.string(), z.unknown());
type Wire = z.output<typeof wire>;
type Reply = z.output<typeof reply>;
const hidden = { hidden: true as const, requires: [] };

/** The JSON a caller reads: fields that are undefined are absent, as on the wire. */
const plain = (value: PendingGeneration | PrintRecord): Reply =>
  reply.parse(JSON.parse(JSON.stringify(value)));

type Sql = PrintsMethodContext["ctx"]["storage"]["sql"];

function decode<S extends Schema.Decoder<unknown>>(
  schema: S,
  value: Wire,
): S["Type"] {
  const decoded = Schema.decodeUnknownOption(schema, {
    onExcessProperty: "error",
  })(value);
  if (decoded._tag === "None")
    throw new AppMethodRefusal(
      "invalid",
      "Prints couldn't read that request. Check what you entered and try again.",
    );
  return decoded.value;
}

/** Character mutations share their canonical Zod grammar with the public methods. */
function decodeCharacterInput<S extends z.ZodType>(
  schema: S,
  value: Wire,
): z.output<S> {
  const decoded = schema.safeParse(value);
  if (!decoded.success)
    throw new AppMethodRefusal(
      "invalid",
      "Prints couldn't read that request. Check what you entered and try again.",
    );
  return decoded.data;
}

/** Same mutation and refusals for the page and the public Agent method. */
export function saveCharacterMetadata(
  context: PrintsMethodContext,
  input: Omit<
    z.output<typeof agentSaveCharacterInputSchema>,
    "voicePresetId"
  > & { computerId: string },
) {
  return context.ctx.storage.transactionSync(() => {
    const computerId = input.computerId;
    const sql = context.ctx.storage.sql;
    // Resolve omitted fields from the current row inside the same transaction.
    const current =
      input.id === undefined
        ? undefined
        : listPromptCharacters(sql).find(
            (character) => character.id === input.id,
          );
    if (input.id !== undefined && current === undefined)
      throw new AppMethodRefusal("not_found", "Character not found");
    // Decoded JSON keeps omitted keys absent; select only persisted fields.
    const { name, description, references, voice } = { ...current, ...input };
    const character = saveCharacterInputSchema.parse({
      computerId,
      id: input.id,
      name,
      description,
      references,
      voice: voice ?? undefined,
    });
    const outcome = savePromptCharacter(sql, character, computerId);
    if (outcome.kind === "name-taken")
      throw new AppMethodRefusal(
        "conflict",
        "A character with this name already exists",
      );
    if (outcome.kind === "full")
      throw new AppMethodRefusal(
        "conflict",
        "Delete a character before saving another",
      );
    if (outcome.kind === "not-found")
      throw new AppMethodRefusal("not_found", "Character not found");
    if (outcome.kind === "voice-not-found")
      throw new AppMethodRefusal(
        "invalid",
        "Choose and keep a voice in this Prints installation before assigning it.",
      );
    return { characters: listPromptCharacters(sql) };
  });
}

/** Deletion owns no files or prints: both callers remove only this saved character. */
export function deleteCharacterMetadata(
  context: PrintsMethodContext,
  id: number,
) {
  return context.ctx.storage.transactionSync(() => {
    const sql = context.ctx.storage.sql;
    deletePromptCharacter(sql, id);
    return { characters: listPromptCharacters(sql) };
  });
}

/** Catalog selection uses the same admitted Media keep for both callers; no speech is generated. */
export async function keepCharacterPresetVoice(
  context: PrintsMethodContext,
  presetId: string,
) {
  const result = await bindingCall(() =>
    context.env.MEDIA["voices.keep"]({ presetId }),
  );
  const refused = methodRefusalSchema.safeParse(result);
  if (refused.success)
    throw new AppMethodRefusal(
      ["not_granted", "revoked", "grantor_lost_authority"].includes(
        refused.data.error,
      )
        ? "forbidden"
        : "unavailable",
      methodRefusalDetail(refused.data),
    );
  const kept = voiceKeepReplySchema.parse(result);
  if (kept.kind === "refused") {
    const codes = {
      INVALID_ARGUMENT: "invalid",
      VOICE_NOT_FOUND: "not_found",
      VOICE_UNAVAILABLE: "unavailable",
      HOST_FAILURE: "unavailable",
    } as const;
    throw new AppMethodRefusal(codes[kept.code], kept.message);
  }
  rememberPromptCharacterVoice(context.ctx.storage.sql, kept.value);
  return { voice: kept.value.voiceRef, voiceLabel: kept.value.label };
}

/** The attested member and Computer; a named Computer must be that one. */
function admitted(caller: AppMethodCallContext, computerId?: string) {
  if (caller.actor.kind !== "member")
    throw new AppMethodRefusal(
      "forbidden",
      "Only a signed-in person can do this, not an Agent or a key.",
    );
  if (caller.computerId === null)
    throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
  if (computerId !== undefined && caller.computerId !== computerId)
    throw new AppMethodRefusal(
      "forbidden",
      "This is on a different Computer from the one open in Prints. Switch to that Computer and try again.",
    );
  return { memberId: caller.actor.memberId, computerId: caller.computerId };
}

const noticeKeys = (sql: Sql, computerId: string) =>
  sql
    .exec<{ notice_key: string }>(
      "SELECT notice_key FROM dismissed_notices WHERE computer_id=? ORDER BY id ASC LIMIT 200",
      computerId,
    )
    .toArray()
    .map((row) => row.notice_key);

const tileSizeOf = (sql: Sql, memberId: string): "s" | "m" | "l" => {
  const stored = sql
    .exec<{ tile_size: string }>(
      "SELECT tile_size FROM member_tile_sizes WHERE member_id=?",
      memberId,
    )
    .toArray()[0]?.tile_size;
  return stored === "s" || stored === "l" ? stored : "m";
};

const folderPath = (sql: Sql, computerId: string) =>
  sql
    .exec<{ path: string }>(
      "SELECT path FROM media_library_folders WHERE computer_id=?",
      computerId,
    )
    .toArray()[0]?.path;

const folderReply = (sql: Sql, computerId: string) => {
  const path = folderPath(sql, computerId);
  return Schema.encodeSync(mediaFolderSchema)({
    path: path ?? defaultMediaLibraryPath,
    configured: path !== undefined,
  });
};

const storedRecord = (json: string) =>
  normalizePendingGeneration(
    Schema.decodeUnknownSync(Schema.fromJsonString(pendingGenerationSchema), {
      onExcessProperty: "error",
    })(json),
  );

/** The last request in this one's line of replacements, or itself. */
function latestRequest(sql: Sql, memberId: string, requestId: string): string {
  return sql
    .exec<{ id: string }>(
      `WITH RECURSIVE line(id, depth) AS (
         SELECT ?, 0
         UNION
         SELECT successor_id, depth + 1 FROM generation_successors
           JOIN line ON request_id = line.id WHERE actor_id = ?
       ) SELECT id FROM line ORDER BY depth DESC LIMIT 1`,
      requestId,
      memberId,
    )
    .one().id;
}

/** Past this many runs at once for one Team, someone should look. */
const manyInFlight = 20;

/**
 * Nothing refuses a Team for running a lot: each run is paid for, so credit is
 * the limit. One line per admitted run past the mark is what an alert reads.
 */
function reportManyInFlight(
  sql: Sql,
  now: number,
  scope: AppMethodCallContext["scope"],
) {
  const { total } = sql
    .exec<{ total: number }>(
      `SELECT COUNT(*) AS total FROM pending_generations
       WHERE created_at>? AND (json_extract(record_json,'$.failure') IS NULL
         OR json_extract(record_json,'$.failure.reason')='CANCELLED')`,
      now - generationHoldMs,
    )
    .one();
  if (total > manyInFlight)
    console.warn(
      JSON.stringify({
        event: "many_prints_generations",
        // An Oyster has no Teams; its own name stands in.
        teamId: scope.kind === "team" ? scope.teamId : scope.tenant,
        inFlight: total,
      }),
    );
}

export const memberBackendMethods = {
  [memberMethods.readNotices]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Read the dismissed Prints notices for the caller's Computer.",
    effect: "read",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const { computerId } = admitted(
        caller,
        decode(computerInputSchema, raw).computerId,
      );
      return Schema.encodeSync(mediaNoticesSchema)({
        keys: noticeKeys(context.ctx.storage.sql, computerId),
      });
    },
  }),
  [memberMethods.dismissNotices]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Dismiss Prints notices for the caller's Computer.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(dismissNoticesInputSchema, raw);
      const { computerId } = admitted(caller, input.computerId);
      const sql = context.ctx.storage.sql;
      for (const key of input.keys)
        sql.exec(
          "INSERT OR IGNORE INTO dismissed_notices(computer_id,notice_key) VALUES (?,?)",
          computerId,
          key,
        );
      sql.exec(
        "DELETE FROM dismissed_notices WHERE computer_id=? AND id NOT IN (SELECT id FROM dismissed_notices WHERE computer_id=? ORDER BY id DESC LIMIT 200)",
        computerId,
        computerId,
      );
      return Schema.encodeSync(mediaNoticesSchema)({
        keys: noticeKeys(sql, computerId),
      });
    },
  }),
  [memberMethods.listStyles]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "List saved Prints styles for the member's window.",
    effect: "read",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      admitted(caller, decode(computerInputSchema, raw).computerId);
      return { styles: listPromptStyles(context.ctx.storage.sql) };
    },
  }),
  [memberMethods.saveStyle]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Create or rewrite one saved Prints style.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(saveStyleInputSchema, raw);
      admitted(caller, input.computerId);
      const sql = context.ctx.storage.sql;
      const outcome = savePromptStyle(sql, input);
      if (outcome.kind === "name-taken")
        throw new AppMethodRefusal(
          "conflict",
          "A style with this name already exists",
        );
      if (outcome.kind === "full")
        throw new AppMethodRefusal(
          "conflict",
          "Delete a style before saving another",
        );
      if (outcome.kind === "not-found")
        throw new AppMethodRefusal("not_found", "Style not found");
      return { styles: listPromptStyles(sql) };
    },
  }),
  [memberMethods.deleteStyle]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Delete one saved Prints style.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(deleteStyleInputSchema, raw);
      admitted(caller, input.computerId);
      const sql = context.ctx.storage.sql;
      deletePromptStyle(sql, input.id);
      return { styles: listPromptStyles(sql) };
    },
  }),
  [memberMethods.readPrintStyle]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Read the style recorded on the print at one Computer path.",
    effect: "read",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(readPrintStyleInputSchema, raw);
      const { computerId } = admitted(caller, input.computerId);
      return {
        style: printStyleAt(context.ctx.storage.sql, computerId, input.path),
      };
    },
  }),
  [memberMethods.listCharacters]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "List saved Prints characters for the member's window.",
    effect: "read",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      admitted(caller, decode(computerInputSchema, raw).computerId);
      return { characters: listPromptCharacters(context.ctx.storage.sql) };
    },
  }),
  [memberMethods.saveCharacter]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Create or rewrite one saved Prints character.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decodeCharacterInput(saveCharacterInputSchema, raw);
      const { computerId } = admitted(caller, input.computerId);
      return saveCharacterMetadata(context, {
        ...input,
        computerId,
        // The page submits its whole form; omitting its voice clears selection.
        voice: input.voice ?? null,
      });
    },
  }),
  [memberMethods.keepCharacterVoice]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    requires: ["media.generation"],
    description:
      "Keep one catalog preset for a Prints character. Selection makes no speech call or charge.",
    effect: "write",
    input: wire,
    output: reply,
    handler: async (raw, context, caller) => {
      const input = decodeCharacterInput(keepCharacterVoiceInputSchema, raw);
      admitted(caller, input.computerId);
      return keepCharacterPresetVoice(context, input.presetId);
    },
  }),
  [memberMethods.deleteCharacter]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Delete one saved Prints character.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decodeCharacterInput(deleteCharacterInputSchema, raw);
      admitted(caller, input.computerId);
      return deleteCharacterMetadata(context, input.id);
    },
  }),
  [memberMethods.readTileSize]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Read the caller's gallery thumbnail size.",
    effect: "read",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const { memberId } = admitted(
        caller,
        decode(computerInputSchema, raw).computerId,
      );
      return Schema.encodeSync(tileSizeReplySchema)({
        tileSize: tileSizeOf(context.ctx.storage.sql, memberId),
      });
    },
  }),
  [memberMethods.saveTileSize]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Save the caller's gallery thumbnail size.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(saveTileSizeInputSchema, raw);
      const { memberId } = admitted(caller, input.computerId);
      const sql = context.ctx.storage.sql;
      sql.exec(
        "INSERT INTO member_tile_sizes (member_id,tile_size) VALUES (?,?) ON CONFLICT(member_id) DO UPDATE SET tile_size=excluded.tile_size",
        memberId,
        input.tileSize,
      );
      return Schema.encodeSync(tileSizeReplySchema)({
        tileSize: tileSizeOf(sql, memberId),
      });
    },
  }),
  [memberMethods.readFolder]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Read the library folder chosen for the caller's Computer.",
    effect: "read",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const { computerId } = admitted(
        caller,
        decode(computerInputSchema, raw).computerId,
      );
      return folderReply(context.ctx.storage.sql, computerId);
    },
  }),
  [memberMethods.selectFolder]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Choose the library folder for the caller's Computer.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(selectFolderInputSchema, raw);
      const { computerId } = admitted(caller, input.computerId);
      const sql = context.ctx.storage.sql;
      sql.exec(
        "INSERT INTO media_library_folders (computer_id,path) VALUES (?,?) ON CONFLICT(computer_id) DO UPDATE SET path=excluded.path",
        computerId,
        input.path,
      );
      return folderReply(sql, computerId);
    },
  }),
  [mediaLibraryMethod]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description:
      "Read the library folder this Media App exposes to other Apps for the caller's Computer.",
    effect: "read",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const { computerId } = admitted(
        caller,
        decode(mediaLibraryInputSchema, raw).computerId,
      );
      return Schema.encodeSync(mediaLibraryResponseSchema)({
        path: folderPath(context.ctx.storage.sql, computerId) ?? null,
      });
    },
  }),
  [memberMethods.rememberGeneration]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Remember one generation command so a reload can recover it.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(rememberGenerationInputSchema, raw);
      const record = normalizePendingGeneration(input.record);
      const { memberId } = admitted(caller, record.reference.computerId);
      const library =
        input.take === undefined ? null : libraryOf(context, caller);
      if (library !== null && "error" in library)
        throw new AppMethodRefusal("invalid", library.message);
      if (
        library !== null &&
        getMediaModel(record.input.settings.model)?.kind !== "video"
      )
        throw new AppMethodRefusal(
          "invalid",
          "A take is a video. Nothing was started.",
        );
      const sql = context.ctx.storage.sql;
      // Another window already replaced this request: join that one.
      const latest = latestRequest(sql, memberId, record.reference.requestId);
      if (latest !== record.reference.requestId)
        return { successor: { ...record.reference, requestId: latest } };
      return context.ctx.storage.transactionSync(() => {
        const encoded = JSON.stringify(record);
        const now = Date.now();
        sql.exec(
          "DELETE FROM pending_generations WHERE dismissed=1 AND created_at<=?",
          now - generationHoldMs,
        );
        sql.exec(
          "INSERT OR IGNORE INTO pending_generations(actor_id,request_id,computer_id,record_json,created_at) VALUES (?,?,?,?,?)",
          memberId,
          record.reference.requestId,
          record.reference.computerId,
          encoded,
          now,
        );
        const stored = sql
          .exec<{ record_json: string }>(
            "SELECT record_json FROM pending_generations WHERE actor_id=? AND request_id=?",
            memberId,
            record.reference.requestId,
          )
          .one();
        if (input.take !== undefined && library !== null)
          rememberWindowTake(sql, library, input.take, {
            requestId: record.reference.requestId,
            destination: record.input.destination.path,
          });
        else restartTake(sql, record.reference.requestId);
        // A retry re-remembers the same command: only a recorded failure and the
        // host having taken it may differ. The failure goes, the other stays.
        const previous = storedRecord(stored.record_json);
        if (
          JSON.stringify({
            ...previous,
            failure: undefined,
            started: undefined,
          }) !== encoded
        )
          throw new AppMethodFault(
            "conflict",
            "the print wasn't started",
            "Generation reference already has another input",
          );
        const kept = { ...record, started: previous.started };
        sql.exec(
          "UPDATE pending_generations SET record_json=? WHERE actor_id=? AND request_id=?",
          JSON.stringify(kept),
          memberId,
          record.reference.requestId,
        );
        // Remembering again means the run starts now.
        sql.exec(
          "UPDATE pending_generations SET created_at=?, dismissed=0 WHERE actor_id=? AND request_id=?",
          now,
          memberId,
          record.reference.requestId,
        );
        reportManyInFlight(sql, now, caller.scope);
        return plain(kept);
      });
    },
  }),
  [memberMethods.replaceGeneration]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description:
      "Put one new request in the place of a remembered request that is over.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const { reference, successor } = decode(
        replaceGenerationInputSchema,
        raw,
      );
      const { memberId } = admitted(caller, reference.computerId);
      if (successor.computerId !== reference.computerId)
        throw new AppMethodRefusal(
          "invalid",
          "A replacement stays on its Computer",
        );
      const { sql } = context.ctx.storage;
      // Every window that asks gets the same successor, so one press in each
      // of two windows still makes one paid request.
      return context.ctx.storage.transactionSync(() => {
        const latest = latestRequest(sql, memberId, reference.requestId);
        if (latest !== reference.requestId)
          return { successor: { ...reference, requestId: latest } };
        const row = sql
          .exec<{ record_json: string }>(
            "SELECT record_json FROM pending_generations WHERE actor_id=? AND request_id=? AND computer_id=?",
            memberId,
            reference.requestId,
            reference.computerId,
          )
          .toArray()[0];
        if (row === undefined)
          throw new AppMethodRefusal(
            "not_found",
            "No remembered generation matches this reference",
          );
        const used = sql
          .exec(
            `SELECT 1 FROM pending_generations WHERE request_id=?
             UNION ALL SELECT 1 FROM generation_successors WHERE request_id=?
             UNION ALL SELECT 1 FROM method_generations WHERE request_id=?
             UNION ALL SELECT 1 FROM shot_takes WHERE request_id=?
             UNION ALL SELECT 1 FROM prints WHERE print_id=?`,
            successor.requestId,
            successor.requestId,
            successor.requestId,
            successor.requestId,
            successor.requestId,
          )
          .toArray();
        if (used.length > 0)
          throw new AppMethodFault(
            "conflict",
            "the print wasn't started",
            "The replacement request is already in use",
          );
        // The record moves in one step, so its tile and prompt never vanish.
        sql.exec(
          "UPDATE pending_generations SET request_id=?,record_json=?,created_at=?,dismissed=0,stopped=0 WHERE actor_id=? AND request_id=?",
          successor.requestId,
          JSON.stringify(
            normalizePendingGeneration({
              ...storedRecord(row.record_json),
              reference: successor,
              failure: undefined,
              started: undefined,
            }),
          ),
          Date.now(),
          memberId,
          reference.requestId,
        );
        replaceTake(sql, reference.requestId, successor.requestId);
        sql.exec(
          "INSERT INTO generation_successors(actor_id,request_id,successor_id) VALUES (?,?,?)",
          memberId,
          reference.requestId,
          successor.requestId,
        );
        return { successor };
      });
    },
  }),
  [memberMethods.startGeneration]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Record that the host took a remembered generation.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const { reference } = decode(startGenerationInputSchema, raw);
      const { memberId } = admitted(caller, reference.computerId);
      const marked = context.ctx.storage.sql.exec(
        "UPDATE pending_generations SET record_json=json_set(record_json,'$.started',json('true')) WHERE actor_id=? AND request_id=? AND computer_id=?",
        memberId,
        reference.requestId,
        reference.computerId,
      );
      return { started: marked.rowsWritten > 0 };
    },
  }),
  [memberMethods.failGeneration]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Record why a remembered generation failed.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(failGenerationInputSchema, raw);
      const { memberId } = admitted(caller, input.reference.computerId);
      const sql = context.ctx.storage.sql;
      const row = sql
        .exec<{ record_json: string }>(
          "SELECT record_json FROM pending_generations WHERE actor_id=? AND request_id=? AND computer_id=?",
          memberId,
          input.reference.requestId,
          input.reference.computerId,
        )
        .toArray()[0];
      if (row === undefined)
        throw new AppMethodRefusal(
          "not_found",
          "No remembered generation matches this reference",
        );
      const failed = normalizePendingGeneration({
        ...Schema.decodeUnknownSync(
          Schema.fromJsonString(pendingGenerationSchema),
          { onExcessProperty: "error" },
        )(row.record_json),
        failure: input.failure,
      });
      const encoded = JSON.stringify(failed);
      failTake(
        sql,
        input.reference.requestId,
        input.failure.reason,
        input.failure.message,
      );
      sql.exec(
        "UPDATE pending_generations SET record_json=?,stopped=MAX(stopped,?) WHERE actor_id=? AND request_id=? AND computer_id=?",
        encoded,
        input.failure.reason === "CANCELLED" ? 1 : 0,
        memberId,
        input.reference.requestId,
        input.reference.computerId,
      );
      return plain(failed);
    },
  }),
  [memberMethods.forgetGeneration]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Forget one remembered generation.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(forgetGenerationInputSchema, raw);
      const { memberId } = admitted(caller, input.reference.computerId);
      const sql = context.ctx.storage.sql;
      // Dismissing stops a run that may still be going, and hides it: work
      // already sent can still come back as a print. A stopped one also keeps its place
      // under the limit. Both are dropped at the end of the hold.
      sql.exec(
        `UPDATE pending_generations SET dismissed=1,stopped=1
         WHERE actor_id=? AND request_id=? AND computer_id=? AND created_at>?
           AND (json_extract(record_json,'$.failure') IS NULL
             OR json_extract(record_json,'$.failure.reason')='CANCELLED')`,
        memberId,
        input.reference.requestId,
        input.reference.computerId,
        Date.now() - generationHoldMs,
      );
      const stopped = sql
        .exec(
          "SELECT 1 FROM pending_generations WHERE actor_id=? AND request_id=? AND computer_id=? AND dismissed=1",
          memberId,
          input.reference.requestId,
          input.reference.computerId,
        )
        .toArray();
      if (stopped.length > 0) stopTake(sql, input.reference.requestId);
      sql.exec(
        "DELETE FROM pending_generations WHERE actor_id=? AND request_id=? AND computer_id=? AND dismissed=0",
        memberId,
        input.reference.requestId,
        input.reference.computerId,
      );
      return { removed: true };
    },
  }),
  [memberMethods.forgetTake]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Remove a take that came to nothing from its shot.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const { takeId } = decode(forgetTakeInputSchema, raw);
      admitted(caller);
      const library = libraryOf(context, caller);
      if ("error" in library)
        throw new AppMethodRefusal("invalid", library.message);
      forgetTake(context.ctx.storage.sql, library, takeId);
      return { removed: true };
    },
  }),
  [memberMethods.completeGeneration]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description: "Turn a remembered generation into a saved print.",
    effect: "write",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(completeGenerationRequestSchema, raw);
      const { memberId } = admitted(caller, input.reference.computerId);
      const outcome = completeGeneration(context.ctx.storage, memberId, input);
      if (outcome.kind === "actor-mismatch")
        throw new AppMethodRefusal(
          "forbidden",
          "Another member started this print, so only they can save it.",
        );
      if (outcome.kind === "no-pending-generation")
        throw new AppMethodRefusal(
          "invalid",
          "No remembered generation matches this reference",
        );
      if (outcome.kind === "conflict")
        throw new AppMethodRefusal(
          "conflict",
          "A different print already completed this reference",
        );
      return plain(outcome.print);
    },
  }),
  [memberMethods.listGenerations]: defineAppMethod<
    typeof wire,
    typeof reply,
    PrintsMethodContext
  >({
    ...hidden,
    description:
      "List the member's remembered generations on the caller's Computer.",
    effect: "read",
    input: wire,
    output: reply,
    handler: (raw, context, caller) => {
      const input = decode(listGenerationsInputSchema, raw);
      const { memberId, computerId } = admitted(caller);
      // Bounded pages do not impose a lifetime limit on accepted generations.
      const rows = context.ctx.storage.sql
        .exec<{ request_id: string; record_json: string }>(
          "SELECT request_id,record_json FROM pending_generations WHERE actor_id=? AND computer_id=? AND dismissed=0 AND request_id>? ORDER BY request_id LIMIT 51",
          memberId,
          computerId,
          input.after ?? "",
        )
        .toArray();
      const page = rows.slice(0, 50);
      return {
        records: page.map((row) => plain(storedRecord(row.record_json))),
        next: rows.length > 50 ? (page.at(-1)?.request_id ?? null) : null,
      };
    },
  }),
};
