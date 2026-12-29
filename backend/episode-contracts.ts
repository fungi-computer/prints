import { mediaRequestIdSchema } from "@fungi.computer/agar/media-request-id";
import { mediaVideoSelectionSchema } from "@fungi.computer/darkroom";
import * as z from "zod";
import { episodeIds } from "../src/episode-ids.js";
import { isRelativeFolder } from "../src/library-view.js";
import { takePageSize } from "./takes.js";

/** The most shots one episode holds, so its board stays one reply. */
export const maxShots = 100;
export { episodeIds };
/** The most new shots one saveEpisode call takes, inside the input cap. */
const maxShotsPerSave = 40;
export const episodePageSize = 50;

const episodeIdSchema = z.string().regex(/^episode_[a-z0-9]{21}$/);
const shotIdSchema = z.string().regex(/^shot_[a-z0-9]{21}$/);
const absolutePath = z.string().startsWith("/").min(2).max(4096);

/** One new folder name; dot folders stay hidden in the Library. */
const episodeNameSchema = z
  .string()
  .refine(
    (name) =>
      isRelativeFolder(name) && !name.includes("/") && !name.startsWith("."),
    "A collection name without / that does not start with a dot",
  )
  .describe("The episode's name, which is also its collection's name.");

const shotName = z.string().min(1).max(80);
const videoSelection = mediaVideoSelectionSchema.unwrap();
/** generateVideo's own length bounds; a model's narrower ones apply there. */
const inputSeconds = videoSelection.shape.durationSeconds.unwrap();

/**
 * A new shot. Its settings are every setting generateVideo takes, narrowed to a
 * shot's prompt and length.
 */
const shotFields = {
  name: shotName,
  style: z.string().min(1).max(64).optional(),
  characters: z.array(z.string().min(1).max(32)).max(8).optional(),
  settings: videoSelection.extend({
    prompt: z
      .string()
      .max(2048)
      .refine((prompt) => prompt.trim() !== "", "A prompt that is not blank"),
    durationSeconds: inputSeconds,
  }),
};
const newShotSchema = z.strictObject({
  shotId: shotIdSchema.optional(),
  ...shotFields,
});
export type NewShot = z.output<typeof newShotSchema>;

/** A length as saved, which a later release may allow outside today's bounds. */
const savedSeconds = z.number().nonnegative();

/**
 * What a shot keeps in `input_json`, as read back. Read leniently: a later
 * release may add a field or widen a bound, and a model may leave the
 * catalogue after it was saved.
 */
export const storedShotSchema = z.object({
  style: z.string().optional(),
  characters: z.array(z.string()).optional(),
  settings: z.object({
    model: z.string(),
    prompt: z.string(),
    durationSeconds: savedSeconds,
    resolution: z.string().optional(),
    aspectRatio: z.string().optional(),
    generateAudio: z.boolean().optional(),
    useVirtualAvatar: z.boolean().optional(),
    references: z
      .array(z.object({ path: z.string(), role: z.string() }))
      .optional(),
    audioReferences: z.array(z.object({ path: z.string() })).optional(),
  }),
});

export const listEpisodesInputSchema = z.strictObject({
  after: z
    .strictObject({
      createdAt: z.number().int().nonnegative(),
      episodeId: episodeIdSchema,
    })
    .nullable()
    .optional(),
});
export const episodePageSchema = z.strictObject({
  episodes: z
    .array(
      z.strictObject({
        episodeId: episodeIdSchema,
        name: z.string().min(1),
        shotCount: z.number().int().nonnegative(),
        pickedCount: z.number().int().nonnegative(),
        totalSeconds: z.number().int().nonnegative(),
        /** Up to three picked clips, in shot order. */
        thumbnails: z.array(absolutePath).max(3),
      }),
    )
    .max(episodePageSize),
  next: listEpisodesInputSchema.shape.after.unwrap(),
});

export const episodeInputSchema = z.strictObject({
  episodeId: episodeIdSchema,
});
export const episodeSchema = z.strictObject({
  episodeId: episodeIdSchema,
  name: z.string().min(1),
  /** The collection, relative to the library folder. */
  folder: z.string().min(1).max(4096),
  songPath: absolutePath.nullable(),
  // Unbounded as read back: a later release may hold more than maxShots.
  shots: z.array(
    z.strictObject({
      shotId: shotIdSchema,
      name: z.string(),
      seconds: savedSeconds,
      revision: z.number().int().positive(),
      status: z.enum([
        "making",
        "picked",
        "refused",
        "failed",
        "choose",
        "empty",
      ]),
      takeCount: z.number().int().nonnegative(),
      picked: z
        .strictObject({ takeId: mediaRequestIdSchema, path: absolutePath })
        .nullable(),
      /** Why the latest take has no clip, when that is what the shot shows. */
      reason: z.string().nullable(),
      /** The clip to picture: the pick, or else the newest finished take. */
      poster: absolutePath.nullable(),
    }),
  ),
});

export const shotInputSchema = z.strictObject({ shotId: shotIdSchema });
export const shotSchema = z.strictObject({
  ...storedShotSchema.shape,
  shotId: shotIdSchema,
  episodeId: episodeIdSchema,
  position: z.number().int().nonnegative(),
  name: z.string(),
  revision: z.number().int().positive(),
});

export const getShotInputSchema = z.strictObject({
  shotId: shotIdSchema,
  before: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Pass next to read older takes."),
});
export const shotTakesSchema = z.strictObject({
  ...shotSchema.shape,
  picked: mediaRequestIdSchema.nullable(),
  takes: z
    .array(
      z.strictObject({
        takeId: mediaRequestIdSchema,
        number: z.number().int().positive(),
        status: z.enum([
          "ready",
          "making",
          "refused",
          "stopped",
          "failed",
          "unfinished",
        ]),
        createdAt: z.number().int().nonnegative(),
        path: absolutePath.nullable(),
        message: z.string().nullable(),
      }),
    )
    .max(takePageSize),
  next: z.number().int().positive().nullable(),
});
export const pickTakeInputSchema = z.strictObject({
  shotId: shotIdSchema,
  takeId: mediaRequestIdSchema.nullable(),
});
export const takeRequestSchema = z.strictObject({
  shotId: shotIdSchema,
  revision: z
    .number()
    .int()
    .positive()
    .describe("The shot's revision, as getShot returned it."),
  // The approval card shows only the call's input, so the prompt rides in it.
  prompt: z
    .string()
    .max(32_000)
    .optional()
    .describe(
      "The shot's prompt, exactly as getShot returned it, so the person can read all of it before approving. Needed to make a take; leave it out to get an earlier take again by requestId.",
    ),
  requestId: mediaRequestIdSchema.optional(),
});

export const saveEpisodeInputSchema = z.strictObject({
  episodeId: episodeIdSchema
    .optional()
    .describe("The episode to change. Omit it, and give a name, to make one."),
  name: episodeNameSchema.optional(),
  songPath: absolutePath
    .nullable()
    .optional()
    .describe("An audio file in the library; null removes the song."),
  shots: z
    .array(newShotSchema)
    .max(maxShotsPerSave)
    .optional()
    .describe("New shots, added at the end."),
});
export const saveShotInputSchema = z.strictObject({
  episodeId: episodeIdSchema.optional(),
  shotId: shotIdSchema.optional(),
  revision: z.number().int().positive().optional(),
  ...shotFields,
});
export const orderShotsInputSchema = z.strictObject({
  episodeId: episodeIdSchema,
  shotIds: z.array(shotIdSchema).max(maxShots),
});
