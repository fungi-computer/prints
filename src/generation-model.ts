import {
  describeCreditRefusal,
  isCreditCause,
  type CreditNoticeFacts,
  type CreditRefusalDescription,
  type CreditRefusalSubject,
} from "@fungi.computer/agar/failure";
import { modelName } from "./model-name.js";
import { AUDIO_TILE_SIZE } from "./audio-media.js";
import {
  appErrorCodes,
  describeAppError,
  type ErrorDescription,
  type MediaServiceFailure,
} from "@fungi.computer/agar/errors";
import { videoInputRefusalMessage } from "@fungi.computer/darkroom/media-binding";
import type { GenerationFailure } from "./media-recovery-contract.js";
import { MediaGenerationError } from "@fungi.computer/agar/media";
import type {
  MediaGenerationInput,
  MediaGenerationResult,
  MediaGenerationSession,
} from "@fungi.computer/agar";
import { Option, Result, Schema, SchemaIssue } from "effect";
import { words } from "@fungi.computer/cairn";

export type MediaModel = MediaGenerationSession["models"][number];
import type { MediaReference } from "./reference-mentions.js";

/** An omitted selector means the selected Computer, not a global path. */
export function isReferenceOnComputer(
  reference: MediaReference,
  computerId: string,
): boolean {
  return (
    reference.computerId === undefined || reference.computerId === computerId
  );
}

export const DEFAULT_MODEL_ID = "@cf/black-forest-labs/flux-2-klein-4b";
export const GENERATION_UNAVAILABLE_REASON =
  "Image creation is unavailable for this Computer right now.";

export const SIZE_PRESETS = {
  landscape: { height: 768, width: 1024 },
  portrait: { height: 1024, width: 768 },
  square: { height: 1024, width: 1024 },
} as const;
export const SIZE_MODES = ["landscape", "portrait", "square"] as const;

export type SizeMode = keyof typeof SIZE_PRESETS | "custom";

export type GenerationDraft = {
  destination?: string;
  height: number;
  model: string;
  prompt: string;
  references: readonly MediaReference[];
  steps?: number;
  /** Name of the saved style block that leads the prompt; absent for none. */
  style?: string;
  /** Video and music models only: length in seconds. */
  durationSeconds?: number;
  /** Speech models only: the catalog voice that reads the prompt. */
  voice?: string;
  /** Video models only: audio on or off; absent leaves the provider's default. */
  generateAudio?: boolean;
  /** Seedance only; omission lets recorded reference provenance choose the default. */
  useVirtualAvatar?: boolean;
  width: number;
};

export type GenerationRecord = Readonly<{
  input: MediaGenerationInput;
  result: MediaGenerationResult;
}>;

type GenerationSettingsDraft = {
  -readonly [
    Key in keyof MediaGenerationInput["settings"]
  ]: MediaGenerationInput["settings"][Key];
};

export type GenerationState =
  | Readonly<{ kind: "unavailable"; reason: string }>
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready" }>
  | Readonly<{ draft: GenerationDraft; kind: "pending" }>
  | Readonly<{
      kind: "error";
      /** The failed attempt's model kind; null before a model is known. */
      mediaKind: MediaModel["kind"] | null;
      message: string;
      action?: ErrorDescription["action"];
      /** False when the same request cannot succeed again; absent for local validation. */
      retryable?: boolean;
    }>;

function needsGatewayCredits(cause: unknown): cause is MediaGenerationError {
  return (
    cause instanceof MediaGenerationError &&
    cause.stage === "provider" &&
    cause.provider !== undefined &&
    "reason" in cause.provider &&
    cause.provider.reason === "credits_exhausted"
  );
}

/** What a failure sentence may name: the model and the run's request id. */
export type GenerationFailureContext = Readonly<{
  /** The model's display name, such as "Flux 2 Klein 4b". */
  model?: string | undefined;
  /** The selected catalogue kind, not inferred from supplier or display text. */
  mediaKind?: MediaModel["kind"] | undefined;
  /** The run's request id; its tail is the ref support looks up in Hub logs. */
  requestId?: string | undefined;
}>;

/** A short ref for a cause nobody reported; the Hub logs the full request id. */
function refOf(context: GenerationFailureContext): string {
  return context.requestId === undefined
    ? ""
    : ` Ref ${context.requestId.slice(-8)}.`;
}

type ProviderCause = Readonly<{
  /** Plain words after "<model> stopped: ". */
  cause: string;
  /** The failed tile's own line: the cause in a few words. */
  tile: string;
  /** What to do about it; empty when the Retry button says it all. */
  next: string;
  title?: string;
  retryable: boolean;
  /** True when the cause is unknown or internal, so the sentence carries a ref. */
  unexplained?: boolean;
}>;

/**
 * Fungi's own media service failing, in plain words, with what a retry can
 * change. The tile names the service and says whether retrying helps (32
 * characters at most), so a person never has to open Activity to know.
 */
const mediaServiceCause = {
  invalid_request: {
    cause: "the media service rejected the request",
    tile: "Media service rejected it",
    next: "Change the settings, then retry.",
    retryable: false,
  },
  unauthorized: {
    cause: "the media service refused Fungi’s credentials",
    tile: "Media service refused Fungi",
    next: "Tell support.",
    retryable: false,
  },
  unavailable: {
    cause: "the media service is unavailable",
    tile: "Media service down, retry soon",
    next: "Give it a minute first.",
    retryable: true,
  },
  rate_limited: {
    cause: "the media service is busy",
    tile: "Media service busy, retry soon",
    next: "Give it a minute first.",
    retryable: true,
  },
  too_large: {
    cause: "the request was too large for the media service",
    tile: "Too large for media service",
    next: "Use a smaller reference image, then retry.",
    retryable: false,
  },
  unreachable: {
    cause: "Fungi couldn’t reach the media service",
    tile: "Media service unreachable, retry",
    next: "Give it a minute first.",
    retryable: true,
  },
  invalid_response: {
    cause: "the media service sent an answer Fungi couldn’t read",
    tile: "Media service gave a bad reply",
    next: "",
    retryable: true,
  },
  interrupted: {
    cause: "the media service was interrupted partway",
    tile: "Media service interrupted",
    next: "",
    retryable: true,
  },
  not_saved: {
    cause: "the video was made but the media service couldn’t store it",
    tile: "Media service couldn’t store it",
    next: "",
    // Another run is another paid generation, so the button is not offered.
    retryable: false,
  },
} as const satisfies Record<
  MediaServiceFailure,
  Readonly<{
    cause: string;
    tile: string;
    next: string;
    retryable: boolean;
  }>
>;

/** Failures that carry no reason of their own, so support needs the ref. */
const unexplainedMediaService: ReadonlySet<MediaServiceFailure> = new Set([
  "unauthorized",
  "invalid_response",
]);

/** The provider's own failure, named in plain words; never a bare "it failed". */
function providerCause(
  provider: MediaGenerationError["provider"],
): ProviderCause {
  if (provider === undefined)
    return {
      cause: "the media service didn’t say why",
      tile: "Stopped, no reason given",
      next: "",
      retryable: true,
      unexplained: true,
    };
  if (provider.category === "media_service")
    return {
      ...mediaServiceCause[provider.failure],
      unexplained: unexplainedMediaService.has(provider.failure),
    };
  if (provider.category === "result_download")
    return {
      cause: `the finished file couldn’t be downloaded (HTTP ${String(provider.status)})`,
      tile: "Download failed",
      next: "",
      retryable: true,
    };
  switch (provider.reason) {
    case "content_refused":
      return {
        title: "Generation refused",
        tile: "Prompt refused",
        cause: "the provider refused the prompt (content policy)",
        next: "Reword the prompt, then retry.",
        retryable: false,
      };
    case "reference_has_real_person":
      return {
        tile: "Reference looks like a person",
        cause: "Seedance blocks reference images that look like a real person",
        next: "Mark it as an AI character, or use a different image.",
        retryable: false,
      };
    case "reference_refused":
      return {
        tile: "Reference image refused",
        cause:
          "Seedance refused the reference image (it blocks realistic faces)",
        next: "Try without it, or use a cartoon/plush character.",
        retryable: false,
      };
    case "invalid_input":
      return {
        cause: "the provider rejected the input",
        tile: "Setting not accepted",
        next: "Change the prompt, length, size or reference image, then retry.",
        retryable: false,
      };
    case "rate_limited":
      return {
        tile: "Provider overloaded",
        cause: "the provider is overloaded",
        next: "Give it a minute first.",
        retryable: true,
      };
    case "gateway_not_configured":
      return {
        tile: "Generation unavailable",
        cause: "Media generation is not available right now",
        next: "",
        retryable: false,
      };
    case "remote_binding_disabled":
      return {
        tile: "AI disabled here",
        cause: "Workers AI is disabled in this local runtime",
        next: "Turn on the remote AI binding, then retry.",
        retryable: false,
      };
    case "provider_unavailable":
      return {
        tile: "Provider down",
        cause: "the provider is down right now",
        next: "Give it a minute first.",
        retryable: true,
      };
    case "timeout":
      return {
        title: "Still waiting",
        tile: "Timed out",
        cause: "the provider timed out",
        next: "",
        retryable: true,
      };
    case "spending_limit":
      return {
        tile: "Daily allowance used",
        cause: "the provider’s daily allowance is used up",
        next: "Try another model, or retry tomorrow.",
        retryable: false,
      };
    case "credits_exhausted":
      return {
        tile: "Provider unpaid",
        cause:
          "the account that pays the provider is out of credit, not your Team",
        next: "Choose a Workers AI model such as Flux.",
        retryable: false,
      };
    case undefined:
      break;
  }
  if (provider.detail !== undefined)
    return {
      tile: "Provider error",
      cause: `the provider said “${provider.detail}”`,
      next: "Pick another model.",
      retryable: false,
    };
  if (
    provider.category === "TimeoutError" ||
    provider.category === "AbortError"
  )
    return {
      title: "Still waiting",
      tile: "Timed out",
      cause: "the provider timed out",
      next: "",
      retryable: true,
    };
  return {
    tile:
      provider.code === null
        ? "Stopped, no reason given"
        : `Provider error ${String(provider.code)}`,
    cause:
      provider.code === null
        ? `the provider failed without a reason (${provider.category})`
        : `the provider failed with error ${String(provider.code)} and gave no reason`,
    next: "Pick another model.",
    retryable: false,
    unexplained: true,
  };
}

/**
 * A provider-stage failure the provider's facts explain: every provider
 * failure code, and any code the provider classified. Other codes at that
 * stage (setup, timeout, host) keep their own recovery copy.
 */
function explainsProviderFailure(
  cause: unknown,
): cause is MediaGenerationError {
  if (!(cause instanceof MediaGenerationError) || cause.stage !== "provider")
    return false;
  if (
    cause.code === "MEDIA_PROVIDER_FAILURE" ||
    cause.code === "MEDIA_PROVIDER_FAILURE_UNCHARGED" ||
    cause.code === "SAFETY_FILTER_REFUSED"
  )
    return true;
  const provider = cause.provider;
  return (
    provider !== undefined &&
    (provider.category === "result_download" ||
      provider.category === "media_service" ||
      provider.reason !== undefined ||
      provider.detail !== undefined)
  );
}

/** The closed cause behind a provider-stage failure; a safety refusal is the refusal whatever facts came with it. */
function namedProviderCause(cause: MediaGenerationError): ProviderCause {
  return providerCause(
    cause.code === "SAFETY_FILTER_REFUSED"
      ? { category: "Error", code: null, reason: "content_refused" }
      : cause.provider,
  );
}

/** "<model> stopped: <cause>." then whether it was charged, what to do, and a ref when unexplained. */
function providerFailureCopy(
  cause: MediaGenerationError,
  context: GenerationFailureContext,
): ErrorDescription {
  if (
    cause.provider !== undefined &&
    "reason" in cause.provider &&
    cause.provider.reason === "invalid_input" &&
    context.mediaKind === "video"
  )
    return {
      title: "Video input not accepted",
      message: `${videoInputRefusalMessage}${cause.code === "MEDIA_PROVIDER_FAILURE_UNCHARGED" ? " You were not charged." : ""}`,
      retryable: false,
    };
  const named = namedProviderCause(cause);
  const charge =
    cause.code === "MEDIA_PROVIDER_FAILURE_UNCHARGED" ||
    cause.reason === "media_refused_uncharged"
      ? " You weren’t charged."
      : cause.reason === "media_refused_maybe_charged"
        ? " It may still have been charged."
        : "";
  return {
    title: named.title ?? "Generation failed",
    message:
      cause.provider !== undefined &&
      "reason" in cause.provider &&
      cause.provider.reason === "gateway_not_configured"
        ? cause.message
        : `${context.model ?? "The model"} stopped: ${named.cause}.${charge}${
            named.next === "" ? "" : ` ${named.next}`
          }${named.unexplained === true ? refOf(context) : ""}`,
    retryable: named.retryable,
  };
}

const decodeAppErrorCode = Schema.decodeUnknownOption(
  Schema.Struct({ code: Schema.Literals(appErrorCodes) }),
);

/** Every closed provider fact, so a stored sentence can be matched back to its cause. */
const closedProviderFacts: readonly MediaGenerationError["provider"][] = [
  undefined,
  { category: "result_download", status: 0 },
  ...(
    [
      "invalid_request",
      "unauthorized",
      "unavailable",
      "rate_limited",
      "too_large",
      "unreachable",
      "invalid_response",
      "interrupted",
      "not_saved",
    ] as const satisfies readonly MediaServiceFailure[]
  ).map((failure) => ({ category: "media_service" as const, failure })),
  ...(
    [
      "credits_exhausted",
      "content_refused",
      "reference_refused",
      "reference_has_real_person",
      "invalid_input",
      "rate_limited",
      "provider_unavailable",
      "gateway_not_configured",
      "remote_binding_disabled",
      "timeout",
      "spending_limit",
    ] as const
  ).map((reason) => ({ category: "Error" as const, code: null, reason })),
];

/** The unpaid-provider sentence both copy and stored-failure reading name. */
const GATEWAY_CREDITS_SENTENCE =
  "The image and video provider couldn't be paid for this request.";

/** What a failed tile shows and whether Retry can help, read from the failure itself. */
type StoredFailureReading = Readonly<{ tile: string; retryable: boolean }>;

/**
 * Read a failure's tile and Retry from its stored sentence and closed reason.
 * Nothing extra is stored, so a failure just run and one reloaded later read
 * the same, and every record already saved reads too.
 */
function readStoredFailure(failure: GenerationFailure): StoredFailureReading {
  if (
    failure.message === videoInputRefusalMessage ||
    failure.message === `${videoInputRefusalMessage} You were not charged.`
  )
    return { tile: "Combination not accepted", retryable: false };
  // The provider's own words can mention any other cause, so they go first.
  if (failure.message.includes("the provider said “"))
    return { tile: "Provider error", retryable: false };
  const unnamed =
    /the provider failed with error (\d+) and gave no reason/u.exec(
      failure.message,
    );
  if (unnamed !== null)
    return { tile: `Provider error ${unnamed[1]}`, retryable: false };
  // Prints saved before the sentence changed keep their reason.
  if (
    failure.message.includes(GATEWAY_CREDITS_SENTENCE) ||
    failure.message.includes(
      "Cloudflare AI Gateway couldn't fund this request.",
    )
  )
    return { tile: "Provider unpaid", retryable: false };
  if (failure.message.includes("couldn’t be downloaded"))
    return { tile: "Download failed", retryable: true };
  // Pre-PR1 saved failures used this complete, model-specific sentence for
  // the media team's observed 7003s. Read it without rewriting the record.
  // Current bare input errors omit the empty vendor label, so this historical
  // display mapping cannot classify a new 7003 as a reference refusal.
  if (
    (failure.reason === "MEDIA_PROVIDER_FAILURE" ||
      failure.reason === "MEDIA_PROVIDER_FAILURE_UNCHARGED") &&
    /^Seedance (?:2\.0(?: Mini)?|2\.5) stopped: the provider rejected the input \(User Input Error\)\.(?: You weren’t charged\.)? Change the prompt, length, size or reference image, then retry\.$/u.test(
      failure.message,
    )
  ) {
    return { tile: "Combination not accepted", retryable: false };
  }
  if (
    / not available right now\. (?:This is on our side\.|Set AI_GATEWAY_ID in your Oyster's configuration\.)$/u.test(
      failure.message,
    )
  )
    return { tile: "Generation unavailable", retryable: false };
  for (const facts of closedProviderFacts) {
    const named = providerCause(facts);
    if (failure.message.includes(named.cause))
      return { tile: named.tile, retryable: named.retryable };
  }
  switch (failure.reason) {
    // The refused request is kept as admitted: after adding credit it runs.
    case "INSUFFICIENT_CREDIT":
      return { tile: "Out of credit", retryable: true };
    case "DAILY_LIMIT_REACHED":
      return { tile: "Daily limit reached", retryable: false };
    case "SAFETY_FILTER_REFUSED":
      return { tile: "Prompt refused", retryable: false };
    case "TIMEOUT":
      return { tile: "Timed out", retryable: true };
    case "SETUP_REQUIRED":
      return { tile: "Model not connected", retryable: false };
    case "DISCONNECTED":
      return { tile: "Connection lost", retryable: true };
    case "CANCELLED":
      return { tile: "Stopped", retryable: true };
    default:
      return { tile: "Stopped, see Activity", retryable: true };
  }
}

/** The few words a failed tile shows: the cause, never a bare "Didn’t finish". */
export function storedFailureTile(failure: GenerationFailure): string {
  return readStoredFailure(failure).tile;
}

/** Whether only adding Team credit lets this stored run succeed. */
export function storedFailureNeedsCredit(failure: GenerationFailure): boolean {
  return (
    failure.reason === "INSUFFICIENT_CREDIT" || isCreditCause(failure.message)
  );
}

/** Shared copy from the original failed settings, a host quote, and current-person facts. */
export function creditNoticeFor(
  failure: GenerationFailure,
  model: MediaModel | undefined,
  facts: CreditNoticeFacts | undefined,
  priceMilliunits?: number,
): CreditRefusalDescription | undefined {
  if (!storedFailureNeedsCredit(failure)) return undefined;
  const subject: CreditRefusalSubject | undefined =
    model?.kind === "video"
      ? "video"
      : model?.kind === "image"
        ? "picture"
        : model?.kind === "audio"
          ? model.audio?.mode === "music"
            ? "music"
            : "voice"
          : undefined;
  return describeCreditRefusal({
    subject,
    facts,
    priceMilliunits,
    cause: failure.message,
    beforeProvider: failure.beforeProvider === true,
  });
}

/** Whether Retry can help: false when the same request would fail the same way. */
export function storedFailureRetryable(failure: GenerationFailure): boolean {
  return readStoredFailure(failure).retryable;
}

/** Prints owns recovery copy; the provider owns classification and F5 the typed action. */
export function describeGenerationError(
  cause: unknown,
  context: GenerationFailureContext = {},
): ErrorDescription {
  if (needsGatewayCredits(cause))
    return {
      title: "Provider out of credit",
      message: `${GATEWAY_CREDITS_SENTENCE} The account that pays the provider is out of credit, not your Team. Choose a Workers AI model such as Flux. On your own Oyster, add credit in Cloudflare under AI Gateway. On Fungi, write to support@fungi.computer if it keeps happening.${
        cause.code === "MEDIA_PROVIDER_FAILURE_UNCHARGED"
          ? " You weren't charged."
          : ""
      }`,
      retryable: false,
    };
  if (explainsProviderFailure(cause))
    return providerFailureCopy(cause, context);
  // MediaGenerationError carries the host's bounded public copy, not its private
  // cause. Keep that reason instead of replacing it with a code-only fallback.
  if (cause instanceof MediaGenerationError && cause.stage !== "provider")
    return { ...describeAppError(cause), message: cause.message };

  const model = context.model ?? "The model";
  // Anything that is not a coded App error (a thrown TypeError, a broken
  // bridge reply) still gets the model, what is known, and a ref.
  const coded = decodeAppErrorCode(cause);
  if (Option.isNone(coded))
    return {
      title: "Generation failed",
      message: `${model} stopped: Prints hit an unexpected error (${
        cause instanceof Error ? cause.name : "no error details"
      }).${refOf(context)}`,
      retryable: true,
    };
  const unexplained = `${model} stopped: the media service didn’t say why.`;
  return describeAppError(cause, {
    DAILY_LIMIT_REACHED: {
      title: "Couldn’t create image",
      message:
        "Today's spending limit for this Oyster is used up. It resets at 00:00 UTC.",
    },
    // Each cause says what happened and what Retry changes, never a bare "failed".
    MEDIA_PROVIDER_FAILURE: {
      title: "Generation failed",
      message: `${unexplained}${refOf(context)}`,
    },
    MEDIA_PROVIDER_FAILURE_UNCHARGED: {
      title: "Generation failed",
      message: `${unexplained} You weren’t charged.${refOf(context)}`,
    },
    SAFETY_FILTER_REFUSED: {
      title: "Generation refused",
      message:
        "The model refused this prompt. Change the prompt or reference image, then retry.",
    },
    TIMEOUT: {
      title: "Still waiting",
      message: "The model didn’t answer in time. Retry to ask again.",
    },
    SETUP_REQUIRED: {
      title: "Setup needed",
      message:
        "This model isn’t connected. Connect one in Settings, then retry.",
    },
    DISCONNECTED: {
      title: "Connection lost",
      message: "Prints lost its connection. Reopen it, then retry.",
    },
    HOST_FAILURE: {
      title: "Couldn’t create image",
      message: `Prints couldn’t reach the media service, and it didn’t say why.${refOf(context)}`,
    },
  });
}

/**
 * What a remembered run with no answer says. The record cannot tell a closed
 * Prints from one still open elsewhere, so it names both.
 */
export const UNFINISHED_RUN =
  "Prints closed before this finished, or it is still running in another window. Retry checks for it, Dismiss stops it.";
/** The same on a small tile, beside its Retry; Activity has the reasons. */
export const UNFINISHED_TILE = "Not finished here";
/** A video, music or speech request the host never confirmed taking. */
export const UNSENT_RUN =
  "Prints closed before the media service confirmed this. Retry sends it, or collects it if the service already has it.";
export const UNSENT_TILE = "Not sent";
/** Whether a remembered run may never have reached the host. An image cannot tell. */
export const maybeUnsent = (
  kind: MediaModel["kind"] | undefined,
  started: true | undefined,
): boolean => kind !== undefined && kind !== "image" && started !== true;

/**
 * Whether this answer ends its request for good: the provider refused or
 * failed, the run was interrupted, or the picture came in the wrong format and
 * was not charged, so the same request can only repeat it.
 * Every other failure (a lost answer, a save that failed, work still running)
 * may still hold a paid result, so its request must be asked again unchanged.
 */
export function requestIsOver(cause: unknown): boolean {
  return (
    cause instanceof MediaGenerationError &&
    (cause.stage === "provider" ||
      cause.stage === "normalization" ||
      cause.reason === "media_interrupted" ||
      // Never the whole "artifact" stage: it can still hold a paid result.
      cause.reason === "media_format_mismatch" ||
      cause.reason === "media_output_unusable")
  );
}

/** The cause and sentence to remember for a failed generation. */
export function generationFailureOf(
  cause: unknown,
  context: GenerationFailureContext = {},
): GenerationFailure {
  const reason = decodeAppErrorCode(cause);
  // billing also names post-provider settlement. Only these host refusal
  // envelopes are the MediaBillingRefusal before the durable dispatch gate.
  const refused =
    cause instanceof MediaGenerationError &&
    cause.stage === "billing" &&
    (cause.code === "INSUFFICIENT_CREDIT" || isCreditCause(cause.message))
      ? cause
      : undefined;
  return {
    reason:
      reason._tag === "Some"
        ? reason.value.code
        : needsGatewayCredits(cause)
          ? "INSUFFICIENT_CREDIT"
          : "UNKNOWN",
    // Keep host funding facts independent of a person's display/balance.
    message:
      refused?.message ?? describeGenerationError(cause, context).message,
    ...(refused !== undefined && { beforeProvider: true as const }),
  };
}

export function defaultGenerationDraft(): GenerationDraft {
  return {
    destination: undefined,
    height: 768,
    model: DEFAULT_MODEL_ID,
    prompt: "",
    references: [],
    steps: undefined,
    width: 1024,
  };
}

/** Format one collision-resistant destination per submission.
 *
 * The caller mints the token once before creating the durable attempt, so a
 * retry retains the captured input while a later window/reload cannot reuse
 * this file path.
 */
export function generatedMediaPath(
  token: string,
  directory: string,
  extension: "png" | "jpg" | "webp" | "mp4" | "mp3" = "png",
): string {
  if (token.trim().length === 0)
    throw new Error("Media generation token must not be empty.");
  const basename = token.trim();
  if (!/^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/.test(basename))
    throw new Error("Media generation basename contains invalid characters.");
  return `${directory.replace(/\/$/, "")}/generated-${basename}.${extension}`;
}

/** Resolve the destination once at operation admission. An omitted destination
 * gets a readable Cairn candidate; an explicit path is passed through intact.
 * The resolved value belongs to the durable attempt and therefore survives a
 * retry without minting another basename or probing for collisions. */
export function generationDestinationFor(
  draft: GenerationDraft,
  directory: string,
  model?: MediaModel,
): string {
  const explicit = draft.destination?.trim();
  if (explicit) return explicit;
  const format = model?.outputFormats.includes("png")
    ? "png"
    : (model?.outputFormats[0] ?? "png");
  const extension =
    model?.kind === "video"
      ? "mp4"
      : model?.kind === "audio"
        ? "mp3"
        : format === "jpeg"
          ? "jpg"
          : format;
  return generatedMediaPath(words({ count: 4 }), directory, extension);
}

export function sizeModeFor(width: number, height: number): SizeMode {
  for (const mode of SIZE_MODES) {
    const preset = SIZE_PRESETS[mode];
    if (preset.width === width && preset.height === height) return mode;
  }
  return "custom";
}

/** The send action names what the selected model makes. */
export function generateActionLabel(model: MediaModel | undefined): string {
  if (model?.kind === "audio")
    return model.audio?.mode === "music" ? "Generate music" : "Generate speech";
  return model?.kind === "video" ? "Generate video" : "Generate image";
}

/**
 * Models the image composer picks from. Audio has its own controls, and a
 * model that edits a source image (remove background, upscale) is an action on
 * a print, never a choice of generator.
 */
export function pictureModels(
  models: readonly MediaModel[],
): readonly MediaModel[] {
  return models.filter(
    (model) => model.kind !== "audio" && model.transform === null,
  );
}

/** Models the audio composer picks from. */
export function audioModelsOf(
  models: readonly MediaModel[],
): readonly MediaModel[] {
  return models.filter((model) => model.kind === "audio");
}

/** A draft rebuilt from a remembered input, for a retry or resume. Audio has no size, so it keeps the catalog's nominal one. */
export function draftFromInput(input: MediaGenerationInput): GenerationDraft {
  const { references, width, height, ...rest } = input.settings;
  return {
    ...rest,
    references: references ?? [],
    destination: input.destination.path,
    width: width ?? 1,
    height: height ?? 1,
  };
}

/** The wall shape a pending or finished print takes: audio is its own tile, everything else its size. */
export function wallSizeFor(
  model: MediaModel | undefined,
  draft: Pick<GenerationDraft, "width" | "height">,
): Readonly<{ width: number; height: number }> {
  return model?.kind === "audio"
    ? AUDIO_TILE_SIZE
    : { width: draft.width, height: draft.height };
}

/** Missing registry metadata must not relabel a restored attempt as an image. */
export function generationPendingLabel(
  model: MediaModel | undefined,
  elapsedMs?: number,
  resumed = false,
): string {
  if (model === undefined) return "Creating media…";
  if (model.kind === "audio")
    return model.audio?.mode === "music"
      ? "Composing music…"
      : "Making speech…";
  if (model.transform?.operation === "remove_background")
    return "Removing background…";
  if (model.transform?.operation === "upscale") return "Upscaling…";
  if (model.kind !== "video") return "Creating image…";
  if (elapsedMs === undefined)
    return "Creating video… Videos take about 2 minutes";
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  return `Creating video… ${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, "0")} elapsed${resumed ? " since reopening" : ""} · Videos take about 2 minutes`;
}

/** One size the composer offers: a catalog size or a generic preset. */
export type SizeChoice = Readonly<{
  value: string;
  label: string;
  width: number;
  height: number;
  /** Menu group for a model that lists standard and largest sizes. */
  group?: "Standard" | "Largest";
}>;

const greatestCommonDivisor = (a: number, b: number): number =>
  b === 0 ? a : greatestCommonDivisor(b, a % b);

/** Pixel size with its reduced aspect ratio, e.g. "1536 × 1024 · 3:2". */
export const sizeLabel = (
  width: number,
  height: number,
  ratio?: readonly [number, number],
): string => {
  if (ratio !== undefined)
    return `${String(width)} × ${String(height)} · ${String(ratio[0])}:${String(ratio[1])}`;
  return `${String(width)} × ${String(height)} · ${ratioLabel(width, height)}`;
};

/** A width and height in pixels. */
export type PixelSize = Readonly<{ width: number; height: number }>;

/** The ratios people ask for; every one is offered wherever the model can make it. */
const COMMON_RATIOS = [
  [1, 1],
  [4, 3],
  [3, 4],
  [3, 2],
  [2, 3],
  [16, 9],
  [9, 16],
  [21, 9],
] as const;
const PIXEL_MULTIPLE = 16;
/** Smallest edge the host accepts for a model that sizes its own output. */
const MINIMUM_EDGE = 256;
/** A listed size at or above this many pixels is menu-grouped as the largest. */
const LARGEST_AREA = 4_000_000;
/** Pixels in a square of the retained 1024 px default. */
const STANDARD_AREA = 1_048_576;

/**
 * A size with this ratio for a model that sizes its own output: the largest
 * edge its provider documents, else about one megapixel (the retained scale),
 * on multiples of 16 and clamped to the host's bounds.
 */
function ownSizeFor(
  model: MediaModel,
  across: number,
  down: number,
  best: boolean,
): PixelSize {
  const maximum =
    Math.floor((model.input.maxDimension ?? 4_096) / PIXEL_MULTIPLE) *
    PIXEL_MULTIPLE;
  const roundDown = (value: number) =>
    Math.round(value / PIXEL_MULTIPLE) * PIXEL_MULTIPLE;
  const clamp = (value: number) =>
    Math.min(maximum, Math.max(MINIMUM_EDGE, value));
  const divisor = greatestCommonDivisor(across, down);
  const unitWidth = (across / divisor) * PIXEL_MULTIPLE;
  const unitHeight = (down / divisor) * PIXEL_MULTIPLE;
  const documented = best && model.input.maxDimensionDocumented;
  let width: number;
  let height: number;
  if (Math.max(unitWidth, unitHeight) <= maximum / 4) {
    // An exact ratio: whole multiples of the smallest 16-aligned unit.
    const steps = documented
      ? Math.floor(maximum / Math.max(unitWidth, unitHeight))
      : Math.max(
          1,
          Math.round(Math.sqrt(STANDARD_AREA / (unitWidth * unitHeight))),
        );
    width = unitWidth * steps;
    height = unitHeight * steps;
  } else {
    const ratio = across / down;
    width = documented
      ? ratio >= 1
        ? maximum
        : roundDown(maximum * ratio)
      : roundDown(Math.sqrt(STANDARD_AREA * ratio));
    height = documented
      ? ratio >= 1
        ? roundDown(maximum / ratio)
        : maximum
      : roundDown(width / ratio);
  }
  // Keep the ratio when an extreme ratio overruns the maximum edge.
  const over = Math.max(width, height) / maximum;
  if (over > 1) {
    width = roundDown(width / over);
    height = roundDown(height / over);
  }
  return { width: clamp(width), height: clamp(height) };
}

/**
 * Ratio presets for a model that sizes its own output: each common ratio at
 * the model's best size when its provider documents a maximum, otherwise at
 * the standard scale. The three retained presets stay first.
 */
function ratioChoices(model: MediaModel): readonly SizeChoice[] {
  if (model.kind !== "image" || model.input.dimensions !== "own") return [];
  const seen = new Set<string>();
  const retained = new Set<string>();
  for (const mode of SIZE_MODES) {
    const { width, height } = SIZE_PRESETS[mode];
    const divisor = greatestCommonDivisor(width, height);
    retained.add(`${String(width / divisor)}:${String(height / divisor)}`);
    seen.add(`${String(width)}x${String(height)}`);
  }
  const out: SizeChoice[] = [];
  for (const [across, down] of COMMON_RATIOS) {
    const sizes: { size: PixelSize; group: "Standard" | "Largest" }[] =
      retained.has(`${String(across)}:${String(down)}`)
        ? []
        : [{ size: ownSizeFor(model, across, down, false), group: "Standard" }];
    if (model.input.maxDimensionDocumented)
      sizes.push({
        size: ownSizeFor(model, across, down, true),
        group: "Largest",
      });
    for (const {
      size: { width, height },
      group,
    } of sizes) {
      const value = `${String(width)}x${String(height)}`;
      if (seen.has(value)) continue;
      seen.add(value);
      out.push({
        value,
        label: sizeLabel(width, height, [across, down]),
        width,
        height,
        group,
      });
    }
  }
  return out;
}

/** The common ratio a size is within 2% of, else its reduced form or a decimal. */
export function ratioLabel(width: number, height: number): string {
  const proportion = width / height;
  const near = COMMON_RATIOS.find(
    ([across, down]) => Math.abs(proportion / (across / down) - 1) <= 0.02,
  );
  if (near !== undefined) return `${String(near[0])}:${String(near[1])}`;
  const divisor = greatestCommonDivisor(width, height);
  const across = width / divisor;
  const down = height / divisor;
  return across <= 21 && down <= 21
    ? `${String(across)}:${String(down)}`
    : `${proportion.toFixed(2)}:1`;
}

/**
 * The size this model makes for a reference of the given proportions: the nearest
 * listed size by ratio (the standard one on a tie) when the model lists its
 * sizes, else about one megapixel in the reference's ratio on multiples of 16.
 * Undefined for a model that chooses its own output size.
 */
export function matchReferenceSize(
  model: MediaModel | undefined,
  referenceWidth: number,
  referenceHeight: number,
): PixelSize | undefined {
  if (
    model?.kind !== "image" ||
    model.input.dimensions !== "own" ||
    !(referenceWidth > 0 && referenceHeight > 0)
  )
    return undefined;
  const wanted = Math.log(referenceWidth / referenceHeight);
  if (model.sizes !== null) {
    let best: { width: number; height: number; gap: number } | undefined;
    for (const size of model.sizes) {
      const match = /^(\d+)x(\d+)$/u.exec(size);
      if (match === null) continue;
      const width = Number(match[1]);
      const height = Number(match[2]);
      const gap = Math.abs(Math.log(width / height) - wanted);
      if (best === undefined || gap < best.gap - 1e-9)
        best = { width, height, gap };
    }
    return best === undefined
      ? undefined
      : { width: best.width, height: best.height };
  }
  const common = COMMON_RATIOS.find(
    ([across, down]) =>
      Math.abs(referenceWidth / referenceHeight / (across / down) - 1) <= 0.02,
  );
  return common === undefined
    ? ownSizeFor(model, referenceWidth, referenceHeight, false)
    : ownSizeFor(model, common[0], common[1], false);
}

/**
 * The size in a few characters for the settings readout: a video's catalog
 * format ("720p 16:9"), an image's reduced ratio ("3:2"), or its pixels when
 * the ratio has no short name. Provider-sized models show nothing.
 */
export function shortSizeLabel(
  model: MediaModel | undefined,
  width: number,
  height: number,
): string | null {
  if (model?.input.dimensions === "none") return null;
  const format = model?.video?.formats.find(
    (entry) => entry.width === width && entry.height === height,
  );
  if (format !== undefined) return `${format.resolution} ${format.aspectRatio}`;
  const divisor = greatestCommonDivisor(width, height);
  const across = width / divisor;
  const down = height / divisor;
  return across <= 21 && down <= 21
    ? `${String(across)}:${String(down)}`
    : `${String(width)} × ${String(height)}`;
}

/** Videos name catalog formats; sized images keep their sizes, others get presets. */
export function sizeChoicesFor(
  model: MediaModel | undefined,
): readonly SizeChoice[] {
  if (model?.video !== undefined && model.video !== null)
    return model.video.formats.map((format) => ({
      value: `${String(format.width)}x${String(format.height)}`,
      label: `${format.resolution} · ${format.aspectRatio} · ${String(format.width)} × ${String(format.height)}`,
      width: format.width,
      height: format.height,
    }));
  if (model !== undefined && model.sizes !== null)
    return model.sizes.flatMap((size) => {
      const match = /^(\d+)x(\d+)$/u.exec(size);
      if (match === null) return [];
      const width = Number(match[1]);
      const height = Number(match[2]);
      return [
        {
          value: size,
          label: sizeLabel(width, height),
          width,
          height,
          group: width * height >= LARGEST_AREA ? "Largest" : "Standard",
        } satisfies SizeChoice,
      ];
    });
  return [
    ...SIZE_MODES.map((mode) => ({
      value: mode,
      label: sizeLabel(SIZE_PRESETS[mode].width, SIZE_PRESETS[mode].height),
      ...SIZE_PRESETS[mode],
      group: "Standard" as const,
    })),
    ...(model === undefined ? [] : ratioChoices(model)),
  ];
}

/** Preserve video dimensions across model changes; refused sizes need an explicit choice. */
export function sizeForModel(
  draft: Readonly<{ width: number; height: number }>,
  model: MediaModel,
  previousModel: MediaModel | undefined,
) {
  if (previousModel?.kind === "video" && model.kind === "video")
    return { width: draft.width, height: draft.height };
  const accepted =
    model.input.dimensions !== "none" &&
    Result.isSuccess(
      Schema.decodeUnknownResult(generationParametersSchema(() => model))({
        model: model.id,
        width: draft.width,
        height: draft.height,
      }),
    );
  return accepted
    ? { width: draft.width, height: draft.height }
    : { width: model.input.defaultWidth, height: model.input.defaultHeight };
}

export function modelFor(
  models: readonly MediaModel[],
  id: string,
): MediaModel | undefined {
  return models.find((model) => model.id === id);
}

export function draftForModel(
  draft: GenerationDraft,
  model: MediaModel,
): GenerationDraft {
  return {
    ...draft,
    height: model.input.defaultHeight,
    model: model.id,
    steps:
      model.input.steps === "fixed"
        ? undefined
        : (model.input.defaultSteps ?? undefined),
    durationSeconds:
      model.video?.defaultSeconds ?? model.audio?.seconds?.default,
    voice: model.audio?.defaultVoiceId ?? undefined,
    generateAudio: model.video?.defaultGenerateAudio ?? undefined,
    useVirtualAvatar:
      model.video?.provider === "seedance" ? draft.useVirtualAvatar : undefined,
    width: model.input.defaultWidth,
  };
}

export type ReferenceRole = NonNullable<MediaReference["role"]>;

/** What the composer calls each video reference role. */
export const REFERENCE_ROLE_LABELS = {
  "first-frame": "First frame",
  "last-frame": "Last frame",
  reference: "Reference",
} as const satisfies Record<ReferenceRole, string>;

/**
 * The role a tap on a reference's tag moves it to: the next documented role
 * that no other reference holds (any number may be plain references).
 */
export function nextReferenceRole(
  roles: readonly ReferenceRole[],
  references: readonly MediaReference[],
  at: number,
): ReferenceRole | undefined {
  const current = references[at]?.role;
  const after = current === undefined ? 0 : roles.indexOf(current) + 1;
  // Walk the roles once, starting after the current one.
  return [...roles.slice(after), ...roles.slice(0, after)].find(
    (role) =>
      role !== current &&
      (role === "reference" ||
        !references.some(
          (other, index) => index !== at && other.role === role,
        )),
  );
}

/** The roles the model documents, or none for an image model. */
export function referenceRolesFor(
  model: MediaModel | undefined,
): readonly ReferenceRole[] {
  return model?.video?.referenceRoles ?? [];
}

/**
 * Give every reference the role it will be sent with. A role the person chose
 * and the model documents is kept; the rest are filled in so the set is valid
 * whenever it can be: first frame, then last frame where the model has one,
 * else references. Image models take no roles. `named` says the prompt
 * mentions attached references (`@image1`): naming them means they are
 * references, never a first/last frame pair, unless the person chose a frame.
 */
export function resolveReferenceRoles(
  references: readonly MediaReference[],
  model: MediaModel | undefined,
  named = false,
): readonly MediaReference[] {
  const supported = referenceRolesFor(model);
  if (model?.video == null)
    return references.map(({ path, computerId }) =>
      computerId === undefined ? { path } : { path, computerId },
    );
  const chosen = references.map((reference) =>
    reference.role !== undefined && supported.includes(reference.role)
      ? reference.role
      : undefined,
  );
  const has = (role: ReferenceRole) => chosen.includes(role);
  const lastFrame = supported.includes("last-frame");
  // More images than frames can hold are references.
  const asReferences =
    (named && supported.includes("reference")) ||
    has("reference") ||
    (!has("first-frame") &&
      !has("last-frame") &&
      references.length > (lastFrame ? 2 : 1));
  return references.map((reference, index) => {
    let role = chosen[index];
    if (role === undefined) {
      if (asReferences && supported.includes("reference")) role = "reference";
      else if (!has("first-frame") && supported.includes("first-frame"))
        role = "first-frame";
      else if (lastFrame && !has("last-frame")) role = "last-frame";
      else role = supported.includes("reference") ? "reference" : "first-frame";
      chosen[index] = role;
    }
    return { ...reference, role };
  });
}

/** Why these resolved references cannot be one video request, in plain words. */
export function referenceRoleMessage(
  references: readonly MediaReference[],
  model: MediaModel,
  resolution?: string,
): string | undefined {
  const video = model.video;
  if (video === null || references.length === 0) return undefined;
  const count = (role: ReferenceRole) =>
    references.filter((reference) => reference.role === role).length;
  const first = count("first-frame");
  const last = count("last-frame");
  const refs = count("reference");
  if (first > 1 || last > 1)
    return video.referenceRoles.includes("last-frame")
      ? `${modelName(model)} takes one first frame and one last frame.`
      : `${modelName(model)} takes one first frame.`;
  if (last > 0 && first === 0)
    return "A last frame needs a first frame as well.";
  if (refs > 0 && first + last > 0)
    return "Frames and references cannot be mixed. Use a first and last frame, or references.";
  if (refs > video.maxReferenceImages)
    return video.maxReferenceImages === 0
      ? `${modelName(model)} takes no reference images.`
      : `${modelName(model)} takes up to ${String(video.maxReferenceImages)} reference images.`;
  if (
    refs > 0 &&
    resolution !== undefined &&
    !video.referenceResolutions.some((allowed) => allowed === resolution)
  )
    return `${modelName(model)} takes reference images only at ${video.referenceResolutions.join(", ")}.`;
  return undefined;
}

export function generationInputFor(
  draft: GenerationDraft,
  model: MediaModel,
): MediaGenerationInput {
  const format = model.video?.formats.find(
    (candidate) =>
      candidate.width === draft.width && candidate.height === draft.height,
  );
  if (model.kind === "video" && format === undefined)
    throw new Error("Choose a supported video resolution and aspect ratio.");
  if (model.kind === "audio") {
    const sound: GenerationSettingsDraft = {
      model: draft.model,
      prompt: draft.prompt.trim(),
    };
    if (model.audio?.mode === "speech" && draft.voice !== undefined)
      sound.voice = draft.voice;
    if (model.audio?.mode === "music" && draft.durationSeconds !== undefined)
      sound.durationSeconds = draft.durationSeconds;
    return {
      destination: { path: draft.destination?.trim() ?? "" },
      settings: sound,
    };
  }
  const settings: GenerationSettingsDraft = {
    height: draft.height,
    model: draft.model,
    prompt: draft.prompt.trim(),
    width: draft.width,
  };
  if (format !== undefined) {
    settings.resolution = format.resolution;
    settings.aspectRatio = format.aspectRatio;
  }
  if (draft.steps !== undefined) settings.steps = draft.steps;
  if (draft.durationSeconds !== undefined)
    settings.durationSeconds = draft.durationSeconds;
  if (draft.references.length > 0)
    settings.references = resolveReferenceRoles(draft.references, model);
  if (model.video?.supportsAudio === true && draft.generateAudio !== undefined)
    settings.generateAudio = draft.generateAudio;
  if (
    model.video?.provider === "seedance" &&
    draft.useVirtualAvatar !== undefined
  )
    settings.useVirtualAvatar = draft.useVirtualAvatar;
  return {
    destination: {
      path: draft.destination?.trim() ?? "",
    },
    settings,
  };
}

/** Model-owned numeric constraints used by the composer's submission check. */
export function generationParametersSchema(
  resolveModel: (id: string) => MediaModel | undefined,
) {
  return Schema.Struct({
    model: Schema.String,
    width: Schema.Number,
    height: Schema.Number,
    durationSeconds: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
    steps: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
  }).check(
    Schema.makeFilter((draft) => {
      const model = resolveModel(draft.model);
      if (!Number.isSafeInteger(draft.width) || draft.width < 1)
        return { path: ["width"], issue: "Width must be a positive integer." };
      if (!Number.isSafeInteger(draft.height) || draft.height < 1)
        return {
          path: ["height"],
          issue: "Height must be a positive integer.",
        };
      if (model === undefined) return undefined;
      if (model.input.dimensions === "own") {
        const maximum = model.input.maxDimension ?? 4096;
        if (draft.width < 256 || draft.height < 256)
          return {
            path: [draft.width < 256 ? "width" : "height"],
            issue: `${modelName(model)} requires dimensions of at least 256 × 256.`,
          };
        if (draft.width > maximum || draft.height > maximum)
          return {
            path: [draft.width > maximum ? "width" : "height"],
            issue: `${modelName(model)} accepts dimensions up to ${String(maximum)}.`,
          };
      }
      if (
        model.sizes !== null &&
        !model.sizes.includes(`${String(draft.width)}x${String(draft.height)}`)
      )
        return {
          path: ["width"],
          issue: `${modelName(model)} accepts only these sizes: ${model.sizes.join(", ")}.`,
        };
      if (
        model.audio?.seconds != null &&
        draft.durationSeconds !== undefined &&
        (!Number.isSafeInteger(draft.durationSeconds) ||
          draft.durationSeconds < model.audio.seconds.min ||
          draft.durationSeconds > model.audio.seconds.max)
      )
        return {
          path: ["durationSeconds"],
          issue: `${modelName(model)} makes tracks from ${String(model.audio.seconds.min)} to ${String(model.audio.seconds.max)} seconds.`,
        };
      if (
        model.video !== null &&
        draft.durationSeconds !== undefined &&
        (!Number.isSafeInteger(draft.durationSeconds) ||
          draft.durationSeconds < model.video.minSeconds ||
          draft.durationSeconds > model.video.maxSeconds)
      )
        return {
          path: ["durationSeconds"],
          issue: `${modelName(model)} makes clips from ${String(model.video.minSeconds)} to ${String(model.video.maxSeconds)} seconds.`,
        };
      if (model.input.steps === "fixed" && draft.steps !== undefined)
        return {
          path: ["steps"],
          issue: `${modelName(model)} uses fixed steps.`,
        };
      if (
        draft.steps !== undefined &&
        (!Number.isSafeInteger(draft.steps) ||
          draft.steps < 1 ||
          (model.input.maxSteps !== null && draft.steps > model.input.maxSteps))
      )
        return {
          path: ["steps"],
          issue: stepsIssue(model),
        };
      return undefined;
    }),
  );
}

/** Names the step range the model really takes, for 0, negatives, fractions and overshoot alike. */
function stepsIssue(model: Pick<MediaModel, "label" | "input">): string {
  const max = model.input.maxSteps;
  return max === null
    ? `Steps must be a whole number of 1 or more for ${modelName(model)}.`
    : `Steps must be a whole number between 1 and ${String(max)} for ${modelName(model)}.`;
}

/** How far a trimmed prompt exceeds the model's limit, or null when it fits. */
function promptOverflow(
  prompt: string,
  model: Pick<MediaModel, "maxPromptLength">,
): { length: number; excess: number } | null {
  const length = prompt.trim().length;
  return length > model.maxPromptLength
    ? { length, excess: length - model.maxPromptLength }
    : null;
}

export function validationMessage(
  draft: GenerationDraft,
  model: MediaModel | undefined,
): string | undefined {
  if (draft.destination?.trim().length === 0)
    return "A destination file path is required.";
  if (draft.prompt.trim().length === 0)
    return model?.kind === "video"
      ? "Describe the video to generate."
      : model?.kind === "audio"
        ? model.audio?.mode === "music"
          ? "Describe the music to generate."
          : "Write what the voice should say."
        : "Describe the image to generate.";
  if (model === undefined) return "Choose a model from the list.";
  const over = promptOverflow(draft.prompt, model);
  if (over !== null)
    return `${modelName(model)} accepts prompts up to ${String(model.maxPromptLength)} characters; this one is ${String(over.length)}. Shorten it by ${String(over.excess)}.`;
  const parameters = Schema.decodeUnknownResult(
    generationParametersSchema(() => model),
  )(draft);
  if (Result.isFailure(parameters))
    return SchemaIssue.makeFormatterStandardSchemaV1()(parameters.failure.issue)
      .issues.map((issue) => issue.message)
      .join(" ");
  if (draft.references.length > model.input.maxReferences)
    return `${modelName(model)} accepts at most ${String(model.input.maxReferences)} reference images.`;
  if (draft.references.length > 0 && model.input.referenceField === null)
    return `${modelName(model)} does not accept reference images.`;
  if (model.video !== null) {
    const format = model.video.formats.find(
      (candidate) =>
        candidate.width === draft.width && candidate.height === draft.height,
    );
    return referenceRoleMessage(
      resolveReferenceRoles(draft.references, model),
      model,
      format?.resolution,
    );
  }
  return undefined;
}
