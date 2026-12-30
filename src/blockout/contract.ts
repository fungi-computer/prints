import * as z from "zod";

/**
 * What a block-out scene is, and what its sandbox and the page around it say to
 * each other. A scene is one script that calls `defineScene`; it is untrusted,
 * so everything it sends is read through these schemas.
 */

/** Each video shape and the picture drawn for it: 720p, as a video model takes. */
const pictureSizes = {
  "16:9": { width: 1280, height: 720 },
  "4:3": { width: 960, height: 720 },
  "1:1": { width: 720, height: 720 },
  "3:4": { width: 720, height: 960 },
  "9:16": { width: 720, height: 1280 },
  "21:9": { width: 1680, height: 720 },
  "9:21": { width: 720, height: 1680 },
} as const;

export type PictureSize = Readonly<{ width: number; height: number }>;
const aspectRatioSchema = z.enum([
  "16:9",
  "4:3",
  "1:1",
  "3:4",
  "9:16",
  "21:9",
  "9:21",
]);
export type AspectRatio = z.output<typeof aspectRatioSchema>;

/** The exact pixels of one format's picture and clip. */
export const pictureSize = (format: AspectRatio): PictureSize =>
  pictureSizes[format];

/** Pictures a second in the clip. */
export const clipRate = 24;
/** The seconds a video model makes in one go. */
const minSeconds = 4;
const maxSeconds = 15;
const maxHandles = 24;

/** Metres or degrees: a number a scene of this size can use. */
const amount = z.number().min(-1000).max(1000);
const place = z.strictObject({
  x: amount,
  z: amount,
  facing: amount.optional(),
});
const point = z.strictObject({ x: amount, y: amount, z: amount });
/** A named spot a person can move: a place on the floor, or a point in the air. */
const handle = z.union([place, point], {
  error: "a handle is { x, z, facing } on the floor or { x, y, z } in the air",
});
export type Handle = z.output<typeof handle>;
export const handlesSchema = z
  .record(z.string().min(1).max(40), handle)
  .refine((handles) => Object.keys(handles).length <= maxHandles, {
    error: `a scene has at most ${String(maxHandles)} handles`,
  });
export type Handles = z.output<typeof handlesSchema>;

/** The facts of a scene, beside the code that builds it. */
export const sceneFactsSchema = z.object({
  seconds: z
    .number()
    .int("seconds is a whole number")
    .min(minSeconds, `seconds is ${String(minSeconds)} or more`)
    .max(maxSeconds, `seconds is ${String(maxSeconds)} or less`),
  aspectRatio: aspectRatioSchema,
  handles: handlesSchema.default({}),
});
export type SceneFacts = z.output<typeof sceneFactsSchema>;

const second = z.number().min(0).max(maxSeconds);

/** What the page asks of a scene, one at a time. */
export const sceneRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    turn: z.number(),
    kind: z.literal("open"),
    /** A person's changes, laid over the scene's own handles. */
    handles: handlesSchema,
  }),
  z.object({ turn: z.number(), kind: z.literal("draw"), second }),
]);
export type SceneRequest = z.output<typeof sceneRequestSchema>;

/** Where each person stands in one picture, in shares of its width and height. */
const sighting = z.object({
  name: z.string().max(80),
  /** From the left edge, 0 to 1; outside that they are beside the picture. */
  x: z.number(),
  /** How much of the picture's height they fill. */
  tall: z.number(),
  seen: z.enum(["in picture", "cut off", "hidden", "out of picture"]),
});
export type Sighting = z.output<typeof sighting>;

// Zod decodes array elements before checking .max(). Refuse an overlong list
// at the schema's input, so 20M malformed items do not create 20M diagnostics.
const boundedList = <T extends z.ZodType>(item: T, max: number) =>
  z.preprocess(
    (value) => (Array.isArray(value) && value.length > max ? undefined : value),
    z.array(item).max(max),
  );

const problem = z.object({
  phase: z.enum(["reading", "building", "drawing"]),
  message: z.string().max(2000),
  /** Lines of the whole worker script, nearest first; the page finds the scene's. */
  trace: boundedList(z.object({ line: z.number(), column: z.number() }), 50),
  second: second.nullable(),
});

/** What a scene answers. */
export const sceneReplySchema = z.discriminatedUnion("kind", [
  z.object({
    turn: z.number(),
    kind: z.literal("opened"),
    facts: sceneFactsSchema,
  }),
  z.object({
    turn: z.number(),
    kind: z.literal("drawn"),
    picture: z.custom<ImageBitmap>((value) => value instanceof ImageBitmap),
    people: boundedList(sighting, 100),
  }),
  z.object({ turn: z.number(), kind: z.literal("problem"), problem }),
]);
export type SceneReply = z.output<typeof sceneReplySchema>;
export type RawProblem = z.output<typeof problem>;

/** Only the trusted guard can send these on the page's port. */
export type GuardReply =
  | Readonly<{ kind: "reply"; reply: SceneReply }>
  | Readonly<{
      kind: "stopped";
      message: string;
      line: number;
      column: number;
    }>;

/** What the frame says when the script itself does not run. */
export const frameNoticeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ready") }),
  z.object({
    kind: z.literal("crashed"),
    message: z.string().max(2000),
    line: z.number(),
    column: z.number(),
  }),
]);
export type FrameNotice = z.output<typeof frameNoticeSchema>;
/** Trusted guard text, scene text, and (as a transfer) the page's private port. */
export type FrameOrder = Readonly<{ script: string; guard: string }>;

/** What went wrong in a scene, for the person or Agent who writes it. */
export class SceneProblem extends Error {
  override readonly name = "SceneProblem";
  constructor(
    message: string,
    readonly phase: RawProblem["phase"],
    /** Where in the scene's own file, when it is known. */
    readonly at: Readonly<{ line: number; column: number }> | null,
    /** The second being drawn. */
    readonly second: number | null,
  ) {
    super(message);
  }

  /** One line: the place, the second and the cause. */
  describe(file = "scene"): string {
    const where = this.at
      ? `${file}:${String(this.at.line)}:${String(this.at.column)}`
      : file;
    const when = this.second === null ? "" : ` at ${this.second.toFixed(2)} s`;
    return `${where} while ${this.phase}${when}: ${this.message}`;
  }
}
