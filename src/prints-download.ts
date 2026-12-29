import type { AppBrowserActionRefusal } from "@fungi.computer/agar";
import {
  AppError,
  describeAppError,
  type ErrorDescription,
  type ErrorCopy,
} from "@fungi.computer/agar/errors";
import { readComputerFile } from "@fungi.computer/agar/computer";
import {
  type ProvenanceExportFailure,
  maximumPrintDownloadBytes,
  ProvenanceExportError,
  exportStoredMedia,
} from "@fungi.computer/darkroom/provenance";
import type { GallerySource } from "./media-gallery.js";

const tooLargeCopy = {
  title: "Image too large",
  message: "Download supports images up to 32 MiB. Choose a smaller image.",
} satisfies ErrorCopy;

/** Reads through the same admitted browser capability as the gallery. */
export async function preparePrintDownload(
  source: GallerySource,
  signal: AbortSignal,
): Promise<File> {
  const assertCurrent = () => {
    signal.throwIfAborted();
    if (
      source.kind === "computer" &&
      source.connection.app.context.get().computerId !== source.computerId
    )
      throw new AppError("Print Computer changed", {
        code: "SELECTION_CHANGED",
        retryable: false,
      });
  };
  assertCurrent();
  if (source.file.size > maximumPrintDownloadBytes)
    throw new ProvenanceExportError("too-large");
  const file =
    source.kind === "computer"
      ? await readComputerFile(
          source.connection.app.capabilities,
          { path: source.path },
          { signal },
        )
      : source.file;
  assertCurrent();
  const exported = await exportStoredMedia(
    file,
    source.kind === "computer" ? source.path : file.name,
  );
  assertCurrent();
  return exported;
}

/** Typed export refusals use the same trusted-copy shape as F5 SDK failures. */
export function describePrintDownloadError(cause: unknown): ErrorDescription {
  if (!(cause instanceof ProvenanceExportError))
    return describeAppError(cause, { FILE_TOO_LARGE: tooLargeCopy });
  const copies = {
    "too-large": tooLargeCopy,
    "invalid-image": {
      title: "Couldn't prepare the image",
      message:
        "Prints couldn't remove this image's private details. Choose another image.",
    },
    "unsupported-format": {
      title: "Download unavailable",
      message: "Prints cannot safely export this file format yet.",
    },
  } satisfies Record<ProvenanceExportFailure, ErrorCopy>;
  return { ...copies[cause.reason], retryable: false };
}

/** Host refusal stays distinct from a disconnected SDK session or export failure. */
export function describePrintDownloadRefusal(
  refusal: AppBrowserActionRefusal,
): ErrorDescription {
  const copies = {
    "no-user-gesture": {
      title: "Click to download",
      message: "Click Download in Prints to save this image.",
    },
    "too-large": tooLargeCopy,
    "invalid-request": {
      title: "Download unavailable",
      message:
        "The prepared image could not be saved. Reopen its information and try again.",
    },
    unavailable: {
      title: "Download unavailable",
      message:
        "The host cannot save files right now. Reopen Prints and try again.",
    },
    denied: {
      title: "Not downloaded",
      message:
        "The download was not allowed. Press Download again, or check your browser's download settings.",
    },
    busy: {
      title: "Download busy",
      message: "Wait for the current browser action to finish, then try again.",
    },
  } satisfies Record<AppBrowserActionRefusal["reason"], ErrorCopy>;
  return { ...copies[refusal.reason], retryable: false };
}
