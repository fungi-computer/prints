import * as Schema from "effect/Schema";
import { mediaLibraryPathSchema } from "@fungi.computer/agar/media";
import { useComputerId } from "@fungi.computer/agar/react";
import { appMethods } from "@fungi.computer/agar/backend";
import { AppError, failureMessage } from "@fungi.computer/agar/errors";
import { selectFolder } from "./media-settings.js";
import type { AppRoot } from "@fungi.computer/agar";
import {
  computerWriteFile,
  listComputerFiles,
} from "@fungi.computer/agar/computer";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { useRef, useState } from "react";
import { mediaFolderQuery, printsKeys } from "./media-queries.js";
import {
  galleryListingQuery,
  galleryKeys,
  type ListingSource,
} from "./media-gallery-query.js";
import { joinFolder, type RelativeFolder } from "./library-view.js";

/** What the Library shows: one folder, every folder beneath the destination, or the Team's favorites. */
export type LibraryView =
  | Readonly<{ kind: "folder"; folder: RelativeFolder | undefined }>
  | Readonly<{ kind: "all" }>
  | Readonly<{ kind: "favorites" }>;
/** The two title-bar views that list prints; each keeps its own open folder. */
export type LibrarySection = "library" | "music";
export type LibraryViews = Readonly<Record<LibrarySection, LibraryView>>;
const openingViews = {
  library: { kind: "folder", folder: undefined },
  music: { kind: "all" },
} satisfies LibraryViews;

/** Query owns the stored choice; a mutation validates before changing it. */
export function useMediaFolder(
  app: AppRoot | null,
  section: LibrarySection = "library",
) {
  const computerId = useComputerId(app);
  const currentApp = useRef(app);
  currentApp.current = app;
  const client = useQueryClient();
  const query = useQuery(mediaFolderQuery(app));
  // Validate with the gallery's first page rather than a separate probe read.
  const listing = useInfiniteQuery(
    galleryListingQuery(
      app,
      query.data?.configured ? { kind: "folder", path: query.data.path } : null,
    ),
  );
  // The view belongs to one destination on one Computer; changing either resets it.
  const viewScope = `${computerId ?? ""}:${query.data?.path ?? ""}`;
  const [viewState, setViewState] = useState<{
    scope: string;
    views: LibraryViews;
  }>({ scope: viewScope, views: openingViews });
  const views = viewState.scope === viewScope ? viewState.views : openingViews;
  const view = views[section];
  const setView = (next: LibraryView, target: LibrarySection = section) => {
    setViewState((current) => ({
      scope: viewScope,
      views: {
        ...(current.scope === viewScope ? current.views : openingViews),
        [target]: next,
      },
    }));
  };
  const [editor, setEditor] = useState<{
    app: AppRoot | null;
    computerId: string | null;
  } | null>(null);
  const selected = (owner: typeof editor) =>
    owner?.app === app && owner.computerId === computerId;
  const mutation = useMutation({
    mutationKey: printsKeys.folder(app),
    mutationFn: async ({
      owner,
      id,
      path,
      create,
    }: {
      owner: AppRoot;
      id: string;
      path: string;
      create: boolean;
      queryKey: QueryKey;
    }) => {
      const requireSelection = () => {
        if (
          currentApp.current !== owner ||
          owner.context.get().computerId !== id
        )
          throw new AppError("Computer selection changed", {
            code: "SELECTION_CHANGED",
            retryable: false,
          });
      };
      requireSelection();
      if (create)
        await owner.capabilities.require(computerWriteFile).mkdir({ path });
      requireSelection();
      await listComputerFiles(owner.capabilities, {
        path,
        limit: 1,
        offset: 0,
      });
      requireSelection();
      return selectFolder(owner.capabilities, id, path);
    },
    onSuccess: (_folder, variables) => {
      if (
        variables.owner === currentApp.current &&
        variables.owner.context.get().computerId === variables.id
      )
        setEditor(null);
    },
    onSettled: (_data, _error, variables) =>
      Promise.all([
        client.invalidateQueries({ queryKey: variables.queryKey, exact: true }),
        client.invalidateQueries({
          queryKey: galleryKeys.listing(variables.owner, variables.path),
          exact: true,
        }),
      ]),
  });
  const currentMutation =
    mutation.variables?.owner === app && mutation.variables.id === computerId;
  const busy = query.isFetching || (currentMutation && mutation.isPending);
  const choose = async (
    value: string,
    create: boolean,
  ): Promise<string | null> => {
    if (!app || !computerId || busy)
      return "Computer selection changed. Try again.";
    const path = value.trim();
    if (!Schema.is(mediaLibraryPathSchema)(path))
      return "Enter an absolute Computer folder, such as /media.";
    try {
      await mutation.mutateAsync({
        owner: app,
        id: computerId,
        path,
        create,
        queryKey: printsKeys.folder(app),
      });
      return null;
    } catch (cause) {
      return failureMessage("Could not use this folder", cause);
    }
  };
  // A next-page failure belongs to the view, not the already answered folder.
  const unavailable =
    query.isError || (listing.isError && !listing.isFetchNextPageError);
  const chosenPath = query.data?.configured ? query.data.path : null;
  const destination = unavailable ? null : chosenPath;
  // New prints and uploads land in the folder being viewed, else at the root.
  const landingPath =
    destination === null
      ? null
      : view.kind === "folder"
        ? joinFolder(destination, view.folder)
        : destination;
  // Reads retain cached pictures during failed validation and its Retry.
  // The destination and landing path still gate new writes until it answers.
  const source: ListingSource | null =
    chosenPath === null
      ? null
      : view.kind === "folder"
        ? { kind: "folder", path: joinFolder(chosenPath, view.folder) }
        : { kind: view.kind, path: chosenPath };
  return {
    view,
    views,
    setView,
    /** The destination itself, whatever folder is open. */
    destination,
    landingPath:
      landingPath ?? (unavailable ? null : (query.data?.path ?? null)),
    source,
    path: unavailable ? null : (query.data?.path ?? null),
    computerId,
    available: app?.capabilities.has(appMethods) === true,
    writable: app?.capabilities.has(computerWriteFile) === true,
    busy,
    /** The stored folder is still being read: neither a first run nor a failure yet. */
    pending: query.isLoading,
    /** What the failed folder read said, for the gallery to name; never shown as an empty library. */
    failure: unavailable ? (query.error ?? listing.error) : null,
    editing: selected(editor),
    setEditing: (editing: boolean) => {
      setEditor(editing ? { app, computerId } : null);
    },
    choose,
    ensureCreated: async (): Promise<string | null> => {
      if (!query.data) return "Your Prints library is still loading.";
      if (query.data.configured) return null;
      return choose(query.data.path, true);
    },
    recheck: () => {
      void client.invalidateQueries({
        queryKey: galleryKeys.listing(app, query.data?.path ?? null),
        exact: true,
      });
      void client.invalidateQueries({
        queryKey: printsKeys.folder(app),
        exact: true,
      });
    },
  };
}
