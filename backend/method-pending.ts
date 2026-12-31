import {
  methodCommandSchema,
  type MethodCommand,
} from "./composition-contracts.js";
import type { WhistleJsonValue } from "@fungi.computer/whistle";
import { Equal } from "effect";
import * as z from "zod";
import {
  getMediaModel,
  validateMediaVideoSelection,
  videoAdmissionRefusal,
  MediaSettingsError,
} from "@fungi.computer/darkroom";
import {
  generatedReferenceDefault,
  type ReadPicture,
} from "./generated-reference-default.js";
import {
  generatedMediaSchema,
  methodActorSchema,
  type GeneratedMedia,
  type MethodActor,
} from "./method-contracts.js";
import { recordCompletedPrint, type TypedInput } from "./print-records.js";

export function ensureMethodGenerationTables(sql: SqlStorage): void {
  sql.exec(`CREATE TABLE IF NOT EXISTS method_generations (
    request_id TEXT PRIMARY KEY, actor_kind TEXT NOT NULL CHECK(actor_kind IN ('member','agent')),
    actor_id TEXT NOT NULL, computer_id TEXT NOT NULL, input_json TEXT NOT NULL, result_json TEXT
  ) STRICT`);
  sql.exec(`CREATE TABLE IF NOT EXISTS method_generation_selections (
    request_id TEXT PRIMARY KEY REFERENCES method_generations(request_id) ON DELETE CASCADE,
    caller_json TEXT NOT NULL, characters_json TEXT NOT NULL
  ) STRICT`);
  sql.exec(`UPDATE method_generations
    SET input_json=json_remove(json_set(input_json,'$.settings.voice',json_extract(input_json,'$.settings.voiceId')),'$.settings.voiceId')
    WHERE CASE WHEN json_valid(input_json) THEN json_type(input_json,'$.settings.voiceId') IS NOT NULL ELSE 0 END`);
}
const json = (value: string): WhistleJsonValue =>
  z.json().parse(JSON.parse(value));
type Row = {
  actor_kind: string;
  actor_id: string;
  computer_id: string;
  input_json: string;
  result_json: string | null;
};
const read = (sql: SqlStorage, requestId: string) =>
  sql
    .exec<Row>(
      "SELECT actor_kind,actor_id,computer_id,input_json,result_json FROM method_generations WHERE request_id=?",
      requestId,
    )
    .toArray()[0];
/** A command has attribution and a pin before dispatch; only Media can fill its destination. */
export function rememberMethodGeneration(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
  actor: MethodActor,
  computerId: string,
  input: MethodCommand,
):
  | { kind: "pending" }
  | { kind: "completed"; result: GeneratedMedia }
  | { error: "conflict" } {
  const command = methodCommandSchema.parse(input);
  const author = methodActorSchema.parse(actor);
  return storage.transactionSync(() =>
    remember(storage.sql, author, computerId, command),
  );
}

type Remembered = ReturnType<typeof rememberMethodGeneration>;
function remember(
  sql: SqlStorage,
  author: MethodActor,
  computerId: string,
  command: MethodCommand,
): Remembered {
  const previous = read(sql, command.requestId);
  const encoded = JSON.stringify(command);
  if (previous) {
    if (
      previous.actor_kind !== author.kind ||
      previous.actor_id !== author.id ||
      previous.computer_id !== computerId ||
      !Equal.equals(json(previous.input_json), json(encoded))
    )
      return { error: "conflict" };
    return previous.result_json === null
      ? { kind: "pending" }
      : {
          kind: "completed",
          result: generatedMediaSchema.parse(json(previous.result_json)),
        };
  }
  if (
    sql
      .exec("SELECT print_id FROM prints WHERE print_id=?", command.requestId)
      .toArray().length
  )
    return { error: "conflict" };
  sql.exec(
    "INSERT INTO method_generations(request_id,actor_kind,actor_id,computer_id,input_json) VALUES (?,?,?,?,?)",
    command.requestId,
    author.kind,
    author.id,
    computerId,
    encoded,
  );
  return { kind: "pending" };
}

const attributionSchema = z.array(z.string().min(1).max(32)).max(50);
/** Freeze composition once, before dispatch. Retries compare the caller's selection, never mutable characters or folder settings. */
export type CapturedMethodGeneration =
  | Readonly<{
      command: MethodCommand;
      characters: readonly string[];
      callerJson: string;
    }>
  | Readonly<{ error: "conflict" }>;

export async function captureMethodGeneration(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
  actor: MethodActor,
  computerId: string,
  requestId: string,
  callerJson: string,
  compose: () => Readonly<{
    command: MethodCommand;
    characters: readonly string[];
    /** Kept in place of `callerJson`, when it needs what composing read. */
    keep?: string;
  }>,
  tied?: Readonly<{
    /** Whether a repeat is the same call as the one whose JSON was kept. */
    same: (kept: string) => boolean;
    /** Runs in the capturing transaction, the first time only. */
    captured: () => void;
  }>,
  video?: Readonly<{ read: ReadPicture; personMaySetFlag: boolean }>,
): Promise<CapturedMethodGeneration> {
  const author = methodActorSchema.parse(actor);
  const previousSelection = (): CapturedMethodGeneration | null => {
    const selected = storage.sql
      .exec<{ caller_json: string; characters_json: string }>(
        "SELECT caller_json,characters_json FROM method_generation_selections WHERE request_id=?",
        requestId,
      )
      .toArray()[0];
    if (selected) {
      const previous = read(storage.sql, requestId);
      if (
        previous?.actor_kind !== author.kind ||
        previous.actor_id !== author.id ||
        previous.computer_id !== computerId ||
        // By value: passing back a derived id moves its key, nothing else.
        !(
          tied?.same(selected.caller_json) ??
          Equal.equals(json(selected.caller_json), json(callerJson))
        )
      )
        return { error: "conflict" };
      return {
        command: methodCommandSchema.parse(json(previous.input_json)),
        characters: attributionSchema.parse(json(selected.characters_json)),
        callerJson: selected.caller_json,
      };
    }
    return null;
  };
  const previous = storage.transactionSync(previousSelection);
  if (previous !== null) return previous;
  const resolved = storage.transactionSync(compose);
  let command = methodCommandSchema.parse(resolved.command);
  if (command.kind === "video") {
    const selection = validateMediaVideoSelection(command.settings);
    const refusal = videoAdmissionRefusal(selection);
    if (refusal !== null)
      throw new MediaSettingsError("invalid_settings", refusal);
    if (
      getMediaModel(command.settings.model)?.video?.provider === "seedance" &&
      command.settings.useVirtualAvatar !== false
    ) {
      const generated =
        video !== undefined &&
        (await generatedReferenceDefault(
          storage.sql,
          computerId,
          command.settings.references ?? [],
          video.read,
        ));
      if (
        command.settings.useVirtualAvatar === true &&
        !video?.personMaySetFlag &&
        !generated
      )
        throw new MediaSettingsError(
          "invalid_settings",
          "Fungi can only mark pictures made in Fungi as generated characters.",
        );
      if (command.settings.useVirtualAvatar === undefined && generated)
        command = {
          ...command,
          settings: { ...command.settings, useVirtualAvatar: true },
        };
    }
  }
  // Derived defaults must pass through the command schema before freezing.
  command = methodCommandSchema.parse(command);
  return storage.transactionSync(() => {
    // Filesystem effects ran outside SQL. Another call may have captured the
    // same request meanwhile; its immutable command wins, as on ordinary replay.
    const concurrent = previousSelection();
    if (concurrent !== null) return concurrent;
    if (!Equal.equals(resolved, compose())) return { error: "conflict" };
    if (command.requestId !== requestId)
      throw new Error("The captured command has a different request identity");
    const characters = attributionSchema.parse(resolved.characters);
    const kept = remember(storage.sql, author, computerId, command);
    if ("error" in kept) return kept;
    storage.sql.exec(
      "INSERT INTO method_generation_selections(request_id,caller_json,characters_json) VALUES (?,?,?)",
      requestId,
      resolved.keep ?? callerJson,
      JSON.stringify(characters),
    );
    tied?.captured();
    return { command, characters, callerJson: resolved.keep ?? callerJson };
  });
}

/** Complete from the remembered actor/input and the admitted Media output in one transaction. */
export function completeMethodGeneration(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
  actor: MethodActor,
  computerId: string,
  input: MethodCommand,
  rawResult: GeneratedMedia,
  typed: TypedInput,
): { kind: "completed"; result: GeneratedMedia } | { error: "conflict" } {
  const result = generatedMediaSchema.parse(rawResult);
  return storage.transactionSync(() => {
    const pending = read(storage.sql, input.requestId);
    if (
      pending?.actor_kind !== actor.kind ||
      pending.actor_id !== actor.id ||
      pending.computer_id !== computerId ||
      !Equal.equals(
        json(pending.input_json),
        json(JSON.stringify(methodCommandSchema.parse(input))),
      )
    )
      return { error: "conflict" };
    const command = methodCommandSchema.parse(json(pending.input_json));
    if (
      result.destination.computerId !== pending.computer_id ||
      (command.kind === "video" || command.kind === "video-voice"
        ? result.format !== "mp4"
        : command.kind === "audio" || command.kind === "dialogue"
          ? result.format !== "mp3"
          : command.outputFormat !== undefined &&
            result.format !== command.outputFormat) ||
      result.model !== command.settings.model
    )
      return { error: "conflict" };
    if (pending.result_json !== null)
      return Equal.equals(
        json(pending.result_json),
        json(JSON.stringify(result)),
      )
        ? { kind: "completed", result }
        : { error: "conflict" };
    if (
      storage.sql
        .exec("SELECT print_id FROM prints WHERE print_id=?", input.requestId)
        .toArray().length
    )
      return { error: "conflict" };
    const settings =
      command.kind === "audio" || command.kind === "dialogue"
        ? command.settings
        : {
            ...(command.kind === "image"
              ? command.settings
              : command.kind === "video-voice"
                ? command.settings
                : validateMediaVideoSelection(command.settings)),
            width: "width" in result ? result.width : undefined,
            height: "height" in result ? result.height : undefined,
          };
    recordCompletedPrint(storage.sql, {
      printId: command.requestId,
      computerId: pending.computer_id,
      actor: methodActorSchema.parse({
        kind: pending.actor_kind,
        id: pending.actor_id,
      }),
      settings:
        "assembly" in result && result.assembly !== undefined
          ? { ...settings, durationSeconds: result.assembly.durationSeconds }
          : settings,
      result,
      typed,
    });
    storage.sql.exec(
      "UPDATE method_generations SET result_json=? WHERE request_id=?",
      JSON.stringify(result),
      command.requestId,
    );
    return { kind: "completed", result };
  });
}

/** Voice disclosure from this Computer's completed method result; no parallel print flag. */
export function methodGenerationAudioMode(
  sql: SqlStorage,
  computerId: string,
  requestId: string,
): "voice" | null {
  const row = sql
    .exec<{ result_json: string | null }>(
      "SELECT result_json FROM method_generations WHERE request_id=? AND computer_id=?",
      requestId,
      computerId,
    )
    .toArray()[0];
  if (row?.result_json == null) return null;
  const result = generatedMediaSchema.parse(json(row.result_json));
  if (result.destination.computerId !== computerId) return null;
  return "assembly" in result && result.assembly?.kind === "video-voice"
    ? "voice"
    : null;
}
