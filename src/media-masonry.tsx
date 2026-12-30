import { canAnimate } from "@fungi.computer/caps/lib/motion";
// Retained from Botanical 73713b32490253a1cc9f160e74f232830a7d3683.
import { createIntervalTree } from "masonic";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { FailureLine } from "@fungi.computer/caps/components/failure-line";
import { GenerationFrame } from "@fungi.computer/caps/components/generation-frame";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { Loader } from "@fungi.computer/caps/components/loader";
import { Skeleton } from "@fungi.computer/caps/components/skeleton";
import { isGalleryReservation } from "./gallery-slots.js";
import { isAudioPath } from "./audio-media.js";
import { AudioTileFace, AudioTilePlay, AudioTileScope } from "./audio-tile.js";
import { isVideoPath, mediaKindLabel } from "./local-images.js";
import { Checkbox } from "@fungi.computer/caps/components/checkbox";
import {
  Check,
  Clock,
  Heart,
  ImagePlus,
  Info,
  Square,
  Upload,
} from "lucide-react";
import { usePendingPress } from "./pending-press.js";
import { TileMenuButton } from "./tile-menu-button.js";
import type { TileSize } from "./tile-size.js";

let tileMenuModule: Promise<typeof import("./tile-menu.js")> | undefined;
/** Loads the tile menu code once; called right after first paint and on the first touch of a tile's key. */
function loadTileMenu() {
  tileMenuModule ??= import("./tile-menu.js");
  return tileMenuModule;
}
const LazyTileMenu = lazy(() => import("./tile-menu.js"));

/** One decoded image in the retained wall. */
export type MediaMasonryItem = {
  height: number;
  key: string;
  onOpen: (path: string) => void;
  onVisible?: () => void;
  path: string;
  referenced?: boolean;
  selected?: boolean;
  referenceDisabled?: boolean;
  onToggleReference?: () => void;
  onInfo?: () => void;
  url: string;
  savedCopy?: boolean;
  width: number;
  /** Generated audio mode supplied by the recorded print, absent for uploads. */
  audioMode?: "voice" | "music";
  pending?: boolean;
  pendingLabel?: string;
  error?: string;
  /** What the print was asked for, so a failed tile says which one it was. */
  prompt?: string | undefined;
  onRetry?: () => void;
  onDismiss?: () => void;
  /** Present on a run Team credit refused: the tile's first key. */
  onBilling?: (() => void) | undefined;
  /** Stops this run only, while its tile is still generating. */
  onStop?: () => void;
  /** Where the print came from: its model and a clip's seconds, or an upload. */
  badge?: Readonly<{ label: string | null; seconds: number | null }>;
  /** The library folder a print sits in, shown where several folders mix. */
  folderCaption?: string | undefined;
  favorite?: boolean;
  onToggleFavorite?: () => void;
  onMove?: () => void;
  /** Deletes the print for good, after an Undo window. */
  onDelete?: () => void;
  /** In select mode a tile toggles instead of opening. */
  select?: Readonly<{
    active: boolean;
    checked: boolean;
    onToggle: () => void;
  }>;
};

/** Wall finish: one gutter between tiles and around the wall, in px. It is
 *  Caps' `--spacing-sm` (0.5rem) at the 16px root; masonic needs a number. */
const MASONRY_GAP = 8;
const MASONRY_FALLBACK_WIDTH = 320;

// The responsive count sets row density. Whole images share each row's
// height and divide its width by aspect, including the final row. Masonic's
// interval tree owns viewport lookup; flat keyed cells keep visit state.

/** A sparse wall has at most this many tiles. */
const SPARSE_TILE_LIMIT = 4;
/** Below this pane width the wall is a phone's. */
const PHONE_WIDTH = 640;

/** Desired row density scales with the pane and image count. Sparse sets
 *  use fewer images per row; the row owner shares a short final row across
 *  its neighbours so every row fills the width.
 *
 *  COLS_3_FLOOR (Levi 2026-08-24) — the pane at an EVEN split of a MacBook
 *  Air 13" (1440 logical), rail accounted: 720 - 64 (w-16). Derived, not
 *  magic — 3 columns should start a little below half the screen once the
 *  rail is taken. The wall measures its own region, so this is the real
 *  pane width at the 50/50 split. */
const COLS_3_FLOOR = 720 - 64; // 656
export function galleryRowCapacity(itemCount: number, width: number): number {
  if (itemCount <= 0 || !Number.isFinite(width) || width <= 0) return 0;
  if (itemCount === 1) return 1;
  if (itemCount <= SPARSE_TILE_LIMIT) {
    if (width < PHONE_WIDTH) return 1;
    return itemCount === 2 || width < COLS_3_FLOOR ? 2 : 3;
  }
  if (width >= 1280) return 4;
  if (width >= COLS_3_FLOOR) return 3;
  return 2;
}

function TileMedia({ item }: { item: MediaMasonryItem }): React.JSX.Element {
  if (isAudioPath(item.path)) return <AudioTileFace url={item.url} />;
  return isVideoPath(item.path) ? (
    <video
      aria-label={item.path}
      className="block h-full w-full object-cover"
      data-media-thumb
      loop
      muted
      playsInline
      src={item.url}
    />
  ) : (
    <img
      alt={item.path}
      className="block h-full w-full object-cover"
      data-media-thumb
      src={item.url}
    />
  );
}

/** Gallery actions are siblings of the image button, never nested controls. */
const TileBody = memo(function TileBody({
  item,
}: {
  item: MediaMasonryItem;
}): React.JSX.Element {
  const surface = useRef<HTMLDivElement>(null);
  useEffect(() => {
    item.onVisible?.();
  }, [item.onVisible]);
  // Once a tile reserves space for an upload or generation, including an
  // overwrite, its result develops inside the same GenerationFrame.
  const reservation = isGalleryReservation(item);
  const [reserved, setReserved] = useState(reservation);
  if (reservation && !reserved) setReserved(true);
  useLayoutEffect(() => {
    const element = surface.current;
    if (!element || item.pending || reserved || !canAnimate(element)) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (preference.matches) return;
    const motion = element.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 160,
      easing: "ease-out",
    });
    const finishOnPreferenceChange = () => {
      motion.finish();
    };
    preference.addEventListener("change", finishOnPreferenceChange);
    return () => {
      preference.removeEventListener("change", finishOnPreferenceChange);
      motion.cancel();
    };
  }, [item.key, item.pending, reserved]);
  return (
    <div
      ref={surface}
      className="prints-gallery-tile"
      data-referenced={item.referenced ? true : undefined}
    >
      {item.error ? (
        <div
          className="block h-full w-full overflow-hidden bg-base-200"
          data-media-failed
          aria-label={item.path.split("/").at(-1) ?? item.path}
        >
          <GenerationFrame
            status="failed"
            failure={
              <div className="flex max-w-full flex-col items-center gap-xs">
                {item.prompt ? (
                  <p className="m-0 max-w-full truncate px-md text-xs text-(--stipe-fg-muted)">
                    {item.prompt}
                  </p>
                ) : null}
                <FailureLine
                  density="tile"
                  message={item.error}
                  {...(item.onBilling && {
                    action: {
                      label: "Open Billing",
                      onClick: item.onBilling,
                    },
                  })}
                  onRetry={item.onRetry}
                  onDismiss={item.onDismiss}
                />
              </div>
            }
          />
        </div>
      ) : (
        <button
          className="block h-full w-full overflow-hidden bg-base-200 p-0 text-left"
          data-media-thumb-wrap
          type="button"
          disabled={item.pending}
          aria-pressed={item.select?.active ? item.select.checked : undefined}
          onClick={() => {
            if (item.select?.active) item.select.onToggle();
            else item.onOpen(item.path);
          }}
          onKeyDown={(event) => {
            if (
              event.key.toLowerCase() === "i" &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.altKey &&
              item.onInfo
            ) {
              event.preventDefault();
              item.onInfo();
            }
          }}
          aria-label={item.path.split("/").at(-1) ?? item.path}
        >
          {/* Media fills the tile edge to edge; the selection ring sits inside it. */}
          <div
            className="caps-item block! h-full w-full overflow-hidden rounded-none! border-0! bg-transparent! shadow-none! z-auto! -outline-offset-2!"
            data-selected={item.selected ?? false}
          >
            {item.pending || reserved ? (
              <GenerationFrame
                data-media-pending={item.pending ? "true" : undefined}
                indicator={
                  <div
                    className="prints-pending-loader"
                    data-run={
                      item.pending && (item.prompt || item.onStop)
                        ? ""
                        : undefined
                    }
                  >
                    <Loader
                      decorative
                      size="fill"
                      tone="accent"
                      variant="bloom"
                    />
                    {item.pending ? (
                      <p
                        data-generation-progress
                        className="prints-generation-progress"
                        aria-hidden="true"
                      >
                        {item.pendingLabel ?? "Preparing media…"}
                      </p>
                    ) : null}
                  </div>
                }
                label={item.pendingLabel ?? "Preparing image…"}
                status={item.pending ? "generating" : "done"}
              >
                {item.pending ? null : <TileMedia item={item} />}
              </GenerationFrame>
            ) : (
              <TileMedia item={item} />
            )}
          </div>
        </button>
      )}
      {item.pending && !item.error && (item.prompt || item.onStop) ? (
        // Which run this is, in the failed tile's small caption, with its Stop.
        // One bottom row keeps both clear of the loader at any tile width.
        <div className="prints-tile-run" data-media-run>
          {item.prompt ? (
            <p className="prints-tile-caption" data-media-caption>
              {item.prompt}
            </p>
          ) : null}
          {item.onStop ? (
            <IconButton
              aria-label="Stop"
              title="Stop"
              size="sm"
              variant="outline"
              iconSize="sm"
              className="prints-tile-stop"
              onClick={item.onStop}
              icon={<Square fill="currentColor" />}
            />
          ) : null}
        </div>
      ) : null}
      {!item.pending && !item.error ? <TileLibraryMarks item={item} /> : null}
      <div className="prints-gallery-tools">
        {!item.pending && !item.error ? <TileMenu item={item} /> : null}
        {!item.pending && item.onInfo ? (
          <IconButton
            className="prints-gallery-secondary"
            aria-label={`${mediaKindLabel(item.path)} info: ${item.path}`}
            title={`${mediaKindLabel(item.path)} info (I)`}
            aria-keyshortcuts="I"
            onClick={item.onInfo}
            icon={<Info />}
          />
        ) : null}
        {!item.pending && item.onToggleReference ? (
          <IconButton
            className="prints-gallery-reference prints-gallery-secondary"
            aria-label={`${item.referenced ? "Remove reference" : "Add reference"}: ${item.path}`}
            title={item.referenced ? "Remove reference" : "Add reference"}
            aria-pressed={item.referenced ?? false}
            disabled={item.referenceDisabled}
            onClick={item.onToggleReference}
            icon={item.referenced ? <Check /> : <ImagePlus />}
          />
        ) : null}
      </div>
    </div>
  );
});

/** A print's tile; an audio print's face and play key share one playback. */
const MediaTileView = memo(function MediaTileView({
  item,
}: {
  item: MediaMasonryItem;
}): React.JSX.Element {
  return isAudioPath(item.path) ? (
    <AudioTileScope url={item.url}>
      <TileBody item={item} />
    </AudioTileScope>
  ) : (
    <TileBody item={item} />
  );
});

const formatSeconds = (seconds: number): string => `${String(seconds)}s`;

/** Library marks over the picture: a favorite heart or select box on the left, the
 *  source badge below, and a menu of folder actions. Siblings of the open button. */
function TileLibraryMarks({
  item,
}: {
  item: MediaMasonryItem;
}): React.JSX.Element | null {
  const { select } = item;
  return (
    <>
      {isAudioPath(item.path) && item.url !== "" ? (
        <AudioTilePlay title={item.path.split("/").at(-1) ?? item.path} />
      ) : null}
      <div
        className="prints-tile-mark"
        data-checked={select?.active ? select.checked : undefined}
        data-favorite={item.favorite ? true : undefined}
      >
        {select?.active ? (
          <Checkbox
            appearance="compact"
            aria-label={`Select ${item.path}`}
            checked={select.checked}
            onChange={select.onToggle}
          />
        ) : item.onToggleFavorite ? (
          <IconButton
            aria-label={`${item.favorite ? "Unfavorite" : "Favorite"}: ${item.path}`}
            aria-pressed={item.favorite ?? false}
            className="prints-tile-heart"
            icon={<Heart fill={item.favorite ? "currentColor" : "none"} />}
            onClick={item.onToggleFavorite}
            title={item.favorite ? "Remove from favorites" : "Favorite"}
          />
        ) : null}
      </div>
      {item.savedCopy ? (
        <div className="prints-tile-badge" data-media-saved-version>
          Saved version
          {item.onRetry ? (
            <button
              type="button"
              className="prints-tile-badge-retry"
              onClick={item.onRetry}
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : item.badge ? (
        <div className="prints-tile-badge" data-media-badge>
          {item.badge.label === null ? (
            <>
              <Upload aria-hidden size={12} />
              <span>Upload</span>
            </>
          ) : (
            <>
              <span className="prints-tile-badge-model">
                {item.badge.label}
              </span>
              {item.badge.seconds === null ? null : (
                <>
                  <Clock aria-hidden size={12} />
                  <span>{formatSeconds(item.badge.seconds)}</span>
                </>
              )}
            </>
          )}
        </div>
      ) : null}
      {item.folderCaption ? (
        <div className="prints-tile-folder" title={item.folderCaption}>
          {item.folderCaption}
        </div>
      ) : null}
    </>
  );
}

/** The tile's folder actions, beside Image info in the hover tools. */
function TileMenu({
  item,
}: {
  item: MediaMasonryItem;
}): React.JSX.Element | null {
  const wanted = Boolean(item.onMove) && !item.select?.active;
  const { key: pressKey, handlers } = usePendingPress(
    () => void loadTileMenu(),
  );
  useEffect(() => {
    if (!wanted) return;
    const timer = setTimeout(() => void loadTileMenu(), 0);
    return () => {
      clearTimeout(timer);
    };
  }, [wanted]);
  if (!wanted) return null;
  return (
    <Suspense
      fallback={
        <TileMenuButton
          aria-haspopup="menu"
          className="btn caps-dropdown-trigger"
          aria-expanded="false"
          {...handlers}
          path={item.path}
        />
      }
    >
      <LazyTileMenu item={item} press={pressKey} />
    </Suspense>
  );
}

export type MediaFocus = {
  key: string;
  requestId: string;
  onFocus: () => void;
};

export type MediaScrollRef = {
  current: HTMLDivElement | null;
};

function useMediaRegionBox(
  regionRef: { current: HTMLElement | null },
  itemCount: number,
): { height: number; width: number } {
  const [regionBox, setRegionBox] = useState({ height: 0, width: 0 });
  const measure = useCallback(() => {
    const element = regionRef.current;
    if (!element) return;
    const next = { height: element.clientHeight, width: element.clientWidth };
    setRegionBox((previous) =>
      next.width === previous.width && next.height === previous.height
        ? previous
        : next,
    );
  }, [regionRef]);
  // The Library rail can appear in a parent commit without remounting this
  // gallery. Measure that layout before paint, rather than waiting for resize.
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    let disposed = false;
    let observer: ResizeObserver | undefined;
    // Host viewport changes need not render this React tree. ResizeObserver
    // runs before paint, but a batched React update can otherwise miss it.
    const measureBeforePaint = () => {
      flushSync(measure);
    };
    const observe = () => {
      const element = regionRef.current;
      if (!element) return;
      observer = new ResizeObserver(measureBeforePaint);
      observer.observe(element);
    };
    if (regionRef.current) observe();
    else {
      // A cached wall mounts inside the viewport whose ref its parent has
      // not attached yet. Complete that commit before measuring, before paint.
      queueMicrotask(() => {
        if (disposed) return;
        measureBeforePaint();
        observe();
      });
    }
    window.addEventListener("resize", measureBeforePaint);
    return () => {
      disposed = true;
      observer?.disconnect();
      window.removeEventListener("resize", measureBeforePaint);
    };
  }, [regionRef, itemCount, measure]);
  return regionBox;
}

function useMediaRegionScroll(
  scrollRef: MediaScrollRef,
  revealTarget: { current: number | null },
) {
  const [scrollTop, setScrollTop] = useState(0);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const onScroll = () => {
      const position = element.scrollTop;
      if (revealTarget.current === position) revealTarget.current = null;
      setScrollTop(position);
    };
    const finishReveal = () => {
      revealTarget.current = null;
    };
    // Native completion handles interrupted smooth scrolling too. Reaching
    // the target or user input also releases it on browsers without scrollend.
    const finishEvents = [
      "scrollend",
      "wheel",
      "touchstart",
      "pointerdown",
      "keydown",
    ];
    element.addEventListener("scroll", onScroll, { passive: true });
    for (const event of finishEvents)
      element.addEventListener(event, finishReveal, { passive: true });
    return () => {
      element.removeEventListener("scroll", onScroll);
      for (const event of finishEvents)
        element.removeEventListener(event, finishReveal);
    };
  }, [scrollRef, revealTarget]);
  return scrollTop;
}

type LayoutItem = Pick<MediaMasonryItem, "width" | "height" | "select">;

function mediaAspect(item: LayoutItem): number {
  const aspect = item.width / item.height;
  return Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
}

/** Full rows in gallery order, with no lonely final tile when rows can share.
 * Geometry and viewport lookup have one owner; media and its visit state stay
 * keyed by the original item, independent of row boundaries. */
function useMediaRows(
  items: LayoutItem[],
  paneWidth: number,
  paneHeight: number,
  tileSize: TileSize,
) {
  return useMemo(() => {
    const library = items.some((item) => item.select !== undefined);
    const fullWidth = Math.max(1, paneWidth - 2 * MASONRY_GAP);
    // Small tiles fit two more to a row, Large one fewer.
    const bias = tileSize === "s" ? 2 : tileSize === "l" ? -1 : 0;
    const columns = Math.min(
      Math.max(
        1,
        Math.min(
          items.length,
          galleryRowCapacity(items.length, paneWidth) + bias,
        ),
        library && items.length >= 2 ? 2 : 1,
      ),
      Math.max(1, Math.floor((fullWidth + MASONRY_GAP) / (MASONRY_GAP + 1))),
    );
    const only = items.length === 1 ? items[0] : undefined;
    const width =
      only && paneHeight > 2 * MASONRY_GAP
        ? Math.max(
            1,
            Math.min(
              fullWidth,
              Math.floor((paneHeight - 2 * MASONRY_GAP) * mediaAspect(only)),
            ),
          )
        : fullWidth;
    const rowCount = Math.ceil(items.length / columns);
    const perRow = rowCount ? Math.floor(items.length / rowCount) : 0;
    const extra = rowCount ? items.length % rowCount : 0;
    const boxes: {
      top: number;
      left: number;
      width: number;
      height: number;
    }[] = [];
    const intervals = createIntervalTree();
    let top = 0;
    let start = 0;
    for (let row = 0; row < rowCount; row += 1) {
      const count = perRow + (row < extra ? 1 : 0);
      const group = items.slice(start, start + count);
      const aspect = group.reduce((sum, item) => sum + mediaAspect(item), 0);
      const available = Math.max(1, width - (count - 1) * MASONRY_GAP);
      const height = Math.max(1, Math.round(available / aspect));
      let left = 0;
      group.forEach((item, offset) => {
        const cellWidth =
          offset === count - 1
            ? width - left
            : (available * mediaAspect(item)) / aspect;
        boxes.push({ top, left, width: cellWidth, height });
        intervals.insert(top, top + height, start + offset);
        left += cellWidth + MASONRY_GAP;
      });
      start += count;
      top += height + MASONRY_GAP;
    }
    return { boxes, intervals, height: Math.max(0, top - MASONRY_GAP), width };
  }, [items, paneWidth, paneHeight, tileSize]);
}

/** Each virtual cell preserves the image's aspect ratio. */
/** Under this a tile cannot hold two 44px touch keys and its badge without overlap. */
const SHORT_TILE_PX = 132;

const WallCell = memo(function WallCell({
  data,
  width,
  height,
}: {
  data: MediaMasonryItem;
  width: number;
  height: number;
}): React.JSX.Element {
  return (
    <div
      data-media-tile={data.key}
      data-short={height < SHORT_TILE_PX ? "" : undefined}
      style={{ height, width }}
    >
      <MediaTileView item={data} />
    </div>
  );
});

/** Focus only a mounted, ready tile; its virtual row may still be mounting. */
function focusGalleryTile(viewport: HTMLDivElement, key: string): boolean {
  const tile = Array.from(
    viewport.querySelectorAll<HTMLElement>("[data-media-tile]"),
  ).find((element) => element.dataset.mediaTile === key);
  const button = tile?.querySelector<HTMLButtonElement>(
    "[data-media-thumb-wrap]",
  );
  if (!button || button.disabled) return false;
  button.focus({ preventScroll: true });
  return true;
}

/** A responsive rebuild may replace the button the drawer would restore. */
function restoreGalleryTileFocus(
  viewport: HTMLDivElement,
  key: string,
  rememberWidth: () => void,
): void {
  const document = viewport.ownerDocument;
  if (
    document.activeElement !== document.body ||
    focusGalleryTile(viewport, key)
  ) {
    rememberWidth();
  }
}

/** Reveal a row tile inside the gallery's own viewport. */
function revealGalleryTile(
  viewport: HTMLDivElement,
  grid: Element,
  position: { top: number; height: number },
): number {
  const top =
    position.top +
    grid.getBoundingClientRect().top -
    viewport.getBoundingClientRect().top +
    viewport.scrollTop;
  if (
    top < viewport.scrollTop ||
    top + position.height > viewport.scrollTop + viewport.clientHeight
  ) {
    viewport.scrollTo({ top, behavior: "instant" });
  }
  return top;
}

function newGalleryReservationIndex(
  items: MediaMasonryItem[],
  known: ReadonlySet<string>,
): number {
  return items.findIndex(
    (item) => isGalleryReservation(item) && !known.has(item.key),
  );
}

/** Full rows own placement; the image region owns its scrolling viewport. */
const MediaMasonryWall = memo(function MediaMasonryWall({
  items,
  scrollRef,
  focus,
  tileSize,
  headed,
}: {
  items: MediaMasonryItem[];
  scrollRef: MediaScrollRef;
  focus?: MediaFocus;
  tileSize: TileSize;
  headed: boolean;
}): React.JSX.Element {
  const regionBox = useMediaRegionBox(scrollRef, items.length);
  const width = regionBox.width || MASONRY_FALLBACK_WIDTH;
  // One layout for every count: the same inset and gutter, tiles at their own
  // aspect. A lone picture with nothing above it is the only wall that is centred
  // and fitted to the window; every other wall starts at the top, newest first.
  const sole = !headed && items.length === 1 && regionBox.height > 0;
  const layout = useMediaRows(items, width, regionBox.height, tileSize);
  const revealTarget = useRef<number | null>(null);
  const scrollTop = useMediaRegionScroll(scrollRef, revealTarget);
  const knownTiles = useRef(new Set<string>());
  const focusedRequest = useRef<string | null>(null);
  const focusedWidth = useRef<number | null>(null);
  const previousWall = useRef<{
    items: MediaMasonryItem[];
    layout: typeof layout;
    width: number;
    height: number;
    position: number;
    anchor: string | null;
  } | null>(null);
  useLayoutEffect(() => {
    const previous = previousWall.current;
    const viewport = scrollRef.current;
    const position = viewport?.scrollTop ?? 0;
    const snapshot: NonNullable<typeof previousWall.current> = {
      items,
      layout,
      width,
      height: regionBox.height,
      position,
      anchor: null,
    };
    previousWall.current = snapshot;
    const grid = viewport?.querySelector("[data-media-grid]");
    if (
      !previous ||
      !viewport ||
      !grid ||
      position <= 0 ||
      revealTarget.current !== null ||
      previous.width !== width ||
      previous.height !== regionBox.height ||
      (focus && focusedRequest.current !== focus.requestId) ||
      newGalleryReservationIndex(items, knownTiles.current) >= 0
    )
      return;
    const offset =
      grid.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top +
      position;
    // Keep one print through a sequence of decodes. A user scroll chooses a
    // new anchor; our own adjustment is already recorded before its event fires.
    const held =
      Math.abs(previous.position - position) < 1 ? previous.anchor : null;
    let anchor =
      held === null
        ? -1
        : previous.items.findIndex((item) => item.key === held);
    // The print at the top of the window is the one being looked at: prints
    // landing above it, or a page appended below, reflow the rows around it
    // but never move it.
    if (anchor < 0) {
      previous.layout.boxes.some((box, index) => {
        if (
          box.top + offset < position + viewport.clientHeight &&
          box.top + box.height + offset > position
        ) {
          anchor = index;
          return true;
        }
        return false;
      });
    }
    const old = previous.layout.boxes.at(anchor);
    const key = previous.items.at(anchor)?.key;
    const index =
      key === undefined ? -1 : items.findIndex((item) => item.key === key);
    const next = index < 0 ? undefined : layout.boxes.at(index);
    if (anchor < 0 || !old || !next || key === undefined) return;
    snapshot.anchor = key;
    if (previous.layout === layout) return;
    const top = position + next.top - old.top;
    if (Math.abs(viewport.scrollTop - top) > 0.5)
      viewport.scrollTo({ top, behavior: "instant" });
    snapshot.position = viewport.scrollTop;
  }, [items, layout, width, regionBox.height, scrollRef, scrollTop, focus]);
  useEffect(() => {
    if (!focus) return;
    const alreadyFocused = focusedRequest.current === focus.requestId;
    if (alreadyFocused && focusedWidth.current === width) return;
    revealTarget.current = null;
    const viewport = scrollRef.current;
    const index = items.findIndex((item) => item.key === focus.key);
    const position = index < 0 ? undefined : layout.boxes.at(index);
    if (!viewport || !position || regionBox.height === 0) return;
    const grid = viewport.querySelector("[data-media-grid]");
    if (!grid) return;
    const top = revealGalleryTile(viewport, grid, position);
    if (alreadyFocused) {
      restoreGalleryTileFocus(viewport, focus.key, () => {
        focusedWidth.current = width;
      });
      return;
    }
    if (focusGalleryTile(viewport, focus.key)) {
      focusedRequest.current = focus.requestId;
      focusedWidth.current = width;
      focus.onFocus();
    } else {
      viewport.scrollTo({ top, behavior: "instant" });
    }
  }, [focus, items, regionBox.height, scrollRef, scrollTop, layout, width]);

  useEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport || regionBox.width === 0 || regionBox.height === 0) return;
    // Initial directory reads don't navigate. Only newly admitted reservations
    // do; progress, completion, retries and resize keep the user's position.
    // The wall is newest first, so the first new reservation is the newest.
    const index = newGalleryReservationIndex(items, knownTiles.current);
    knownTiles.current = new Set(items.map((item) => item.key));
    if (index < 0) return;
    // Use the row's position even when virtualization hasn't mounted the tile.
    const tile = layout.boxes.at(index);
    const grid = viewport.querySelector("[data-media-grid]");
    if (!tile || !grid) return;
    const offset =
      grid.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top +
      viewport.scrollTop;
    // Collection controls can precede even the first tile in the viewport.
    const top = offset + tile.top;
    const bottom = top + tile.height;
    if (
      top >= viewport.scrollTop &&
      bottom <= viewport.scrollTop + viewport.clientHeight
    )
      return;
    // The newest tile leads the wall: bring it to the top edge, not the middle.
    const revealTop = Math.min(
      Math.max(0, top - MASONRY_GAP),
      Math.max(0, viewport.scrollHeight - viewport.clientHeight),
    );
    revealTarget.current = viewport.scrollTop === revealTop ? null : revealTop;
    viewport.scrollTo({
      top: revealTop,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }, [items, regionBox.width, regionBox.height, scrollRef, layout]);

  const visible: number[] = [];
  const height = regionBox.height || MASONRY_FALLBACK_WIDTH;
  layout.intervals.search(
    Math.max(0, scrollTop - height),
    scrollTop + 2 * height,
    (index) => {
      visible.push(index);
    },
  );
  visible.sort((a, b) => a - b);
  const wall = (
    <div
      data-media-grid
      role="grid"
      style={{ position: "relative", height: layout.height, width: "100%" }}
    >
      {visible.map((index) => {
        const item = items.at(index);
        const box = layout.boxes.at(index);
        if (!item || !box) return null;
        return (
          <div
            key={item.key}
            role="gridcell"
            style={{
              position: "absolute",
              top: box.top,
              left: box.left,
              width: box.width,
            }}
          >
            <WallCell data={item} width={box.width} height={box.height} />
          </div>
        );
      })}
    </div>
  );
  // One stable wrapper keeps tiles mounted as the count changes.
  return (
    <div
      data-media-sole={sole ? "" : undefined}
      style={{
        boxSizing: "border-box",
        padding: MASONRY_GAP,
        ...(sole
          ? {
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              minHeight: regionBox.height,
            }
          : undefined),
      }}
    >
      <div
        style={{
          width: sole ? layout.width : "100%",
        }}
      >
        {wall}
      </div>
    </div>
  );
});

const loadingTiles: LayoutItem[] = Array.from({ length: 6 }, () => ({
  width: 4,
  height: 3,
}));

/**
 * The wait for the wall. Picture tiles stand only for a library that is there:
 * until that is known (`known`), a new Team sees two plain lines rather than
 * six pictures that never come.
 */
export function MediaGalleryLoading({
  tileSize,
  known,
}: {
  tileSize: TileSize;
  known: boolean;
}): React.JSX.Element {
  return known ? (
    <WallLoading tileSize={tileSize} />
  ) : (
    <section
      data-media-loading="asking"
      aria-busy="true"
      role="status"
      aria-label="Loading prints"
      className="grid gap-sm p-xl"
    >
      <span className="sr-only">Loading prints…</span>
      <Skeleton className="block h-4 w-24 motion-reduce:animate-none" />
      <Skeleton className="block h-4 w-1/2 motion-reduce:animate-none" />
    </section>
  );
}

/** First-load placeholders use the wall's own row and viewport geometry. */
function WallLoading({ tileSize }: { tileSize: TileSize }): React.JSX.Element {
  const regionRef = useRef<HTMLElement>(null);
  const region = useMediaRegionBox(regionRef, loadingTiles.length);
  const layout = useMediaRows(
    loadingTiles,
    region.width || MASONRY_FALLBACK_WIDTH,
    region.height,
    tileSize,
  );
  return (
    <section
      ref={regionRef}
      data-media-loading
      aria-busy="true"
      role="status"
      aria-label="Loading prints"
      style={{ padding: MASONRY_GAP }}
    >
      <span className="sr-only">Loading prints…</span>
      <div style={{ position: "relative", height: layout.height }}>
        {layout.boxes.map((box, index) => (
          <Skeleton
            key={index}
            className="block rounded-box motion-reduce:animate-none"
            style={{ position: "absolute", ...box }}
          />
        ))}
      </div>
    </section>
  );
}

/** The caller owns file access, references, and URL lifetime. */
export function MediaMosaic({
  items,
  scrollRef,
  focus,
  tileSize = "m",
  headed = false,
}: {
  items: MediaMasonryItem[];
  scrollRef: MediaScrollRef;
  focus?: MediaFocus;
  /** The person's thumbnail size: a column bias on the justified rows. */
  tileSize?: TileSize;
  /** Something sits above the wall, so its first print starts under it. */
  headed?: boolean;
}): React.JSX.Element {
  return (
    <section data-media-mosaic>
      <MediaMasonryWall
        items={items}
        scrollRef={scrollRef}
        focus={focus}
        tileSize={tileSize}
        headed={headed}
      />
    </section>
  );
}
