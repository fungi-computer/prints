import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Heart, MoreHorizontal, Pause, Play, Square } from "lucide-react";
import type { AppRoot } from "@fungi.computer/agar";
import { readComputerFile } from "@fungi.computer/agar/computer";
import { AppError } from "@fungi.computer/agar/errors";
import { AudioWaveformView } from "@fungi.computer/caps/components/audio-waveform";
import { Button } from "@fungi.computer/caps/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@fungi.computer/caps/components/dropdown-menu";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { Loader } from "@fungi.computer/caps/components/loader";
import {
  useAudioPlayerState,
  type AudioPlayerState,
  type AudioPlayerStore,
} from "@fungi.computer/caps/lib/audio-player";
import {
  formatDuration,
  useWaveform,
} from "@fungi.computer/caps/lib/audio-waveform";
import { AUDIO_MODE_LABELS } from "./audio-composer-mode.js";
import { reportWaveformFailure } from "./audio-media.js";
import type { FileDescription } from "./library-methods.js";
import type { GallerySource } from "./media-gallery.js";
import type { MediaMasonryItem } from "./media-masonry.js";
import { trackDay, trackId, type PrintTrack } from "./music-track.js";
import { usePrintDownload } from "./use-print-download.js";

/** Bars a row's waveform draws. */
const rowBars = 48;

export type MusicViewProps = Readonly<{
  /** The open list's audio prints, with the Library's actions on them. */
  items: readonly MediaMasonryItem[];
  player: AudioPlayerStore<PrintTrack>;
  app: AppRoot;
  computerId: string;
  describe: (path: string) => FileDescription | undefined;
  /** The loaded print at a path, once its file has been read. */
  sourceFor: (path: string) => GallerySource | undefined;
  /** When the Computer says a file changed; 0 or absent when unknown. */
  modifiedAt: (path: string) => number | undefined;
}>;

/** A file Prints can play: listed or loaded, not still being made or failed. */
const playable = (item: MediaMasonryItem): boolean =>
  item.error === undefined &&
  (item.pending !== true || item.onVisible !== undefined);

const fileName = (path: string): string => path.split("/").at(-1) ?? path;

/** What the list calls a track: what was asked for, or else its file name. */
function trackTitle(
  item: MediaMasonryItem,
  facts: FileDescription | undefined,
): string {
  const asked = (facts?.prompt ?? item.prompt)?.trim().split("\n")[0]?.trim();
  return asked === undefined || asked === "" ? fileName(item.path) : asked;
}

/** The words beside a title: what made it. */
function trackWords(facts: FileDescription | undefined): string {
  if (facts === undefined) return "";
  if (facts.kind === null) return "File";
  return [
    facts.audioMode === null ? null : AUDIO_MODE_LABELS[facts.audioMode],
    facts.modelLabel,
  ]
    .filter((word) => word !== null)
    .join(" · ");
}

/** What a row can ask of its print. Stable, so typing elsewhere redraws none. */
type RowActions = Readonly<{
  toggle: (key: string) => void;
  run: (key: string, action: RowAction) => void;
}>;
type RowAction =
  | "onOpen"
  | "onVisible"
  | "onToggleFavorite"
  | "onInfo"
  | "onMove"
  | "onDelete"
  | "onBilling"
  | "onRetry"
  | "onDismiss"
  | "onStop";

/**
 * The Music view's list: one 32px row for each audio print. The wall's items
 * are remade whenever the pane renders, so a row is handed only the values it
 * draws and reaches its item's actions by key.
 */
export function MusicView(props: MusicViewProps): React.JSX.Element {
  const latest = useRef(props);
  latest.current = props;
  const [actions] = useState((): RowActions => {
    const trackFor = (item: MediaMasonryItem): PrintTrack => {
      const { app, computerId, describe, sourceFor } = latest.current;
      const facts = describe(item.path);
      return {
        id: trackId(computerId, item.path),
        computerId,
        path: item.path,
        title: trackTitle(item, facts),
        durationSeconds: facts?.durationSeconds ?? undefined,
        source:
          sourceFor(item.path)?.file ??
          (async () => {
            if (app.context.get().computerId !== computerId)
              throw new AppError(
                "Computer selection changed. Select the original Computer and try again.",
                { code: "SELECTION_CHANGED", retryable: false },
              );
            return readComputerFile(app.capabilities, { path: item.path }, {});
          }),
      };
    };
    const find = (key: string) =>
      latest.current.items.find((item) => item.key === key);
    return {
      toggle: (key) => {
        const item = find(key);
        if (item)
          latest.current.player.toggle(
            trackFor(item),
            latest.current.items.filter(playable).map(trackFor),
          );
      },
      run: (key, action) => {
        const item = find(key);
        if (action === "onOpen") item?.onOpen(item.path);
        else item?.[action]?.();
      },
    };
  });
  const { app, computerId, player } = props;
  return (
    <ul className="prints-tracks" aria-label="Tracks">
      {props.items.map((item) => {
        if (!playable(item)) {
          const typed = item.prompt?.trim() ?? "";
          return (
            <UnfinishedRow
              key={item.key}
              rowKey={item.key}
              title={typed === "" ? fileName(item.path) : typed}
              failed={item.error !== undefined}
              state={item.error ?? item.pendingLabel}
              billing={item.onBilling !== undefined}
              retry={item.onRetry !== undefined}
              dismiss={item.onDismiss !== undefined}
              stop={item.onStop !== undefined}
              actions={actions}
            />
          );
        }
        const facts = props.describe(item.path);
        return (
          <TrackRow
            key={item.key}
            rowKey={item.key}
            path={item.path}
            url={item.url}
            title={trackTitle(item, facts)}
            words={trackWords(facts)}
            durationSeconds={facts?.durationSeconds ?? undefined}
            made={facts?.createdAt ?? props.modifiedAt(item.path)}
            favorite={item.favorite === true}
            unloaded={item.pending === true && item.onVisible !== undefined}
            canFavorite={item.onToggleFavorite !== undefined}
            canInfo={item.onInfo !== undefined}
            canMove={item.onMove !== undefined}
            canDelete={item.onDelete !== undefined}
            source={props.sourceFor(item.path)}
            app={app}
            computerId={computerId}
            player={player}
            actions={actions}
          />
        );
      })}
    </ul>
  );
}

/** A track still being made, or one whose run failed. */
const UnfinishedRow = memo(function UnfinishedRow({
  rowKey,
  title,
  failed,
  state,
  billing,
  retry,
  dismiss,
  stop,
  actions,
}: Readonly<{
  rowKey: string;
  title: string;
  failed: boolean;
  state: string | undefined;
  billing: boolean;
  retry: boolean;
  dismiss: boolean;
  stop: boolean;
  actions: RowActions;
}>) {
  const act = (action: RowAction) => () => {
    actions.run(rowKey, action);
  };
  return (
    <li className="prints-track" data-unfinished>
      {failed ? <span /> : <Loader decorative size="sm" variant="wander" />}
      <span className="prints-track-title" title={title}>
        {title}
      </span>
      <span
        className="prints-track-state"
        data-failed={failed || undefined}
        role="status"
        title={state}
      >
        {state ?? "Making…"}
      </span>
      <span className="prints-track-actions">
        {billing ? (
          <Button size="xs" variant="ghost" onClick={act("onBilling")}>
            Add credit
          </Button>
        ) : null}
        {retry ? (
          <Button size="xs" variant="ghost" onClick={act("onRetry")}>
            Retry
          </Button>
        ) : null}
        {dismiss ? (
          <Button size="xs" variant="ghost" onClick={act("onDismiss")}>
            Dismiss
          </Button>
        ) : null}
        {stop ? (
          <IconButton
            aria-label={`Stop ${title}`}
            icon={<Square />}
            iconSize="sm"
            title="Stop"
            onClick={act("onStop")}
          />
        ) : null}
      </span>
    </li>
  );
});

/** Ask for a row's file once it scrolls into view. */
function useLoadWhenSeen(wanted: boolean, load: () => void) {
  const row = useRef<HTMLLIElement>(null);
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    const element = row.current;
    if (!wanted || !element) return;
    const observer = new IntersectionObserver(
      (seen) => {
        if (seen.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          latest.current();
        }
      },
      { rootMargin: "128px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [wanted]);
  return row;
}

const TrackRow = memo(function TrackRow({
  rowKey,
  path,
  url,
  title,
  words,
  durationSeconds,
  made,
  favorite,
  unloaded,
  canFavorite,
  canInfo,
  canMove,
  canDelete,
  source,
  app,
  computerId,
  player,
  actions,
}: Readonly<{
  rowKey: string;
  path: string;
  url: string;
  title: string;
  words: string;
  durationSeconds: number | undefined;
  made: number | undefined;
  favorite: boolean;
  /** Listed, with its file not read yet. */
  unloaded: boolean;
  canFavorite: boolean;
  canInfo: boolean;
  canMove: boolean;
  canDelete: boolean;
  source: GallerySource | undefined;
  app: AppRoot;
  computerId: string;
  player: AudioPlayerStore<PrintTrack>;
  actions: RowActions;
}>) {
  const row = useLoadWhenSeen(unloaded, () => {
    actions.run(rowKey, "onVisible");
  });
  const id = trackId(computerId, path);
  const loaded = useAudioPlayerState(
    player,
    useCallback(
      (state: AudioPlayerState<PrintTrack>) => state.track?.id === id,
      [id],
    ),
  );
  const playing = useAudioPlayerState(
    player,
    useCallback(
      (state: AudioPlayerState<PrintTrack>) =>
        state.track?.id === id && state.playing,
      [id],
    ),
  );
  const progress = useAudioPlayerState(
    player,
    useCallback(
      (state: AudioPlayerState<PrintTrack>) =>
        state.track?.id === id && state.duration > 0
          ? state.time / state.duration
          : 0,
      [id],
    ),
  );
  const waveform = useWaveform(url, rowBars, undefined);
  const seconds =
    durationSeconds ??
    (waveform.status === "ready" ? waveform.durationSeconds : undefined);
  return (
    <li
      ref={row}
      className="prints-track"
      data-track={path}
      data-loaded={loaded || undefined}
      onDoubleClick={(event) => {
        if (event.target instanceof Element && !event.target.closest("button"))
          actions.run(rowKey, "onOpen");
      }}
    >
      <IconButton
        aria-label={`${playing ? "Pause" : "Play"} ${title}`}
        icon={playing ? <Pause /> : <Play />}
        iconSize="sm"
        onClick={() => {
          actions.toggle(rowKey);
        }}
      />
      <span className="prints-track-title" title={title}>
        {title}
      </span>
      <span className="prints-track-words" title={words}>
        {words}
      </span>
      <span className="prints-track-wave">
        <AudioWaveformView
          bars={rowBars}
          onFailure={reportWaveformFailure}
          progress={progress}
          url={url}
        />
      </span>
      <span className="prints-track-length">
        {seconds === undefined ? "" : formatDuration(seconds)}
      </span>
      <span className="prints-track-day">
        {made === undefined || made === 0 ? "" : trackDay(made)}
      </span>
      {canFavorite ? (
        <IconButton
          active={favorite}
          aria-label={`${favorite ? "Unfavorite" : "Favorite"} ${title}`}
          aria-pressed={favorite}
          icon={<Heart fill={favorite ? "currentColor" : "none"} />}
          iconSize="sm"
          onClick={() => {
            actions.run(rowKey, "onToggleFavorite");
          }}
        />
      ) : (
        <span />
      )}
      <TrackMenu
        rowKey={rowKey}
        actions={actions}
        app={app}
        canInfo={canInfo}
        canMove={canMove}
        canDelete={canDelete}
        source={source}
        title={title}
      />
    </li>
  );
});

function TrackMenu({
  rowKey,
  actions,
  canInfo,
  canMove,
  canDelete,
  source,
  app,
  title,
}: Readonly<{
  rowKey: string;
  actions: RowActions;
  canInfo: boolean;
  canMove: boolean;
  canDelete: boolean;
  source: GallerySource | undefined;
  app: AppRoot;
  title: string;
}>) {
  // The file is prepared once the menu has been opened, not for every row.
  const [opened, setOpened] = useState(false);
  const download = usePrintDownload(opened ? (source ?? null) : null, app);
  const choose = (action: RowAction) => () => {
    actions.run(rowKey, action);
  };
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) {
          setOpened(true);
          actions.run(rowKey, "onVisible");
        }
      }}
    >
      <DropdownMenuTrigger
        render={
          <IconButton
            aria-label={`Actions for ${title}`}
            icon={<MoreHorizontal />}
            iconSize="sm"
          />
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          disabled={download.disabled}
          title={download.title}
          onSelect={download.start}
        >
          Download
        </DropdownMenuItem>
        {canInfo ? (
          <DropdownMenuItem onSelect={choose("onInfo")}>
            Details
          </DropdownMenuItem>
        ) : null}
        {canMove ? (
          <DropdownMenuItem onSelect={choose("onMove")}>
            Move to…
          </DropdownMenuItem>
        ) : null}
        {canDelete ? (
          <DropdownMenuItem onSelect={choose("onDelete")}>
            Delete
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
