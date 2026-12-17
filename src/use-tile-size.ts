import { useCallback } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { AppRoot } from "@fungi.computer/agar";
import { appMethods } from "@fungi.computer/agar/backend";
import {
  capabilityQuery,
  optimisticMutation,
  queryKeys,
} from "@fungi.computer/agar/query";
import { readTileSize, saveTileSize, type TileSize } from "./tile-size.js";
import { notifyPrintsError } from "./prints-error-toast.js";

const tileSizeKey = (app: AppRoot | null) =>
  queryKeys.of(app, "prints", "tile-size");

/** The person's gallery thumbnail size. */
function tileSizeQuery(app: AppRoot | null) {
  const computerId = app?.context.get().computerId;
  return {
    ...capabilityQuery(
      app,
      appMethods,
      tileSizeKey(app),
      async (_handle, signal) => {
        if (!app || !computerId) throw new Error("No Computer selected");
        const size = await readTileSize(app.capabilities, computerId);
        signal.throwIfAborted();
        return size;
      },
    ),
    enabled: Boolean(computerId && app.capabilities.has(appMethods)),
  };
}

/**
 * The person's thumbnail size: stored with their Prints settings, so it
 * follows them to every window. Medium until they choose; a choice shows at
 * once and is put back, with the cause in a toast, if the save fails.
 */
export function useTileSize(
  app: AppRoot | null,
  computerId: string | null,
): [TileSize, (size: TileSize) => void] {
  const query = useQuery(tileSizeQuery(app));
  const mutation = useMutation(
    optimisticMutation({
      queryKey: tileSizeKey(app),
      mutationFn: ({ owner, size }: { owner: AppRoot; size: TileSize }) =>
        saveTileSize(owner.capabilities, computerId ?? "", size),
      apply: (_previous: TileSize, variables) => variables.size,
    }),
  );
  const choose = useCallback(
    (size: TileSize) => {
      if (app && computerId)
        mutation.mutate(
          { owner: app, size },
          {
            onError: (cause) => {
              notifyPrintsError(
                `Couldn't save the thumbnail size: ${cause.message}`,
                "prints-tile-size",
              );
            },
          },
        );
    },
    [app, computerId, mutation],
  );
  return [query.data ?? "m", choose];
}
