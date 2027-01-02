import * as z from "zod";
import type { AppRoot } from "@fungi.computer/agar";
import { appMethods } from "@fungi.computer/agar/backend";
import {
  appComputerRefusalCodeSchema,
  computerRefusalMessage,
} from "@fungi.computer/agar/computer-contracts";
import { AppError, failureCause } from "@fungi.computer/agar/errors";
import type { WhistleJsonValue } from "@fungi.computer/whistle";
import { pathsPerCall } from "./library-view.js";
import { withReadDeadline } from "./read-deadline.js";

const refusal = z.object({
  error: z.string(),
  message: z.string().optional(),
});
const path = z.string().min(1).max(4096);
const moveFailure = z.enum([
  "not_granted",
  "not_found",
  "conflict",
  "invalid",
  "unavailable",
]);
const movedSchema = z.object({
  moved: z.array(z.object({ from: path, to: path })),
  failed: z.array(
    z.object({
      path,
      error: moveFailure,
      /** The real cause when a call itself failed. */
      detail: z.string().optional(),
    }),
  ),
});
const removeFailure = z.enum(["not_granted", "invalid", "unavailable"]);
const deletedSchema = z.object({
  deleted: z.array(path),
  failed: z.array(z.object({ path, error: removeFailure })),
});
const describedSchema = z.object({
  files: z.array(
    z.object({
      path,
      kind: z.enum(["image", "video", "audio"]).nullable(),
      model: z.string().nullable(),
      modelLabel: z.string().nullable(),
      durationSeconds: z.number().nullable(),
      audioMode: z.enum(["voice", "music"]).nullable(),
      prompt: z.string().nullable(),
      createdAt: z.number().int().nonnegative().nullable(),
      favorite: z.boolean(),
    }),
  ),
});
const favoritesSchema = z.object({
  paths: z.array(path),
  next: path.nullable(),
});
const collectionsSchema = z.object({
  collections: z.array(
    z.object({
      name: z.string(),
      folder: z.string(),
      count: z.number().int().nonnegative(),
      exact: z.boolean(),
      covers: z.array(path),
    }),
  ),
});
/** One collection with its print count and the paths of its newest images. */
export type CollectionSummary = z.output<
  typeof collectionsSchema
>["collections"][number];
export type MoveOutcome = z.output<typeof movedSchema> &
  Readonly<{ computerId: string | null }>;
export type FileDescription = z.output<typeof describedSchema>["files"][number];

/** The plain words for a refused call: the backend's own message, or the Computer refusal's copy. */
function refusalCause(refused: z.output<typeof refusal>): string {
  if (refused.message !== undefined) return refused.message;
  if (refused.error === "unavailable") return "The Computer didn't answer";
  const code = appComputerRefusalCodeSchema.safeParse(refused.error);
  if (code.success) return computerRefusalMessage(code.data);
  throw new AppError("Prints returned an unrecognized library refusal", {
    code: "PROTOCOL",
    retryable: false,
  });
}

/** A request the host's gate refused states this reason, as it crosses the host transport. */
const rejectedRequest = z.object({ reason: z.literal("invalid_argument") });

// Only reads share the window's read deadline. File changes, episode saves
// and generation retain their host lifetime.
const reads = new Set([
  "describeFiles",
  "listFavorites",
  "listCollections",
  "listEpisodes",
  "getEpisode",
  "getShot",
]);

/**
 * Prints' own backend answers a refusal as `{error}`; the UI says it as a
 * thrown failure that names the cause. Only a reply in the wrong shape is a
 * protocol error.
 */
export async function callPrints<T>(
  app: AppRoot,
  method: string,
  input: Record<string, WhistleJsonValue | undefined>,
  schema: z.ZodType<T>,
  computerId: string | null,
): Promise<T> {
  if (computerId === null || app.context.get().computerId !== computerId)
    throw new AppError(
      "Computer selection changed. Select the original Computer and try again.",
      { code: "SELECTION_CHANGED", retryable: false },
    );
  let reply: WhistleJsonValue;
  try {
    const call = () =>
      app.capabilities.require(appMethods).call(method, JSON.stringify(input));
    reply = await (reads.has(method)
      ? withReadDeadline("Prints", call)
      : call());
  } catch (cause) {
    // The host states a request its gate refused as an invalid argument; that
    // is the request being rejected, not a broken host.
    if (rejectedRequest.safeParse(cause).success)
      throw new Error(`Prints did not accept the ${method} request`, { cause });
    throw cause;
  }
  const parsed = schema.safeParse(reply);
  if (parsed.success) return parsed.data;
  const refused = refusal.safeParse(reply);
  if (refused.success) throw new Error(refusalCause(refused.data));
  throw new AppError(`Prints answered ${method} in an unexpected shape`, {
    code: "PROTOCOL",
    retryable: false,
  });
}

/**
 * Move files or folders into a library folder, keeping their names, in batches
 * the backend accepts. A batch whose call failed reports its paths as failed
 * with the cause, and the batches before it keep their result.
 */
export async function moveFiles(
  app: AppRoot,
  input: Readonly<{
    paths: readonly string[];
    folder: string | undefined;
    createFolder?: boolean;
    /** Give one moved item a new name, which renames it in place. */
    name?: string | undefined;
  }>,
  computerId: string | null,
): Promise<MoveOutcome> {
  const moved: MoveOutcome["moved"] = [];
  const failed: MoveOutcome["failed"] = [];
  for (let at = 0; at < input.paths.length; at += pathsPerCall) {
    const batch = input.paths.slice(at, at + pathsPerCall);
    try {
      const reply = await callPrints(
        app,
        "moveFiles",
        {
          paths: batch,
          folder: input.folder,
          createFolder: input.createFolder ?? false,
          name: input.name,
        },
        movedSchema,
        computerId,
      );
      moved.push(...reply.moved);
      failed.push(...reply.failed);
    } catch (cause) {
      const detail = failureCause(cause);
      for (const path of batch)
        failed.push({ path, error: "unavailable", detail });
    }
  }
  return { computerId, moved, failed };
}

/** One path the delete did not remove; `detail` is the real cause when a call itself failed. */
export type DeleteFailure = Readonly<{
  path: string;
  error: z.output<typeof removeFailure>;
  detail?: string;
}>;
export type DeleteOutcome = Readonly<{
  deleted: readonly string[];
  failed: readonly DeleteFailure[];
}>;

/**
 * Delete files from the Computer the person saw, for good. A file that is already gone counts as
 * deleted; a folder never does. A batch whose call failed reports its paths as
 * failed with the cause, and the batches before it keep their result.
 */
export async function deleteFiles(
  app: AppRoot,
  computerId: string,
  paths: readonly string[],
): Promise<DeleteOutcome> {
  const deleted: string[] = [];
  const failed: DeleteFailure[] = [];
  for (let at = 0; at < paths.length; at += pathsPerCall) {
    const batch = paths.slice(at, at + pathsPerCall);
    try {
      const reply = await callPrints(
        app,
        "deleteFiles",
        { computerId, paths: batch },
        deletedSchema,
        computerId,
      );
      deleted.push(...reply.deleted);
      failed.push(...reply.failed);
    } catch (cause) {
      const detail = failureCause(cause);
      for (const path of batch)
        failed.push({ path, error: "unavailable", detail });
    }
  }
  return { deleted, failed };
}

/** Kind, model, duration and favorite for one page of paths. */
export async function describeFiles(
  app: AppRoot,
  paths: readonly string[],
  computerId: string | null,
): Promise<readonly FileDescription[]> {
  return (
    await callPrints(
      app,
      "describeFiles",
      { paths: [...paths] },
      describedSchema,
      computerId,
    )
  ).files;
}

export type FavoriteOutcome = Readonly<{
  /** Paths whose favorite now matches the request. */
  done: readonly string[];
  /** Paths that did not change, and why the first batch to fail did not. */
  failed: readonly string[];
  cause: string | null;
}>;

/** Favorite or unfavorite files in batches; a batch that fails keeps the ones before it. */
export async function setFavorite(
  app: AppRoot,
  paths: readonly string[],
  favorite: boolean,
  computerId: string | null,
): Promise<FavoriteOutcome> {
  const done: string[] = [];
  const failures: { path: string; cause: string }[] = [];
  for (let at = 0; at < paths.length; at += pathsPerCall) {
    const batch = paths.slice(at, at + pathsPerCall);
    try {
      await callPrints(
        app,
        "setFavorite",
        { paths: batch, favorite },
        z.object({ favorite: z.boolean(), count: z.number() }),
        computerId,
      );
      done.push(...batch);
    } catch (reason) {
      const detail = failureCause(reason);
      for (const path of batch) failures.push({ path, cause: detail });
    }
  }
  return {
    done,
    failed: failures.map((failure) => failure.path),
    cause: failures[0]?.cause ?? null,
  };
}

export function fetchFavorites(
  app: AppRoot,
  after: string | null,
  limit: number,
  computerId: string | null,
): Promise<z.output<typeof favoritesSchema>> {
  return callPrints(
    app,
    "listFavorites",
    { after, limit },
    favoritesSchema,
    computerId,
  );
}

/** Every collection of one folder with its covers and count, in one call. */
export async function listCollections(
  app: AppRoot,
  folder: string | undefined,
  computerId: string | null,
): Promise<readonly CollectionSummary[]> {
  return (
    await callPrints(
      app,
      "listCollections",
      { folder },
      collectionsSchema,
      computerId,
    )
  ).collections;
}
