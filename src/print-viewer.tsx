import {
  FILE_HANDOFF_NOTICE_KEY,
  typedFailureNotice,
} from "@fungi.computer/agar/notices";
import { Badge } from "@fungi.computer/caps/components/badge";
import { readComputerFile } from "@fungi.computer/agar/computer";
import {
  describeAppError,
  typedFailureMessage,
} from "@fungi.computer/agar/errors";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@fungi.computer/caps/components/dropdown-menu";
import { Screen, Surface } from "@fungi.computer/caps/components/surface";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { Loader } from "@fungi.computer/caps/components/loader";
import { FailureLine } from "@fungi.computer/caps/components/failure-line";
import { GenerationFrame } from "@fungi.computer/caps/components/generation-frame";
import { ScrollArea } from "@fungi.computer/caps/components/scroll-area";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  FolderInput,
  Info,
  Maximize,
  Minimize,
  MoreHorizontal,
  Scan,
  Trash2,
  X,
} from "lucide-react";
import { ViewerActions, type ViewerLibrary } from "./print-viewer-actions.js";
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

function notifyFullscreenFailure(cause: unknown) {
  notifyPrintsError(
    `Could not change fullscreen: ${cause instanceof Error ? cause.message : describeAppError(cause).message}`,
    "prints-fullscreen",
  );
}

/** Fullscreen includes the App's other dialog portals, and ends with this visit. */
function useViewerFullscreen() {
  const [active, setActive] = useState(false);
  const owned = useRef(false);
  const retired = useRef(false);
  useEffect(() => {
    retired.current = false;
    const changed = () => {
      setActive(document.fullscreenElement === document.documentElement);
    };
    changed();
    document.addEventListener("fullscreenchange", changed);
    return () => {
      retired.current = true;
      document.removeEventListener("fullscreenchange", changed);
      if (
        owned.current &&
        document.fullscreenElement === document.documentElement
      )
        void document.exitFullscreen().catch((cause: unknown) => {
          reportCatchFailure("fullscreen-print", cause);
          notifyFullscreenFailure(cause);
        });
    };
  }, []);
  return {
    active,
    toggle: async () => {
      try {
        if (document.fullscreenElement === document.documentElement) {
          await document.exitFullscreen();
          owned.current = false;
        } else {
          owned.current = true;
          await document.documentElement.requestFullscreen();
          if (
            retired.current &&
            document.fullscreenElement === document.documentElement
          )
            await document.exitFullscreen();
        }
      } catch (cause) {
        owned.current = false;
        reportCatchFailure("fullscreen-print", cause);
        notifyFullscreenFailure(cause);
      }
    },
  };
}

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

/** Caps' phone breakpoint: neighbours peek at the edges and the keys sit last. */
const phoneQuery = "(max-width: 640px)";

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = globalThis.matchMedia(query);
      list.addEventListener("change", notify);
      return () => {
        list.removeEventListener("change", notify);
      };
    },
    () => globalThis.matchMedia(query).matches,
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
          const title = "Inkcap couldn't open the file";
          // The desktop's notice, so it can go once the file does open.
          void source.connection.app.ui
            .notify(
              typedFailureNotice(title, cause, {
                key: FILE_HANDOFF_NOTICE_KEY,
                reach: "desktop",
              }),
            )
            .catch((error: unknown) => {
              reportCatchFailure("open-print-in-inkcap-notice", error);
              notifyPrintsError(
                typedFailureMessage(title, cause),
                "prints-inkcap-open",
              );
            });
        })
        .finally(() => {
          setPending(false);
        });
    },
  };
}

/** The existing file-open command stays an icon wherever there is a mouse. */
function InkcapAction({
  source,
}: {
  source: Extract<GallerySource, { kind: "computer" }>;
}) {
  const opener = useInkcapOpen(source);
  return (
    <IconButton
      size="xs"
      iconSize="sm"
      aria-label="Open in Inkcap"
      title="Open in Inkcap"
      icon={<ExternalLink />}
      disabled={opener.pending}
      onClick={opener.open}
    />
  );
}

/**
 * On touch four keys stay in the bar at a finger's size; the rest are here,
 * with Delete last and apart.
 */
function ViewerMoreMenu({
  library,
  actualSize,
  fullscreen,
  computer,
}: {
  library: ViewerLibrary | undefined;
  actualSize:
    { on: boolean; disabled: boolean; toggle: () => void } | undefined;
  fullscreen: ReturnType<typeof useViewerFullscreen> | undefined;
  computer: Extract<GallerySource, { kind: "computer" }> | null;
}) {
  const opener = useInkcapOpen(computer);
  if (
    !library?.onMove &&
    !library?.onDelete &&
    !actualSize &&
    !fullscreen &&
    !computer
  )
    return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(props) => (
          <IconButton
            {...props}
            size="xs"
            iconSize="sm"
            aria-label="More"
            title="More"
            icon={<MoreHorizontal />}
          />
        )}
      />
      <DropdownMenuContent>
        {library?.onMove ? (
          <DropdownMenuItem onSelect={library.onMove}>
            <FolderInput aria-hidden size={16} /> Move to collection
          </DropdownMenuItem>
        ) : null}
        {actualSize ? (
          <DropdownMenuItem
            disabled={actualSize.disabled}
            onSelect={actualSize.toggle}
          >
            <Scan aria-hidden size={16} />{" "}
            {actualSize.on ? "Fit to window" : "Actual size"}
          </DropdownMenuItem>
        ) : null}
        {fullscreen ? (
          <DropdownMenuItem
            onSelect={() => {
              void fullscreen.toggle();
            }}
          >
            {fullscreen.active ? (
              <Minimize aria-hidden size={16} />
            ) : (
              <Maximize aria-hidden size={16} />
            )}{" "}
            {fullscreen.active ? "Exit fullscreen" : "Fullscreen"}
          </DropdownMenuItem>
        ) : null}
        {computer ? (
          <DropdownMenuItem disabled={opener.pending} onSelect={opener.open}>
            <ExternalLink aria-hidden size={16} /> Open in Inkcap
          </DropdownMenuItem>
        ) : null}
        {library?.onDelete ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={library.onDelete}>
              <Trash2 aria-hidden size={16} /> Delete
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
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

/** The neighbours either side, so back and forward show where they lead. */
function Filmstrip({
  items,
  sequence,
  current,
  reach,
  onNavigate,
}: {
  items: readonly MediaMasonryItem[];
  sequence: readonly string[];
  current: string;
  reach: number;
  onNavigate: (key: string) => void;
}) {
  const index = sequence.indexOf(current);
  const keys = sequence.slice(Math.max(0, index - reach), index + reach + 1);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Centre the current frame along the strip only; never scroll the page.
    const row = strip.current;
    const frame = row?.querySelector("[aria-current]");
    if (row && frame instanceof HTMLElement)
      row.scrollLeft =
        frame.offsetLeft - (row.clientWidth - frame.offsetWidth) / 2;
  }, [current]);
  return (
    <div
      className="prints-filmstrip"
      ref={strip}
      role="group"
      aria-label="Nearby prints"
      data-print-filmstrip
    >
      {keys.map((candidate) => {
        const item = items.find((entry) => entry.key === candidate);
        const name = item?.path.split("/").at(-1) ?? "";
        return (
          <button
            key={candidate}
            type="button"
            className="prints-filmstrip-frame"
            aria-label={name}
            title={name}
            aria-current={candidate === current ? "true" : undefined}
            onClick={() => {
              onNavigate(candidate);
            }}
          >
            {item?.url && !isVideoPath(item.path) && !isAudioPath(item.path) ? (
              <img src={item.url} alt="" draggable={false} />
            ) : (
              <span className="prints-filmstrip-kind">
                {item ? mediaKindLabel(item.path) : ""}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Pointer travel, in px, that turns a drag into a step to the next print. */
const swipeDistance = 56;

/** One neighbour at the edge of the picture: its image, or an empty frame. */
function PeekSlide({ item }: { item: MediaMasonryItem | undefined }) {
  return (
    <div className="prints-viewer-slide" aria-hidden="true" data-peek-slide>
      {item?.url && !isVideoPath(item.path) && !isAudioPath(item.path) ? (
        <img src={item.url} alt="" draggable={false} />
      ) : null}
    </div>
  );
}

/**
 * The picture, with the prints either side peeking at the edges on a phone
 * and a swipe stepping to them. On a wide window it is just the picture.
 */
function ViewerTrack({
  peek,
  previous,
  next,
  onNavigate,
  children,
}: {
  peek: boolean;
  previous: MediaMasonryItem | undefined;
  next: MediaMasonryItem | undefined;
  onNavigate: (key: string) => void;
  children: ReactNode;
}) {
  const start = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);
  const finish = (dx: number) => {
    start.current = null;
    setDrag(0);
    if (Math.abs(dx) < swipeDistance) return;
    const target = dx > 0 ? previous : next;
    if (target) onNavigate(target.key);
  };
  return (
    <div
      className="prints-viewer-track-frame"
      data-peek={peek || undefined}
      onPointerDown={(event) => {
        if (
          !peek ||
          event.pointerType === "mouse" ||
          (event.target instanceof HTMLElement &&
            event.target.closest("video, button"))
        )
          return;
        start.current = event.clientX;
      }}
      onPointerMove={(event) => {
        if (start.current !== null) setDrag(event.clientX - start.current);
      }}
      onPointerUp={(event) => {
        if (start.current !== null) finish(event.clientX - start.current);
      }}
      onPointerCancel={() => {
        finish(0);
      }}
    >
      <div
        className="prints-viewer-track"
        data-dragging={drag !== 0 || undefined}
        // On a phone the track is shifted to centre the current print between
        // its peeking neighbours, then by the finger's travel.
        style={
          peek
            ? {
                transform: `translateX(calc(var(--peek) - (100% - 2 * var(--peek)) - var(--gap) + ${String(drag)}px))`,
              }
            : undefined
        }
      >
        {peek ? <PeekSlide item={previous} /> : null}
        <div className="prints-viewer-slide" data-current-slide>
          {children}
        </div>
        {peek ? <PeekSlide item={next} /> : null}
      </div>
    </div>
  );
}

/** Tall previous and next targets at the edges of the picture. */
function ViewerEdges({
  previous,
  next,
  onNavigate,
}: {
  previous: string | null;
  next: string | null;
  onNavigate: (key: string) => void;
}) {
  const edge = (
    side: "previous" | "next",
    target: string | null,
    icon: ReactNode,
    label: string,
    shortcut: string,
  ) =>
    target === null ? null : (
      <button
        type="button"
        className="prints-viewer-edge"
        data-side={side}
        aria-label={label}
        title={`${label} (${shortcut})`}
        aria-keyshortcuts={shortcut}
        onClick={() => {
          onNavigate(target);
        }}
      >
        <span className="prints-viewer-edge-key">{icon}</span>
      </button>
    );
  return (
    <div className="prints-viewer-edges">
      {edge(
        "previous",
        previous,
        <ArrowLeft aria-hidden size={18} />,
        "Previous print",
        "ArrowLeft",
      )}
      {edge(
        "next",
        next,
        <ArrowRight aria-hidden size={18} />,
        "Next print",
        "ArrowRight",
      )}
    </div>
  );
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
  libraryFor,
}: {
  items: readonly MediaMasonryItem[];
  images: readonly GalleryImage[];
  viewerKey: string | null;
  app: AppRoot | null;
  onNavigate: (key: string) => void;
  onClose: (lastKey: string) => void;
  /** The one information owner, mounted only when requested. */
  renderInfo: (image: GalleryImage, onClose: () => void) => ReactNode;
  libraryFor?: (image: GalleryImage) => ViewerLibrary | undefined;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const filesEditor = useFilesEditorInstalled(app);
  const phone = useMediaQuery(phoneQuery);
  const touch = useMediaQuery("(pointer: coarse)");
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
  // The filmstrip shows four either side (three on a phone): load them all.
  const reach = phone ? 3 : 4;
  useEffect(() => {
    if (key === null) return;
    const index = items.findIndex((candidate) => candidate.key === key);
    for (const candidate of items.slice(
      Math.max(0, index - reach),
      index + reach + 1,
    ))
      candidate.onVisible?.();
  }, [items, key, reach]);
  const fullscreen = useViewerFullscreen();
  // iPhone Safari has no fullscreen for a page, and a host may forbid it.
  const canFullscreen = document.fullscreenEnabled;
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
  const itemOf = (target: string | null) =>
    items.find((candidate) => candidate.key === target);
  const computer =
    image?.source.kind === "computer" && filesEditor ? image.source : null;
  const library = image ? libraryFor?.(image) : undefined;
  const still = !isVideoPath(item.path) && !isAudioPath(item.path);
  const toggleActualSize = () => {
    setActualSizeKey(actualSizeKey === key ? null : key);
  };
  const detailsOpen = infoKey === key && image !== undefined;
  const download = image ? (
    <Suspense fallback={null}>
      <PrintDownloadButton
        key={`${key}\n${image.url}`}
        source={image.source}
        app={app}
        presentation="icon"
      />
    </Suspense>
  ) : null;
  const moreDetails = detailsOpen
    ? renderInfo(image, () => {
        setInfoKey(null);
      })
    : null;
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
          className="prints-viewer-popup"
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
          <div
            className="prints-viewer-caption"
            data-print-viewer-caption
            role="toolbar"
            aria-label="Print viewer"
          >
            <DialogTitle
              className="prints-viewer-caption-name truncate text-xs font-normal"
              title={name}
            >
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
            <div className="prints-viewer-actions">
              <ViewerActions
                library={library}
                download={download}
                compact={touch}
              />
              <IconButton
                size="xs"
                iconSize="sm"
                aria-label={`${mediaKindLabel(item.path)} info`}
                title={`${mediaKindLabel(item.path)} info (I)`}
                aria-keyshortcuts="i"
                aria-expanded={detailsOpen}
                active={detailsOpen}
                icon={<Info />}
                disabled={!image}
                onClick={() => {
                  setInfoKey(infoKey === key ? null : key);
                }}
              />
              {touch ? (
                <ViewerMoreMenu
                  key={`${key}\n${image?.url ?? ""}`}
                  library={library}
                  actualSize={
                    still
                      ? {
                          on: actualSizeKey === key,
                          disabled: !item.url || Boolean(item.error),
                          toggle: toggleActualSize,
                        }
                      : undefined
                  }
                  fullscreen={canFullscreen ? fullscreen : undefined}
                  computer={computer}
                />
              ) : (
                <>
                  {still ? (
                    <IconButton
                      size="xs"
                      iconSize="sm"
                      aria-label="Actual size"
                      title="Actual size"
                      aria-pressed={actualSizeKey === key}
                      active={actualSizeKey === key}
                      icon={<Scan />}
                      disabled={!item.url || Boolean(item.error)}
                      onClick={toggleActualSize}
                    />
                  ) : null}
                  {canFullscreen ? (
                    <IconButton
                      size="xs"
                      iconSize="sm"
                      aria-label={
                        fullscreen.active ? "Exit fullscreen" : "Fullscreen"
                      }
                      title={
                        fullscreen.active ? "Exit fullscreen" : "Fullscreen"
                      }
                      aria-pressed={fullscreen.active}
                      icon={fullscreen.active ? <Minimize /> : <Maximize />}
                      onClick={() => {
                        void fullscreen.toggle();
                      }}
                    />
                  ) : null}
                  {computer ? (
                    <InkcapAction
                      key={`${key}\n${image?.url ?? ""}`}
                      source={computer}
                    />
                  ) : null}
                </>
              )}
              <IconButton
                size="xs"
                iconSize="sm"
                aria-label="Close viewer"
                title="Close viewer (Escape)"
                icon={<X />}
                onClick={close}
              />
            </div>
          </div>
          <div className="prints-viewer-body">
            <div className="prints-viewer-main">
              <Screen className="prints-viewer-frame">
                <div className="@container relative flex min-h-0 min-w-0 flex-1">
                  <ViewerTrack
                    peek={phone}
                    previous={itemOf(previousKey)}
                    next={itemOf(nextKey)}
                    onNavigate={navigate}
                  >
                    <PrintVisit
                      key={key}
                      item={item}
                      image={image}
                      actualSize={actualSizeKey === key}
                    />
                  </ViewerTrack>
                  <ViewerEdges
                    previous={previousKey}
                    next={nextKey}
                    onNavigate={navigate}
                  />
                </div>
              </Screen>
              <Filmstrip
                items={items}
                sequence={sequence}
                current={key}
                reach={reach}
                onNavigate={navigate}
              />
            </div>
            {detailsOpen ? (
              <div className="prints-viewer-details" data-viewer-details>
                {moreDetails}
              </div>
            ) : null}
          </div>
        </DialogPopup>
      </DialogPortal>
    </Dialog>
  );
}
