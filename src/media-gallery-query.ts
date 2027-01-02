import { readPrintsFile } from "./prints-read-client.js";
import { isAudioPath } from "./audio-media.js";
import { isVideoPath } from "./local-images.js";
import type { AppRoot } from "@fungi.computer/agar";
import {
  ReadDeadlineError,
  unreachableComputerLine,
  withReadDeadline,
} from "./read-deadline.js";
import { AppError, describeAppError } from "@fungi.computer/agar/errors";
import { useComputerId } from "@fungi.computer/agar/react";
import { capabilityQuery, queryKeys } from "@fungi.computer/agar/query";
import {
  computerList,
  computerReadFile,
  listComputerFiles,
} from "@fungi.computer/agar/computer";
import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useQuery,
  useQueries,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { maximumListEntries } from "@fungi.computer/computer-contract/limits";
import { favoritesPageSize, folderOf } from "./library-view.js";

/** Files shown per reveal. */
const pageSize = 24;
/** Directory entries read per request; names and times only. */
const listingPageSize = maximumListEntries;
/** One page of the Computer folder uploads land in, as the Computer's list method accepts it. */
export const uploadListingRequest = (directory: string, offset: number) => ({
  path: directory,
  limit: listingPageSize,
  offset,
});
/** What a gallery lists: one folder, every folder beneath the library, or the Team's favorites. */
export type ListingSource =
  | Readonly<{ kind: "folder"; path: string }>
  | Readonly<{ kind: "all"; path: string }>
  | Readonly<{ kind: "favorites"; path: string }>;
const sourceKey = (source: ListingSource | null): string | null =>
  source === null
    ? null
    : source.kind === "folder"
      ? source.path
      : `${source.kind}:${source.path}`;
export const galleryKeys = {
  all: (app: AppRoot | null) => queryKeys.of(app, "prints", "gallery"),
  listings: (app: AppRoot | null) => [...galleryKeys.all(app), "listing"],
  listing: (app: AppRoot | null, path: string | null) => [
    ...galleryKeys.listings(app),
    path,
  ],
  file: (app: AppRoot | null, path: string) => [
    ...galleryKeys.all(app),
    "file",
    path,
  ],
  describedAll: (app: AppRoot | null) => [...galleryKeys.all(app), "described"],
  /** Collections of one folder with their covers; refreshes with the gallery. */
  collections: (app: AppRoot | null, parent: string | undefined) => [
    ...galleryKeys.all(app),
    "collections",
    parent ?? "",
  ],
  /** The Team's favorited paths, read whole to put them first. */
  favoritePaths: (app: AppRoot | null) => [
    ...galleryKeys.listings(app),
    "favorite-paths",
  ],
  cover: (app: AppRoot | null, path: string) => [
    ...galleryKeys.all(app),
    "cover",
    path,
  ],
  described: (app: AppRoot | null, paths: readonly string[]) => [
    ...galleryKeys.describedAll(app),
    ...paths,
  ],
};
export type GalleryEntry = {
  path: string;
  name: string;
  modifiedAt: number;
  size: number;
  /** The library folder the file sits in, for All prints; absent at the root. */
  folder?: string;
};
const emptyCatalog: GalleryEntry[] = [];
type GalleryFileRead = { file: File; savedCopy: boolean };
// A fetch's start order fences late metadata replies without relying on clocks.
let catalogReadRevision = 0;

/**
 * The Library's one order: newest first, the path (a file's identity) as the
 * tiebreaker, compared by code unit so no locale can reorder two files with the
 * same time. The print index pages on the same pair (created time, id).
 */
export function compareLibraryEntries(
  a: Readonly<{ modifiedAt: number; path: string }>,
  b: Readonly<{ modifiedAt: number; path: string }>,
): number {
  return (
    b.modifiedAt - a.modifiedAt ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  );
}

/**
 * Merge listing pages into one ordered list. A file written while the pages
 * were read shifts the directory's offsets and is listed twice; it counts once.
 */
export function orderLibraryEntries(
  pages: readonly Readonly<{ entries: readonly GalleryEntry[] }>[],
): GalleryEntry[] {
  const byPath = new Map<string, GalleryEntry>();
  for (const page of pages)
    for (const entry of page.entries) byPath.set(entry.path, entry);
  return [...byPath.values()].sort(compareLibraryEntries);
}
/** How the wall orders its prints. */
export type GallerySort = "newest" | "oldest" | "favorites";
/** Which kinds of print the wall shows; "audio" is the Music view's list. */
export type GalleryShow = "all" | "images" | "videos" | "audio";
export type GalleryArrangement = Readonly<{
  sort: GallerySort;
  show: GalleryShow;
}>;
const defaultArrangement: GalleryArrangement = {
  sort: "newest",
  show: "all",
};
/** Most favorites pages read to put them first: a Team's hearts, bounded. */
const favoriteSetPages = 20;
const noFavorites: ReadonlySet<string> = new Set();

/**
 * The listing as the person asked to see it: the kinds they chose, in their
 * order. Newest is the Library's one order; Oldest is its mirror; Favorites
 * first keeps Newest within the hearts and within the rest. The wall reveals
 * this order a page at a time, so every reveal follows the choice.
 */
export function arrangeEntries(
  entries: readonly GalleryEntry[],
  arrangement: GalleryArrangement,
  favorites: ReadonlySet<string>,
): GalleryEntry[] {
  const shown = entries.filter((entry) =>
    arrangement.show === "videos"
      ? isVideoPath(entry.path)
      : arrangement.show === "images"
        ? !isVideoPath(entry.path) && !isAudioPath(entry.path)
        : arrangement.show === "audio"
          ? isAudioPath(entry.path)
          : true,
  );
  if (arrangement.sort === "oldest") return shown.reverse();
  if (arrangement.sort === "favorites")
    return [
      ...shown.filter((entry) => favorites.has(entry.path)),
      ...shown.filter((entry) => !favorites.has(entry.path)),
    ];
  return shown;
}
const mediaName = /\.(avif|gif|jpe?g|png|svg|webp|mp4|mp3)$/i;
/** Where a listing stands: folders still to read, the offset into the first, and a favorites cursor. */
type ListingCursor = Readonly<{
  queue: readonly string[];
  offset: number;
  after: string | null;
}>;

/** Read one producer page and carry its directory or favorites cursor forward. */
export function galleryListingQuery(
  app: AppRoot | null,
  source: ListingSource | null,
) {
  const computerId = app?.context.get().computerId;
  const root = source?.path ?? null;
  const initial: ListingCursor = {
    queue: root === null ? [] : [root],
    offset: 0,
    after: null,
  };
  return infiniteQueryOptions({
    queryKey: galleryKeys.listing(app, sourceKey(source)),
    initialPageParam: initial,
    enabled: Boolean(
      computerId &&
      root &&
      app.capabilities.has(computerList) &&
      app.capabilities.has(computerReadFile),
    ),
    queryFn: async ({ pageParam, signal }) => {
      const revision = ++catalogReadRevision;
      if (!app || !computerId || !source)
        throw new AppError("No Computer folder selected", {
          code: "SELECTION_CHANGED",
          retryable: false,
        });
      const stillSelected = () => {
        signal.throwIfAborted();
        if (app.context.get().computerId !== computerId)
          throw new AppError("Computer selection changed", {
            code: "SELECTION_CHANGED",
            retryable: false,
          });
      };
      if (source.kind === "favorites") {
        const { fetchFavorites } = await import("./library-methods.js");
        const noFolders: string[] = [];
        stillSelected();
        const page = await fetchFavorites(
          app,
          pageParam.after,
          favoritesPageSize,
          computerId,
        );
        stillSelected();
        const entries: GalleryEntry[] = page.paths
          .filter((path) => mediaName.test(path))
          .map((path) => ({
            path,
            name: path.slice(path.lastIndexOf("/") + 1),
            modifiedAt: 0,
            size: 0,
            ...folderCaption(source.path, path),
          }));
        return {
          revision,
          entries,
          folders: noFolders,
          next:
            page.next === null
              ? null
              : { queue: [], offset: 0, after: page.next },
        };
      }
      const entries: GalleryEntry[] = [];
      const folders: string[] = [];
      let queue = [...pageParam.queue];
      let offset = pageParam.offset;
      if (queue.length > 0) {
        stillSelected();
        const directory = queue[0];
        const page = await withReadDeadline("The Computer", () =>
          listComputerFiles(app.capabilities, {
            path: directory,
            limit: listingPageSize,
            offset,
          }),
        );
        stillSelected();
        if (page.nextOffset !== null && page.nextOffset <= offset)
          throw new AppError("Directory pagination did not advance", {
            code: "PROTOCOL",
            retryable: false,
          });
        const base = page.path.replace(/\/$/, "");
        for (const entry of page.entries) {
          if (entry.name.startsWith(".")) continue;
          if (entry.type === "directory") {
            if (source.kind === "all") queue.push(`${base}/${entry.name}`);
            else folders.push(entry.name);
          } else if (entry.type === "file" && mediaName.test(entry.name))
            entries.push({
              ...entry,
              path: `${base}/${entry.name}`,
              ...folderCaption(source.path, `${base}/${entry.name}`),
            });
        }
        if (page.nextOffset === null) {
          queue = queue.slice(1);
          offset = 0;
        } else offset = page.nextOffset;
      }
      return {
        revision,
        entries,
        folders,
        next: queue.length === 0 ? null : { queue, offset, after: null },
      };
    },
    getNextPageParam: (page) => page.next,
  });
}

/** The library folder of a path, as a caption, when it is not the root. */
function folderCaption(root: string, path: string): { folder?: string } {
  const folder = folderOf(root, path);
  return folder === undefined ? {} : { folder };
}

/** A failed tile names its cause; a failure that states none keeps the plain line. */
function tileFailureLine(cause: AppError): string | undefined {
  if (cause instanceof ReadDeadlineError) return unreachableComputerLine;
  return cause.code === "HOST_FAILURE"
    ? undefined
    : describeAppError(cause).message;
}

function galleryFileQuery(
  app: AppRoot | null,
  entry: GalleryEntry,
  requested: boolean,
) {
  return {
    ...capabilityQuery(
      app,
      computerReadFile,
      [...galleryKeys.file(app, entry.path), entry.modifiedAt, entry.size],
      async (_handle, signal) => {
        if (!app)
          throw new AppError("Prints disconnected", {
            code: "DISCONNECTED",
            retryable: true,
          });
        // Current-file authority stays with the host. The page also owns its
        // wait: a lost browser request must leave a failed tile, not a loader.
        const display = !isVideoPath(entry.path) && !isAudioPath(entry.path);
        let savedCopy = false;
        const read = (readSignal: AbortSignal) =>
          readPrintsFile(
            app.capabilities,
            {
              path: entry.path,
              ...(display && { purpose: "display" as const }),
            },
            {
              signal: readSignal,
              onSavedCopy: () => {
                savedCopy = true;
              },
              resize:
                !display || /\.svg$/i.test(entry.path)
                  ? undefined
                  : { width: 512, format: "webp" },
            },
          );
        const file = await read(signal);
        return {
          file: new File([file], file.name, {
            type: file.type,
            lastModified: entry.modifiedAt,
          }),
          savedCopy,
        };
      },
    ),
    retry: false,
    enabled: Boolean(
      requested &&
      app?.context.get().computerId &&
      app.capabilities.has(computerReadFile),
    ),
    structuralSharing: false,
  };
}

export function useMediaGallery(
  connection: { app: AppRoot } | null,
  source: ListingSource | null,
  arrangement: GalleryArrangement = defaultArrangement,
) {
  const app = connection?.app ?? null;
  const computerId = useComputerId(app);
  const client = useQueryClient();
  const [requested, setRequested] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const loadFile = useCallback(
    (filePath: string) => {
      if (!computerId) return;
      const key = `${computerId}:${filePath}`;
      setRequested((current) =>
        current.has(key) ? current : new Set([...current, key]),
      );
    },
    [computerId],
  );
  const retryFile = useCallback(
    (filePath: string) => {
      loadFile(filePath);
      void client.resetQueries({ queryKey: galleryKeys.file(app, filePath) });
    },
    [app, client, loadFile],
  );
  const { sort, show } = arrangement;
  const listingOptions = galleryListingQuery(app, source);
  const listing = useInfiniteQuery(listingOptions);
  // Continue reading names in the background. Pictures from each answered
  // producer page can be shown without waiting for the rest of the catalog.
  const fetchNextListingPage = listing.fetchNextPage;
  useEffect(() => {
    if (
      listingOptions.enabled &&
      listing.hasNextPage &&
      !listing.isFetching &&
      !listing.error
    )
      void fetchNextListingPage({ cancelRefetch: false });
  }, [
    listingOptions.enabled,
    listing.hasNextPage,
    listing.isFetching,
    listing.error,
    listing.data,
    fetchNextListingPage,
  ]);
  // A partial scan may add pictures, but only a complete catalog may remove
  // a known path or advance the fence that rejects late file replies.
  const listingComplete = listing.data !== undefined && !listing.hasNextPage;
  const listingScanning = listing.hasNextPage && listing.error === null;
  // Favorites first needs the Team's hearts under the library, read once.
  const favoriteSet = useQuery({
    queryKey: galleryKeys.favoritePaths(app),
    enabled: Boolean(
      app && computerId && sort === "favorites" && source?.kind !== "favorites",
    ),
    queryFn: async () => {
      if (!app) throw new Error("Prints is disconnected");
      const { fetchFavorites } = await import("./library-methods.js");
      const paths = new Set<string>();
      let after: string | null = null;
      for (let page = 0; page < favoriteSetPages; page += 1) {
        const read = await fetchFavorites(
          app,
          after,
          favoritesPageSize,
          computerId ?? null,
        );
        for (const path of read.paths) paths.add(path);
        after = read.next;
        if (after === null) break;
      }
      return paths;
    },
  });
  const favoritePaths = favoriteSet.data ?? noFavorites;
  const catalog = useMemo(
    () =>
      listingOptions.enabled && listing.data
        ? arrangeEntries(
            orderLibraryEntries(listing.data.pages),
            { sort, show },
            favoritePaths,
          )
        : null,
    [listing.data, listingOptions.enabled, sort, show, favoritePaths],
  );
  const revealKey = `${computerId ?? ""}|${sourceKey(source) ?? ""}|${sort}|${show}`;
  const [revealed, setRevealed] = useState<{
    key: string;
    count: number;
    catalog: GalleryEntry[];
    revision: number;
  }>(() => ({
    key: revealKey,
    count: pageSize,
    catalog: emptyCatalog,
    revision: 0,
  }));
  const previous = revealed.key === revealKey ? revealed : null;
  const previousCatalog = previous?.catalog ?? emptyCatalog;
  const ordered = useMemo(() => {
    if (!listingOptions.enabled) return emptyCatalog;
    if (catalog === null) return previousCatalog;
    if (listingComplete) return catalog;
    const paths = new Set(catalog.map((entry) => entry.path));
    if (previousCatalog.every((entry) => paths.has(entry.path))) return catalog;
    const combined = arrangeEntries(
      orderLibraryEntries([{ entries: previousCatalog }, { entries: catalog }]),
      { sort, show },
      favoritePaths,
    );
    return combined.length === previousCatalog.length &&
      combined.every((entry, index) => entry === previousCatalog[index])
      ? previousCatalog
      : combined;
  }, [
    listingOptions.enabled,
    catalog,
    previousCatalog,
    listingComplete,
    sort,
    show,
    favoritePaths,
  ]);
  const revision =
    catalog === null || !listingComplete
      ? (previous?.revision ?? 0)
      : (listing.data.pages[0]?.revision ?? 0);
  const catalogPaths = useMemo(
    () => new Set(ordered.map((entry) => entry.path)),
    [ordered],
  );
  const currentCatalog = useRef({ revision, paths: catalogPaths });
  currentCatalog.current = { revision, paths: catalogPaths };
  // The token stays valid through replies already in flight when the read began.
  // A later complete catalog owns whether the saved file still belongs here.
  const beginFileRead = useCallback((path: string) => {
    const started = catalogReadRevision;
    return () =>
      currentCatalog.current.revision <= started ||
      currentCatalog.current.paths.has(path);
  }, []);
  const admitted = new Set(
    previous?.catalog.slice(0, previous.count).map((entry) => entry.path),
  );
  // Incoming prints may join above or among revealed ones; they never consume
  // the allowance that already made an older print reachable.
  // A track list holds no pictures to page in, and its queue is the whole list.
  const revealedCount = Math.max(
    show === "audio" ? ordered.length : (previous?.count ?? pageSize),
    ordered.reduce(
      (end, entry, index) => (admitted.has(entry.path) ? index + 1 : end),
      0,
    ),
  );
  if (
    revealed.key !== revealKey ||
    revealed.catalog !== ordered ||
    revealed.count !== revealedCount ||
    revealed.revision !== revision
  )
    setRevealed({
      key: revealKey,
      count: revealedCount,
      catalog: ordered,
      revision,
    });
  const entries = useMemo(
    () => ordered.slice(0, revealedCount),
    [ordered, revealedCount],
  );
  const hasHidden = ordered.length > revealedCount;
  const combine = useCallback(
    (results: readonly UseQueryResult<GalleryFileRead, AppError>[]) => ({
      files: results.flatMap((query, index) =>
        query.data ? [{ path: entries[index].path, ...query.data }] : [],
      ),
      failures: results.flatMap((query, index) =>
        query.isError ? [entries[index].name] : [],
      ),
      failureCauses: new Map(
        results.flatMap((query, index) => {
          const line = query.isError ? tileFailureLine(query.error) : undefined;
          return line === undefined
            ? []
            : [[entries[index].path, line] as const];
        }),
      ),
      loading: results.some((query) => query.isLoading),
    }),
    [entries],
  );
  const files = useQueries({
    queries: entries.map((entry) =>
      galleryFileQuery(
        app,
        entry,
        Boolean(computerId && requested.has(`${computerId}:${entry.path}`)),
      ),
    ),
    combine,
  });
  // Cancel native reads at the boundary, before React can render the next key.
  useEffect(() => {
    if (!app) return;
    const key = galleryKeys.all(app);
    const listingKey = galleryKeys.listings(app);
    let active = true;
    void client.invalidateQueries({ queryKey: key });
    const cancel = () => {
      void client.cancelQueries({ queryKey: key });
    };
    const context = app.context.subscribe((next) => {
      if (next.computerId !== computerId) cancel();
    });
    const lifecycle = app.lifecycle.subscribe((state) => {
      if (
        state === "disconnected" ||
        state === "disposing" ||
        state === "disposed"
      )
        cancel();
    });
    const grants = app.capabilities.subscribe(() => {
      queueMicrotask(() => {
        if (!active || app.context.get().computerId !== computerId) return;
        void client.resetQueries({ queryKey: listingKey });
      });
    });
    return () => {
      active = false;
      context();
      lifecycle();
      grants();
      cancel();
    };
  }, [app, computerId, connection, client]);
  const folders = useMemo(
    () => [
      ...new Set(listing.data?.pages.flatMap((page) => page.folders) ?? []),
    ],
    [listing.data],
  );
  return {
    entries,
    catalogRevision: revision,
    beginFileRead,
    folders,
    loadFile,
    retryFile,
    files: files.files,
    failures: files.failures,
    failureCauses: files.failureCauses,
    error: listing.error,
    loading: listing.isFetching || listingScanning || files.loading,
    hasNextPage: hasHidden,
    nextPageReady: hasHidden,
    refresh: () => {
      void listing.refetch({ cancelRefetch: false });
    },
    loadMore: () => {
      if (hasHidden)
        setRevealed((current) => ({
          key: revealKey,
          catalog: ordered,
          revision,
          count:
            (current.key === revealKey ? current.count : pageSize) + pageSize,
        }));
    },
  };
}
