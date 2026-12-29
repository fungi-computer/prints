import { failureCause, typedFailureMessage } from "@fungi.computer/agar/errors";
import { appErrorData, appFailureToError } from "@fungi.computer/agar/failure";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { registerCatalog, type AppRoot } from "@fungi.computer/agar";
import { appMethods } from "@fungi.computer/agar/backend";
import { capabilityQuery } from "@fungi.computer/agar/query";
import { computerWriteFile } from "@fungi.computer/agar/computer";
import { withToast } from "./deferred-toast.js";
import type { MediaMasonryItem } from "./media-masonry.js";
import type {
  LibrarySection,
  LibraryView,
  LibraryViews,
} from "./media-folder.js";
import { galleryKeys, type GalleryEntry } from "./media-gallery-query.js";
import type { DeleteFailure, FileDescription } from "./library-methods.js";
import { deleteSelectionCommand } from "./library-commands.js";
import { notifyPrintsError } from "./prints-error-toast.js";
import { reportMove } from "./library-move-report.js";
import {
  folderCrumbs,
  folderOf,
  followMove,
  isRelativeFolder,
  joinFolder,
  type RelativeFolder,
} from "./library-view.js";
import { reportCatchFailure } from "./log-event.js";

const DESCRIBE_PAGE = 24;
const TOASTER = "prints-generation-notices";
/** How long a deleted print stays recoverable before the Computer file goes. */
const DELETE_UNDO_MS = 5_000;

const deleteRefusalText = {
  not_granted: "Prints isn't allowed to delete files on this Computer",
  invalid: "only files can be deleted, not collections",
  unavailable: "the Computer didn't answer",
} satisfies Record<DeleteFailure["error"], string>;

/** One sentence naming why the first failed delete failed, once for the whole batch. */
function deleteFailureMessage(failed: readonly DeleteFailure[]): string {
  const first = failed[0];
  const cause = first.detail ?? deleteRefusalText[first.error];
  return `Couldn't delete ${String(failed.length)} ${failed.length === 1 ? "print" : "prints"}: ${cause}.`;
}

type ViewStack = Readonly<{
  entries: readonly LibraryView[];
  index: number;
}>;
const emptyStack: ViewStack = { entries: [], index: -1 };

/** Back and forward through the folders and views a person has opened. */
function useViewHistory(
  views: LibraryViews,
  section: LibrarySection,
  setView: (view: LibraryView, section: LibrarySection) => void,
) {
  const [stacks, setStacks] = useState<
    Readonly<Record<LibrarySection, ViewStack>>
  >({ library: emptyStack, music: emptyStack });
  const view = views[section];
  const stack = stacks[section];
  const same = (left: LibraryView, right: LibraryView) =>
    left.kind === right.kind &&
    (left.kind !== "folder" ||
      (right.kind === "folder" && left.folder === right.folder));
  const open = (next: LibraryView) => {
    setStacks((all) => {
      const previous = all[section];
      const here = previous.entries[previous.index] ?? view;
      if (same(here, next)) return all;
      const kept = previous.entries.slice(0, previous.index + 1);
      const base = kept.length === 0 ? [view] : kept;
      return {
        ...all,
        [section]: { entries: [...base, next], index: base.length },
      };
    });
    setView(next, section);
  };
  const go = (delta: -1 | 1): boolean => {
    const index = stack.index + delta;
    if (index < 0 || index >= stack.entries.length) return false;
    const target = stack.entries[index];
    setStacks((all) => ({ ...all, [section]: { ...stack, index } }));
    setView(target, section);
    return true;
  };
  /** The open folder, and every one Back and Forward know, moved on the Computer. */
  const follow = (
    folderNow: (folder: RelativeFolder) => RelativeFolder | undefined,
  ) => {
    const moved = (entry: LibraryView): LibraryView =>
      entry.kind === "folder" && entry.folder !== undefined
        ? { kind: "folder", folder: folderNow(entry.folder) }
        : entry;
    const movedStack = (from: ViewStack): ViewStack => ({
      ...from,
      entries: from.entries.map(moved),
    });
    setStacks((all) => ({
      library: movedStack(all.library),
      music: movedStack(all.music),
    }));
    for (const each of ["library", "music"] as const) {
      const next = moved(views[each]);
      if (!same(views[each], next)) setView(next, each);
    }
  };
  return {
    open,
    follow,
    canGoBack: stack.index > 0,
    canGoForward: stack.index >= 0 && stack.index < stack.entries.length - 1,
    back: () => go(-1),
    forward: () => go(1),
  };
}

/**
 * Everything the Library adds to the wall: the open view with its history and
 * crumbs, each tile's badge and favorite, selecting tiles, and moving files.
 */
export function useLibrary({
  app,
  destination,
  views,
  section,
  setView,
  entries,
  canWrite,
}: Readonly<{
  app: AppRoot | null;
  destination: string | null;
  views: LibraryViews;
  section: LibrarySection;
  setView: (view: LibraryView, section: LibrarySection) => void;
  entries: readonly GalleryEntry[];
  canWrite: boolean;
}>) {
  const client = useQueryClient();
  const view = views[section];
  const history = useViewHistory(views, section, setView);
  const [version, setVersion] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [moving, setMoving] = useState<readonly string[] | null>(null);
  // Prints a person deleted that stay on the Computer until the undo window ends.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const pendingDeletes = useRef(
    new Map<
      number,
      { paths: readonly string[]; timer: number; computerId: string }
    >(),
  );
  const nextDelete = useRef(0);
  const [newFolder, updateNewFolder] = useState<{
    parent: RelativeFolder | undefined;
  } | null>(null);
  const folderDecision = useRef<object>({});
  const setNewFolder = useCallback((next: typeof newFolder) => {
    folderDecision.current = {};
    updateNewFolder(next);
  }, []);
  useEffect(
    () => () => {
      folderDecision.current = {};
    },
    [app, destination],
  );
  const [favorites, setFavorites] = useState<
    ReadonlyMap<string, { favorite: boolean; request: number }>
  >(new Map());
  const canMethods = app?.capabilities.has(appMethods) === true;
  // One describeFiles call per page of tiles.
  const pages = useMemo(() => {
    const paths = entries.map((entry) => entry.path);
    const chunks: string[][] = [];
    for (let at = 0; at < paths.length; at += DESCRIBE_PAGE)
      chunks.push(paths.slice(at, at + DESCRIBE_PAGE));
    return chunks;
  }, [entries]);
  const described = useQueries({
    queries: pages.map((chunk) => ({
      ...capabilityQuery(
        app,
        appMethods,
        galleryKeys.described(app, chunk),
        async (_methods, signal) => {
          if (!app) return [];
          const computerId = app.context.get().computerId;
          const { describeFiles } = await import("./library-methods.js");
          signal.throwIfAborted();
          const files = await describeFiles(app, chunk, computerId);
          signal.throwIfAborted();
          return files;
        },
      ),
      enabled: canMethods && destination !== null,
      retry: false,
    })),
    combine: (results) => {
      const byPath = new Map<string, FileDescription>();
      for (const result of results)
        for (const file of result.data ?? []) byPath.set(file.path, file);
      return byPath;
    },
  });
  /** Paths the last change took away, so a tree stops listing them. */
  const [gone, setGone] = useState<readonly string[]>([]);
  const refresh = useCallback((left: readonly string[] = []) => {
    setGone(left);
    setVersion((current) => current + 1);
    setSelected(new Set());
  }, []);
  // After the render, so a view that moved along is not read at its old place.
  const refreshed = useRef(version);
  useEffect(() => {
    if (refreshed.current === version) return;
    refreshed.current = version;
    void client.invalidateQueries({ queryKey: galleryKeys.listings(app) });
    void client.invalidateQueries({ queryKey: galleryKeys.describedAll(app) });
  }, [app, client, version]);
  // A move answers later; it follows the view that is open by then.
  const following = useRef(history.follow);
  following.current = history.follow;
  const move = useCallback(
    async (
      paths: readonly string[],
      folder: RelativeFolder | undefined,
      options: Readonly<{ create?: boolean; name?: string }> = {},
    ) => {
      if (!app || destination === null) return;
      const computerId = app.context.get().computerId;
      try {
        const { moveFiles } = await import("./library-methods.js");
        const outcome = await moveFiles(
          app,
          {
            paths,
            folder,
            createFolder: options.create ?? false,
            name: options.name,
          },
          computerId,
        );
        const changed = (moved: typeof outcome.moved) => {
          if (app.context.get().computerId === outcome.computerId) {
            const folderNow = (folder: RelativeFolder | undefined) =>
              followMove(destination, folder, moved);
            following.current(folderNow);
          }
          refresh(moved.map(({ from }) => from));
        };
        reportMove(app, destination, outcome, changed);
        changed(outcome.moved);
      } catch (cause) {
        reportCatchFailure("prints-load-move", cause);
        notifyPrintsError(failureCause(cause), "prints-library-actions-error");
      }
    },
    [app, destination, refresh],
  );
  const unhide = useCallback((paths: readonly string[]) => {
    setHidden((current) => {
      const next = new Set(current);
      for (const path of paths) next.delete(path);
      return next;
    });
  }, []);
  /** Send one batch's delete to the Computer; whatever it did not remove comes back. */
  const commitDelete = useCallback(
    async (computerId: string, paths: readonly string[]) => {
      if (!app) return;
      let failed: readonly DeleteFailure[];
      try {
        const { deleteFiles } = await import("./library-methods.js");
        failed = (await deleteFiles(app, computerId, paths)).failed;
      } catch (cause) {
        reportCatchFailure("prints-delete-files", cause);
        failed = paths.map((path) => ({
          path,
          error: "unavailable" as const,
          detail: cause instanceof Error ? cause.message : String(cause),
        }));
      }
      if (failed.length > 0) {
        withToast((toast) => {
          toast.error(deleteFailureMessage(failed), {
            toasterId: TOASTER,
            id: "prints-delete-error",
          });
        });
        unhide(failed.map((failure) => failure.path));
      }
      // The listing no longer holds what the Computer removed.
      void client.invalidateQueries({ queryKey: galleryKeys.listings(app) });
      void client.invalidateQueries({
        queryKey: galleryKeys.describedAll(app),
      });
    },
    [app, client, unhide],
  );
  /**
   * A pending delete belongs to the Computer it was made on. Once the selection
   * moves, it is cancelled and its prints come back, never sent to the new one.
   */
  const cancelDeletesOutside = useCallback(
    (computerId: string | null) => {
      let cancelled = 0;
      for (const [id, batch] of pendingDeletes.current) {
        if (batch.computerId === computerId) continue;
        window.clearTimeout(batch.timer);
        pendingDeletes.current.delete(id);
        unhide(batch.paths);
        withToast((toast) => {
          toast.dismiss(`prints-delete-${String(id)}`);
        });
        cancelled += batch.paths.length;
      }
      if (cancelled > 0)
        withToast((toast) => {
          toast.error("Nothing was deleted: you switched Computer.", {
            toasterId: TOASTER,
            id: "prints-delete-switched",
          });
        });
    },
    [unhide],
  );
  const settleDeletes = useCallback(() => {
    cancelDeletesOutside(app?.context.get().computerId ?? null);
    for (const [id, batch] of pendingDeletes.current) {
      window.clearTimeout(batch.timer);
      pendingDeletes.current.delete(id);
      void commitDelete(batch.computerId, batch.paths);
    }
  }, [app, cancelDeletesOutside, commitDelete]);
  useEffect(() => {
    if (!app) return;
    return app.context.subscribe((context) => {
      cancelDeletesOutside(context.computerId);
    });
  }, [app, cancelDeletesOutside]);
  /**
   * Delete prints for good. They leave the wall at once and the Computer's
   * files go when the Undo window ends, or sooner if the page is leaving.
   */
  const remove = useCallback(
    (paths: readonly string[]) => {
      const computerId = app?.context.get().computerId;
      if (!app || !computerId || paths.length === 0) return;
      // The delete starts with its Undo: without the toast nothing is deleted.
      withToast((toast) => {
        if (app.context.get().computerId !== computerId) return;
        const id = nextDelete.current++;
        const batch = [...paths];
        setHidden((current) => new Set([...current, ...batch]));
        setSelected(new Set());
        const timer = window.setTimeout(() => {
          pendingDeletes.current.delete(id);
          void commitDelete(computerId, batch);
        }, DELETE_UNDO_MS);
        pendingDeletes.current.set(id, { paths: batch, timer, computerId });
        toast(
          `Deleted ${String(batch.length)} ${batch.length === 1 ? "print" : "prints"}`,
          {
            toasterId: TOASTER,
            id: `prints-delete-${String(id)}`,
            duration: DELETE_UNDO_MS,
            action: {
              label: "Undo",
              onClick: () => {
                const pending = pendingDeletes.current.get(id);
                if (pending === undefined) return;
                window.clearTimeout(pending.timer);
                pendingDeletes.current.delete(id);
                unhide(pending.paths);
              },
            },
          },
        );
      });
    },
    [app, commitDelete, unhide],
  );
  useEffect(() => {
    const leaving = () => {
      settleDeletes();
    };
    window.addEventListener("pagehide", leaving);
    return () => {
      window.removeEventListener("pagehide", leaving);
      settleDeletes();
    };
  }, [settleDeletes]);
  const canDelete = app?.capabilities.has(appMethods) === true && canWrite;
  const deletion = useRef<(() => void) | undefined>(undefined);
  const deletable =
    canDelete && selecting && selected.size > 0 && moving === null;
  deletion.current = deletable
    ? () => {
        deletion.current = undefined;
        remove([...selected]);
      }
    : undefined;
  useEffect(() => {
    if (!app || !deletable) return;
    return registerCatalog(app.commands, [
      deleteSelectionCommand(() => deletion.current),
    ]);
  }, [app, deletable]);
  const nextFavorite = useRef(0);
  const favoriteWrite = useMutation({
    // React Query serializes writes to this Library. Optimistic hearts can
    // change immediately, but the Computer must observe the clicks in order.
    scope: { id: JSON.stringify([...galleryKeys.all(app), "favorites"]) },
    mutationFn: async (change: {
      paths: readonly string[];
      favorite: boolean;
      request: number;
      computerId: string | null;
      app: AppRoot;
    }) => {
      const { setFavorite } = await import("./library-methods.js");
      return setFavorite(
        change.app,
        change.paths,
        change.favorite,
        change.computerId,
      );
    },
    onSuccess: (outcome, change) => {
      void client.invalidateQueries({
        queryKey: galleryKeys.describedAll(change.app),
      });
      void client.invalidateQueries({
        queryKey: galleryKeys.listings(change.app),
      });
      if (outcome.failed.length > 0)
        withToast((toast) => {
          toast.error(
            `Couldn't ${change.favorite ? "favorite" : "unfavorite"} ${String(outcome.failed.length)} of ${String(change.paths.length)} prints: ${outcome.cause ?? "We don't know why. Try again"}.`,
            { toasterId: TOASTER, id: "prints-favorite-error" },
          );
        });
    },
    onError: (cause) => {
      reportCatchFailure("prints-load-favorite", cause);
      notifyPrintsError(failureCause(cause), "prints-favorite-error");
    },
    onSettled: (outcome, cause, change) => {
      const failed = cause === null ? (outcome?.failed ?? []) : change.paths;
      setFavorites((current) => {
        const next = new Map(current);
        for (const path of failed)
          if (next.get(path)?.request === change.request) next.delete(path);
        return next;
      });
    },
  });
  const toggleFavorite = (paths: readonly string[], favorite: boolean) => {
    if (!app) return;
    const request = ++nextFavorite.current;
    setFavorites((current) => {
      const next = new Map(current);
      for (const path of paths) next.set(path, { favorite, request });
      return next;
    });
    favoriteWrite.mutate({
      paths: [...paths],
      favorite,
      request,
      app,
      computerId: app.context.get().computerId,
    });
  };
  const createFolder = useCallback(
    async (parent: RelativeFolder | undefined, name: string) => {
      if (!app || destination === null) return "Choose a library folder first.";
      const trimmed = name.trim();
      if (!isRelativeFolder(trimmed) || trimmed.includes("/"))
        return "Use a single name, without slashes.";
      const folder = parent === undefined ? trimmed : `${parent}/${trimmed}`;
      if (!isRelativeFolder(folder)) return "That collection name is too long.";
      const decision = folderDecision.current;
      const computerId = app.context.get().computerId;
      const isCurrent = () =>
        folderDecision.current === decision &&
        app.context.get().computerId === computerId;
      try {
        await app.capabilities
          .require(computerWriteFile)
          .mkdir({ path: joinFolder(destination, folder) });
      } catch (cause) {
        return typedFailureMessage(
          "The collection could not be created",
          appFailureToError(appErrorData(cause)),
        );
      }
      if (!isCurrent()) return null;
      refresh();
      history.open({ kind: "folder", folder });
      return null;
    },
    [app, destination, history, refresh],
  );
  const crumbs = useMemo(
    () =>
      view.kind === "folder"
        ? [
            { id: "", label: "Library" },
            ...folderCrumbs(view.folder).map(({ name, folder }) => ({
              id: folder,
              label: name,
            })),
          ]
        : [
            {
              id: view.kind,
              label: view.kind === "all" ? "All prints" : "Favorites",
            },
          ],
    [view],
  );
  const isFavorite = (path: string): boolean =>
    favorites.get(path)?.favorite ?? described.get(path)?.favorite ?? false;
  /** A wall tile with its Library marks: badge, favorite, select and move. */
  const enrich = (item: MediaMasonryItem): MediaMasonryItem => {
    if (destination === null || !item.path.startsWith(`${destination}/`))
      return item;
    const info = described.get(item.path);
    const favorite = isFavorite(item.path);
    const entry = entries.find((candidate) => candidate.path === item.path);
    const marked: MediaMasonryItem = {
      ...item,
      badge: undefined,
      folderCaption: view.kind === "folder" ? undefined : entry?.folder,
      favorite,
      select: {
        active: selecting,
        checked: selected.has(item.path),
        onToggle: () => {
          setSelected((current) => {
            const next = new Set(current);
            if (next.has(item.path)) next.delete(item.path);
            else next.add(item.path);
            return next;
          });
        },
      },
    };
    if (!item.pending && info !== undefined)
      marked.badge =
        info.kind === null
          ? { label: null, seconds: null }
          : {
              label:
                info.audioMode === "voice"
                  ? `AI voice · ${info.modelLabel ?? info.model ?? "Speech"}`
                  : (info.modelLabel ?? info.model),
              seconds: info.durationSeconds,
            };
    if (info?.audioMode != null) marked.audioMode = info.audioMode;
    if (canMethods)
      marked.onToggleFavorite = () => {
        toggleFavorite([item.path], !favorite);
      };
    if (canMethods && canWrite) {
      marked.onMove = () => {
        setMoving([item.path]);
      };
      marked.onDelete = () => {
        remove([item.path]);
      };
    }
    return marked;
  };
  const title =
    view.kind === "all"
      ? "All prints"
      : view.kind === "favorites"
        ? "Favorites"
        : (view.folder?.split("/").at(-1) ?? "Collections");
  const parent =
    view.kind === "folder" && view.folder !== undefined
      ? view.folder.split("/").slice(0, -1).join("/")
      : null;
  const up =
    parent === null
      ? undefined
      : () => {
          history.open({
            kind: "folder",
            folder: parent === "" ? undefined : parent,
          });
        };
  return {
    title,
    up,
    history,
    version,
    gone,
    refresh,
    crumbs,
    selecting,
    setSelecting: (next: boolean) => {
      setSelecting(next);
      if (!next) setSelected(new Set());
    },
    selected,
    selectAll: (paths: readonly string[]) => {
      setSelected(new Set(paths));
    },
    moving,
    setMoving,
    newFolder,
    setNewFolder,
    move,
    remove,
    hidden,
    toggleFavorite,
    createFolder,
    enrich,
    isFavorite,
    /** What Prints recorded about a file, once its page has been described. */
    describe: (path: string): FileDescription | undefined =>
      described.get(path),
    folderOf,
  };
}
