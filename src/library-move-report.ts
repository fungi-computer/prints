import { reportCatchFailure } from "./log-event.js";
import { failureCause } from "@fungi.computer/agar/errors";
import type { AppRoot } from "@fungi.computer/agar";
import { withToast } from "./deferred-toast.js";
import { notifyPrintsError } from "./prints-error-toast.js";
import type { MoveOutcome } from "./library-methods.js";
import { folderOf } from "./library-view.js";

const TOASTER = "prints-generation-notices";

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

const nameOf = (path: string): string => path.split("/").at(-1) ?? path;
const itemsOf = (count: number): string =>
  `${String(count)} ${count === 1 ? "item" : "items"}`;

/** Say what a move did as one toast: what moved with Undo, and why anything did not. */
export function reportMove(
  app: AppRoot,
  root: string,
  outcome: MoveOutcome,
  changed: (moved: MoveOutcome["moved"]) => void,
): void {
  const { moved, failed, computerId } = outcome;
  if (failed.length > 0)
    withToast((toast) => {
      toast.error(
        `Couldn't move ${itemsOf(failed.length)}: ${causeSummary(failed)}.`,
        { toasterId: TOASTER, id: "prints-move-error" },
      );
    });
  if (moved.length === 0) return;
  withToast((toast) => {
    toast(`Moved ${itemsOf(moved.length)}`, {
      toasterId: TOASTER,
      duration: 8_000,
      action: {
        label: "Undo",
        onClick: () => {
          void import("./library-methods.js")
            .then(async ({ moveFiles }) => {
              const byFolder = new Map<string, string[]>();
              const renamed: { from: string; to: string }[] = [];
              for (const { from, to } of moved) {
                if (nameOf(from) !== nameOf(to)) {
                  renamed.push({ from, to });
                  continue;
                }
                const back = folderOf(root, from) ?? "";
                byFolder.set(back, [...(byFolder.get(back) ?? []), to]);
              }
              const outcomes = await Promise.all([
                ...[...byFolder].map(([folder, paths]) =>
                  moveFiles(
                    app,
                    { paths, folder: folder === "" ? undefined : folder },
                    computerId,
                  ),
                ),
                // A rename goes back under its old name, one item per call.
                ...renamed.map(({ from, to }) =>
                  moveFiles(
                    app,
                    {
                      paths: [to],
                      folder: folderOf(root, from),
                      name: nameOf(from),
                    },
                    computerId,
                  ),
                ),
              ]);
              const stuck = outcomes.flatMap((undone) => undone.failed);
              if (stuck.length > 0)
                withToast((toast) => {
                  toast.error(
                    `Couldn't undo the move of ${itemsOf(stuck.length)}: ${causeSummary(stuck)}.`,
                    { toasterId: TOASTER, id: "prints-undo-error" },
                  );
                });
              changed(outcomes.flatMap((undone) => undone.moved));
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
  });
}
