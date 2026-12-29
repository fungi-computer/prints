import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from "react";
import { FileTree, useFileTree } from "@pierre/trees/react";
import type { AppRoot } from "@fungi.computer/agar";
import {
  createComputerTreeSyncState,
  resetComputerTree,
  syncComputerTree,
  useComputerTreePages,
} from "@fungi.computer/agar/computer-tree";
import { describeAppError } from "@fungi.computer/agar/errors";
import { Button } from "@fungi.computer/caps/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPopup,
  DropdownMenuPortal,
  DropdownMenuPositioner,
  DropdownMenuTrigger,
} from "@fungi.computer/caps/components/dropdown-menu";
import { toast } from "@fungi.computer/caps/components/toaster";
import {
  FolderInput,
  FolderPlus,
  Heart,
  Images,
  MoreHorizontal,
  Music2,
  Pencil,
} from "lucide-react";
import type { LibraryView } from "./media-folder.js";
import { joinFolder, type RelativeFolder } from "./library-view.js";

/** A tree row is a touch target on a coarse pointer: 44px there, 32px with a mouse. */
const rowHeightPx = (): number =>
  globalThis.matchMedia("(pointer: coarse)").matches ? 44 : 32;

/**
 * Tree rows are named from the destination down, with its own name as the one
 * root row (`media/Characters/Mira/`), so the tree shows no Computer root above it.
 */
const rootName = (): string => "Library";
/** The tree row for an absolute path inside the destination. */
const treePathOf = (root: string, path: string): string =>
  `${rootName()}${path.slice(root.length)}`;
/** The absolute Computer path of a tree row, trailing slash dropped. */
const absolutePathOf = (root: string, row: string): string =>
  `${root}${row.replace(/\/$/, "").slice(rootName().length)}`;
/** The tree row for a folder inside the destination. */
const folderTreePath = (folder: RelativeFolder | undefined): string =>
  folder === undefined ? `${rootName()}/` : `${rootName()}/${folder}/`;

/** The destination-relative folder of a tree row, or null for a file. */
function folderOfRow(row: string) {
  if (!row.endsWith("/")) return null;
  const bare = row.slice(0, -1);
  if (bare === rootName()) return { folder: undefined };
  return bare.startsWith(`${rootName()}/`)
    ? { folder: bare.slice(rootName().length + 1) }
    : null;
}
const isRootRow = (row: string): boolean =>
  row.replace(/\/$/, "") === rootName();

const treeStyleFor = (
  rowHeight: number,
): CSSProperties & Record<`--${string}`, string> => ({
  flex: 1,
  minHeight: 0,
  "--trees-item-height": `${String(rowHeight)}px`,
  "--trees-padding-inline-override": "var(--spacing-xs)",
  "--trees-item-margin-x-override": "0px",
  "--trees-item-padding-x-override": "var(--spacing-xs)",
  "--trees-item-row-gap-override": "var(--spacing-xs)",
  "--trees-bg-override": "transparent",
  "--trees-border-color-override": "var(--stipe-hairline)",
  "--trees-focus-ring-color-override": "var(--color-primary)",
  "--trees-fg-override": "var(--color-base-content)",
  "--trees-bg-muted-override": "var(--color-base-200)",
  "--trees-selected-bg-override": "var(--color-base-300)",
  "--trees-border-radius-override": "var(--radius-field)",
  "--trees-font-family-override": "var(--font-sans)",
  "--trees-font-size-override": "13px",
  "--trees-search-bg-override": "var(--color-base-200)",
  "--trees-search-fg-override": "var(--color-base-content)",
});

export type LibraryTreeProps = Readonly<{
  app: AppRoot;
  /** The chosen destination, an absolute Computer folder. */
  root: string;
  /** Folder to show selected; undefined is the destination itself. */
  activeFolder: RelativeFolder | undefined;
  /** False while All prints or Favorites is open: no folder row is selected. */
  active?: boolean;
  /** Browse moves files and renames; pick only chooses a folder. */
  mode: "browse" | "pick";
  onSelectFolder: (folder: RelativeFolder | undefined) => void;
  /** Drag completed in the tree: these paths were dropped on this folder. */
  onDrop?: (
    paths: readonly string[],
    folder: RelativeFolder | undefined,
  ) => void;
  onRename?: (path: string, name: string) => void;
  onNewFolder?: (parent: RelativeFolder | undefined) => void;
  onMoveRows?: (paths: readonly string[]) => void;
  canWrite: boolean;
  /** Bumped by the owner to re-read the Computer after a move or rename. */
  version: number;
  /** Paths that change took away: the tree stops reading them. */
  gone?: readonly string[];
  /** Lets a control outside the tree start a row's own rename. */
  handle?: Ref<LibraryTreeHandle>;
}>;
export type LibraryTreeHandle = Readonly<{
  startRenaming: (folder: RelativeFolder) => void;
}>;

/**
 * The destination as a real folder tree: Pierre owns rows, selection, drag and
 * rename; the Computer's listing comes through the shared agar tree model.
 */
export function LibraryTree({
  app,
  root,
  activeFolder,
  active = true,
  mode,
  onSelectFolder,
  onDrop,
  onRename,
  onNewFolder,
  onMoveRows,
  canWrite,
  version,
  gone,
  handle,
}: LibraryTreeProps): React.JSX.Element {
  const activePath = folderTreePath(activeFolder);
  const { scope, snapshot, requestPage, reload, forget } = useComputerTreePages(
    {
      app,
      rootPath: root,
      activePath: `${joinFolder(root, activeFolder)}/.`,
    },
  );
  // Pierre selects the row it starts dragging. That is not the person opening
  // the folder, and opening it mid-drag loads its children into the model, which
  // ends the drag before it can drop.
  const dragging = useRef(false);
  const callbacks = useRef({
    quiet: false,
    root,
    mode,
    onSelectFolder,
    onDrop,
    onRename,
    onNewFolder,
    onMoveRows,
    requestPage,
  });
  callbacks.current = {
    quiet: callbacks.current.quiet,
    root,
    mode,
    onSelectFolder,
    onDrop,
    onRename,
    onNewFolder,
    onMoveRows,
    requestPage,
  };
  /** The open folder's row, once the tree shows it selected. */
  const lastActive = useRef<string | null>(null);
  const editable = mode === "browse" && canWrite;
  const [rowHeight] = useState(rowHeightPx);
  const { model } = useFileTree({
    paths: [],
    itemHeight: rowHeight,
    initialExpansion: 1,
    flattenEmptyDirectories: false,
    search: false,
    composition: { contextMenu: { enabled: mode === "browse" } },
    // Caps' touch size for text fields, under which an iPhone zooms the page,
    // cannot reach into the tree's shadow root.
    unsafeCSS:
      "@media (pointer: coarse) { [data-item-rename-input] { font-size: var(--caps-touch-field-size, 16px); } }",
    onSelectionChange(selected) {
      // The tree following the open folder is not the person choosing one.
      if (callbacks.current.quiet || dragging.current) return;
      const path = selected.at(-1);
      if (path === undefined || selected.length !== 1) return;
      const row = folderOfRow(path);
      if (row === null) return;
      callbacks.current.requestPage(
        absolutePathOf(callbacks.current.root, path),
        0,
      );
      callbacks.current.onSelectFolder(row.folder);
    },
    dragAndDrop: editable
      ? {
          canDrag: (paths) => paths.every((path) => !isRootRow(path)),
          canDrop: ({ target }) =>
            target.kind === "directory" &&
            target.directoryPath !== null &&
            folderOfRow(target.directoryPath) !== null,
          onDropComplete: ({ draggedPaths, target }) => {
            const row =
              target.directoryPath === null
                ? null
                : folderOfRow(target.directoryPath);
            if (row === null) return;
            callbacks.current.onDrop?.(
              draggedPaths.map((path) =>
                absolutePathOf(callbacks.current.root, path),
              ),
              row.folder,
            );
          },
        }
      : undefined,
    renaming: editable
      ? {
          canRename: (item) => !isRootRow(item.path),
          onError: (error) => {
            toast.error(`Couldn't rename: ${error}`, {
              id: "prints-tree-error",
              toasterId: "prints-generation-notices",
            });
          },
          onRename: ({ sourcePath, destinationPath }) => {
            const name = destinationPath.replace(/\/$/, "").split("/").at(-1);
            // The tree now moves its own row, which selects it. That is not the
            // person opening it, and the Computer has not renamed it yet.
            callbacks.current.quiet = true;
            queueMicrotask(() => {
              callbacks.current.quiet = false;
            });
            lastActive.current = null;
            if (name !== undefined)
              callbacks.current.onRename?.(
                absolutePathOf(callbacks.current.root, sourcePath),
                name,
              );
          },
        }
      : undefined,
  });
  const startRenaming = useCallback(
    (row: string) => {
      // Pierre selects the row it renames; that must not open it, which in the
      // Collections window also closes the tree under the name being typed.
      callbacks.current.quiet = true;
      try {
        model.startRenaming(row);
      } finally {
        callbacks.current.quiet = false;
      }
    },
    [model],
  );
  useImperativeHandle(
    handle,
    () => ({
      startRenaming: (folder) => {
        startRenaming(folderTreePath(folder));
      },
    }),
    [startRenaming],
  );
  const state = useRef(createComputerTreeSyncState());
  useLayoutEffect(() => {
    resetComputerTree(model, state.current);
  }, [model, scope, version]);
  // A move or rename changed the Computer: re-read what the tree holds. Before
  // paint, so the tree has let go of an old name before any read answers.
  const reloaded = useRef(version);
  useLayoutEffect(() => {
    if (reloaded.current === version) return;
    reloaded.current = version;
    for (const path of gone ?? []) forget(path);
    reload();
  }, [forget, gone, reload, version]);
  useLayoutEffect(() => {
    // A tree of folders: the wall already shows the files.
    const listings = snapshot.listings.map(({ request, listing }) => ({
      request,
      listing: {
        ...listing,
        path: treePathOf(root, listing.path),
        entries: listing.entries.filter((entry) => entry.type === "directory"),
      },
    }));
    syncComputerTree(model, listings, state.current);
  }, [model, root, snapshot.listings]);
  useLayoutEffect(() => {
    callbacks.current.quiet = true;
    try {
      if (!active) {
        lastActive.current = null;
        for (const path of model.getSelectedPaths())
          model.getItem(path)?.deselect();
        return;
      }
      followActive();
    } finally {
      callbacks.current.quiet = false;
    }
    function followActive() {
      if (lastActive.current === activePath) return;
      const item = model.getItem(activePath);
      if (!item) return;
      lastActive.current = activePath;
      // select() adds to the selection, so the old folder goes first.
      for (const path of model.getSelectedPaths())
        if (path !== activePath) model.getItem(path)?.deselect();
      if (!item.isSelected()) item.select();
      // Open every folder above it, so the open folder is in view.
      const names = activePath.slice(0, -1).split("/");
      for (let depth = 1; depth < names.length; depth += 1) {
        const ancestor = model.getItem(`${names.slice(0, depth).join("/")}/`);
        if (ancestor && "expand" in ancestor && !ancestor.isExpanded())
          ancestor.expand();
      }
    }
  }, [active, activePath, model, snapshot.listings]);
  useEffect(() => {
    if (!snapshot.failure) return;
    toast.error(describeAppError(snapshot.failure).message, {
      id: "prints-tree-error",
      toasterId: "prints-generation-notices",
      action: { label: "Retry", onClick: reload },
    });
  }, [reload, snapshot.failure]);
  return (
    <div
      className="prints-tree"
      data-library-tree={mode}
      onDragStartCapture={() => {
        dragging.current = true;
      }}
      onDragEnd={() => {
        dragging.current = false;
      }}
      onDrop={() => {
        dragging.current = false;
      }}
    >
      <FileTree
        model={model}
        className="prints-tree-view"
        style={treeStyleFor(rowHeight)}
        renderContextMenu={
          mode === "browse"
            ? (item, context) => {
                const row = folderOfRow(item.path);
                return (
                  <DropdownMenu
                    open
                    modal={false}
                    onOpenChange={(open) => {
                      if (!open) context.close();
                    }}
                  >
                    <DropdownMenuPortal>
                      <DropdownMenuPositioner
                        align="start"
                        side="bottom"
                        anchor={{
                          getBoundingClientRect: () =>
                            DOMRect.fromRect(context.anchorRect),
                        }}
                      >
                        {/* Pierre closes its menu on a press outside this mark. */}
                        <DropdownMenuPopup
                          data-file-tree-context-menu-root="true"
                          finalFocus={false}
                        >
                          {row !== null ? (
                            <DropdownMenuItem
                              disabled={!canWrite}
                              onSelect={() => {
                                context.close({ restoreFocus: false });
                                callbacks.current.onNewFolder?.(row.folder);
                              }}
                            >
                              <FolderPlus aria-hidden size={16} /> New
                              collection
                            </DropdownMenuItem>
                          ) : null}
                          <DropdownMenuItem
                            disabled={!canWrite || isRootRow(item.path)}
                            onSelect={() => {
                              context.close({ restoreFocus: false });
                              startRenaming(item.path);
                            }}
                          >
                            <Pencil aria-hidden size={16} /> Rename
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={!canWrite || isRootRow(item.path)}
                            onSelect={() => {
                              context.close({ restoreFocus: false });
                              const selected = model.getSelectedPaths();
                              const rows = selected.includes(item.path)
                                ? selected
                                : [item.path];
                              callbacks.current.onMoveRows?.(
                                rows.map((path) => absolutePathOf(root, path)),
                              );
                            }}
                          >
                            <FolderInput aria-hidden size={16} /> Move to…
                          </DropdownMenuItem>
                        </DropdownMenuPopup>
                      </DropdownMenuPositioner>
                    </DropdownMenuPortal>
                  </DropdownMenu>
                );
              }
            : undefined
        }
      />
    </div>
  );
}

/**
 * Rename and move for the open collection, without a right click: on touch a
 * long press on a row drags it.
 */
function CollectionMenu({
  folder,
  canWrite,
  onRename,
  onMove,
}: Readonly<{
  folder: RelativeFolder | undefined;
  canWrite: boolean;
  onRename: (folder: RelativeFolder) => void;
  onMove: (folder: RelativeFolder) => void;
}>): React.JSX.Element {
  // Renaming types into the tree's row, so the menu must not take focus back.
  const renaming = useRef(false);
  const name = folder?.split("/").at(-1);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) renaming.current = false;
      }}
    >
      <DropdownMenuTrigger
        render={(props) => (
          <Button
            {...props}
            size="sm"
            variant="ghost"
            aria-label="Collection actions"
            title="Collection actions"
          >
            <MoreHorizontal aria-hidden size={16} />
          </Button>
        )}
      />
      <DropdownMenuContent finalFocus={() => !renaming.current}>
        <p className="m-0 max-w-64 truncate px-md py-xs text-xs text-(--stipe-fg-muted)">
          {name ?? "Open a collection to change it"}
        </p>
        <DropdownMenuItem
          disabled={!canWrite || folder === undefined}
          onSelect={() => {
            if (folder === undefined) return;
            renaming.current = true;
            onRename(folder);
          }}
        >
          <Pencil aria-hidden size={16} /> Rename
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canWrite || folder === undefined}
          onSelect={() => {
            if (folder !== undefined) onMove(folder);
          }}
        >
          <FolderInput aria-hidden size={16} /> Move to…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The Library rail: the whole destination, the Team's favorites, and the folder tree. */
export function LibraryRail({
  view,
  onView,
  onNewFolder,
  canWrite,
  music = false,
  ...tree
}: Readonly<{
  /** The Music view's rail: the same collections, listing tracks. */
  music?: boolean;
  view: LibraryView;
  onView: (view: LibraryView) => void;
}> &
  // Browsing edits the Computer, so an owner cannot leave one of its handlers out.
  Required<
    Pick<
      LibraryTreeProps,
      "onDrop" | "onRename" | "onNewFolder" | "onMoveRows" | "canWrite" | "gone"
    >
  > &
  Pick<LibraryTreeProps, "app" | "root" | "version">): React.JSX.Element {
  const treeHandle = useRef<LibraryTreeHandle>(null);
  return (
    <nav
      className="prints-rail"
      aria-label={music ? "Music library" : "Library"}
    >
      <div className="prints-rail-views">
        <button
          type="button"
          className="prints-rail-view"
          aria-current={view.kind === "all" ? "page" : undefined}
          onClick={() => {
            onView({ kind: "all" });
          }}
        >
          {music ? (
            <>
              <Music2 aria-hidden size={16} /> All tracks
            </>
          ) : (
            <>
              <Images aria-hidden size={16} /> All prints
            </>
          )}
        </button>
        <button
          type="button"
          className="prints-rail-view"
          aria-current={view.kind === "favorites" ? "page" : undefined}
          onClick={() => {
            onView({ kind: "favorites" });
          }}
        >
          <Heart aria-hidden size={16} /> Favorites
        </button>
      </div>
      <div className="prints-rail-head">
        <span className="flex-1">Collections</span>
        <CollectionMenu
          folder={view.kind === "folder" ? view.folder : undefined}
          canWrite={canWrite}
          onRename={(folder) => {
            treeHandle.current?.startRenaming(folder);
          }}
          onMove={(folder) => {
            tree.onMoveRows([joinFolder(tree.root, folder)]);
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          aria-label="New collection"
          title="New collection"
          disabled={!canWrite}
          onClick={() => {
            onNewFolder(view.kind === "folder" ? view.folder : undefined);
          }}
        >
          <FolderPlus aria-hidden size={16} />
        </Button>
      </div>
      <LibraryTree
        {...tree}
        handle={treeHandle}
        mode="browse"
        canWrite={canWrite}
        activeFolder={view.kind === "folder" ? view.folder : undefined}
        active={view.kind === "folder"}
        onNewFolder={onNewFolder}
        onSelectFolder={(folder) => {
          onView({ kind: "folder", folder });
        }}
      />
    </nav>
  );
}
