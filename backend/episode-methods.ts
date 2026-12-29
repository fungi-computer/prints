import {
  AppMethodRefusal,
  appApproval,
  appPrecheckResultSchema,
  defineAppMethod,
  type AppPrecheckResult,
} from "@fungi.computer/agar/backend-definition";
import type { AppMethodCallContext } from "@fungi.computer/puffball/app-method-runtime";
import * as z from "zod";
import { isInside } from "../src/library-view.js";
import { derivedSuffix } from "./derived-id.js";
import {
  episodeIds,
  episodeInputSchema,
  episodePageSchema,
  episodeSchema,
  getShotInputSchema,
  listEpisodesInputSchema,
  orderShotsInputSchema,
  pickTakeInputSchema,
  saveEpisodeInputSchema,
  saveShotInputSchema,
  shotInputSchema,
  shotSchema,
  shotTakesSchema,
} from "./episode-contracts.js";
import {
  deleteEpisode,
  deleteShot,
  episodePage,
  orderShots,
  pickTake,
  readEpisode,
  readShot,
  readShotTakes,
  saveEpisode,
  savedOnce,
  saveShot,
  shotDeletion,
  type Library,
} from "./episodes.js";
import { libraryOf } from "./library-selection.js";
import { libraryUnavailableSchema } from "./method-contracts.js";
import type { PrintsMethodContext } from "./methods.js";

/** The host's key for this call, or none for a window's own call. */
const callKey = async (
  method: "saveEpisode" | "saveShot",
  caller: AppMethodCallContext,
) =>
  caller.idempotencyKey === undefined
    ? undefined
    : derivedSuffix(["prints", method, caller.idempotencyKey]);

/** What tells one keyed call's input from another's, without keeping it. */
const inputDigest = (
  input:
    | z.output<typeof saveEpisodeInputSchema>
    | z.output<typeof saveShotInputSchema>,
) => derivedSuffix([JSON.stringify(input)]);

/** A hidden read that words a delete's approval card with what it deletes. */
const describesDelete = <I extends z.ZodType>(
  input: I,
  words: (
    input: z.output<I>,
    sql: SqlStorage,
    library: Library,
  ) => AppPrecheckResult,
) =>
  defineAppMethod({
    description: "Say what this will delete, before anyone is asked.",
    effect: "read",
    hidden: true,
    requires: [],
    input,
    output: appPrecheckResultSchema,
    handler: (input: z.output<I>, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return { ok: false, reason: library.message };
      try {
        return words(input, context.ctx.storage.sql, library);
      } catch (cause) {
        if (!(cause instanceof AppMethodRefusal)) throw cause;
        return { ok: false, reason: cause.message };
      }
    },
  });

const answer = <Output extends z.ZodType>(output: Output) =>
  z.union([output, libraryUnavailableSchema]);

export const episodeMethods = {
  listEpisodes: defineAppMethod({
    description:
      "List episodes in the selected library, newest first. Pass next as after for more.",
    effect: "read",
    requires: [],
    input: listEpisodesInputSchema,
    output: answer(episodePageSchema),
    handler: (input, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return library;
      return episodePage(context.ctx.storage.sql, library, input.after ?? null);
    },
  }),
  getEpisode: defineAppMethod({
    description: "Read one episode: its song and its shots in order.",
    effect: "read",
    requires: [],
    input: episodeInputSchema,
    output: answer(episodeSchema),
    handler: (input, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return library;
      return readEpisode(context.ctx.storage.sql, library, input.episodeId);
    },
  }),
  getShot: defineAppMethod({
    description:
      "Read one shot: what it makes, its revision, its pick and its takes, newest first.",
    effect: "read",
    requires: [],
    input: getShotInputSchema,
    output: answer(shotTakesSchema),
    handler: (input, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return library;
      return readShotTakes(
        context.ctx.storage.sql,
        library,
        input.shotId,
        input.before ?? null,
      );
    },
  }),
  saveEpisode: defineAppMethod({
    description:
      "Make an episode (omit episodeId), or set its song and add shots. Save a whole shot list in one call. Rename one with moveFiles on its folder. Nothing is generated or charged.",
    effect: "write",
    label: "Save an episode",
    requires: [],
    input: saveEpisodeInputSchema,
    output: answer(episodeSchema),
    handler: async (input, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return library;
      const { songPath } = input;
      if (songPath && !isInside(library.selected, songPath))
        throw new AppMethodRefusal(
          "invalid",
          "The song must be a file in this library. Nothing was saved.",
        );
      const key = await callKey("saveEpisode", caller);
      const digest = await inputDigest(input);
      const { sql } = context.ctx.storage;
      return context.ctx.storage.transactionSync(() =>
        savedOnce(
          sql,
          { key, computerId: library.computerId, digest },
          () =>
            saveEpisode(sql, library, { ...input, shots: input.shots ?? [] }),
          (episodeId) => readEpisode(sql, library, episodeId),
        ),
      );
    },
  }),
  saveShot: defineAppMethod({
    description:
      "Add a shot (episodeId) or replace one (shotId and its revision). Send every field. Nothing is generated or charged.",
    effect: "write",
    label: "Save a shot",
    requires: [],
    input: saveShotInputSchema,
    output: answer(shotSchema),
    handler: async (input, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return library;
      const key = await callKey("saveShot", caller);
      const digest = await inputDigest(input);
      const shotId = input.shotId ?? episodeIds.shot.generate();
      const { sql } = context.ctx.storage;
      return context.ctx.storage.transactionSync(() =>
        savedOnce(
          sql,
          { key, computerId: library.computerId, digest },
          () => {
            saveShot(sql, library, { ...input, shotId });
            return shotId;
          },
          (saved) => readShot(sql, library, saved),
        ),
      );
    },
  }),
  orderShots: defineAppMethod({
    description: "Reorder an episode's shots. Pass every shot id once.",
    effect: "write",
    label: "Reorder shots",
    requires: [],
    input: orderShotsInputSchema,
    output: answer(orderShotsInputSchema),
    handler: (input, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return library;
      context.ctx.storage.transactionSync(() => {
        orderShots(
          context.ctx.storage.sql,
          library,
          input.episodeId,
          input.shotIds,
        );
      });
      return input;
    },
  }),
  pickTake: defineAppMethod({
    description:
      "Choose which finished take a shot uses, or null for none. Nothing is generated or charged.",
    effect: "write",
    label: "Pick a take",
    requires: [],
    input: pickTakeInputSchema,
    output: answer(pickTakeInputSchema),
    handler: (input, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return library;
      context.ctx.storage.transactionSync(() => {
        pickTake(context.ctx.storage.sql, library, input.shotId, input.takeId);
      });
      return input;
    },
  }),
  checkDeleteShot: describesDelete(shotInputSchema, (input, sql, library) => {
    const { shot, episode } = shotDeletion(sql, library, input.shotId);
    return appApproval(`Deletes the shot "${shot}" from ${episode}.`, [
      { label: "Clips", value: "Stay in your library" },
    ]);
  }),
  deleteShot: defineAppMethod({
    precheck: "checkDeleteShot",
    description: "Delete a shot. Its clips stay in the library.",
    effect: "write",
    label: "Delete a shot",
    requires: [],
    input: shotInputSchema,
    output: answer(shotInputSchema),
    handler: (input, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return library;
      context.ctx.storage.transactionSync(() => {
        deleteShot(context.ctx.storage.sql, library, input.shotId);
      });
      return input;
    },
  }),
  checkDeleteEpisode: describesDelete(
    episodeInputSchema,
    (input, sql, library) => {
      const { name, shots } = readEpisode(sql, library, input.episodeId);
      return appApproval(
        `Deletes the episode "${name}" and its ${String(shots.length)} ${shots.length === 1 ? "shot" : "shots"}.`,
        [
          {
            label: "Clips, song and collection",
            value: "Stay in your library",
          },
        ],
      );
    },
  ),
  deleteEpisode: defineAppMethod({
    precheck: "checkDeleteEpisode",
    description:
      "Delete an episode and its shots. Its clips, song and collection stay.",
    effect: "write",
    label: "Delete an episode",
    requires: [],
    input: episodeInputSchema,
    output: answer(episodeSchema.pick({ episodeId: true })),
    handler: (input, context: PrintsMethodContext, caller) => {
      const library = libraryOf(context, caller);
      if ("error" in library) return library;
      context.ctx.storage.transactionSync(() => {
        deleteEpisode(context.ctx.storage.sql, library, input.episodeId);
      });
      return input;
    },
  }),
};
