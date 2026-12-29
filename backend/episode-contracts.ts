import { defineIdFamily } from "@fungi.computer/cairn/id";
import { mediaVideoSelectionSchema } from "@fungi.computer/darkroom";
import * as z from "zod";
import { isRelativeFolder } from "../src/library-view.js";

/** The most shots one episode holds, so its board stays one reply. */
export const maxShots = 100;
/** The most new shots one saveEpisode call takes, inside the input cap. */
const maxShotsPerSave = 40;
export const episodePageSize = 50;

export const episodeIds = defineIdFamily({
  family: "prints-episode",
  version: 1,
  kinds: {
    episode: { prefix: "episode" },
    shot: { prefix: "shot" },
  },
});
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
        totalSeconds: z.number().int().nonnegative(),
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
