import { Badge } from "@fungi.computer/caps/components/badge";
import { readComputerFile } from "@fungi.computer/agar/computer";
import { describeAppError } from "@fungi.computer/agar/errors";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { AppRoot } from "@fungi.computer/agar";
import {
  Dialog,
  DialogBackdrop,
  DialogPopup,
  DialogPortal,
  DialogTitle,
} from "@fungi.computer/caps/components/dialog";
import { Screen, Surface } from "@fungi.computer/caps/components/surface";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { KeycapButton } from "@fungi.computer/caps/components/keycap";
import { DropdownMenuItem } from "@fungi.computer/caps/components/dropdown-menu";
import { Loader } from "@fungi.computer/caps/components/loader";
import { FailureLine } from "@fungi.computer/caps/components/failure-line";
import { GenerationFrame } from "@fungi.computer/caps/components/generation-frame";
import { ScrollArea } from "@fungi.computer/caps/components/scroll-area";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Info,
  Maximize,
  X,
} from "lucide-react";
import { isGalleryReservation } from "./gallery-slots.js";
import type { MediaMasonryItem } from "./media-masonry.js";
import {
  galleryImageKey,
  openInInkcap,
  useFilesEditorInstalled,
  type GalleryImage,
  type GallerySource,
} from "./media-gallery.js";
import {
  resolveViewerKey,
  step,
  viewerSequence,
} from "./print-viewer-model.js";
import { AudioViewerStage } from "./audio-viewer-stage.js";
import { isAudioPath } from "./audio-media.js";
import {
  decodeLocalMedia,
  isVideoPath,
  mediaKindLabel,
} from "./local-images.js";
import { notifyPrintsError } from "./prints-error-toast.js";
import { reportCatchFailure } from "./log-event.js";

const PrintDownloadButton = lazy(async () => {
  const module = await import("./print-download-button.js");
  return { default: module.PrintDownloadButton };
});

function ViewerVideo({
  url,
  path,
  onError,
  autoPlay,
  aiVoice,
}: {
  aiVoice: boolean;
  url: string;
  path: string;
  onError: (url: string) => void;
  autoPlay: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let disposed = false;
    if (autoPlay)
      void video.play().catch((cause: unknown) => {
        if (
          disposed ||
          (cause instanceof DOMException &&
            (cause.name === "NotAllowedError" || cause.name === "AbortError"))
        )
          return;
        reportCatchFailure("play-print-video", cause);
        onError(url);
      });
    return () => {
      disposed = true;
      video.pause();
    };
  }, [url, onError, autoPlay]);
  return (
    <>
      <video
        ref={ref}
        src={url}
        aria-label={path}
        controls
        playsInline
        preload="auto"
        className="block max-h-full max-w-full object-contain"
        onError={() => {
          onError(url);
        }}
      />
      {aiVoice ? (
        <Badge className="absolute left-md top-md" size="sm" variant="quiet">
          AI voice
        </Badge>
      ) : null}
    </>
  );
}

/** Render state belongs to one visit, not the mounted gallery's URL lifetime. */
function PrintStage({
  item,
  actualSize,
  autoPlay,
  generating,
}: {
  item: MediaMasonryItem;
  actualSize: boolean;
  autoPlay: boolean;
  generating: boolean;
}) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const pendingLabel = item.pendingLabel ?? "Loading print…";
  const label = generating ? "Not saved" : "Prints can’t show this file";
  const picture = (
    <img
      key={item.url}
      src={item.url}
      alt={item.path}
      decoding="async"
      width={actualSize ? item.width : undefined}
      height={actualSize ? item.height : undefined}
      className={
        actualSize
          ? "block max-w-none"
          : "block max-h-full max-w-full object-contain"
      }
      onLoad={() => {
        setLoadedUrl(item.url);
      }}
      onError={() => {
        setFailedUrl(item.url);
      }}
    />
  );
  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden"
      data-print-viewer-stage
    >
      {item.error || failedUrl === item.url ? (
        <GenerationFrame
          status="failed"
          className="h-full w-full"
          failure={
            <div className="flex max-w-full flex-col items-center gap-sm px-md text-center">
              <p className="max-w-full break-words text-sm">{item.path}</p>
              <FailureLine
                density="tile"
                message={item.error ? `${label}: ${item.error}` : label}
                onRetry={item.onRetry}
                onDismiss={item.onDismiss}
              />
            </div>
          }
        />
      ) : isAudioPath(item.path) && item.url ? (
        <AudioViewerStage facts={{ url: item.url, mode: item.audioMode }} />
      ) : isVideoPath(item.path) && item.url ? (
        <ViewerVideo
          aiVoice={item.audioMode === "voice"}
          url={item.url}
          path={item.path}
          onError={setFailedUrl}
          autoPlay={autoPlay}
        />
      ) : item.url ? (
        <>
          {actualSize ? (
            <ScrollArea
              className="h-full w-full"
              role="region"
              aria-label="Actual-size print"
              tabIndex={0}
              data-print-viewer-scroll
            >
              {picture}
            </ScrollArea>
          ) : (
            picture
          )}
          {loadedUrl !== item.url ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader label="Loading print" variant="bloom" />
            </div>
          ) : null}
        </>
      ) : (
        <GenerationFrame
          status="generating"
          label={pendingLabel}
          className="h-full w-full"
          indicator={
            <div
              aria-hidden="true"
              className="flex max-w-full flex-col items-center gap-sm px-md text-center"
            >
              <Loader decorative variant="bloom" />
              <p className="text-sm">{pendingLabel}</p>
            </div>
          }
        />
      )}
    </div>
  );
}

/** Completion can add an original-image wrapper without starting a new visit. */
function PrintVisit({
  item,
  image,
  actualSize,
}: {
  item: MediaMasonryItem;
  image: GalleryImage | undefined;
  actualSize: boolean;
}) {
  // Waiting for a reservation is not a new gesture when its result arrives.
  const generating = isGalleryReservation(item);
  const [awaitedGeneration, setAwaitedGeneration] = useState(generating);
  if (generating && !awaitedGeneration) setAwaitedGeneration(true);
  const stage = (original?: GalleryImage) => (
    <PrintStage
      item={
        original
          ? {
              ...item,
              url: original.url,
              width: original.width,
              height: original.height,
            }
          : item
      }
      actualSize={actualSize}
      autoPlay={!awaitedGeneration}
      generating={generating}
    />
  );
  return image ? <OriginalPrint image={image}>{stage}</OriginalPrint> : stage();
}

/** Caps' phone breakpoint: the toolbar keeps one row by folding actions into More. */
const phoneQuery = "(max-width: 640px)";

function usePhoneToolbar(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = globalThis.matchMedia(phoneQuery);
      query.addEventListener("change", notify);
      return () => {
        query.removeEventListener("change", notify);
      };
    },
    () => globalThis.matchMedia(phoneQuery).matches,
    () => false,
  );
}

function useInkcapOpen(
  source: Extract<GallerySource, { kind: "computer" }> | null,
) {
  const [pending, setPending] = useState(false);
  return {
    pending,
    open: () => {
      if (!source) return;
      setPending(true);
      void openInInkcap(source)
        .catch((cause: unknown) => {
          reportCatchFailure("open-print-in-inkcap", cause);
          notifyPrintsError(
            `Could not open ${source.path} in Inkcap.`,
            "prints-inkcap-open",
          );
        })
        .finally(() => {
          setPending(false);
        });
    },
  };
}

/** Image actions: Download and Open in Inkcap as keys, or one More menu on a phone. */
function ImageActions({
  source,
  app,
  inkcap,
  phone,
}: {
  source: GallerySource;
  app: AppRoot | null;
  inkcap: boolean;
  phone: boolean;
}) {
  const computer = source.kind === "computer" && inkcap ? source : null;
  const opener = useInkcapOpen(computer);
  return (
    <>
      <Suspense fallback={null}>
        <PrintDownloadButton
          source={source}
          app={app}
          presentation={phone ? "menu" : "key"}
          menuItems={
            computer ? (
              <DropdownMenuItem
                disabled={opener.pending}
                onSelect={opener.open}
              >
                Open in Inkcap
              </DropdownMenuItem>
            ) : undefined
          }
        />
      </Suspense>
      {computer && !phone ? (
        <KeycapButton
          label="Open in Inkcap"
          icon={<ExternalLink />}
          disabled={opener.pending}
          onClick={opener.open}
        />
      ) : null}
    </>
  );
}

/** Read original pixels before a full view or an image operation consumes them. */
export function OriginalPrint({
  image,
  children,
  onClose,
}: {
  image: GalleryImage;
  children: (image: GalleryImage) => ReactNode;
  onClose?: () => void;
}) {
  const source = image.source;
  const [original, setOriginal] = useState<GalleryImage>();
  const [error, setError] = useState<string>();
  const needsOriginal =
    source.kind === "computer" &&
    !isVideoPath(source.path) &&
    !isAudioPath(source.path);
  useEffect(() => {
    if (!needsOriginal) return;
    if (source.connection.app.context.get().computerId !== source.computerId)
      return;
    const controller = new AbortController();
    let url: string | undefined;
    setOriginal(undefined);
    setError(undefined);
    const context = source.connection.app.context.subscribe((next) => {
      if (next.computerId !== source.computerId) controller.abort();
    });
    const lifecycle = source.connection.app.lifecycle.subscribe((state) => {
      if (
        state === "disconnected" ||
        state === "disposing" ||
        state === "disposed"
      )
        controller.abort();
    });
    void (async () => {
      const file = await readComputerFile(
        source.connection.app.capabilities,
        { path: source.path },
        { signal: controller.signal },
      );
      controller.signal.throwIfAborted();
      url = URL.createObjectURL(file);
      const media = await decodeLocalMedia(file, url);
      if (!controller.signal.aborted)
        setOriginal({ ...media, source: { ...source, file: media.file } });
    })().catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      const message = describeAppError(cause).message;
      setError(message);
      notifyPrintsError(
        message,
        `viewer-read:${source.computerId}:${source.path}`,
      );
    });
    return () => {
      controller.abort();
      context();
      lifecycle();
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [needsOriginal, source]);
  if (!needsOriginal) return children(image);
  if (!original) {
    const loading = error ? null : (
      <Loader label="Loading original image" variant="bloom" />
    );
    return onClose ? (
      <Surface className="prints-info-drawer">
        <div
          className="prints-info-scroll"
          role="region"
          aria-label="Image information"
        >
          <IconButton
            aria-label="Close image information"
            title="Close image information"
            icon={<X />}
            onClick={onClose}
          />
          {loading}
        </div>
      </Surface>
    ) : (
      loading
    );
  }
  return children(original);
}

/** One full-window dialog over the current wall, never a snapshot of its URLs. */
export function PrintViewer({
  items,
  images,
  viewerKey,
  app,
  onNavigate,
  onClose,
  renderInfo,
}: {
  items: readonly MediaMasonryItem[];
  images: readonly GalleryImage[];
  viewerKey: string | null;
  app: AppRoot | null;
  onNavigate: (key: string) => void;
  onClose: (lastKey: string) => void;
  renderInfo: (image: GalleryImage, onClose: () => void) => ReactNode;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const filesEditor = useFilesEditorInstalled(app);
  const phone = usePhoneToolbar();
  const sequence = viewerSequence(items);
  const previous = useRef(sequence);
  const key =
    viewerKey === null
      ? null
      : resolveViewerKey(sequence, viewerKey, previous.current);
  useEffect(() => {
    previous.current = sequence;
    if (viewerKey === null || key === viewerKey) return;
    if (key === null) onClose(viewerKey);
    else onNavigate(key);
  }, [sequence, key, viewerKey, onClose, onNavigate]);
  useEffect(() => {
    if (key === null) return;
    const index = items.findIndex((candidate) => candidate.key === key);
    for (const candidate of items.slice(Math.max(0, index - 1), index + 2))
      candidate.onVisible?.();
  }, [items, key]);
  const [infoKey, setInfoKey] = useState<string | null>(null);
  const [actualSizeKey, setActualSizeKey] = useState<string | null>(null);
  useEffect(() => {
    setActualSizeKey(null);
  }, [key]);
  useEffect(() => {
    setInfoKey(null);
  }, [viewerKey]);
  const item = items.find((candidate) => candidate.key === key);
  const image = images.find((candidate) => galleryImageKey(candidate) === key);
  if (!item || key === null) return null;
  const previousKey = step(sequence, key, -1);
  const nextKey = step(sequence, key, 1);
  const name = item.path.split("/").at(-1) ?? item.path;
  const close = () => {
    onClose(key);
  };
  const navigate = (target: string | null) => {
    if (target !== null) onNavigate(target);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPortal>
        <DialogBackdrop />
        <DialogPopup
          ref={popup}
          size="fill"
          initialFocus={popup}
          finalFocus={false}
          className="flex min-h-0 flex-col gap-sm"
          onKeyDown={(event) => {
            if (
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              (event.target instanceof HTMLElement &&
                event.target.closest(
                  "input, textarea, select, video, [data-print-viewer-scroll], [contenteditable=true]",
                ))
            )
              return;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              navigate(event.key === "ArrowLeft" ? previousKey : nextKey);
            } else if (event.key.toLowerCase() === "i" && image) {
              event.preventDefault();
              setInfoKey(infoKey === key ? null : key);
            }
          }}
        >
          <Screen className="prints-viewer-frame">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="prints-viewer-caption" data-print-viewer-caption>
                <DialogTitle className="prints-viewer-caption-name truncate text-xs font-normal">
                  {name}
                </DialogTitle>
                <span
                  className="prints-viewer-caption-position"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  <span className="sr-only">{name}, </span>
                  {sequence.indexOf(key) + 1} of {sequence.length}
                </span>
              </div>
              <div className="@container relative flex min-h-0 min-w-0 flex-1">
                <PrintVisit
                  key={key}
                  item={item}
                  image={image}
                  actualSize={actualSizeKey === key}
                />
                {infoKey === key && image
                  ? renderInfo(image, () => {
                      setInfoKey(null);
                    })
                  : null}
              </div>
            </div>
          </Screen>
          <div className="prints-viewer-actions">
            <IconButton
              size="default"
              iconSize="md"
              aria-label="Previous print"
              title="Previous print (Left arrow)"
              aria-keyshortcuts="ArrowLeft"
              icon={<ArrowLeft />}
              disabled={previousKey === null}
              onClick={() => {
                navigate(previousKey);
              }}
            />
            <IconButton
              size="default"
              iconSize="md"
              aria-label="Next print"
              title="Next print (Right arrow)"
              aria-keyshortcuts="ArrowRight"
              icon={<ArrowRight />}
              disabled={nextKey === null}
              onClick={() => {
                navigate(nextKey);
              }}
            />
            <IconButton
              size="default"
              iconSize="md"
              aria-label={`${mediaKindLabel(item.path)} info`}
              title={`${mediaKindLabel(item.path)} info (I)`}
              aria-keyshortcuts="i"
              aria-expanded={infoKey === key}
              icon={<Info />}
              disabled={!image}
              onClick={() => {
                setInfoKey(infoKey === key ? null : key);
              }}
            />
            {!isVideoPath(item.path) && !isAudioPath(item.path) ? (
              <IconButton
                size="default"
                iconSize="md"
                aria-label="Actual size"
                title="Actual size"
                aria-pressed={actualSizeKey === key}
                active={actualSizeKey === key}
                icon={<Maximize />}
                disabled={!item.url || Boolean(item.error)}
                onClick={() => {
                  setActualSizeKey(actualSizeKey === key ? null : key);
                }}
              />
            ) : null}
            {image ? (
              <ImageActions
                key={`${key}\n${image.url}`}
                source={image.source}
                app={app}
                inkcap={filesEditor}
                phone={phone}
              />
            ) : null}
            <IconButton
              size="default"
              iconSize="md"
              aria-label="Close viewer"
              title="Close viewer (Escape)"
              icon={<X />}
              onClick={close}
            />
          </div>
        </DialogPopup>
      </DialogPortal>
    </Dialog>
  );
}
