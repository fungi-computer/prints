import * as z from "zod";

/** The scoped Computer byte-read reply, shared by output reads and integrity checks. */
export const byteRead = z.strictObject({
  path: z.string().min(1).max(4096),
  byteOffset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  content: z.string().max(174764),
  encoding: z.literal("base64"),
  truncated: z.boolean(),
});
