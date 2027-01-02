import {
  AppError,
  describeAppError,
  type ErrorDescription,
} from "@fungi.computer/agar/errors";
import type { CreditRefusalDescription } from "@fungi.computer/agar/failure";
import type { PendingGeneration } from "./media-recovery-contract.js";
import type { GallerySlot } from "./gallery-slots.js";
import type { useComputerUploads } from "./use-computer-uploads.js";
import type { PrintsNotice } from "./prints-activity.js";
import {
  modelFor,
  storedFailureRetryable,
  maybeUnsent,
  UNFINISHED_RUN,
  UNSENT_RUN,
  type MediaModel,
} from "./generation-model.js";

export type NoticeState = {
  connected: boolean;
  mediaCapability: boolean;
  modelsError: string | null;
  modelsErrorAction: ErrorDescription["action"];
  retryModels: () => void;
  modelsLoading: boolean;
  models: readonly MediaModel[];
  canGenerate: boolean;
  /** The host says no image model is connected; the setup notice owns that, not Permissions. */
  mediaSetupMissing: boolean;
  canWrite: boolean;
  /** One entry per failed run, so a failure never hides another. */
  generationErrors: readonly {
    key: string;
    requestId?: string;
    credit?: CreditRefusalDescription;
    mediaKind: MediaModel["kind"] | null;
    message: string;
    retry?: () => void;
    billing?: () => void;
    dismiss?: () => void;
    /** What the failed print was asked for. */
    prompt?: string;
  }[];
  /** Display-only projection of the stored failure and original settings. */
  creditNotice: (
    record: PendingGeneration,
  ) => CreditRefusalDescription | undefined;
  recoveryError: string | null;
  pendingGenerations: readonly PendingGeneration[];
  activeGenerations: ReadonlySet<string>;
  /** The person has as many runs going as they may, so Generate is off. */
  gallerySlots: readonly GallerySlot[];
  computerId: string | null;
  /** The desktop has not obtained the inventory, not an empty Computer list. */
  computersUnknown: boolean;
  failed: readonly string[];
  uploadError: string | null;
  uploads: ReturnType<typeof useComputerUploads>["items"];
  chooseComputer: () => void;
  openBilling: () => void;
  permissions: () => void;
  resume: (record: PendingGeneration) => void;
  discard: (record: PendingGeneration) => void;
  retryUpload: (id: string) => void;
};

const kindNames = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  media: "Media",
} as const;

/** One owner for the cause, wording and actions of each activity notice. */
export function noticesFor({
  connected,
  mediaCapability,
  modelsError,
  modelsErrorAction,
  retryModels,
  modelsLoading,
  models,
  canGenerate,
  mediaSetupMissing,
  canWrite,
  generationErrors,
  creditNotice,
  recoveryError,
  pendingGenerations,
  activeGenerations,
  gallerySlots,
  computerId,
  computersUnknown,
  failed,
  uploadError,
  uploads,
  chooseComputer,
  openBilling,
  permissions,
  resume,
  discard,
  retryUpload,
}: NoticeState): PrintsNotice[] {
  const notices: PrintsNotice[] = [];
  if (!connected) {
    const description = describeAppError(
      new AppError("Prints disconnected", {
        code: "DISCONNECTED",
        retryable: true,
      }),
    );
    notices.push({
      key: "disconnected",
      group: "Setup",
      tone: "warning",
      blocking: true,
      short: description.title,
      title: description.title,
      detail: description.message,
    });
  } else if (computerId === null && computersUnknown)
    notices.push({
      key: "computers-unavailable",
      group: "Setup",
      tone: "warning",
      blocking: true,
      short: "Computers unavailable",
      title: "Your Computers are unavailable",
      detail: "Retry the Computer list in the desktop to continue.",
      actions: [],
    });
  else if (computerId === null)
    notices.push({
      key: "no-computer",
      group: "Setup",
      tone: "info",
      blocking: true,
      short: "Choose a Computer",
      title: "No Computer selected",
      detail: "Choose a Computer for this window, or create one in Grove.",
      actions: [{ label: "Choose a Computer", run: chooseComputer }],
    });
  else if (!mediaCapability)
    notices.push({
      key: "no-media",
      group: "Setup",
      tone: "info",
      blocking: true,
      short: "Image creation off",
      title: "Image creation is off for this Computer",
      detail: "You can still browse and upload images.",
    });
  else if (modelsError !== null)
    notices.push({
      key: `models:${modelsError}`,
      group: "Setup",
      tone: "warning",
      blocking: true,
      short: "Models unavailable",
      title: "Couldn’t load image models",
      detail: modelsError,
      actions: [
        ...(modelsErrorAction === "grant"
          ? [{ label: "Permissions", run: permissions }]
          : []),
        { label: "Retry", run: retryModels },
      ],
    });
  else if (!modelsLoading && !canGenerate && !mediaSetupMissing)
    notices.push({
      key: "approval",
      group: "Setup",
      tone: "warning",
      blocking: true,
      short: "Generation not enabled",
      title: "Media generation isn’t enabled",
      detail:
        "Turn it on in this App’s Team permissions. Images already generated can still be saved.",
      actions: [
        {
          label: "Permissions",
          run: () => {
            permissions();
          },
        },
      ],
    });
  if (connected && computerId !== null && !canWrite)
    notices.push({
      key: "read-only",
      group: "Setup",
      tone: "info",
      blocking: true,
      short: "Read-only",
      title: "Read-only Computer",
      detail: "Uploads and new prints are off.",
    });
  for (const generationError of generationErrors) {
    const kind = generationError.mediaKind ?? "media";
    const failure = `${kindNames[kind]} failed`;
    const credit = generationError.credit;
    notices.push({
      key: generationError.key,
      group: "Images",
      tone: "error",
      short: credit?.title ?? failure,
      title: credit?.title ?? `${failure}: ${generationError.message}`,
      detail: credit
        ? [credit.message, credit.payerMessage].filter(Boolean).join(" ")
        : generationError.prompt,
      blocking: generationError.dismiss !== undefined,
      actions: [
        ...(generationError.billing && (!credit || credit.action === "billing")
          ? [
              {
                label: credit ? "Add credit" : "Open Billing",
                run: generationError.billing,
              },
            ]
          : []),
        ...(generationError.retry
          ? [
              {
                label: credit ? "Try again" : "Retry",
                run: generationError.retry,
              },
            ]
          : []),
        ...(generationError.dismiss
          ? [{ label: "Dismiss", run: generationError.dismiss }]
          : []),
      ],
    });
  }
  if (recoveryError !== null)
    notices.push({
      key: `recovery:${recoveryError}`,
      group: "Images",
      tone: "error",
      short: "Retry blocked",
      title: recoveryError,
    });
  for (const record of pendingGenerations) {
    if (
      activeGenerations.has(record.reference.requestId) ||
      generationErrors.some(
        (failure) => failure.requestId === record.reference.requestId,
      ) ||
      gallerySlots.some(
        (slot) =>
          slot.computerId === record.reference.computerId &&
          slot.path === record.input.destination.path,
      )
    )
      continue;
    const credit = creditNotice(record);
    const modelKind = modelFor(models, record.input.settings.model)?.kind;
    const kind = modelKind ?? "media";
    // A remembered command with no run behind it did not finish, so it is a
    // failure the person can retry or dismiss, not work that is still going.
    const failure = `${kindNames[kind]} failed`;
    notices.push({
      key: `unfinished:${record.reference.requestId}`,
      group: "Images",
      tone: "error",
      blocking: true,
      short: credit?.title ?? failure,
      title:
        credit?.title ??
        `${failure}: ${record.failure?.message ?? (maybeUnsent(modelKind, record.started) ? UNSENT_RUN : UNFINISHED_RUN)}`,
      detail: credit
        ? [
            credit.message,
            credit.payerMessage,
            record.reference.computerId !== computerId
              ? "Select the original Computer to try again."
              : undefined,
          ]
            .filter(Boolean)
            .join(" ")
        : record.reference.computerId !== computerId
          ? `${record.typed.prompt} · select the original Computer to retry`
          : record.typed.prompt,
      actions: [
        ...(credit?.action === "billing"
          ? [{ label: "Add credit", run: openBilling }]
          : []),
        ...(record.reference.computerId === computerId &&
        (record.failure === undefined || storedFailureRetryable(record.failure))
          ? [
              {
                label: credit ? "Try again" : "Retry",
                run: () => {
                  resume(record);
                },
              },
            ]
          : []),
        {
          label: "Dismiss",
          run: () => {
            discard(record);
          },
        },
      ],
    });
  }
  if (failed.length > 0)
    notices.push({
      key: `files:${failed.join("|")}`,
      group: "Images",
      tone: "error",
      short: "Couldn’t open images",
      title: "Couldn’t open some images",
      detail: failed.join(", "),
    });
  if (uploadError !== null)
    notices.push({
      key: `uploads:${uploadError}`,
      group: "Uploads",
      tone: "error",
      short: "Upload failed",
      title: "Couldn’t add images",
      detail: uploadError,
    });
  for (const item of uploads)
    if (item.status === "error" || item.status === "cancelled")
      notices.push({
        key: `upload:${item.id}:${item.status}`,
        group: "Uploads",
        tone: item.status === "error" ? "error" : "info",
        short: "Upload failed",
        title: `${item.file.name} wasn’t saved`,
        detail: item.message,
        actions: [
          {
            label: "Retry",
            run: () => {
              retryUpload(item.id);
            },
          },
        ],
      });
  return notices;
}
