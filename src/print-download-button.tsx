import { useEffect, useRef, type ReactNode } from "react";
import type {
  AppRoot,
  AppBrowserAction,
  AppBrowserActionOutcome,
} from "@fungi.computer/agar";
import { useMutation } from "@tanstack/react-query";
import { KeycapButton } from "@fungi.computer/caps/components/keycap";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@fungi.computer/caps/components/dropdown-menu";
import { toast } from "@fungi.computer/caps/components/toaster";
import { Download, MoreHorizontal } from "lucide-react";
import type { GallerySource } from "./media-gallery.js";
import {
  preparePrintDownload,
  describePrintDownloadError,
  describePrintDownloadRefusal,
} from "./prints-download.js";
import { reportCatchFailure } from "./log-event.js";

/** Prepare stripped bytes ahead of the click; retain host-save activation. */
export function PrintDownloadButton({
  source,
  app,
  presentation = "key",
  menuItems,
}: {
  source: GallerySource;
  app: AppRoot | null;
  /**
   * "key" is the Download keycap, "icon" a compact toolbar button.
   * "menu" puts Download first in a "More" menu, followed by `menuItems`;
   * preparation still starts on mount.
   */
  presentation?: "key" | "icon" | "menu";
  menuItems?: ReactNode;
}) {
  const active = useRef<AbortController | null>(null);
  const preparation = useMutation({
    gcTime: 0,
    mutationFn: async (controller: AbortController) => {
      const file = await preparePrintDownload(source, controller.signal);
      const bytes = new Uint8Array(await file.arrayBuffer());
      controller.signal.throwIfAborted();
      return {
        kind: "saveFile",
        name: file.name,
        mime: file.type,
        bytes,
      } satisfies AppBrowserAction;
    },
    onError: (cause, controller) => {
      if (!controller.signal.aborted)
        reportCatchFailure("prepare-print-download", cause);
    },
  });
  const { mutate: prepare, reset } = preparation;
  useEffect(() => {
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
    prepare(controller);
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
  const preparing = preparation.isIdle || preparation.isPending;
  const startDownload = () => {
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
  const title = preparing
    ? "Preparing download…"
    : download.isPending
      ? "Downloading…"
      : "Download";
  const disabled = !preparation.data || download.isPending;
  return (
    <>
      {presentation === "menu" ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <IconButton
                size="default"
                iconSize="md"
                icon={<MoreHorizontal />}
                aria-label="More"
                title="More"
              />
            }
          />
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={disabled}
              title={title}
              onSelect={startDownload}
            >
              Download
            </DropdownMenuItem>
            {menuItems}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : presentation === "icon" ? (
        <IconButton
          size="xs"
          iconSize="sm"
          aria-label="Download"
          title={title}
          disabled={disabled}
          aria-busy={preparing || download.isPending}
          icon={<Download />}
          onClick={startDownload}
        />
      ) : (
        <KeycapButton
          type="button"
          label="Download"
          aria-label="Download"
          title={title}
          disabled={disabled}
          aria-busy={preparing || download.isPending}
          icon={<Download size={16} aria-hidden="true" />}
          onClick={startDownload}
        />
      )}
    </>
  );
}
