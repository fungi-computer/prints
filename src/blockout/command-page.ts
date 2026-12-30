/**
 * The page behind `scripts/blockout.mjs`: the same sandbox and exports as the
 * player, for an Agent with nobody at a screen. The script opens it in its own
 * browser and calls `drawBlockout`.
 */
import * as z from "zod";
import { handlesSchema, SceneProblem } from "./contract.js";
import {
  lastSecond,
  recordClip,
  pictureAt,
  drawSheet,
  sheetWords,
} from "./export.js";
import { openScene } from "./sandbox.js";

const orderSchema = z.object({
  script: z.string(),
  handles: handlesSchema,
  clip: z.boolean(),
});

/** A file's bytes as base64, the way a browser hands them to its driver. */
const inWords = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const text = z.string().parse(reader.result);
      resolve(text.slice(text.indexOf(",") + 1));
    });
    reader.addEventListener("error", () => {
      reject(reader.error ?? new Error("The file could not be read back"));
    });
    reader.readAsDataURL(blob);
  });

async function drawBlockout(order: z.input<typeof orderSchema>) {
  const { script, handles, clip } = orderSchema.parse(order);
  const took: Record<string, number> = {};
  const timed = async <T>(name: string, work: () => Promise<T>) => {
    const start = performance.now();
    const made = await work();
    took[name] = Math.round(performance.now() - start);
    return made;
  };
  try {
    const scene = await timed("open", () => openScene(script, { handles }));
    try {
      const sheet = await timed("sheet", () => drawSheet(scene));
      const files = {
        "sheet.png": sheet.png,
        "first.png": await timed("first", () => pictureAt(scene, 0)),
        "last.png": await timed("last", () =>
          pictureAt(scene, lastSecond(scene)),
        ),
        ...(clip && {
          "clip.mp4": await timed("clip", () => recordClip(scene)),
        }),
      };
      return {
        kind: "drawn" as const,
        facts: scene.facts(),
        size: scene.size,
        people: sheetWords(sheet.notes),
        took,
        files: await Promise.all(
          Object.entries(files).map(async ([name, blob]) => ({
            name,
            base64: await inWords(blob),
          })),
        ),
      };
    } finally {
      scene.close();
    }
  } catch (cause) {
    if (!(cause instanceof SceneProblem)) throw cause;
    const { message, phase, at, second } = cause;
    return {
      kind: "problem" as const,
      problem: { message, phase, at, second },
      line: cause.describe("SCENE"),
    };
  }
}
Object.assign(globalThis, { drawBlockout });
