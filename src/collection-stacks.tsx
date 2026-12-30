import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@fungi.computer/caps/components/button";
import { FolderCog, FolderPlus, ImagePlus } from "lucide-react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import type { AppRoot } from "@fungi.computer/agar";
import { useComputerId } from "@fungi.computer/agar/react";
import { readComputerFile } from "@fungi.computer/agar/computer";
import { galleryKeys } from "./media-gallery-query.js";
import { listCollections } from "./library-methods.js";
import type { RelativeFolder } from "./library-view.js";

/** Pointer travel, in px, that counts as a swipe rather than a tap. */
const swipeDistance = 24;

/** The card on top after a swipe: a swipe left deals the next card, right the one before. */
export function dealtCard(top: number, dx: number, cards: number): number {
  if (cards < 2 || Math.abs(dx) <= swipeDistance) return top;
  return (top + (dx < 0 ? 1 : cards - 1)) % cards;
}

/** A card's place in the pile: 0 is the top card, then each one beneath it. */
export function pileDepth(card: number, top: number, cards: number): number {
  return (card - top + cards) % Math.max(cards, 1);
}

/** The print count as the stack's label says it. */
export function countLabel(count: number, exact: boolean): string {
  if (count === 0) return "Empty";
  const noun = count === 1 ? "print" : "prints";
  return `${String(count)}${exact ? "" : "+"} ${noun}`;
}

/** Every collection of one folder with its covers and count, from one backend call. */
function collectionsQuery(
  app: AppRoot | null,
  parent: RelativeFolder | undefined,
  count: number,
) {
  const computerId = app?.context.get().computerId ?? null;
  return queryOptions({
    queryKey: galleryKeys.collections(app, parent),
    queryFn: () => {
      if (!app) throw new Error("Prints is disconnected");
      return listCollections(app, parent, computerId);
    },
    enabled: app !== null && computerId !== null && count > 0,
    staleTime: 60_000,
  });
}

/** One cover's thumbnail as an object URL that lives as long as the card. */
function useCoverUrl(app: AppRoot, path: string): string | null {
  const computerId = useComputerId(app);
  const blob = useQuery({
    queryKey: galleryKeys.cover(app, path),
    queryFn: ({ signal }) =>
      readComputerFile(
        app.capabilities,
        // A cover is only shown, so it may be the saved version.
        { path, purpose: "display" },
        { signal, resize: { width: 384, format: "webp" } },
      ),
    enabled: computerId !== null,
    staleTime: 60_000,
    structuralSharing: false,
  });
  const url = useMemo(
    () => (blob.data === undefined ? null : URL.createObjectURL(blob.data)),
    [blob.data],
  );
  useEffect(
    () => () => {
      if (url !== null) URL.revokeObjectURL(url);
    },
    [url],
  );
  return url;
}

function Cover({
  app,
  path,
  depth,
  cards,
  onHover,
}: Readonly<{
  app: AppRoot;
  path: string;
  depth: number;
  cards: number;
  onHover: () => void;
}>): React.JSX.Element {
  const url = useCoverUrl(app, path);
  return (
    <span
      className="prints-stack-card"
      data-top={depth === 0 || undefined}
      // The pile's rotation and offset come from the depth, in the stack CSS.
      data-depth={Math.min(depth, 3)}
      style={{ zIndex: cards - depth }}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onHover();
      }}
    >
      {url === null ? null : <img src={url} alt="" draggable={false} />}
    </span>
  );
}

/** A collection with no prints: three ghost cards waiting for a first print. */
function EmptyStack(): React.JSX.Element {
  return (
    <>
      {[0, 1, 2].map((depth) => (
        <span
          key={depth}
          className="prints-stack-card prints-stack-ghost"
          data-depth={depth}
          style={{ zIndex: 3 - depth }}
        />
      ))}
      <span className="prints-stack-empty-mark" aria-hidden>
        <ImagePlus size={20} />
        <span>Drop prints in</span>
      </span>
    </>
  );
}

function CollectionStack({
  app,
  name,
  summary,
  onOpen,
}: Readonly<{
  app: AppRoot;
  name: string;
  summary: Readonly<{
    count: number;
    exact: boolean;
    covers: readonly string[];
  }> | null;
  onOpen: () => void;
}>): React.JSX.Element {
  const covers = summary?.covers ?? [];
  // The card on top: hover lifts one, a swipe deals the next on touch.
  const [top, setTop] = useState(0);
  const swipe = useRef<number | null>(null);
  const swiped = useRef(false);
  return (
    <div className="prints-stack" data-collection={name}>
      <button
        type="button"
        className="prints-stack-cards"
        aria-label={`Open ${name}`}
        data-empty={summary?.count === 0 || undefined}
        onPointerLeave={() => {
          setTop(0);
        }}
        onPointerDown={(event) => {
          swiped.current = false;
          if (event.pointerType !== "mouse") swipe.current = event.clientX;
        }}
        onPointerUp={(event) => {
          if (swipe.current === null) return;
          const dx = event.clientX - swipe.current;
          swipe.current = null;
          const next = dealtCard(top, dx, covers.length);
          if (next !== top) {
            swiped.current = true;
            setTop(next);
          }
        }}
        onPointerCancel={() => {
          swipe.current = null;
        }}
        onClick={() => {
          if (!swiped.current) onOpen();
        }}
      >
        {summary?.count === 0 ? (
          <EmptyStack />
        ) : (
          covers.map((path, index) => (
            <Cover
              key={path}
              app={app}
              path={path}
              depth={pileDepth(index, top, covers.length)}
              cards={covers.length}
              onHover={() => {
                setTop(index);
              }}
            />
          ))
        )}
        {covers.length > 1 ? (
          <span className="prints-stack-dots" aria-hidden>
            {covers.map((path, index) => (
              <i key={path} data-on={index === top || undefined} />
            ))}
          </span>
        ) : null}
      </button>
      <div className="prints-stack-label">
        <span className="prints-stack-name">{name}</span>
        <span className="prints-stack-count">
          {summary === null ? "" : countLabel(summary.count, summary.exact)}
        </span>
      </div>
    </div>
  );
}

/** The collections inside the open one, as fanned stacks of their newest prints. */
export function CollectionStacks({
  app,
  parent,
  folders,
  prints,
  onOpen,
  newCollection,
}: Readonly<{
  app: AppRoot;
  newCollection?:
    | { disabled: boolean; onCreate: () => void; onManage: () => void }
    | undefined;
  parent: RelativeFolder | undefined;
  /** Names of the collections the open listing found. */
  folders: readonly string[];
  /** Loose prints follow the collections: label them. */
  prints: boolean;
  onOpen: (folder: RelativeFolder) => void;
}>): React.JSX.Element {
  const read = useQuery(collectionsQuery(app, parent, folders.length));
  const byName = new Map(
    (read.data ?? []).map((collection) => [collection.name, collection]),
  );
  return (
    <section className="prints-collections" aria-label="Collections">
      {folders.length > 0 ? (
        <div className="prints-collections-grid">
          {[...folders].sort().map((name) => (
            <CollectionStack
              key={name}
              app={app}
              name={name}
              summary={byName.get(name) ?? null}
              onOpen={() => {
                onOpen(parent === undefined ? name : `${parent}/${name}`);
              }}
            />
          ))}
        </div>
      ) : null}
      {prints || newCollection ? (
        <div className="prints-collections-head">
          {prints ? (
            <span className="prints-section-head">Loose prints</span>
          ) : null}
          {newCollection ? (
            <span className="prints-collections-actions">
              <Button
                size="sm"
                variant="ghost"
                title="New collection"
                disabled={newCollection.disabled}
                onClick={newCollection.onCreate}
              >
                <FolderPlus aria-hidden="true" />
                <span className="prints-collections-action-label">
                  New collection
                </span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                title="Manage collections"
                onClick={newCollection.onManage}
              >
                <FolderCog aria-hidden="true" />
                <span className="prints-collections-action-label">
                  Manage collections
                </span>
              </Button>
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
