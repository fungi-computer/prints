import { reportCatchFailure } from "./log-event.js";
import { failureCause } from "@fungi.computer/agar/errors";
import type { AppRoot } from "@fungi.computer/agar";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import type { ReactNode } from "react";
import { toast } from "@fungi.computer/caps/components/toaster";
import { FolderTree } from "lucide-react";
import { notifyPrintsError } from "./prints-error-toast.js";
import {
  Tabs,
  TabsList,
  TabsTrigger,
} from "@fungi.computer/caps/components/tabs";
import type { LibraryView } from "./media-folder.js";
import type { MoveOutcome } from "./library-methods.js";
import { folderOf, type RelativeFolder } from "./library-view.js";
import type { Crumb } from "./library-crumb-parts.js";
import { LibraryCrumbs } from "./library-crumbs.js";

const TOASTER = "prints-generation-notices";

/**
 * One library row: gallery controls, with navigation when the sidebar is hidden.
 * A narrow pane scrolls the path rather than wrapping the row.
 */
export function LibraryBar({
  view,
  lastFolder,
  onOpen,
  onFolders,
  crumbs,
  foldersOpen,
  railVisible,
  children,
}: Readonly<{
  view: LibraryView;
  lastFolder: RelativeFolder | undefined;
  onOpen: (view: LibraryView) => void;
  onFolders: () => void;
  /** The library root, then each folder down to the open one; shown in a folder view only. */
  crumbs: readonly Crumb[];
  foldersOpen: boolean;
  railVisible: boolean;
  children?: ReactNode;
}>): React.JSX.Element {
  return (
    <div className="prints-library-bar">
      <IconButton
        className="prints-folders-button"
        size="sm"
        iconSize="sm"
        aria-label="Collections"
        aria-expanded={foldersOpen}
        title="Collections"
        icon={<FolderTree size={16} />}
        onClick={onFolders}
      />
      {railVisible ? null : (
        <div className="prints-library-navigation">
          <Tabs
            className="prints-view-switch"
            value={view.kind}
            onValueChange={(value) => {
              if (value === "all" || value === "favorites")
                onOpen({ kind: value });
              else onOpen({ kind: "folder", folder: lastFolder });
            }}
          >
            <TabsList variant="segmented" aria-label="View">
              <TabsTrigger value="folder">Collections</TabsTrigger>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="favorites">Favorites</TabsTrigger>
            </TabsList>
          </Tabs>
          {view.kind === "folder" && view.folder !== undefined ? (
            <LibraryCrumbs
              crumbs={crumbs}
              onOpen={(folder) => {
                onOpen({ kind: "folder", folder });
              }}
            />
          ) : null}
        </div>
      )}
      {children}
    </div>
  );
}

const refusalText = {
  conflict: "a file or collection with that name is already there",
  not_found: "it is no longer in the library",
  invalid: "a collection can't move into itself",
  not_granted: "Prints isn't allowed to change this Computer",
  unavailable: "the Computer didn't answer",
} satisfies Record<MoveOutcome["failed"][number]["error"], string>;

/** The first cause, and how many other items failed for another reason. */
function causeSummary(failed: MoveOutcome["failed"]): string {
  const causes = failed.map((item) => item.detail ?? refusalText[item.error]);
  const first = causes[0];
  const others = causes.filter((cause) => cause !== first).length;
  return others === 0 ? first : `${first} (and ${String(others)} more)`;
}

const itemsOf = (count: number): string =>
  `${String(count)} ${count === 1 ? "item" : "items"}`;

/** Say what a move did as one toast: what moved with Undo, and why anything did not. */
export function reportMove(
  app: AppRoot,
  root: string,
  outcome: MoveOutcome,
  changed: () => void,
): void {
  const { moved, failed, computerId } = outcome;
  if (failed.length > 0)
    toast.error(
      `Couldn't move ${itemsOf(failed.length)}: ${causeSummary(failed)}.`,
      { toasterId: TOASTER, id: "prints-move-error" },
    );
  if (moved.length === 0) return;
  toast(`Moved ${itemsOf(moved.length)}`, {
    toasterId: TOASTER,
    duration: 8_000,
    action: {
      label: "Undo",
      onClick: () => {
        void import("./library-methods.js")
          .then(async ({ moveFiles }) => {
            const byFolder = new Map<string, string[]>();
            for (const { from, to } of moved) {
              const back = folderOf(root, from) ?? "";
              byFolder.set(back, [...(byFolder.get(back) ?? []), to]);
            }
            const outcomes = await Promise.all(
              [...byFolder].map(([folder, paths]) =>
                moveFiles(
                  app,
                  { paths, folder: folder === "" ? undefined : folder },
                  computerId,
                ),
              ),
            );
            const stuck = outcomes.flatMap((undone) => undone.failed);
            if (stuck.length > 0)
              toast.error(
                `Couldn't undo the move of ${itemsOf(stuck.length)}: ${causeSummary(stuck)}.`,
                { toasterId: TOASTER, id: "prints-undo-error" },
              );
            changed();
          })
          .catch((cause: unknown) => {
            reportCatchFailure("prints-load-undo", cause);
            notifyPrintsError(
              failureCause(cause),
              "prints-library-actions-error",
            );
          });
      },
    },
  });
}
