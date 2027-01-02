import {
  AppMethodRefusal,
  appApproval,
  appPrecheckResultSchema,
  type AppPrecheckResult,
} from "@fungi.computer/agar/backend-definition";
import {
  speakDialogueInputSchema,
  combineAudioInputSchema,
  dialogueCommandSchema,
  videoVoiceCommandSchema,
} from "./composition-contracts.js";
import { appMediaAssemblyResultSchema } from "@fungi.computer/darkroom/app-media-contracts";
import { MAX_REFERENCE_COUNT } from "@fungi.computer/darkroom";
import { generatedReferenceDefault } from "./generated-reference-default.js";
import { byteRead } from "./computer-read.js";
import { mediaAssemblyBindingInputSchema } from "@fungi.computer/darkroom/media-binding";
import { bindingCall } from "./binding-call.js";
import { coverCount, summarizeCollection } from "./collections.js";
import { resultRows } from "@fungi.computer/agar/method-presentation";
import { formatMoney } from "@fungi.computer/caps/lib/format-money";
import { formatPrintCost } from "../src/print-cost.js";
import { mediaCatalogModelSchema } from "@fungi.computer/darkroom/app-media-contracts";
import { recentOutputsGill } from "./gills.js";
import { derivedSuffix } from "./derived-id.js";
import { episodeMethods } from "./episode-methods.js";
import { addTake, failTake, readTake, restartTake } from "./takes.js";
import { takeRequestSchema } from "./episode-contracts.js";
import {
  episodeClaiming,
  followEpisodeMoves,
  renamesUnmadeEpisode,
  shotPlace,
  shotToMake,
  type Library,
} from "./episodes.js";
import type { MovedPath } from "./moved-paths.js";
import {
  libraryOf,
  missingLibrary,
  selectedLibrary,
} from "./library-selection.js";
import {
  memberBackendMethods,
  saveCharacterMetadata,
  deleteCharacterMetadata,
  keepCharacterPresetVoice,
} from "./member-methods.js";
import {
  agentSaveCharacterInputSchema,
  deleteCharacterInputSchema,
} from "../src/prompt-character-mutations.js";
import {
  keptCharacters,
  keptPromptCharactersSchema,
  promptCharactersSchema,
} from "../src/prompt-characters.js";
import {
  outputAtPathInputSchema,
  outputItemSchema,
  outputPageInputSchema,
  outputPageSchema,
} from "./output-page.js";
import {
  mediaAudioBindingInputSchema,
  mediaBindingGenerationSchema,
  mediaBindingQuoteSchema,
  mediaImageBindingInputSchema,
  mediaVideoBindingInputSchema,
} from "@fungi.computer/darkroom/media-binding";
import type { AppMethodCallContext } from "@fungi.computer/puffball/app-method-runtime";
import { defaultMediaLibraryPath } from "../library-folder.js";
import {
  favoritesPageSize,
  isInside,
  pathsPerCall,
  isRelativeFolder,
  joinFolder,
} from "../src/library-view.js";
import {
  pending,
  pendingSchema,
} from "@fungi.computer/agar/backend-definition";
import type { WhistleJsonValue } from "@fungi.computer/whistle";
import * as z from "zod";
import { Base64 } from "effect/encoding";
import {
  MediaSettingsError,
  listMediaModels,
  getMediaModel,
  validateMediaGenerationSelection,
  validateMediaVideoSelection,
} from "@fungi.computer/darkroom";
import {
  mediaRequestIds,
  mediaRequestIdSchema,
} from "@fungi.computer/agar/media-request-id";
import {
  defineAppBackend,
  defineAppMethod,
} from "@fungi.computer/agar/backend-definition";
import {
  type MethodActor,
  folderArgumentSchema,
  generateImageInputSchema,
  generateImageCommandSchema,
  generatedImageSchema,
  generatedAudioSchema,
  generateSoundCommandSchema,
  generateSoundInputSchema,
  generateVideoInputSchema,
  generateVideoCommandSchema,
  generationCommandSchema,
  generatedVideoSchema,
  methodRefusalDetail,
  methodRefusalSchema,
  noComputerSelectedMessage,
  repeatNote,
} from "./method-contracts.js";
import {
  rememberMethodGeneration,
  captureMethodGeneration,
  completeMethodGeneration,
  methodGenerationAudioMode,
} from "./method-pending.js";
import {
  favoritePaths,
  indexedOutput,
  indexedOutputAtPath,
  indexedOutputs,
  listFavorites,
  printReferences,
  printStopped,
  printTyped,
  typedPrompt,
  forgetRemovedPaths,
  rewriteMovedPaths,
  setFavorites,
  type TypedInput,
} from "./print-records.js";
import {
  listPromptStyles,
  printStyle,
  promptStyleNamed,
  recordPrintStyle,
} from "./prompt-styles.js";
import {
  composePrompt,
  BUILT_IN_STYLES,
  MAX_STYLES,
  STYLE_NAME_LIMIT,
  STYLE_TEXT_LIMIT,
  promptLengthMessage,
  promptLimitFor,
} from "../src/prompt-styles.js";
import {
  listPromptCharacters,
  printCharacters,
  recordPrintCharacters,
} from "./prompt-characters.js";
import {
  mentionNames,
  planCharacters,
  planSpeech,
} from "../src/prompt-characters.js";
import { referenceWording } from "../src/reference-mentions.js";

const empty = z.strictObject({});
const id = z.string().min(1).max(256);
const path = z.string().startsWith("/").min(2).max(4096);
const catalogModel = mediaCatalogModelSchema.unwrap();
const catalogSizes = catalogModel.shape.sizes.unwrap().unwrap();
const model = catalogModel.extend({
  sizes: z.array(catalogSizes.element.max(32)).max(32).readonly().nullable(),
  video: catalogModel.shape.video.unwrap().optional(),
  audio: catalogModel.shape.audio.unwrap().optional(),
  transform: catalogModel.shape.transform.unwrap().optional(),
});
const models = z.strictObject({ models: z.array(model.readonly()).max(128) });

/** One logical host call maps to one canonical Media identity inside this Installation. */
async function requestIdForCaller(
  method:
    | "generateImage"
    | "generateVideo"
    | "makeTake"
    | "generateSound"
    | "speakDialogue"
    | "combineAudio",
  key: string,
): Promise<string> {
  const suffix = await derivedSuffix(["prints", method, key]);
  return mediaRequestIdSchema.parse(`media_request_${suffix}`);
}

/**
 * This host gave the call no key, so nothing ran: a retry could not be told
 * from a second generation. The refusal hands over a valid id to pass, since a
 * model miscounts one it makes up.
 */
function missingGenerationIdentity() {
  return refuseArgument(
    `Nothing was made. Call again with the same inputs and requestId "${mediaRequestIds.request.generate()}", and keep that id when retrying this one generation.`,
  );
}

/** Only the reviewed scoped bindings and App-local durable state reach handlers. */
export type PrintsMethodContext = Readonly<{
  ctx: Readonly<{
    storage: Pick<DurableObjectStorage, "sql" | "transactionSync">;
  }>;
  env: Readonly<{
    MEDIA: Readonly<{
      models(
        input: Readonly<{
          quote?: z.output<typeof mediaBindingGenerationSchema>;
        }>,
      ): Promise<WhistleJsonValue>;
      assemble(
        input: z.output<typeof mediaAssemblyBindingInputSchema>,
      ): Promise<WhistleJsonValue>;
      "voices.keep"(input: { presetId: string }): Promise<WhistleJsonValue>;
      generate(
        input: z.output<typeof generationCommandSchema>,
      ): Promise<WhistleJsonValue>;
    }>;
    COMPUTER: Readonly<{
      list(input: {
        path: string;
        limit: number;
        offset: number;
      }): Promise<WhistleJsonValue>;
      read(input: {
        path: string;
        byteOffset: number;
        byteLength: number;
      }): Promise<WhistleJsonValue>;
      move(input: {
        from: string;
        to: string;
        createParents: boolean;
      }): Promise<WhistleJsonValue>;
      remove(input: { path: string }): Promise<WhistleJsonValue>;
    }>;
  }>;
}>;
const refusal = (
  error:
    | "not_granted"
    | "unavailable"
    | "conflict"
    | "not_found"
    | "invalid_path"
    | "invalid",
) => ({ error });

function presentRefusal(value: z.output<typeof methodRefusalSchema>) {
  if (
    "provider" in value &&
    value.stage === "provider" &&
    value.provider !== undefined &&
    "reason" in value.provider &&
    value.provider.reason === "credits_exhausted"
  )
    return {
      ...value,
      message:
        "The image and video provider couldn't be paid for this request. The account that pays the provider is out of credit, not your Team. Choose a Workers AI model such as Flux. On your own Oyster, add credit in Cloudflare under AI Gateway. On Fungi, write to support@fungi.computer if it keeps happening. Nothing was charged.",
      retryable: false,
    };
  return value;
}

/** The host passes 512 characters on, and puts the App's name before them. */
const refusalWordsLimit = 480;

/**
 * A generation refused after it reached Media. An Agent's next call gets a new
 * host key, which Media would charge as new work, so when something was paid or
 * the same attempt may still recover, the refusal names the id to keep.
 */
function refuseGeneration(
  value: z.output<typeof methodRefusalSchema>,
  attempt: Readonly<{
    requestId: string;
    /** The caller already holds the id it passed. */
    given: string | undefined;
    actor: MethodActor;
    paid?: boolean;
  }>,
): z.output<typeof methodRefusalSchema> {
  const refused = presentRefusal(value);
  if (attempt.actor.kind !== "agent" || attempt.given !== undefined)
    return refused;
  // The host asks again under the same key only for a call a person approved.
  // One allowed without asking hands the wait to the Agent, so once something
  // was paid the refusal names the id there too.
  const waits = "retryAfterMs" in refused;
  if (waits && attempt.paid !== true) return refused;
  const recoverable = waits
    ? true
    : "retryable" in refused
      ? refused.retryable || refused.stage.startsWith("destination")
      : refused.error === "unavailable" ||
        refused.error === "library_unavailable";
  if (attempt.paid !== true && !recoverable) return refused;
  const note = repeatNote(attempt.requestId);
  const words = methodRefusalDetail(refused).slice(
    0,
    refusalWordsLimit - note.length,
  );
  return "message" in refused
    ? { ...refused, message: words + note }
    : {
        error: refused.error,
        message: words + note,
        stage: "generation",
        retryable: recoverable,
      };
}

/** Only the admitted Media charge belongs on a saved-image receipt. */
function imageReceipt(result: z.output<typeof generatedImageSchema>): string {
  const cost = formatMoney(result.costMilliunits / 100_000, {
    precision: "exact",
  });
  return `Image saved to ${result.destination.computerId}:${result.destination.path} (${String(result.bytes)} bytes, ${String(result.width)}x${String(result.height)}, charge ${cost}).`;
}

const refuseArgument = (message: string) =>
  methodRefusalSchema.parse({
    error: "INVALID_ARGUMENT",
    message,
    stage: "settings",
    retryable: false,
  });

/**
 * Compose one generation from the caller's choices: each named or `@`-mentioned
 * saved character adds its description to the prompt and its images to the
 * references, a named style leads the prompt, and the result must fit the
 * model's reference and prompt limits. Anything unknown or over a limit is
 * refused before Media is called.
 */
export function composeGeneration<
  Settings extends {
    prompt: string;
    model: string;
    references?: readonly { path: string }[] | undefined;
  },
>(
  sql: SqlStorage,
  computerId: string,
  choices: Readonly<{
    style: string | undefined;
    characters: readonly string[] | undefined;
  }>,
  settings: Settings,
) {
  const { style } = choices;
  const savedStyle = style === undefined ? null : promptStyleNamed(sql, style);
  if (style !== undefined && savedStyle === null)
    throw new MediaSettingsError("unavailable", `No style named "${style}".`);
  const saved = listPromptCharacters(sql);
  const unknown = (choices.characters ?? []).filter(
    (name) =>
      !saved.some((entry) => entry.name.toLowerCase() === name.toLowerCase()),
  );
  if (unknown.length > 0)
    throw new MediaSettingsError(
      "unavailable",
      `No character named ${unknown.map((name) => `"${name}"`).join(", ")}.`,
    );
  const model = listMediaModels().find((entry) => entry.id === settings.model);
  const plan = planCharacters({
    prompt: settings.prompt,
    names: choices.characters,
    saved,
    references: settings.references ?? [],
    // `@image1` is the first reference as the caller sent it, 1-based.
    wording: (merged) => referenceWording(merged, model),
    computerId,
    model:
      model === undefined
        ? undefined
        : { label: model.label, maxReferences: model.input.maxReferences },
  });
  if (plan.kind === "refused")
    throw new MediaSettingsError("invalid_settings", plan.message);
  const characters = plan.characters.map((entry) => entry.name);
  const prompt = composePrompt(savedStyle?.text, plan.prompt);
  // Nothing added: the command's own settings validation names the limit.
  if (style === undefined && characters.length === 0)
    return { settings: { ...settings, prompt }, characters };
  const tooLong = promptLengthMessage(
    prompt,
    promptLimitFor(model),
    style,
    characters,
  );
  if (tooLong !== undefined) throw new MediaSettingsError("too_large", tooLong);
  return {
    settings:
      characters.length === 0
        ? { ...settings, prompt }
        : { ...settings, prompt, references: plan.references },
    characters,
  };
}

/** One sound's settings: a speech model takes its one character's voice. */
function composeSound(
  sql: SqlStorage,
  input: z.output<typeof generateSoundInputSchema>,
) {
  const { characters: names, ...soundInput } = input;
  const audio = getMediaModel(soundInput.settings.model)?.audio;
  if (audio?.mode === "music" && (names?.length ?? 0) > 0)
    throw new MediaSettingsError(
      "invalid_settings",
      "Characters apply to speech; choose a speech model.",
    );
  const speech =
    audio?.mode === "speech"
      ? planSpeech({
          prompt: soundInput.settings.prompt,
          names,
          saved: listPromptCharacters(sql),
        })
      : null;
  if (speech?.kind === "refused")
    throw new MediaSettingsError("invalid_settings", speech.message);
  return {
    soundInput,
    settings:
      speech === null
        ? soundInput.settings
        : {
            ...soundInput.settings,
            prompt: speech.prompt,
            voice: speech.voice?.voice ?? soundInput.settings.voice,
          },
    characters: speech?.characters.map(({ name }) => name) ?? [],
  };
}

/** Each dialogue line with the voice its saved character was assigned. */
function voicedLines(
  sql: SqlStorage,
  lines: z.output<typeof speakDialogueInputSchema>["lines"],
) {
  const saved = listPromptCharacters(sql);
  return lines.map((line) => {
    const speech = planSpeech({
      prompt: line.text,
      names: [line.character],
      saved,
    });
    if (speech.kind === "refused")
      throw new MediaSettingsError("invalid_settings", speech.message);
    if (!speech.voice)
      throw new MediaSettingsError(
        "invalid_settings",
        `Assign a voice to ${line.character} before speaking dialogue.`,
      );
    return {
      character: speech.voice.name,
      text: speech.prompt,
      voice: speech.voice.voice,
      voiceLabel: speech.voice.voiceLabel,
    };
  });
}

/** A quote saves nothing, so its identity and folder are placeholders. */
const quoteIdentity = {
  requestId: `media_request_${"0".repeat(21)}`,
  libraryPath: defaultMediaLibraryPath,
};

/** The input of any generation write, which its price is read from. */
type GenerationInput =
  | z.output<typeof speakDialogueInputSchema>
  | z.output<typeof generateSoundInputSchema>
  | z.output<typeof generateVideoInputSchema>
  | z.output<typeof generateImageInputSchema>;

/** The Media commands one generation write would send, composed as it does. */
function quotedCommands(
  sql: SqlStorage,
  computerId: string,
  input: GenerationInput,
): z.output<typeof mediaBindingGenerationSchema>[] {
  if ("lines" in input)
    return voicedLines(sql, input.lines).map((line) =>
      mediaAudioBindingInputSchema.parse({
        kind: "audio",
        ...quoteIdentity,
        settings: {
          model: input.model,
          prompt: line.text,
          voice: line.voice,
        },
      }),
    );
  const kind = getMediaModel(input.settings.model)?.kind;
  if (kind === "audio") {
    const { settings } = composeSound(
      sql,
      generateSoundInputSchema.parse(input),
    );
    return [
      mediaAudioBindingInputSchema.parse({
        kind,
        ...quoteIdentity,
        settings,
      }),
    ];
  }
  const { style, characters, settings } =
    kind === "video"
      ? generateVideoInputSchema.parse(input)
      : generateImageInputSchema.parse(input);
  const composed = composeGeneration(
    sql,
    computerId,
    { style, characters },
    settings,
  );
  return [
    mediaBindingGenerationSchema.parse({
      kind,
      ...quoteIdentity,
      settings: composed.settings,
    }),
  ];
}

/** What one generation write would cost, or null when nothing can say. */
async function quoteGeneration(
  input: GenerationInput,
  context: PrintsMethodContext,
  computerId: string,
): Promise<number | null> {
  let commands: z.output<typeof mediaBindingGenerationSchema>[];
  try {
    commands = quotedCommands(context.ctx.storage.sql, computerId, input);
  } catch (cause) {
    // The write states what is wrong with its own settings.
    if (cause instanceof MediaSettingsError || cause instanceof z.ZodError)
      return null;
    throw cause;
  }
  const quotes = await Promise.all(
    commands.map(async (quote) =>
      mediaBindingQuoteSchema.safeParse(
        await bindingCall(() => context.env.MEDIA.models({ quote })),
      ),
    ),
  );
  let total = 0;
  for (const quote of quotes) {
    if (!quote.success) return null;
    total += quote.data.costMilliunits;
  }
  return total;
}

/**
 * A precheck's answer with what the write will cost, which the host reads to
 * decide whether it may run without a card. Nothing is saved or spent, and a
 * price nothing can state is left out.
 */
async function priced(
  answer: AppPrecheckResult,
  input: GenerationInput,
  context: PrintsMethodContext,
  computerId: string | null,
): Promise<AppPrecheckResult> {
  if (!answer.ok || computerId === null) return answer;
  const price = await quoteGeneration(input, context, computerId);
  return price === null ? answer : { ...answer, priceMilliunits: price };
}

/** The request as the caller typed it: named characters read as mentions. */
function typedOf(
  settings: Readonly<{
    prompt: string;
    references?: readonly unknown[] | undefined;
  }>,
  characters: readonly string[] | undefined,
): TypedInput {
  return {
    prompt: mentionNames(settings.prompt, characters ?? []),
    references: settings.references?.length ?? 0,
  };
}

const pathArgument = path.describe(
  "An absolute path inside the library folder, as listOutputs returns it.",
);
const moveRefusals = [
  "not_granted",
  "not_found",
  "conflict",
  "invalid",
  "unavailable",
] as const;
const removeRefusals = ["not_granted", "invalid", "unavailable"] as const;
const removedReply = z.strictObject({ path });
const movedReply = z.strictObject({ from: path, to: path });
const listingReply = z.object({
  entries: z.array(z.object({ name: z.string().min(1), type: z.string() })),
  nextOffset: z.number().int().nonnegative().nullable(),
});
const notInLibrary = () => refusal("invalid_path");

/** What one Computer move said, as the single failure a caller can act on. */
function moveFailure(reply: WhistleJsonValue): (typeof moveRefusals)[number] {
  const refused = methodRefusalSchema.safeParse(reply);
  if (!refused.success) return "unavailable";
  const known = moveRefusals.find((error) => error === refused.data.error);
  return known ?? "unavailable";
}

/** What one Computer delete said, as the single failure a caller can act on. */
function removeFailure(
  reply: WhistleJsonValue,
): (typeof removeRefusals)[number] {
  const refused = methodRefusalSchema.safeParse(reply);
  if (!refused.success) return "unavailable";
  const known = removeRefusals.find((error) => error === refused.data.error);
  return known ?? "unavailable";
}

const catalogFacts = z
  .array(catalogModel.pick({ id: true, label: true, priceEstimate: true }))
  .max(128);

/**
 * The chosen model's name, and its usual price where the person's own provider
 * bills. The catalogue prices one example at the model's default settings, so
 * it is never said where the Team is charged: the host states the exact quote.
 * A host that cannot list its models leaves both out.
 */
async function modelFacts(context: PrintsMethodContext, modelId: string) {
  const reply = catalogFacts.safeParse(
    await bindingCall(() => context.env.MEDIA.models({})),
  );
  const chosen = reply.success
    ? reply.data.find((entry) => entry.id === modelId)
    : undefined;
  const estimate = chosen?.priceEstimate;
  const price =
    estimate === undefined || estimate.basis === "team-price"
      ? null
      : formatPrintCost(estimate.costMilliunits);
  return {
    model: chosen?.label,
    price:
      price === null
        ? undefined
        : `About ${price} from your provider at usual settings`,
  };
}

/** A card's words, with what the write will cost, read at the same time. */
async function withPrice(
  words: Promise<AppPrecheckResult>,
  input: GenerationInput,
  context: PrintsMethodContext,
  computerId: string | null,
): Promise<AppPrecheckResult> {
  const [answer, costed] = await Promise.all([
    words,
    priced({ ok: true }, input, context, computerId),
  ]);
  return answer.ok && costed.ok && costed.priceMilliunits !== undefined
    ? { ...answer, priceMilliunits: costed.priceMilliunits }
    : answer;
}

/** The card words for one thing Prints is about to make. */
async function describeMaking(
  context: PrintsMethodContext,
  summary: string,
  settings: Readonly<{ model: string; prompt: string }>,
  extra?: Readonly<{ label: string; value: string | undefined }>,
  /** Said before the prompt: a card keeps only its first four facts. */
  first: readonly Readonly<{ label: string; value: string }>[] = [],
): Promise<AppPrecheckResult> {
  const { model, price } = await modelFacts(context, settings.model);
  return appApproval(summary, [
    ...first,
    { label: "Prompt", value: settings.prompt },
    ...(extra === undefined ? [] : [extra]),
    { label: "Usual price", value: price },
    { label: "Model", value: model },
  ]);
}

/** A hidden read that words a generation's approval card and prices it. */
const describesMaking = <I extends z.ZodType<GenerationInput>>(
  input: I,
  words: (
    input: z.output<I>,
    context: PrintsMethodContext,
  ) => Promise<AppPrecheckResult>,
) =>
  defineAppMethod({
    description: "Say what this will make and cost, before anyone is asked.",
    effect: "read",
    hidden: true,
    requires: ["media.generation"],
    input,
    output: appPrecheckResultSchema,
    handler: async (
      input: z.output<I>,
      context: PrintsMethodContext,
      caller: AppMethodCallContext,
    ) => withPrice(words(input, context), input, context, caller.computerId),
  });

/** The card row for a clip made, or not. */
function clipRow(
  output:
    | (z.output<typeof generatedVideoSchema> & { printId: string })
    | z.output<typeof methodRefusalSchema>,
) {
  return "error" in output
    ? {
        id: "refused",
        title: "Prints could not make this clip",
        detail: methodRefusalDetail(output),
        tone: "error" as const,
      }
    : {
        id: output.printId,
        title: "Prints made this clip",
        detail: `${output.model} · ${String(output.width)}×${String(output.height)}`,
        media: {
          path: output.destination.path,
          format: "fungi:video" as const,
        },
        open: { params: [{ key: "print", value: output.printId }] },
      };
}

/**
 * Send one captured video job to Media and keep what it delivers. `generateVideo`
 * and `makeTake` both pay through here; Media owns the charge and its retry.
 */
async function makeClip(
  context: PrintsMethodContext,
  job: Readonly<{
    actor: MethodActor;
    computerId: string;
    library: string;
    command: z.output<typeof mediaVideoBindingInputSchema>;
    characters: readonly string[];
    style: string | undefined;
    typed: TypedInput;
  }>,
) {
  const { command, computerId } = job;
  const remembered = rememberMethodGeneration(
    context.ctx.storage,
    job.actor,
    computerId,
    command,
  );
  if ("error" in remembered) return { kind: "conflict" as const };
  // Completed approval replays stay local; pending work keeps its Media identity.
  const reply =
    remembered.kind === "completed"
      ? remembered.result
      : await bindingCall(() => context.env.MEDIA.generate(command));
  const refused = methodRefusalSchema.safeParse(reply);
  if (refused.success)
    return { kind: "refused" as const, refusal: refused.data };
  const working = pendingSchema.safeParse(reply);
  if (working.success)
    return {
      kind: "pending" as const,
      retryAfterMs: working.data.retryAfterMs,
    };
  const result = generatedVideoSchema.parse(reply);
  const completed = completeMethodGeneration(
    context.ctx.storage,
    job.actor,
    computerId,
    command,
    result,
    job.typed,
  );
  if ("error" in completed) return { kind: "conflict" as const };
  if (job.style !== undefined)
    recordPrintStyle(context.ctx.storage.sql, command.requestId, job.style);
  recordPrintCharacters(
    context.ctx.storage.sql,
    command.requestId,
    job.characters,
  );
  context.ctx.storage.sql.exec(
    "INSERT OR IGNORE INTO media_library_folders(computer_id,path) VALUES (?,?)",
    computerId,
    job.library,
  );
  return {
    kind: "saved" as const,
    clip: {
      ...generatedVideoSchema.parse(completed.result),
      printId: command.requestId,
    },
  };
}

/** What a take's selection keeps beside its command. */
const keptTakeSchema = z.object({
  takeOf: z.string(),
  /** The shot's prompt as it was saved, which a card's caller reads back. */
  prompt: z.string(),
  style: z.string().optional(),
  typed: z.object({ prompt: z.string(), references: z.number() }),
});

const unusableShot = () =>
  new AppMethodRefusal(
    "invalid",
    "This shot's saved settings can't be used any more. Save it again, then make the take.",
  );

/** A saved shot as the video input `generateVideo` takes. */
function takeVideo(shot: ReturnType<typeof shotToMake>) {
  const video = generateVideoInputSchema.safeParse({
    style: shot.style,
    characters: shot.characters,
    settings: shot.settings,
  });
  if (!video.success) throw unusableShot();
  return video.data;
}

/** A new take runs what the person can read: the prompt the caller passed. */
function readPrompt(said: string | undefined, saved: string): void {
  if (said === saved) return;
  throw new AppMethodRefusal(
    "invalid",
    "Pass prompt exactly as this shot saves it, so the person can read all of it. Read the shot again. Nothing was made.",
  );
}

/**
 * A take already made, given back as it is: whatever the shot says now, and
 * whoever asks, nothing is composed, sent or charged.
 */
function madeTake(
  sql: SqlStorage,
  computerId: string,
  shotId: string,
  takeId: string,
) {
  if (readTake(sql, takeId)?.shotId !== shotId) return null;
  const row = sql
    .exec<{ result_json: string }>(
      "SELECT result_json FROM method_generations WHERE request_id=? AND computer_id=? AND result_json IS NOT NULL",
      takeId,
      computerId,
    )
    .toArray()[0];
  return row === undefined
    ? null
    : {
        ...generatedVideoSchema.parse(JSON.parse(row.result_json)),
        printId: takeId,
        takeId,
      };
}

/** The command a shot's take was captured with, if this id is one. */
function capturedTake(
  sql: SqlStorage,
  library: Library,
  shotId: string,
  takeId: string,
) {
  if (readTake(sql, takeId)?.shotId !== shotId) return null;
  const row = sql
    .exec<{ input_json: string; caller_json: string | null }>(
      "SELECT g.input_json,s.caller_json FROM method_generations g LEFT JOIN method_generation_selections s ON s.request_id=g.request_id WHERE g.request_id=? AND g.computer_id=?",
      takeId,
      library.computerId,
    )
    .toArray()[0];
  if (row === undefined) return null;
  const command = mediaVideoBindingInputSchema.parse(
    JSON.parse(row.input_json),
  );
  // A window's job keeps no selection: its command holds the prompt.
  const prompt =
    row.caller_json === null
      ? command.settings.prompt
      : keptTakeSchema.parse(JSON.parse(row.caller_json)).prompt;
  return { settings: command.settings, prompt };
}

/** The card for one take, with the price of exactly what would run. */
async function describeTake(
  context: PrintsMethodContext,
  library: Library,
  input: z.output<typeof takeRequestSchema>,
): Promise<AppPrecheckResult> {
  const { sql } = context.ctx.storage;
  if (
    input.requestId !== undefined &&
    madeTake(sql, library.computerId, input.shotId, input.requestId) !== null
  ) {
    const made = shotPlace(sql, library, input.shotId);
    return {
      ...appApproval(
        `Already made, no charge. Returns a take of shot ${String(made.position + 1)}, ${made.name}, in ${made.episode}.`,
      ),
      priceMilliunits: 0,
    };
  }
  // A take already captured runs as captured, whatever the shot says now.
  const captured =
    input.requestId === undefined
      ? null
      : capturedTake(sql, library, input.shotId, input.requestId);
  let shot: ReturnType<typeof shotPlace>;
  let video: z.output<typeof generateVideoInputSchema>;
  if (captured === null) {
    const fresh = shotToMake(sql, library, input.shotId, input.revision);
    shot = fresh;
    video = takeVideo(fresh);
    readPrompt(input.prompt, video.settings.prompt);
  } else {
    if (input.prompt !== undefined && input.prompt !== captured.prompt)
      throw new AppMethodRefusal(
        "invalid",
        "That isn't the prompt this take was made with. Leave prompt out to get the take again.",
      );
    shot = shotPlace(sql, library, input.shotId);
    video = generateVideoInputSchema.parse({ settings: captured.settings });
  }
  validateMediaVideoSelection(
    composeGeneration(
      sql,
      library.computerId,
      { style: video.style, characters: video.characters },
      video.settings,
    ).settings,
  );
  return withPrice(
    describeMaking(
      context,
      `Makes a new take of shot ${String(shot.position + 1)}, ${shot.name}, in ${shot.episode}.`,
      video.settings,
      {
        label: "Length",
        value:
          video.settings.durationSeconds === undefined
            ? undefined
            : `${String(video.settings.durationSeconds)} seconds`,
      },
      [
        {
          label: "If stopped",
          value:
            "After it is sent, you may still be charged for what the supplier delivers.",
        },
      ],
    ),
    video,
    context,
    library.computerId,
  );
}

const placeTaken = (episode: string) =>
  new AppMethodRefusal(
    "conflict",
    `The episode ${episode} already uses that place. Nothing was moved. Rename or delete that episode first.`,
  );

export const appBackend = defineAppBackend<PrintsMethodContext>({
  app: "prints",
  gills: [recentOutputsGill],
  methods: {
    ...memberBackendMethods,
    ...episodeMethods,
    listModels: defineAppMethod({
      description:
        "List image, video and audio models available through this App's admitted Media access. Speech models include audio.voices with preset id and label for saveCharacter voicePresetId. A model with transform metadata edits one source image (remove background, upscale) and is not a generator; do not use it with generateImage.",
      effect: "read",
      requires: ["media.generation"],
      input: empty,
      output: z.union([models, methodRefusalSchema]),
      handler: async (input, context) => {
        const reply = await bindingCall(() => context.env.MEDIA.models(input));
        const refused = methodRefusalSchema.safeParse(reply);
        return refused.success
          ? presentRefusal(refused.data)
          : models.parse({
              models: z
                .array(catalogModel)
                .max(128)
                .parse(reply)
                .map(({ video, audio, transform, ...entry }) => {
                  const projected: z.input<typeof model> = { ...entry };
                  if (video !== null) projected.video = video;
                  if (audio !== null) projected.audio = audio;
                  if (transform !== null) projected.transform = transform;
                  return projected;
                }),
            });
      },
    }),
    saveCharacter: defineAppMethod({
      description:
        'Create or change a saved Prints character. Call listSavedCharacters first; to change one, pass its id and ONLY the fields the person asked to change. Omitted fields keep their current stored values; never copy unchanged fields from an earlier reading. Send voice: null to remove a voice, references: [] to remove pictures, or description: "" to clear the description. Never overwrite an existing same-name character unasked: say it exists. Omit id and provide name, description and references to create. Reference pictures are paths on the admitted Computer, including chat pictures already saved there (up to 8 per character). Select voicePresetId from listModels audio.voices, or supply a kept voice reference; do not send both, or voiceLabel. Keeping a preset makes no speech call or charge.',
      label: "Save a Prints character",
      effect: "write",
      requires: ["media.generation"],
      input: agentSaveCharacterInputSchema,
      output: promptCharactersSchema,
      handler: async (input, context, caller) => {
        if (caller.computerId === null)
          throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
        const { voicePresetId, ...character } = input;
        if (voicePresetId !== undefined) {
          const kept = await keepCharacterPresetVoice(context, voicePresetId);
          character.voice = kept.voice;
        }
        return saveCharacterMetadata(context, {
          ...character,
          computerId: caller.computerId,
        });
      },
    }),
    deleteCharacter: defineAppMethod({
      description:
        "Delete one saved Prints character by its id from listSavedCharacters. Delete only when the person explicitly asks. This does not remove its pictures or earlier prints.",
      label: "Delete a Prints character",
      effect: "write",
      requires: [],
      input: deleteCharacterInputSchema.omit({ computerId: true }),
      output: promptCharactersSchema,
      handler: (input, context, caller) => {
        if (caller.computerId === null)
          throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
        return deleteCharacterMetadata(context, input.id);
      },
    }),
    listCharacters: defineAppMethod({
      description:
        "List the saved Prints characters by name, without ids. Each has a description and reference images (paths on the Computer; the count summed over the characters you pass is what the model's maxReferences must cover). Pass names as generateImage characters, or write @name in the prompt; the description joins the prompt and the references join settings.references. An assigned voice includes its saved voice reference and label. Names are case-insensitive. For the ids saveCharacter and deleteCharacter need, call listSavedCharacters. If the user names a character that is not listed, ask before generating.",
      effect: "read",
      requires: [],
      input: empty,
      output: keptPromptCharactersSchema,
      handler: (_input, context) => ({
        characters: keptCharacters(
          listPromptCharacters(context.ctx.storage.sql),
        ),
      }),
    }),
    listSavedCharacters: defineAppMethod({
      description:
        "List the saved Prints characters with the stable id saveCharacter and deleteCharacter need, and an assigned voice with its label. The characters and their fields are the same ones listCharacters answers; call this one when you are about to change or delete a character.",
      effect: "read",
      requires: [],
      input: empty,
      output: promptCharactersSchema,
      handler: (_input, context) => ({
        characters: listPromptCharacters(context.ctx.storage.sql),
      }),
    }),
    listStyles: defineAppMethod({
      description:
        "List the saved Prints styles: built-in starters first, then the user's own. Pass a name as generateImage style; its text leads the prompt, so the model's maxPromptLength must cover style text + character descriptions + the prompt. Style names are exact and case-sensitive. If the user names a style that is not listed, ask before generating.",
      effect: "read",
      requires: [],
      input: empty,
      output: z.strictObject({
        styles: z
          .array(
            z.strictObject({
              name: z.string().min(1).max(STYLE_NAME_LIMIT),
              text: z.string().min(1).max(STYLE_TEXT_LIMIT),
              builtIn: z.boolean(),
            }),
          )
          .max(MAX_STYLES + BUILT_IN_STYLES.length),
      }),
      handler: (_input, context) => ({
        styles: listPromptStyles(context.ctx.storage.sql).map(
          ({ name, text, builtIn }) => ({ name, text, builtIn }),
        ),
      }),
    }),
    listOutputs: defineAppMethod({
      description:
        "List this App's recorded outputs in its selected library on the admitted Computer, newest first. Pass folder (like Characters/Mira) to list one folder inside the library and recursive: true to include every folder beneath it; by default the library folder's own files. Each item carries its model and, for a video, its duration (print.model, print.durationSeconds). A file may have been removed since recording.",
      effect: "read",
      requires: ["computer.list"],
      input: outputPageInputSchema,
      output: z.union([outputPageSchema, methodRefusalSchema]),
      handler: (input, context, caller) => {
        const library = libraryOf(context, caller);
        if ("error" in library) return library;
        return outputPageSchema.parse(
          indexedOutputs(
            context.ctx.storage.sql,
            library.computerId,
            joinFolder(library.selected, input.folder),
            input.after ?? null,
            input.limit,
            input.recursive,
          ),
        );
      },
    }),
    listFolders: defineAppMethod({
      description:
        "List the sub-folders of one folder in the selected library on the admitted Computer, by name (dot-folders are skipped). Pass folder (like Characters) for a folder inside the library; omit it for the library folder. A page holds at most the underlying listing page; pass next as after for more.",
      effect: "read",
      requires: ["computer.list"],
      input: z.strictObject({
        folder: folderArgumentSchema.optional(),
        after: z
          .number()
          .int()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER)
          .nullable()
          .optional(),
        limit: z.number().int().min(1).max(100).default(100),
      }),
      output: z.union([
        z.strictObject({
          folders: z
            .array(
              z.strictObject({
                name: z.string().min(1),
                folder: folderArgumentSchema,
              }),
            )
            .max(100),
          next: z.number().int().nonnegative().nullable(),
        }),
        methodRefusalSchema,
      ]),
      handler: async (input, context, caller) => {
        const library = libraryOf(context, caller);
        if ("error" in library) return library;
        const reply = await bindingCall(() =>
          context.env.COMPUTER.list({
            path: joinFolder(library.selected, input.folder),
            limit: input.limit,
            offset: input.after ?? 0,
          }),
        );
        const refused = methodRefusalSchema.safeParse(reply);
        if (refused.success) return presentRefusal(refused.data);
        const listing = listingReply.parse(reply);
        const folders = listing.entries
          .filter(
            (entry) =>
              entry.type === "directory" && !entry.name.startsWith("."),
          )
          .map((entry) => ({
            name: entry.name,
            folder:
              input.folder === undefined
                ? entry.name
                : `${input.folder}/${entry.name}`,
          }))
          .filter((entry) => isRelativeFolder(entry.folder));
        return { folders, next: listing.nextOffset };
      },
    }),
    listCollections: defineAppMethod({
      description:
        "List the collections (sub-folders) of one folder in the selected library on the admitted Computer, each with its print count and the paths of its newest images (covers, at most 4). One call replaces a listing per collection. exact is false when a collection is too large to count fully. Dot-folders are skipped. Pass folder (like Characters) for a folder inside the library; omit it for the library folder.",
      effect: "read",
      requires: ["computer.list"],
      input: z.strictObject({ folder: folderArgumentSchema.optional() }),
      output: z.union([
        z.strictObject({
          collections: z
            .array(
              z.strictObject({
                name: z.string().min(1),
                folder: folderArgumentSchema,
                count: z.number().int().nonnegative(),
                exact: z.boolean(),
                covers: z.array(path).max(coverCount),
              }),
            )
            .max(100),
        }),
        methodRefusalSchema,
      ]),
      handler: async (input, context, caller) => {
        const library = libraryOf(context, caller);
        if ("error" in library) return library;
        const parent = joinFolder(library.selected, input.folder);
        const reply = await bindingCall(() =>
          context.env.COMPUTER.list({ path: parent, limit: 100, offset: 0 }),
        );
        const refused = methodRefusalSchema.safeParse(reply);
        if (refused.success) return presentRefusal(refused.data);
        const names = listingReply
          .parse(reply)
          .entries.filter(
            (entry) =>
              entry.type === "directory" && !entry.name.startsWith("."),
          )
          .map((entry) => ({
            name: entry.name,
            folder:
              input.folder === undefined
                ? entry.name
                : `${input.folder}/${entry.name}`,
          }))
          .filter((entry) => isRelativeFolder(entry.folder));
        const collections = [];
        for (const entry of names) {
          const read = await summarizeCollection(
            (request) => bindingCall(() => context.env.COMPUTER.list(request)),
            `${parent}/${entry.name}`,
          );
          if ("refused" in read) {
            const failed = methodRefusalSchema.safeParse(read.refused);
            return failed.success
              ? presentRefusal(failed.data)
              : refusal("unavailable");
          }
          collections.push({
            ...entry,
            ...read.summary,
            covers: [...read.summary.covers],
          });
        }
        return { collections };
      },
    }),
    moveFiles: defineAppMethod({
      description:
        "Move files or folders into a folder inside the selected library on the admitted Computer, keeping each one's name. Use this, not a shell mv: it keeps each print's prompt, references, favorite and saved-character links with the file. paths are absolute paths inside the library (as listOutputs returns them); folder is relative to the library (like Characters/Mira), omitted for the library folder itself; createFolder: true makes a missing folder. Pass name with exactly one path to rename it. Nothing is overwritten: a name already in the folder is a conflict, and a folder cannot move into itself. Returns what moved and, per path, why anything did not.",
      effect: "write",
      label: "Move files in your library",
      requires: ["computer.writeFile"],
      input: z.strictObject({
        paths: z.array(pathArgument).min(1).max(pathsPerCall),
        folder: folderArgumentSchema.optional(),
        createFolder: z.boolean().default(false),
        name: z
          .string()
          .refine(isRelativeFolder, "A single new name")
          .refine((name) => !name.includes("/"), "A single new name")
          .optional()
          .describe(
            "Rename: the new name of the one path given, kept in folder.",
          ),
      }),
      output: z.union([
        z.strictObject({
          moved: z
            .array(z.strictObject({ from: path, to: path }))
            .max(pathsPerCall),
          failed: z
            .array(z.strictObject({ path, error: z.enum(moveRefusals) }))
            .max(pathsPerCall),
        }),
        methodRefusalSchema,
      ]),
      handler: async (input, context, caller) => {
        const library = libraryOf(context, caller);
        if ("error" in library) return library;
        const sources = [...new Set(input.paths)];
        if (!sources.every((source) => isInside(library.selected, source)))
          return notInLibrary();
        if (input.name !== undefined && sources.length !== 1)
          return refusal("invalid");
        const target = joinFolder(library.selected, input.folder);
        const moves = sources.map((from) => ({
          from,
          to: `${target}/${input.name ?? from.slice(from.lastIndexOf("/") + 1)}`,
        }));
        const claimed = episodeClaiming(
          context.ctx.storage.sql,
          library.computerId,
          moves,
        );
        if (claimed !== null) throw placeTaken(claimed);
        const moved: MovedPath[] = [];
        const unmade: MovedPath[] = [];
        const failed: { path: string; error: (typeof moveRefusals)[number] }[] =
          [];
        for (const { from, to } of moves) {
          const reply = await bindingCall(() =>
            context.env.COMPUTER.move({
              from,
              to,
              createParents: input.createFolder,
            }),
          );
          const done = movedReply.safeParse(reply);
          if (done.success && done.data.from === from && done.data.to === to)
            moved.push({ from, to });
          else if (
            moveFailure(reply) === "not_found" &&
            renamesUnmadeEpisode(context.ctx.storage.sql, library.computerId, {
              from,
              to,
            })
          )
            unmade.push({ from, to });
          else failed.push({ path: from, error: moveFailure(reply) });
        }
        // The index follows what the Computer actually moved, in one commit.
        // A folder never made has no files to follow: only the episode moves.
        context.ctx.storage.transactionSync(() => {
          const { sql } = context.ctx.storage;
          // An unmade rename is all its batch moved. A save that took the name
          // while the Computer was asked leaves it nowhere to go.
          const taken = episodeClaiming(sql, library.computerId, unmade);
          if (taken !== null) throw placeTaken(taken);
          rewriteMovedPaths(sql, library.computerId, moved);
          followEpisodeMoves(sql, library.computerId, unmade);
        });
        return { moved: [...moved, ...unmade], failed };
      },
    }),
    deleteFiles: defineAppMethod({
      description:
        "Delete files from the selected library on the admitted Computer. This cannot be undone and never deletes a folder. computerId is the Computer the person saw; a different one is refused and nothing is deleted. paths are absolute file paths inside the library (as listOutputs returns them). A file that is already gone counts as deleted. The print's prompt and references stay recorded; its file, favorite and index entry are forgotten. Returns what was deleted and, per path, why anything was not.",
      effect: "write",
      label: "Delete files from your library",
      requires: ["computer.writeFile"],
      input: z.strictObject({
        computerId: z
          .string()
          .min(1)
          .describe("The Computer the person saw when they chose to delete."),
        paths: z.array(pathArgument).min(1).max(pathsPerCall),
      }),
      output: z.union([
        z.strictObject({
          deleted: z.array(path).max(pathsPerCall),
          failed: z
            .array(z.strictObject({ path, error: z.enum(removeRefusals) }))
            .max(pathsPerCall),
        }),
        methodRefusalSchema,
      ]),
      handler: async (input, context, caller) => {
        const library = libraryOf(context, caller);
        if ("error" in library) return library;
        // A delete is for the Computer the person saw; a switch means nothing is removed.
        if (input.computerId !== library.computerId) return refusal("conflict");
        const targets = [...new Set(input.paths)];
        if (!targets.every((target) => isInside(library.selected, target)))
          return notInLibrary();
        const deleted: string[] = [];
        const failed: {
          path: string;
          error: (typeof removeRefusals)[number];
        }[] = [];
        for (const target of targets) {
          const reply = await bindingCall(() =>
            context.env.COMPUTER.remove({ path: target }),
          );
          const done = removedReply.safeParse(reply);
          const refused = methodRefusalSchema.safeParse(reply);
          // A file already gone is the outcome the caller asked for.
          if (
            (done.success && done.data.path === target) ||
            (refused.success && refused.data.error === "not_found")
          )
            deleted.push(target);
          else failed.push({ path: target, error: removeFailure(reply) });
        }
        // The Computer deletes run first, one by one; the index then forgets what
        // they removed in one commit. If this call dies between the two, a deleted
        // file keeps a stale index row, which is harmless because listings come
        // from the Computer.
        // The index forgets only what the Computer actually deleted.
        if (deleted.length > 0)
          context.ctx.storage.transactionSync(() => {
            forgetRemovedPaths(
              context.ctx.storage.sql,
              library.computerId,
              deleted,
            );
          });
        return { deleted, failed };
      },
    }),
    describeFiles: defineAppMethod({
      description:
        "Describe up to 24 files in the selected library on the admitted Computer in one call: for each path, whether Prints recorded it (kind image, video or audio, model, modelLabel, a video or music track's durationSeconds, the prompt as typed and createdAt, all null for a file Prints did not make) and whether the Team favorited it.",
      effect: "read",
      requires: ["computer.list"],
      input: z.strictObject({
        paths: z.array(pathArgument).min(1).max(24),
      }),
      output: z.union([
        z.strictObject({
          files: z
            .array(
              z.strictObject({
                path,
                kind: z.enum(["image", "video", "audio"]).nullable(),
                model: z.string().min(1).max(256).nullable(),
                modelLabel: z.string().min(1).max(256).nullable(),
                durationSeconds: z.number().nonnegative().nullable(),
                audioMode: z.enum(["voice", "music"]).nullable(),
                prompt: z.string().nullable(),
                createdAt: z.number().int().nonnegative().nullable(),
                favorite: z.boolean(),
              }),
            )
            .max(24),
        }),
        methodRefusalSchema,
      ]),
      handler: (input, context, caller) => {
        const library = libraryOf(context, caller);
        if ("error" in library) return library;
        if (!input.paths.every((entry) => isInside(library.selected, entry)))
          return notInLibrary();
        const sql = context.ctx.storage.sql;
        const favorites = favoritePaths(sql, library.computerId, input.paths);
        const labels = new Map(
          listMediaModels().map((entry) => [entry.id, entry.label]),
        );
        return {
          files: input.paths.map((entry) => {
            const indexed = indexedOutputAtPath(
              sql,
              library.computerId,
              entry,
              library.selected,
            );
            const audio =
              indexed?.print.kind === "audio"
                ? getMediaModel(indexed.print.model)?.audio
                : null;
            const audioMode: "voice" | "music" | null =
              audio?.mode === "speech"
                ? "voice"
                : audio?.mode === "music"
                  ? "music"
                  : indexed === null
                    ? null
                    : methodGenerationAudioMode(
                        sql,
                        library.computerId,
                        indexed.print.printId,
                      );
            return {
              path: entry,
              kind: indexed?.print.kind ?? null,
              model: indexed?.print.model ?? null,
              modelLabel:
                indexed === null
                  ? null
                  : (labels.get(indexed.print.model) ?? indexed.print.model),
              durationSeconds: indexed?.print.durationSeconds ?? null,
              audioMode,
              prompt:
                indexed === null
                  ? null
                  : (typedPrompt(sql, indexed.print.printId) ??
                    indexed.print.prompt),
              createdAt: indexed?.print.createdAt ?? null,
              favorite: favorites.has(entry),
            };
          }),
        };
      },
    }),
    setFavorite: defineAppMethod({
      description:
        "Favorite or unfavorite files in the selected library for the whole Team. paths are absolute paths inside the library. Repeating a call is harmless.",
      effect: "write",
      label: "Favorite files in your library",
      requires: [],
      input: z.strictObject({
        paths: z.array(pathArgument).min(1).max(pathsPerCall),
        favorite: z.boolean(),
      }),
      output: z.union([
        z.strictObject({
          favorite: z.boolean(),
          count: z.number().int().positive().max(pathsPerCall),
        }),
        methodRefusalSchema,
      ]),
      handler: (input, context, caller) => {
        const library = libraryOf(context, caller);
        if ("error" in library) return library;
        const paths = [...new Set(input.paths)];
        if (!paths.every((entry) => isInside(library.selected, entry)))
          return notInLibrary();
        context.ctx.storage.transactionSync(() => {
          setFavorites(
            context.ctx.storage.sql,
            library.computerId,
            paths,
            input.favorite,
          );
        });
        return { favorite: input.favorite, count: paths.length };
      },
    }),
    listFavorites: defineAppMethod({
      description:
        "List the Team's favorited files in the selected library, in path order. Pass folder to limit it to one folder and everything beneath it; pass next as after for the next page.",
      effect: "read",
      requires: [],
      input: z.strictObject({
        folder: folderArgumentSchema.optional(),
        after: path.nullable().optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(favoritesPageSize)
          .default(favoritesPageSize),
      }),
      output: z.union([
        z.strictObject({
          paths: z.array(path).max(favoritesPageSize),
          next: path.nullable(),
        }),
        methodRefusalSchema,
      ]),
      handler: (input, context, caller) => {
        const library = libraryOf(context, caller);
        if ("error" in library) return library;
        return listFavorites(
          context.ctx.storage.sql,
          library.computerId,
          joinFolder(library.selected, input.folder),
          input.after ?? null,
          input.limit,
        );
      },
    }),
    getVideoReferenceDefault: defineAppMethod({
      description:
        "Read the generated-character default after checking this App's recorded pictures, their whole source ancestry and current file sizes. Foreign, imported, unknown or unreadable pictures never enable it automatically. Generation methods make and freeze this decision themselves.",
      effect: "read",
      requires: ["computer.readFile"],
      input: z.strictObject({
        references: z
          .array(
            z.strictObject({
              path: outputAtPathInputSchema.shape.path,
              computerId: id.optional(),
            }),
          )
          .max(MAX_REFERENCE_COUNT),
      }),
      output: z.boolean(),
      handler: async (input, context, caller) =>
        caller.computerId !== null &&
        (await generatedReferenceDefault(
          context.ctx.storage.sql,
          caller.computerId,
          input.references,
          (request) => bindingCall(() => context.env.COMPUTER.read(request)),
        )),
    }),
    getOutput: defineAppMethod({
      description:
        "Read one recorded output by its file path, at any depth in the selected library on the admitted Computer: its prompt, model, the reference images it was generated from, the saved characters it used (characters) and the saved style it used (style, null when none). To remake or vary it, pass the same characters and style to generateImage with a new prompt.",
      effect: "read",
      requires: ["computer.list"],
      input: outputAtPathInputSchema,
      output: z.union([outputItemSchema, methodRefusalSchema]),
      handler: (input, context, caller) => {
        if (caller.computerId === null)
          throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
        const selected = selectedLibrary(context, caller.computerId);
        if (selected === null) return missingLibrary();
        const item = indexedOutputAtPath(
          context.ctx.storage.sql,
          caller.computerId,
          input.path,
          selected,
        );
        if (!item) return refusal("not_found");
        return outputItemSchema.parse({
          ...item,
          references: printReferences(
            context.ctx.storage.sql,
            item.print.printId,
          ),
          characters: printCharacters(
            context.ctx.storage.sql,
            item.print.printId,
          ),
          style: printStyle(context.ctx.storage.sql, item.print.printId),
          typed: printTyped(context.ctx.storage.sql, item.print.printId),
          stopped: printStopped(context.ctx.storage.sql, item.print.printId),
        });
      },
    }),
    openOutput: defineAppMethod({
      description:
        "Read at most 128 KiB of an indexed output, from any folder in the selected library on the admitted Computer, as base64. Use byteOffset to read the next chunk.",
      effect: "read",
      requires: ["computer.readFile"],
      input: z.strictObject({
        printId: id,
        byteOffset: z
          .number()
          .int()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER)
          .default(0),
        byteLength: z
          .number()
          .int()
          .min(1)
          .max(128 * 1024)
          .default(128 * 1024),
      }),
      output: z.union([byteRead.extend({ printId: id }), methodRefusalSchema]),
      handler: async (input, context, caller) => {
        if (caller.computerId === null)
          throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
        const selected = selectedLibrary(context, caller.computerId);
        if (selected === null) return missingLibrary();
        const item = indexedOutput(
          context.ctx.storage.sql,
          caller.computerId,
          input.printId,
          selected,
        );
        if (!item) return refusal("not_found");
        const reply = await bindingCall(() =>
          context.env.COMPUTER.read({
            path: item.path,
            byteOffset: input.byteOffset,
            byteLength: input.byteLength,
          }),
        );
        const refused = methodRefusalSchema.safeParse(reply);
        if (refused.success) return presentRefusal(refused.data);
        const bytes = byteRead.parse(reply);
        const decoded = Base64.decode(bytes.content);
        if (
          decoded._tag === "Failure" ||
          decoded.success.byteLength > input.byteLength ||
          bytes.path !== item.path ||
          bytes.byteOffset !== input.byteOffset
        )
          return refusal("unavailable");
        return { printId: item.print.printId, ...bytes };
      },
    }),
    checkVideo: describesMaking(generateVideoInputSchema, (input, context) =>
      describeMaking(
        context,
        "Makes one short video and saves it to your library.",
        input.settings,
        {
          label: "Length",
          value:
            input.settings.durationSeconds === undefined
              ? undefined
              : `${String(input.settings.durationSeconds)} seconds`,
        },
      ),
    ),
    generateVideo: defineAppMethod({
      precheck: "checkVideo",
      description:
        "Generate one short MP4 in this App's library with a video model from listModels. Resolution, aspect, duration, audio and path-only frame references follow that model's catalog. @imageN in the prompt names the Nth reference sent; frames read as first or last frame. The host chooses the Computer path. Agents and Workflows omit requestId: the host keys the call. If a refusal names one, pass exactly that. Only pending means retry the same inputs, and the id if you passed one, after retryAfterMs. Never retry retryable:false or start the same refused input with a new id. Explain the refusal and wait for the person; change inputs only when the correction is known. Existing billing and attachment budgets apply; the Workflow owns human review.",
      effect: "write",
      label: "Generate a video",
      requires: ["media.generation", "computer.readFile", "computer.writeFile"],
      pending: true,
      input: generateVideoInputSchema,
      output: z.union([
        generatedVideoSchema.extend({ printId: mediaRequestIdSchema }),
        methodRefusalSchema,
      ]),
      present: {
        rows: resultRows,
        verb: "made",
        row: ({ output }) => clipRow(output),
      },
      handler: async (input, context, caller) => {
        if (caller.actor.kind === "team-key") return refusal("not_granted");
        if (caller.computerId === null)
          throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
        const requestId =
          input.requestId ??
          (caller.idempotencyKey === undefined
            ? undefined
            : await requestIdForCaller("generateVideo", caller.idempotencyKey));
        if (requestId === undefined) return missingGenerationIdentity();
        const {
          folder,
          style,
          characters: characterNames,
          ...videoInput
        } = input;
        const computerId = caller.computerId;
        const library =
          selectedLibrary(context, computerId) ?? defaultMediaLibraryPath;
        const actor: MethodActor =
          caller.actor.kind === "agent"
            ? { kind: "agent", id: caller.actor.agentId }
            : { kind: "member", id: caller.actor.memberId };
        let captured: Awaited<ReturnType<typeof captureMethodGeneration>>;
        try {
          captured = await captureMethodGeneration(
            context.ctx.storage,
            actor,
            computerId,
            requestId,
            JSON.stringify(
              generateVideoInputSchema.parse({ ...input, requestId }),
            ),
            () => {
              const composed = composeGeneration(
                context.ctx.storage.sql,
                computerId,
                { style, characters: characterNames },
                videoInput.settings,
              );
              validateMediaVideoSelection(composed.settings);
              return {
                command: mediaVideoBindingInputSchema.parse({
                  kind: "video",
                  ...generateVideoCommandSchema.parse({
                    ...videoInput,
                    settings: composed.settings,
                    requestId,
                  }),
                  libraryPath: joinFolder(library, folder),
                }),
                characters: composed.characters,
              };
            },
            undefined,
            {
              read: (request) =>
                bindingCall(() => context.env.COMPUTER.read(request)),
              personMaySetFlag:
                caller.actor.kind === "member" &&
                caller.memberWindow === true &&
                caller.workflow === undefined &&
                caller.backgroundOrigin === undefined,
            },
          );
        } catch (cause) {
          if (!(cause instanceof MediaSettingsError)) throw cause;
          return refuseArgument(cause.message);
        }
        if ("error" in captured) return refusal("conflict");
        const made = await makeClip(context, {
          actor,
          computerId,
          library,
          command: mediaVideoBindingInputSchema.parse(captured.command),
          characters: captured.characters,
          style,
          typed: typedOf(videoInput.settings, characterNames),
        });
        if (made.kind === "refused")
          return refuseGeneration(made.refusal, {
            requestId,
            given: input.requestId,
            actor,
          });
        if (made.kind === "pending") return pending(made.retryAfterMs);
        return made.kind === "conflict" ? refusal("conflict") : made.clip;
      },
    }),
    checkTake: defineAppMethod({
      description:
        "Say what this take will make and cost, before anyone is asked.",
      effect: "read",
      hidden: true,
      requires: ["media.generation"],
      input: takeRequestSchema,
      output: appPrecheckResultSchema,
      handler: async (input, context, caller) => {
        const library = libraryOf(context, caller);
        if ("error" in library) return { ok: false, reason: library.message };
        try {
          return await describeTake(context, library, input);
        } catch (cause) {
          if (
            !(cause instanceof AppMethodRefusal) &&
            !(cause instanceof MediaSettingsError)
          )
            throw cause;
          return { ok: false, reason: cause.message.slice(0, 300) };
        }
      },
    }),
    makeTake: defineAppMethod({
      precheck: "checkTake",
      description:
        "Make one paid take of a shot: a video from its saved prompt, frames and settings. Pass the revision you read. Agents omit requestId. Pending means call again with the same input. A refused take is not charged when the message says so; a listed take is on the shot.",
      effect: "write",
      label: "Make a take",
      requires: ["media.generation", "computer.readFile", "computer.writeFile"],
      pending: true,
      input: takeRequestSchema,
      output: z.union([
        generatedVideoSchema.extend({
          printId: mediaRequestIdSchema,
          takeId: mediaRequestIdSchema,
        }),
        methodRefusalSchema,
      ]),
      present: {
        rows: resultRows,
        verb: "made",
        row: ({ output }) => clipRow(output),
      },
      handler: async (input, context, caller) => {
        if (caller.actor.kind === "team-key") return refusal("not_granted");
        const library = libraryOf(context, caller);
        if ("error" in library) return library;
        const requestId =
          input.requestId ??
          (caller.idempotencyKey === undefined
            ? undefined
            : await requestIdForCaller("makeTake", caller.idempotencyKey));
        if (requestId === undefined) return missingGenerationIdentity();
        const actor: MethodActor =
          caller.actor.kind === "agent"
            ? { kind: "agent", id: caller.actor.agentId }
            : { kind: "member", id: caller.actor.memberId };
        const { computerId } = library;
        const { sql } = context.ctx.storage;
        const already = madeTake(sql, computerId, input.shotId, requestId);
        if (already !== null) return already;
        const call = { takeOf: input.shotId };
        let captured: Awaited<ReturnType<typeof captureMethodGeneration>>;
        try {
          captured = await captureMethodGeneration(
            context.ctx.storage,
            actor,
            computerId,
            requestId,
            JSON.stringify(call),
            () => {
              const shot = shotToMake(
                sql,
                library,
                input.shotId,
                input.revision,
              );
              const video = takeVideo(shot);
              readPrompt(input.prompt, video.settings.prompt);
              const composed = composeGeneration(
                sql,
                computerId,
                { style: video.style, characters: video.characters },
                video.settings,
              );
              validateMediaVideoSelection(composed.settings);
              const command = mediaVideoBindingInputSchema.safeParse({
                kind: "video",
                requestId,
                settings: composed.settings,
                libraryPath: shot.folder,
              });
              if (!command.success) throw unusableShot();
              return {
                command: command.data,
                characters: composed.characters,
                // A repeat reads these back: the shot may have changed since.
                keep: JSON.stringify({
                  ...call,
                  prompt: video.settings.prompt,
                  style: video.style,
                  typed: typedOf(video.settings, video.characters),
                }),
              };
            },
            {
              same: (kept) => {
                const before = keptTakeSchema.safeParse(JSON.parse(kept));
                return (
                  before.success &&
                  before.data.takeOf === call.takeOf &&
                  (input.prompt ?? before.data.prompt) === before.data.prompt
                );
              },
              captured: () => {
                addTake(sql, input.shotId, requestId);
              },
            },
            {
              read: (request) =>
                bindingCall(() => context.env.COMPUTER.read(request)),
              // A saved shot does not attribute who set this checkbox.
              personMaySetFlag: false,
            },
          );
        } catch (cause) {
          if (!(cause instanceof MediaSettingsError)) throw cause;
          return refuseArgument(cause.message);
        }
        if ("error" in captured) return refusal("conflict");
        const kept = keptTakeSchema.parse(JSON.parse(captured.callerJson));
        restartTake(sql, requestId);
        const made = await makeClip(context, {
          actor,
          computerId,
          library: library.selected,
          command: mediaVideoBindingInputSchema.parse(captured.command),
          characters: captured.characters,
          style: kept.style,
          typed: kept.typed,
        });
        if (made.kind === "refused") {
          const refused = made.refusal;
          // A wait is no verdict: the same call may still deliver.
          if (!("retryAfterMs" in refused))
            failTake(
              sql,
              requestId,
              refused.error,
              methodRefusalDetail(presentRefusal(refused)),
            );
          return refuseGeneration(refused, {
            requestId,
            given: input.requestId,
            actor,
          });
        }
        if (made.kind === "pending") return pending(made.retryAfterMs);
        return made.kind === "conflict"
          ? refusal("conflict")
          : { ...made.clip, takeId: requestId };
      },
    }),
    checkDialogue: defineAppMethod({
      description: "Price this dialogue, before anyone is asked.",
      effect: "read",
      hidden: true,
      requires: ["media.generation"],
      input: speakDialogueInputSchema,
      output: appPrecheckResultSchema,
      handler: (input, context, caller) =>
        priced({ ok: true }, input, context, caller.computerId),
    }),
    speakDialogue: defineAppMethod({
      description:
        "Speak up to 40 lines using each saved character's assigned AI voice. Only text is spoken. Samples and lines use Team credit. Retries reuse captured voices and paid child operations. Returns actual line timings and duration; gapMs defaults to 250. Agents and Workflows omit requestId: the host keys the call. If a refusal names one, pass exactly that.",
      effect: "write",
      precheck: "checkDialogue",
      label: "Speak dialogue",
      pending: true,
      requires: ["media.generation", "computer.readFile", "computer.writeFile"],
      input: speakDialogueInputSchema,
      output: z.union([
        generatedAudioSchema.extend({
          printId: mediaRequestIdSchema,
          durationSeconds: z.number().positive(),
          lines: z
            .array(
              z.strictObject({
                character: z.string(),
                text: z.string(),
                voiceLabel: z.string(),
                startMs: z.number().nonnegative(),
                endMs: z.number().positive(),
              }),
            )
            .min(1)
            .max(40),
        }),
        methodRefusalSchema,
      ]),
      handler: async (input, context, caller) => {
        if (caller.actor.kind === "team-key") return refusal("not_granted");
        if (caller.computerId === null)
          throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
        const computerId = caller.computerId;
        const requestId =
          input.requestId ??
          (caller.idempotencyKey === undefined
            ? undefined
            : await requestIdForCaller("speakDialogue", caller.idempotencyKey));
        if (requestId === undefined) return missingGenerationIdentity();
        const actor: MethodActor =
          caller.actor.kind === "agent"
            ? { kind: "agent", id: caller.actor.agentId }
            : { kind: "member", id: caller.actor.memberId };
        const childIds = await Promise.all(
          input.lines.map((_, index) =>
            requestIdForCaller(
              "speakDialogue",
              JSON.stringify([requestId, index]),
            ),
          ),
        );
        let captured: Awaited<ReturnType<typeof captureMethodGeneration>>;
        try {
          captured = await captureMethodGeneration(
            context.ctx.storage,
            actor,
            computerId,
            requestId,
            JSON.stringify({ ...input, requestId }),
            () => {
              const lines = voicedLines(
                context.ctx.storage.sql,
                input.lines,
              ).map((line, index) => ({
                ...line,
                requestId: childIds[index],
              }));
              return {
                command: dialogueCommandSchema.parse({
                  kind: "dialogue",
                  requestId,
                  libraryPath: joinFolder(
                    selectedLibrary(context, computerId) ??
                      defaultMediaLibraryPath,
                    input.folder,
                  ),
                  gapMs: input.gapMs,
                  lines,
                  settings: {
                    model: input.model,
                    prompt: lines.map((line) => line.text).join("\n"),
                  },
                }),
                characters: [...new Set(lines.map((line) => line.character))],
              };
            },
          );
        } catch (cause) {
          if (!(cause instanceof MediaSettingsError)) throw cause;
          return refuseArgument(cause.message);
        }
        if ("error" in captured) return refusal("conflict");
        const command = dialogueCommandSchema.parse(captured.command);
        let costMilliunits = 0;
        for (const line of command.lines) {
          const child = mediaAudioBindingInputSchema.parse({
            kind: "audio",
            requestId: line.requestId,
            libraryPath: command.libraryPath,
            settings: {
              model: command.settings.model,
              prompt: line.text,
              voice: line.voice,
            },
          });
          const remembered = rememberMethodGeneration(
            context.ctx.storage,
            actor,
            computerId,
            child,
          );
          if ("error" in remembered) return refusal("conflict");
          const reply = await bindingCall(() =>
            context.env.MEDIA.generate(child),
          );
          const refused = methodRefusalSchema.safeParse(reply);
          if (refused.success)
            return refuseGeneration(refused.data, {
              requestId,
              given: input.requestId,
              actor,
              paid: costMilliunits > 0,
            });
          const working = pendingSchema.safeParse(reply);
          if (working.success) return pending(working.data.retryAfterMs);
          const result = generatedAudioSchema.parse(reply);
          const completed = completeMethodGeneration(
            context.ctx.storage,
            actor,
            computerId,
            child,
            result,
            { prompt: line.text, references: 0 },
          );
          if ("error" in completed) return refusal("conflict");
          recordPrintCharacters(context.ctx.storage.sql, child.requestId, [
            line.character,
          ]);
          costMilliunits += result.costMilliunits;
        }
        const reply = await bindingCall(() =>
          context.env.MEDIA.assemble({
            requestId,
            libraryPath: command.libraryPath,
            assembly: {
              kind: "dialogue",
              sources: command.lines.map((line) => line.requestId),
              gapMs: command.gapMs,
            },
          }),
        );
        const refused = methodRefusalSchema.safeParse(reply);
        if (refused.success)
          return refuseGeneration(refused.data, {
            requestId,
            given: input.requestId,
            actor,
            paid: costMilliunits > 0,
          });
        const working = pendingSchema.safeParse(reply);
        if (working.success) return pending(working.data.retryAfterMs);
        const assembled = appMediaAssemblyResultSchema.parse(reply);
        if (
          assembled.assembly.kind !== "dialogue" ||
          assembled.assembly.timings.length !== command.lines.length
        )
          return refuseGeneration(refusal("unavailable"), {
            requestId,
            given: input.requestId,
            actor,
            paid: costMilliunits > 0,
          });
        const result = generatedAudioSchema.parse({
          ...assembled,
          model: command.settings.model,
          costMilliunits,
        });
        const completed = completeMethodGeneration(
          context.ctx.storage,
          actor,
          computerId,
          command,
          result,
          { prompt: command.settings.prompt, references: 0 },
        );
        if ("error" in completed) return refusal("conflict");
        recordPrintCharacters(
          context.ctx.storage.sql,
          requestId,
          captured.characters,
        );
        return {
          ...result,
          printId: requestId,
          durationSeconds: assembled.assembly.durationSeconds,
          lines: command.lines.map((line, index) => {
            const timing = assembled.assembly.timings[index];
            if (!timing) throw new Error("Missing retained dialogue timing");
            return {
              character: line.character,
              text: line.text,
              voiceLabel: line.voiceLabel,
              startMs: timing.startMs,
              endMs: timing.endMs,
            };
          }),
        };
      },
    }),
    combineAudio: defineAppMethod({
      description:
        "Lay an existing speech or dialogue print under a generated MP4. Preserve every speech packet and video frame; refuse a shorter clip instead of truncating speech. Uses retained print identities and current Computer read/write authority, with no new provider charge.",
      effect: "write",
      label: "Voice a clip",
      pending: true,
      requires: ["media.generation", "computer.readFile", "computer.writeFile"],
      input: combineAudioInputSchema,
      output: z.union([
        generatedVideoSchema.extend({
          printId: mediaRequestIdSchema,
          durationSeconds: z.number().positive(),
        }),
        methodRefusalSchema,
      ]),
      handler: async (input, context, caller) => {
        if (caller.actor.kind === "team-key") return refusal("not_granted");
        if (caller.computerId === null)
          throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
        const computerId = caller.computerId;
        const requestId =
          input.requestId ??
          (caller.idempotencyKey === undefined
            ? undefined
            : await requestIdForCaller("combineAudio", caller.idempotencyKey));
        if (requestId === undefined) return missingGenerationIdentity();
        const actor: MethodActor =
          caller.actor.kind === "agent"
            ? { kind: "agent", id: caller.actor.agentId }
            : { kind: "member", id: caller.actor.memberId };
        let captured: Awaited<ReturnType<typeof captureMethodGeneration>>;
        try {
          captured = await captureMethodGeneration(
            context.ctx.storage,
            actor,
            computerId,
            requestId,
            JSON.stringify({ ...input, requestId }),
            () => {
              const library =
                selectedLibrary(context, computerId) ?? defaultMediaLibraryPath;
              const video = indexedOutput(
                context.ctx.storage.sql,
                computerId,
                input.videoPrintId,
                library,
              );
              const audio = indexedOutput(
                context.ctx.storage.sql,
                computerId,
                input.audioPrintId,
                library,
              );
              if (
                video?.print.kind !== "video" ||
                video.print.width === null ||
                video.print.height === null ||
                audio?.print.kind !== "audio"
              )
                throw new MediaSettingsError(
                  "invalid_settings",
                  "Choose a saved video and speech print from this library.",
                );
              return {
                command: videoVoiceCommandSchema.parse({
                  kind: "video-voice",
                  requestId,
                  libraryPath: joinFolder(library, input.folder),
                  video: input.videoPrintId,
                  audio: input.audioPrintId,
                  settings: {
                    model: video.print.model,
                    prompt: video.print.prompt,
                    width: video.print.width,
                    height: video.print.height,
                  },
                }),
                characters: printCharacters(
                  context.ctx.storage.sql,
                  input.audioPrintId,
                ),
              };
            },
          );
        } catch (cause) {
          if (!(cause instanceof MediaSettingsError)) throw cause;
          return refuseArgument(cause.message);
        }
        if ("error" in captured) return refusal("conflict");
        const command = videoVoiceCommandSchema.parse(captured.command);
        const reply = await bindingCall(() =>
          context.env.MEDIA.assemble({
            requestId,
            libraryPath: command.libraryPath,
            assembly: {
              kind: "video-voice",
              video: command.video,
              audio: command.audio,
            },
          }),
        );
        const refused = methodRefusalSchema.safeParse(reply);
        if (refused.success) return presentRefusal(refused.data);
        const working = pendingSchema.safeParse(reply);
        if (working.success) return pending(working.data.retryAfterMs);
        const assembled = appMediaAssemblyResultSchema.parse(reply);
        if (assembled.assembly.kind !== "video-voice")
          return refusal("unavailable");
        const result = generatedVideoSchema.parse({
          ...assembled,
          model: assembled.assembly.video.model,
          width: assembled.assembly.video.width,
          height: assembled.assembly.video.height,
        });
        const completed = completeMethodGeneration(
          context.ctx.storage,
          actor,
          computerId,
          command,
          result,
          { prompt: command.settings.prompt, references: 0 },
        );
        if ("error" in completed) return refusal("conflict");
        recordPrintCharacters(
          context.ctx.storage.sql,
          requestId,
          captured.characters,
        );
        return {
          ...result,
          printId: requestId,
          durationSeconds: assembled.assembly.durationSeconds,
        };
      },
    }),
    checkSound: describesMaking(generateSoundInputSchema, (input, context) =>
      describeMaking(
        context,
        "Makes one sound, such as speech or music, and saves it to your library.",
        input.settings,
        {
          label: "Length",
          value:
            input.settings.durationSeconds === undefined
              ? undefined
              : `${String(input.settings.durationSeconds)} seconds`,
        },
      ),
    ),
    generateSound: defineAppMethod({
      precheck: "checkSound",
      description:
        "Generate one MP3 in this App's library: speech or music, with an audio model from listModels (kind audio). A speech model reads the prompt aloud in settings.voice (default: the model's defaultVoiceId); a music model composes the prompt as a track of settings.durationSeconds (its audio.seconds bounds). Speech accepts saved characters or @mentions: exactly one assigned character locks its voice and mentions are removed from the spoken text. Use speakDialogue for multiple voices. Music takes no characters; audio takes no references or styles. The host chooses the Computer path. Agents and Workflows omit requestId: the host keys the call. If a refusal names one, pass exactly that. Pending means retry the same inputs, and the id if you passed one, after retryAfterMs. Existing billing and attachment budgets apply.",
      effect: "write",
      label: "Generate a sound",
      requires: ["media.generation", "computer.writeFile"],
      pending: true,
      input: generateSoundInputSchema,
      output: z.union([
        generatedAudioSchema.extend({ printId: id }),
        methodRefusalSchema,
      ]),
      present: {
        rows: resultRows,
        verb: "made",
        row: ({ output }) =>
          "error" in output
            ? {
                id: "refused",
                title: "Prints could not make this sound",
                detail: methodRefusalDetail(output),
                tone: "error",
              }
            : {
                id: output.printId,
                title: "Prints made this sound",
                detail: output.model,
                open: { params: [{ key: "print", value: output.printId }] },
              },
      },
      handler: async (input, context, caller) => {
        if (caller.actor.kind === "team-key") return refusal("not_granted");
        if (caller.computerId === null)
          throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
        const computerId = caller.computerId;
        const requestId =
          input.requestId ??
          (caller.idempotencyKey === undefined
            ? undefined
            : await requestIdForCaller("generateSound", caller.idempotencyKey));
        if (requestId === undefined) return missingGenerationIdentity();
        const actor: MethodActor =
          caller.actor.kind === "agent"
            ? { kind: "agent", id: caller.actor.agentId }
            : { kind: "member", id: caller.actor.memberId };
        let captured: Awaited<ReturnType<typeof captureMethodGeneration>>;
        try {
          captured = await captureMethodGeneration(
            context.ctx.storage,
            actor,
            caller.computerId,
            requestId,
            JSON.stringify(
              generateSoundInputSchema.parse({ ...input, requestId }),
            ),
            () => {
              const { soundInput, settings, characters } = composeSound(
                context.ctx.storage.sql,
                input,
              );
              const command = mediaAudioBindingInputSchema.parse({
                kind: "audio",
                ...generateSoundCommandSchema.parse({
                  ...soundInput,
                  settings,
                  requestId,
                }),
                libraryPath:
                  selectedLibrary(context, computerId) ??
                  defaultMediaLibraryPath,
              });

              validateMediaGenerationSelection(command.settings);
              return { command, characters };
            },
          );
        } catch (cause) {
          if (!(cause instanceof MediaSettingsError)) throw cause;
          return methodRefusalSchema.parse({
            error: "INVALID_ARGUMENT",
            message: cause.message,
            stage: "settings",
            retryable: false,
          });
        }
        if ("error" in captured) return refusal("conflict");
        const command = mediaAudioBindingInputSchema.parse(captured.command);
        const reply = await bindingCall(() =>
          context.env.MEDIA.generate(command),
        );
        const refused = methodRefusalSchema.safeParse(reply);
        if (refused.success)
          return refuseGeneration(refused.data, {
            requestId,
            given: input.requestId,
            actor,
          });
        const working = pendingSchema.safeParse(reply);
        if (working.success) return pending(working.data.retryAfterMs);
        const result = generatedAudioSchema.parse(reply);
        const completed = completeMethodGeneration(
          context.ctx.storage,
          actor,
          caller.computerId,
          command,
          result,
          typedOf(input.settings, input.characters),
        );
        if ("error" in completed) return refusal("conflict");
        recordPrintCharacters(
          context.ctx.storage.sql,
          command.requestId,
          captured.characters,
        );
        context.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO media_library_folders(computer_id,path) VALUES (?,?)",
          caller.computerId,
          command.libraryPath,
        );
        return {
          ...generatedAudioSchema.parse(completed.result),
          printId: command.requestId,
        };
      },
    }),
    checkImage: describesMaking(generateImageInputSchema, (input, context) =>
      describeMaking(
        context,
        "Makes one picture and saves it to your library.",
        input.settings,
        {
          label: "Size",
          value: `${String(input.settings.width)} × ${String(input.settings.height)} pixels`,
        },
      ),
    ),
    generateImage: defineAppMethod({
      precheck: "checkImage",
      description:
        "One image. Call listModels, listCharacters and listStyles first; prefer default. Input {characters,style,settings:{model,prompt,width,height,steps?,references?}}. steps: omit for fixed models; obey input.maxSteps. References {computerId?,path}: ANY attached Computer with its own read grant; omit computerId for selected. @imageN = Nth ref. characters/style compose the prompt. priceEstimate is an estimate for stated settings, not the charge. Omit requestId; if a refusal names one, pass exactly that, one per image. For up to 8 panels, await one call per panel in ONE execute, same characters/style. On attachment_budget_exceeded wait retryAfterMs, reuse any id you passed. Never retry retryable:false (AI Gateway credits). Return results in panel order, printId, receipt, summed costMilliunits; if env.computers exists, files.read destination.path first. Never fetch image bytes.",
      effect: "write",
      label: "Generate an image",
      requires: ["media.generation", "computer.writeFile"],
      input: generateImageInputSchema,
      output: z.union([
        generatedImageSchema.extend({
          printId: id,
          receipt: z
            .string()
            .min(1)
            .max(4608)
            .describe(
              "Receipt for the saved image, including Media's admitted charge.",
            ),
        }),
        methodRefusalSchema,
      ]),
      present: {
        rows: resultRows,
        verb: "made",
        row: ({ output }) =>
          "error" in output
            ? {
                id: "refused",
                title: "Prints could not make this panel",
                detail: methodRefusalDetail(output),
                tone: "error",
              }
            : {
                id: output.printId,
                title: "Prints made this panel",
                detail: `${output.model} · ${String(output.width)}×${String(output.height)}`,
                media: { path: output.destination.path, format: "fungi:image" },
                open: { params: [{ key: "print", value: output.printId }] },
              },
      },
      handler: async (input, context, caller) => {
        if (caller.actor.kind === "team-key") return refusal("not_granted");
        if (caller.computerId === null)
          throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
        const requestId =
          input.requestId ??
          (caller.idempotencyKey === undefined
            ? undefined
            : await requestIdForCaller("generateImage", caller.idempotencyKey));
        if (requestId === undefined) return missingGenerationIdentity();
        const {
          folder,
          style,
          characters: characterNames,
          ...imageInput
        } = input;
        const computerId = caller.computerId;
        const library =
          selectedLibrary(context, computerId) ?? defaultMediaLibraryPath;
        const actor: MethodActor =
          caller.actor.kind === "agent"
            ? { kind: "agent", id: caller.actor.agentId }
            : { kind: "member", id: caller.actor.memberId };
        let captured: Awaited<ReturnType<typeof captureMethodGeneration>>;
        try {
          captured = await captureMethodGeneration(
            context.ctx.storage,
            actor,
            computerId,
            requestId,
            JSON.stringify(
              generateImageInputSchema.parse({ ...input, requestId }),
            ),
            () => {
              const composed = composeGeneration(
                context.ctx.storage.sql,
                computerId,
                { style, characters: characterNames },
                imageInput.settings,
              );
              const command = mediaImageBindingInputSchema.parse({
                kind: "image",
                ...generateImageCommandSchema.parse({
                  ...imageInput,
                  settings: composed.settings,
                  requestId,
                }),
                libraryPath: joinFolder(library, folder),
              });
              validateMediaGenerationSelection(command.settings);
              return { command, characters: composed.characters };
            },
          );
        } catch (cause) {
          if (!(cause instanceof MediaSettingsError)) throw cause;
          return refuseArgument(cause.message);
        }
        if ("error" in captured) return refusal("conflict");
        const command = mediaImageBindingInputSchema.parse(captured.command);
        // Always re-enter Media admission on replay; it owns provider/Billing idempotency.
        const reply = await bindingCall(() =>
          context.env.MEDIA.generate(command),
        );
        const refused = methodRefusalSchema.safeParse(reply);
        if (refused.success)
          return refuseGeneration(refused.data, {
            requestId,
            given: input.requestId,
            actor,
          });
        const result = generatedImageSchema.parse(reply);
        const completed = completeMethodGeneration(
          context.ctx.storage,
          actor,
          caller.computerId,
          command,
          result,
          typedOf(imageInput.settings, characterNames),
        );
        if ("error" in completed) return refusal("conflict");
        if (style !== undefined)
          recordPrintStyle(context.ctx.storage.sql, command.requestId, style);
        recordPrintCharacters(
          context.ctx.storage.sql,
          command.requestId,
          captured.characters,
        );
        context.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO media_library_folders(computer_id,path) VALUES (?,?)",
          caller.computerId,
          library,
        );
        return {
          ...generatedImageSchema.parse(completed.result),
          printId: command.requestId,
          receipt: imageReceipt(generatedImageSchema.parse(completed.result)),
        };
      },
    }),
  },
});
