import { useEffect, useRef, useState, type RefObject } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { MoreHorizontal, Plus } from "lucide-react";
import { failureMessage } from "@fungi.computer/agar/errors";
import { queryKeys } from "@fungi.computer/agar/query";
import { EmptyState } from "@fungi.computer/caps/blocks/empty-state";
import { Button } from "@fungi.computer/caps/components/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@fungi.computer/caps/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@fungi.computer/caps/components/dropdown-menu";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { Input } from "@fungi.computer/caps/components/input";
import { Loader } from "@fungi.computer/caps/components/loader";
import {
  Status,
  type StatusProps,
} from "@fungi.computer/caps/components/status";
import {
  reorderKeyAttribute,
  useListMotion,
} from "@fungi.computer/caps/lib/reorder-motion";
import { ClipFrame } from "./episode-clip.js";
import {
  clock,
  deleteEpisode,
  listEpisodes,
  movedTo,
  newEpisode,
  orderShots,
  readEpisode,
  whyNoClip,
  type BoardShot,
  type Episode,
  type EpisodeHost,
} from "./episode-client.js";
import { ShotForm } from "./episode-shot-form.js";
import type { EpisodePlace } from "./episode-place.js";
import { notifyPrintsError } from "./prints-error-toast.js";
import "./episodes.css";

/** How often an open board is read again while a take is being made. */
const makingPollMs = 5000;

const marks = {
  making: { label: "Making", tone: "info" },
  picked: { label: "Picked", tone: "success" },
  refused: { label: "Refused", tone: "error" },
  failed: { label: "Failed", tone: "error" },
  choose: { label: "Pick a take", tone: "warning" },
  empty: { label: "No takes yet", tone: "neutral" },
} satisfies Record<
  BoardShot["status"],
  Readonly<{ label: string; tone: StatusProps["tone"] }>
>;

const plural = (count: number, word: string) =>
  `${String(count)} ${word}${count === 1 ? "" : "s"}`;

const failed = (what: string, cause: unknown) => {
  notifyPrintsError(failureMessage(what, cause), "prints-episodes");
};

/**
 * Focus what a move between views arrives at: a tile's id, "" for the first,
 * null when nothing moved. A tile that is gone leaves it on the "new" one.
 */
function useArrivalFocus(
  list: RefObject<HTMLElement | null>,
  arrive: string | null,
  ready: boolean,
) {
  useEffect(() => {
    if (arrive === null || !ready) return;
    const tiles = [
      ...(list.current?.querySelectorAll<HTMLElement>("[data-focus]") ?? []),
    ];
    const tile =
      arrive === ""
        ? tiles[0]
        : (tiles.find((entry) => entry.getAttribute("data-focus") === arrive) ??
          tiles.find((entry) => entry.getAttribute("data-focus") === "new"));
    tile?.focus();
  }, [list, arrive, ready]);
}

/** A read that failed says why, with the retry in place. */
function ReadFailure({
  title,
  cause,
  retry,
}: Readonly<{ title: string; cause: unknown; retry: () => void }>) {
  return (
    <EmptyState
      variant="list"
      role="status"
      title={title}
      description={failureMessage(title, cause)}
      actionList={[{ label: "Try again", onSelect: retry }]}
    />
  );
}

function NewEpisodeDialog({
  host,
  open,
  onClose,
  onMade,
}: Readonly<{
  host: EpisodeHost;
  open: boolean;
  onClose: () => void;
  onMade: (episode: Episode) => void;
}>) {
  const [name, setName] = useState("");
  const make = useMutation({
    mutationFn: () => newEpisode(host, name.trim()),
    onSuccess: (made) => {
      setName("");
      onMade(made);
    },
    onError: (cause) => {
      failed("Couldn't make the episode", cause);
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New episode</DialogTitle>
        </DialogHeader>
        <form
          className="prints-episode-new"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() !== "" && !make.isPending) make.mutate();
          }}
        >
          <label htmlFor="prints-episode-name">
            Name. Its clips are saved in a collection with this name.
          </label>
          <Input
            className="input-sm"
            id="prints-episode-name"
            autoFocus
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <Button
            type="submit"
            size="sm"
            disabled={name.trim() === "" || make.isPending}
          >
            Make episode
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The list is read newest first, from the top. */
const firstPage: Awaited<ReturnType<typeof listEpisodes>>["next"] = null;

function EpisodeList({
  host,
  arrive,
  onPlace,
  onCount,
}: Readonly<{
  host: EpisodeHost;
  arrive: string | null;
  onPlace: (place: EpisodePlace) => void;
  onCount: (count: string | null) => void;
}>) {
  const [naming, setNaming] = useState(false);
  const query = useInfiniteQuery({
    queryKey: queryKeys.of(host.app, "prints", "episodes", host.computerId),
    queryFn: ({ pageParam }) => listEpisodes(host, pageParam),
    initialPageParam: firstPage,
    getNextPageParam: (page) => page.next ?? undefined,
    refetchOnMount: "always",
  });
  const episodes = query.data?.pages.flatMap((page) => page.episodes) ?? [];
  const count = query.data
    ? `${plural(episodes.length, "episode")}${query.hasNextPage ? " loaded" : ""}`
    : null;
  useEffect(() => {
    onCount(count);
  }, [count, onCount]);
  const list = useRef<HTMLUListElement>(null);
  useArrivalFocus(list, arrive, query.data !== undefined);
  if (query.isPending) return <Loader label="Loading episodes" />;
  if (query.error && !query.data)
    return (
      <ReadFailure
        title="Couldn't load episodes"
        cause={query.error}
        retry={() => void query.refetch()}
      />
    );
  const open = (episodeId: string, name: string) => {
    onPlace({ episode: { id: episodeId, name } });
  };
  return (
    <>
      <ul ref={list} className="prints-episode-grid" aria-label="Episodes">
        {episodes.map((entry) => (
          <li key={entry.episodeId}>
            <button
              type="button"
              className="prints-episode-tile"
              data-focus={entry.episodeId}
              onClick={() => {
                open(entry.episodeId, entry.name);
              }}
            >
              <span className="prints-episode-strip">
                {entry.thumbnails.map((path) => (
                  <ClipFrame key={path} host={host} path={path} />
                ))}
              </span>
              <span className="prints-episode-line">
                <b>{entry.name}</b>
                <span className="prints-episode-muted">
                  {entry.pickedCount} of {plural(entry.shotCount, "shot")} ·{" "}
                  {clock(entry.totalSeconds)}
                </span>
              </span>
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            className="prints-episode-tile"
            data-new=""
            data-focus="new"
            onClick={() => {
              setNaming(true);
            }}
          >
            <span className="prints-episode-strip">
              <Plus aria-hidden />
            </span>
            <span className="prints-episode-line">
              <b>New episode</b>
              <span className="prints-episode-muted">A list of shots</span>
            </span>
          </button>
        </li>
      </ul>
      {query.hasNextPage ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void query.fetchNextPage()}
        >
          Show older episodes
        </Button>
      ) : null}
      <NewEpisodeDialog
        host={host}
        open={naming}
        onClose={() => {
          setNaming(false);
        }}
        onMade={(made) => {
          setNaming(false);
          open(made.episodeId, made.name);
        }}
      />
    </>
  );
}

function ShotTile({
  host,
  shot,
  number,
  last,
  onOpen,
  onStep,
  onDrag,
  onDrop,
}: Readonly<{
  host: EpisodeHost;
  shot: BoardShot;
  number: number;
  last: boolean;
  onOpen: () => void;
  onStep: (delta: -1 | 1) => void;
  onDrag: () => void;
  onDrop: () => void;
}>) {
  const mark = marks[shot.status];
  return (
    <li
      className="prints-shot-item"
      {...{ [reorderKeyAttribute]: shot.shotId }}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", shot.name);
        onDrag();
      }}
      onDragOver={(event) => {
        event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        onDrop();
      }}
    >
      <button
        type="button"
        className="prints-shot-tile"
        data-focus={shot.shotId}
        onClick={onOpen}
      >
        <span
          className="prints-shot-picture"
          data-making={shot.status === "making" ? "" : undefined}
        >
          {shot.poster === null ? (
            shot.status === "making" && (
              <span className="prints-shot-working" aria-hidden />
            )
          ) : (
            <ClipFrame host={host} path={shot.poster} />
          )}
          <span className="prints-shot-chip">{number}</span>
          <span className="prints-shot-chip" data-end="">
            {clock(shot.seconds)}
          </span>
        </span>
        <span className="prints-shot-name">{shot.name}</span>
        <span className="prints-shot-line">
          <Status
            appearance="plain"
            size="compact"
            tone={mark.tone}
            motion={shot.status === "making" ? "pulse" : undefined}
            label={mark.label}
          />
          {shot.takeCount > 0 ? (
            <span className="prints-episode-muted">
              {plural(shot.takeCount, "take")}
            </span>
          ) : null}
        </span>
        {shot.status === "refused" || shot.status === "failed" ? (
          <span className="prints-shot-reason">
            {whyNoClip(shot.status, shot.reason)}
          </span>
        ) : null}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <IconButton
              className="prints-shot-menu"
              aria-label={`Actions for shot ${String(number)}, ${shot.name}`}
              icon={<MoreHorizontal />}
              iconSize="sm"
              size="xs"
              variant="ghost"
            />
          }
        />
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={onOpen}>Edit shot</DropdownMenuItem>
          <DropdownMenuItem
            disabled={number === 1}
            onSelect={() => {
              onStep(-1);
            }}
          >
            Move earlier
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={last}
            onSelect={() => {
              onStep(1);
            }}
          >
            Move later
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** How long a new confirm ignores a press that was meant for the menu. */
const confirmAfterMs = 500;

/** The episode's own menu; deleting it is confirmed in the page. */
function EpisodeActions({
  onDelete,
}: Readonly<{ onDelete: () => Promise<void> }>) {
  const [step, setStep] = useState<"closed" | "asking" | "kept">("closed");
  const askedAt = useRef(0);
  const remove = useMutation({
    mutationFn: onDelete,
    onError: (cause) => {
      failed("Couldn't delete the episode", cause);
    },
  });
  if (step === "asking")
    return (
      <div
        className="prints-episode-bar prints-episode-confirm"
        role="group"
        aria-label="Delete this episode?"
      >
        <span>Delete this episode? Its clips stay.</span>
        {/* Away from the menu item's spot, where a second tap lands. */}
        <Button
          size="sm"
          variant="destructive"
          disabled={remove.isPending}
          onClick={() => {
            if (Date.now() - askedAt.current >= confirmAfterMs) remove.mutate();
          }}
        >
          Delete episode
        </Button>
        <Button
          autoFocus
          size="sm"
          variant="ghost"
          disabled={remove.isPending}
          onClick={() => {
            setStep("kept");
          }}
        >
          Keep episode
        </Button>
      </div>
    );
  return (
    <div className="prints-episode-bar">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <IconButton
              autoFocus={step === "kept"}
              aria-label="Episode actions"
              icon={<MoreHorizontal />}
              iconSize="sm"
              size="xs"
              variant="ghost"
            />
          }
        />
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              askedAt.current = Date.now();
              setStep("asking");
            }}
          >
            Delete episode
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Board({
  host,
  episodeId,
  place,
  arrive,
  onPlace,
  onCount,
}: Readonly<{
  host: EpisodeHost;
  episodeId: string;
  place: EpisodePlace;
  arrive: string | null;
  onPlace: (place: EpisodePlace) => void;
  onCount: (count: string | null) => void;
}>) {
  const client = useQueryClient();
  const key = queryKeys.of(
    host.app,
    "prints",
    "episode",
    host.computerId,
    episodeId,
  );
  const query = useQuery({
    queryKey: key,
    queryFn: () => readEpisode(host, episodeId),
    refetchOnMount: "always",
    refetchInterval: (current) =>
      current.state.data?.shots.some((shot) => shot.status === "making")
        ? makingPollMs
        : false,
  });
  const list = useRef<HTMLOListElement>(null);
  const dragged = useRef<string | null>(null);
  const shots = query.data?.shots ?? [];
  const order = shots.map((shot) => shot.shotId);
  const settle = useListMotion(list, order);
  const count = query.data ? plural(shots.length, "shot") : null;
  useEffect(() => {
    onCount(count);
  }, [count, onCount]);
  // One save at a time, in the order the moves were made.
  const reorder = useMutation({
    scope: { id: `prints-order-${episodeId}` },
    mutationFn: (ids: readonly string[]) => orderShots(host, episodeId, ids),
    onError: async (cause) => {
      failed("Couldn't move the shot, so the old order is back", cause);
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const arrange = async (ids: readonly string[]) => {
    if (ids === order) return;
    await client.cancelQueries({ queryKey: key });
    const before = client.getQueryData<Episode>(key);
    if (!before) return;
    client.setQueryData<Episode>(key, {
      ...before,
      shots: ids.flatMap(
        (id) => before.shots.find((shot) => shot.shotId === id) ?? [],
      ),
    });
    reorder.mutate(ids, {
      onError: () => {
        client.setQueryData(key, before);
      },
    });
  };
  useArrivalFocus(list, arrive, query.data !== undefined);
  if (query.isPending) return <Loader label="Loading the episode" />;
  if (!query.data)
    return (
      <ReadFailure
        title="Couldn't load the episode"
        cause={query.error}
        retry={() => void query.refetch()}
      />
    );
  const { name } = query.data;
  const at = { id: episodeId, name };
  const back = () => {
    void client.invalidateQueries({ queryKey: key });
    onPlace({ episode: at });
  };
  const editing = place.shot;
  if (editing)
    return (
      <ShotForm
        host={host}
        episodeId={episodeId}
        shotId={editing.id}
        previousShotId={editing.id === undefined ? order.at(-1) : undefined}
        onDone={back}
        onDeleted={back}
      />
    );
  return (
    <>
      <EpisodeActions
        onDelete={async () => {
          await deleteEpisode(host, episodeId);
          // The list is read again, without the one that is gone.
          client.removeQueries({
            queryKey: queryKeys.of(
              host.app,
              "prints",
              "episodes",
              host.computerId,
            ),
          });
          onPlace({});
        }}
      />
      <ol
        ref={list}
        className="prints-episode-grid"
        aria-label={`Shots in ${name}`}
        onDragStartCapture={settle}
      >
        {shots.map((shot, index) => (
          <ShotTile
            key={shot.shotId}
            host={host}
            shot={shot}
            number={index + 1}
            last={index === shots.length - 1}
            onOpen={() => {
              onPlace({
                episode: at,
                shot: { id: shot.shotId, name: shot.name },
              });
            }}
            onStep={(delta) => {
              // The menu offers no step past either end.
              void arrange(movedTo(order, shot.shotId, order[index + delta]));
            }}
            onDrag={() => {
              dragged.current = shot.shotId;
            }}
            onDrop={() => {
              if (dragged.current !== null)
                void arrange(movedTo(order, dragged.current, shot.shotId));
              dragged.current = null;
            }}
          />
        ))}
        <li>
          <button
            type="button"
            className="prints-shot-tile"
            data-new=""
            data-focus="new"
            onClick={() => {
              onPlace({ episode: at, shot: { name: "New shot" } });
            }}
          >
            <span className="prints-shot-picture">
              <Plus aria-hidden />
            </span>
            <span className="prints-shot-name">Add a shot</span>
          </button>
        </li>
      </ol>
    </>
  );
}

/** The Episodes view: the list, one episode's board, or one shot. */
export function EpisodesView({
  host,
  place,
  onPlace,
  onCount,
}: Readonly<{
  host: EpisodeHost;
  place: EpisodePlace;
  onPlace: (place: EpisodePlace) => void;
  /** What the window's status bar says is open. */
  onCount: (count: string | null) => void;
}>) {
  // Where the view came from says where focus goes.
  const [trail, setTrail] = useState<{
    place: EpisodePlace;
    from: EpisodePlace | null;
  }>({ place, from: null });
  if (trail.place !== place) setTrail({ place, from: trail.place });
  const { from } = trail;
  const toBoard =
    from === null
      ? null
      : from.episode?.id !== place.episode?.id
        ? ""
        : from.shot
          ? (from.shot.id ?? "new")
          : null;
  return (
    <div className="prints-episodes">
      {place.episode ? (
        <Board
          key={place.episode.id}
          host={host}
          episodeId={place.episode.id}
          place={place}
          arrive={toBoard}
          onPlace={onPlace}
          onCount={onCount}
        />
      ) : (
        <EpisodeList
          host={host}
          arrive={from?.episode?.id ?? null}
          onPlace={onPlace}
          onCount={onCount}
        />
      )}
    </div>
  );
}
