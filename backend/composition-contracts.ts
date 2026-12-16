import * as z from "zod";
import { mediaRequestIdSchema } from "@fungi.computer/agar/media-request-id";
import {
  mediaAudioBindingInputSchema,
  voiceRefSchema,
} from "@fungi.computer/darkroom/media-binding";
import {
  generationCommandSchema,
  folderArgumentSchema,
} from "./method-contracts.js";

const line = z.strictObject({
  character: z.string().min(1).max(32),
  text: z.string().trim().min(1).max(300),
});
/** Spoken words and the caller's saved character names, before voices are captured. */
export const speakDialogueInputSchema = z.strictObject({
  requestId: mediaRequestIdSchema.optional(),
  lines: z.array(line).min(1).max(40),
  gapMs: z.number().int().min(0).max(2000).default(250),
  model: z
    .enum(["elevenlabs/eleven-multilingual-v2", "elevenlabs/eleven-v3"])
    .default("elevenlabs/eleven-multilingual-v2"),
  folder: folderArgumentSchema.optional(),
});
/** Compose existing prints; identifiers never grant file authority. */
export const combineAudioInputSchema = z.strictObject({
  requestId: mediaRequestIdSchema.optional(),
  videoPrintId: mediaRequestIdSchema,
  audioPrintId: mediaRequestIdSchema,
  folder: folderArgumentSchema.optional(),
});
const identity = {
  requestId: mediaRequestIdSchema,
  libraryPath: mediaAudioBindingInputSchema.shape.libraryPath,
};
/** The immutable line and opaque voice selected before the first paid child call. */
export const dialogueCommandSchema = z.strictObject({
  kind: z.literal("dialogue"),
  ...identity,
  settings: mediaAudioBindingInputSchema.shape.settings,
  gapMs: z.number().int().min(0).max(2000),
  lines: z
    .array(
      line.extend({
        voice: voiceRefSchema,
        voiceLabel: z.string().min(1).max(256),
        requestId: mediaRequestIdSchema,
      }),
    )
    .min(1)
    .max(40),
});
/** Original video facts remain attached to a clip composed from retained operations. */
export const videoVoiceCommandSchema = z.strictObject({
  kind: z.literal("video-voice"),
  ...identity,
  video: mediaRequestIdSchema,
  audio: mediaRequestIdSchema,
  settings: z.strictObject({
    model: z.string().min(1).max(256),
    prompt: z.string().max(32768),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
});
/** All commands use the existing method generation row, actor pin and replay comparison. */
export const methodCommandSchema = z.union([
  generationCommandSchema,
  dialogueCommandSchema,
  videoVoiceCommandSchema,
]);
export type MethodCommand = z.output<typeof methodCommandSchema>;
