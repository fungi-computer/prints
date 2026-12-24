import type { WhistleCommand } from "@fungi.computer/whistle";

/** Delete the selected prints. `current` is undefined while nothing can be. */
export function deleteSelectionCommand(
  current: () => (() => void) | undefined,
): WhistleCommand<never> {
  return {
    id: "delete-selection",
    title: "Delete selected prints",
    category: "Library",
    projections: {
      bindings: { values: ["delete", "backspace", "<leader>x"] },
      palette: {},
    },
    availability: () =>
      current()
        ? { status: "available" }
        : { status: "unavailable", reason: "Select prints to delete." },
    handler: () => {
      current()?.();
    },
  };
}
