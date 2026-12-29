import { useEffect, useRef } from "react";
import type {
  AppRoot,
  AppBrowserAction,
  AppBrowserActionOutcome,
} from "@fungi.computer/agar";
import { useMutation } from "@tanstack/react-query";
import { toast } from "@fungi.computer/caps/components/toaster";
import type { GallerySource } from "./media-gallery.js";
import {
  preparePrintDownload,
  describePrintDownloadError,
  describePrintDownloadRefusal,
} from "./prints-download.js";
import { reportCatchFailure } from "./log-event.js";

/**
 * Saving one print: the bytes are prepared ahead of the press, so the host's
 * save keeps the person's click. A null source prepares nothing yet.
 */
export function usePrintDownload(
  source: GallerySource | null,
  app: AppRoot | null,
) {
  const active = useRef<AbortController | null>(null);
  const preparation = useMutation({
    gcTime: 0,
    mutationFn: async ({
      print,
      controller,
    }: {
      print: GallerySource;
      controller: AbortController;
    }) => {
      const file = await preparePrintDownload(print, controller.signal);
      const bytes = new Uint8Array(await file.arrayBuffer());
      controller.signal.throwIfAborted();
      return {
        kind: "saveFile",
        name: file.name,
        mime: file.type,
        bytes,
      } satisfies AppBrowserAction;
    },
    onError: (cause, { controller }) => {
      if (!controller.signal.aborted)
        reportCatchFailure("prepare-print-download", cause);
    },
  });
  const { mutate: prepare, reset } = preparation;
  useEffect(() => {
    if (source === null) return;
    const controller = new AbortController();
    active.current = controller;
    const cancel = () => {
      controller.abort();
      reset();
    };
    const context = app?.context.subscribe((value) => {
      if (source.kind === "computer" && value.computerId !== source.computerId)
        cancel();
    });
    const lifecycle = app?.lifecycle.subscribe((state) => {
      if (
        state === "disconnected" ||
        state === "disposing" ||
        state === "disposed"
      )
        cancel();
    });
    prepare({ print: source, controller });
    return () => {
      context?.();
      lifecycle?.();
      controller.abort();
      if (active.current === controller) active.current = null;
    };
  }, [source, app, prepare, reset]);
  const download = useMutation({
    gcTime: 0,
    mutationFn: (outcome: Promise<AppBrowserActionOutcome>) => outcome,
    onError: (cause) => {
      reportCatchFailure("download-print", cause);
    },
  });
  const cause = preparation.error ?? download.error;
  const failure = cause
    ? describePrintDownloadError(cause)
    : download.data?.kind === "refused"
      ? describePrintDownloadRefusal(download.data)
      : null;
  // A failure is said once in the shared toast, never as text that reflows the panel.
  const failureText = failure ? `${failure.title}. ${failure.message}` : null;
  // Every failed attempt is its own toast, closed when the failure clears or
  // this print goes away. Sonner cannot re-show an id it is still closing: the
  // Toaster merges the new toast into the leaving one and keeps its `delete`
  // flag, so a failure shown again for a print returned to never appeared.
  useEffect(() => {
    if (failureText === null) return;
    const id = toast.error(failureText, {
      toasterId: "prints-generation-notices",
    });
    return () => {
      toast.dismiss(id);
    };
  }, [failureText]);
  const preparing =
    source !== null && (preparation.isIdle || preparation.isPending);
  const start = () => {
    if (
      preparation.data &&
      !download.isPending &&
      !active.current?.signal.aborted
    ) {
      // Start the host request in the click, before mutation bookkeeping
      // can yield or disable the focused button.
      const outcome = app
        ? app.ui.requestBrowserAction(preparation.data)
        : Promise.resolve<AppBrowserActionOutcome>({
            kind: "refused",
            reason: "unavailable",
          });
      download.mutate(outcome);
    }
  };
  return {
    start,
    title: preparing
      ? "Preparing download…"
      : download.isPending
        ? "Downloading…"
        : "Download",
    disabled: !preparation.data || download.isPending,
    busy: preparing || download.isPending,
  };
}
