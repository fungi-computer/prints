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
import {
  episodeClaiming,
  followEpisodeMoves,
  renamesUnmadeEpisode,
} from "./episodes.js";
import type { MovedPath } from "./moved-paths.js";
import {
  libraryOf,
  missingLibrary,
  selectedLibrary,
} from "./library-selection.js";
import { memberBackendMethods } from "./member-methods.js";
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
  CHARACTER_DESCRIPTION_LIMIT,
  MAX_CHARACTERS,
  MAX_CHARACTER_REFERENCES,
  CHARACTER_NAME_LIMIT,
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
const byteRead = z.strictObject({
  path,
  byteOffset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  content: z.string().max(174764),
  encoding: z.literal("base64"),
  truncated: z.boolean(),
});

/** One logical host call maps to one canonical Media identity inside this Installation. */
async function requestIdForCaller(
  method:
    | "generateImage"
    | "generateVideo"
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

/** The card words for one thing Prints is about to make. */
async function describeMaking(
  context: PrintsMethodContext,
  summary: string,
  settings: Readonly<{ model: string; prompt: string }>,
  extra?: Readonly<{ label: string; value: string | undefined }>,
): Promise<AppPrecheckResult> {
  const { model, price } = await modelFacts(context, settings.model);
  return appApproval(summary, [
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
    ) => {
      const [answer, costed] = await Promise.all([
        words(input, context),
        priced({ ok: true }, input, context, caller.computerId),
      ]);
      return answer.ok && costed.ok && costed.priceMilliunits !== undefined
        ? { ...answer, priceMilliunits: costed.priceMilliunits }
        : answer;
    },
  });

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
        "List image, video and audio models available through this App's admitted Media access. A model with transform metadata edits one source image (remove background, upscale) and is not a generator; do not use it with generateImage.",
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
    listCharacters: defineAppMethod({
      description:
        "List the saved Prints characters, by name. Each has a description and reference images (paths on the Computer; the count summed over the characters you pass is what the model's maxReferences must cover). Pass names as generateImage characters, or write @name in the prompt; the description joins the prompt and the references join settings.references. An assigned voice includes its saved voice reference and label. Names are case-insensitive. If the user names a character that is not listed, ask before generating.",
      effect: "read",
      requires: [],
      input: empty,
      output: z.strictObject({
        characters: z
          .array(
            z.strictObject({
              name: z.string().min(1).max(CHARACTER_NAME_LIMIT),
              description: z.string().max(CHARACTER_DESCRIPTION_LIMIT),
              references: z
                .array(z.strictObject({ path }))
                .max(MAX_CHARACTER_REFERENCES),
              voice: z.string().min(1).max(64).optional(),
              voiceLabel: z.string().min(1).max(32).optional(),
            }),
          )
          .max(MAX_CHARACTERS),
      }),
      handler: (_input, context) => ({
        characters: listPromptCharacters(context.ctx.storage.sql).map(
          (character) => {
            const base = {
              name: character.name,
              description: character.description,
              references: character.references.map(({ path }) => ({ path })),
            };
            return !("voice" in character)
              ? base
              : {
                  ...base,
                  voice: character.voice,
                  voiceLabel: character.voiceLabel,
                };
          },
        ),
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
        "Generate one short MP4 in this App's library with a video model from listModels. Resolution, aspect, duration, audio and path-only frame references follow that model's catalog. @imageN in the prompt names the Nth reference sent; frames read as first or last frame. The host chooses the Computer path. Agents and Workflows omit requestId: the host keys the call. If a refusal names one, pass exactly that. Pending means retry the same inputs, and the id if you passed one, after retryAfterMs. Existing billing and attachment budgets apply; the Workflow owns human review.",
      effect: "write",
      label: "Generate a video",
      requires: ["media.generation", "computer.writeFile"],
      pending: true,
      input: generateVideoInputSchema,
      output: z.union([
        generatedVideoSchema.extend({ printId: mediaRequestIdSchema }),
        methodRefusalSchema,
      ]),
      present: {
        rows: resultRows,
        verb: "made",
        row: ({ output }) =>
          "error" in output
            ? {
                id: "refused",
                title: "Prints could not make this clip",
                detail: methodRefusalDetail(output),
                tone: "error",
              }
            : {
                id: output.printId,
                title: "Prints made this clip",
                detail: `${output.model} · ${String(output.width)}×${String(output.height)}`,
                media: { path: output.destination.path, format: "fungi:video" },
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
        let captured: ReturnType<typeof captureMethodGeneration>;
        try {
          captured = captureMethodGeneration(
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
          );
        } catch (cause) {
          if (!(cause instanceof MediaSettingsError)) throw cause;
          return refuseArgument(cause.message);
        }
        if ("error" in captured) return refusal("conflict");
        const command = mediaVideoBindingInputSchema.parse(captured.command);
        // Media rechecks admission and owns the existing provider/Billing retry identity.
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
        const result = generatedVideoSchema.parse(reply);
        const completed = completeMethodGeneration(
          context.ctx.storage,
          actor,
          caller.computerId,
          command,
          result,
          typedOf(videoInput.settings, characterNames),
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
          ...generatedVideoSchema.parse(completed.result),
          printId: command.requestId,
        };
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
        let captured: ReturnType<typeof captureMethodGeneration>;
        try {
          captured = captureMethodGeneration(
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
        let captured: ReturnType<typeof captureMethodGeneration>;
        try {
          captured = captureMethodGeneration(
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
        let captured: ReturnType<typeof captureMethodGeneration>;
        try {
          captured = captureMethodGeneration(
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
        let captured: ReturnType<typeof captureMethodGeneration>;
        try {
          captured = captureMethodGeneration(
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
