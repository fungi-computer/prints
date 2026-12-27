import { defineAppGill, type AppBackendGill } from "@fungi.computer/agar/gills";
import { playLength, relativeTime } from "@fungi.computer/gills/presentation";
import { methodRefusalSchema } from "./method-contracts.js";
import { outputPageInputSchema, outputPageSchema } from "./output-page.js";

const titleLimit = 60;
const kindNames = { image: "Image", video: "Video", audio: "Audio" } as const;

/** The first words of what the person asked for; never the stored file name. */
function promptTitle(prompt: string, kind: keyof typeof kindNames): string {
  const text = prompt.replace(/\s+/g, " ").trim();
  if (text.length === 0) return `Untitled ${kindNames[kind].toLowerCase()}`;
  if (text.length <= titleLimit) return text;
  const cut = text.slice(0, titleLimit);
  const word = cut.lastIndexOf(" ");
  // Keep a surrogate pair intact when no space offers a cleaner end.
  return `${(word > 0 ? cut.slice(0, word) : cut).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** Saved output records only; opening the App validates the live file. */
export const recentOutputsGill = defineAppGill({
  view: "rows",
  id: "recent-outputs",
  title: "Recent Outputs",
  source: "listOutputs",
  limit: 24,
  sizes: ["M", "L"],
  params: [
    { key: "computer", label: "Computer", kind: "computer", required: true },
  ],
  input: ({ limit, after }): ReturnType<AppBackendGill["input"]> => {
    const cursor: unknown = after === undefined ? undefined : JSON.parse(after);
    const input = outputPageInputSchema.parse(
      cursor === undefined ? { limit } : { limit, after: cursor },
    );
    return input.after === undefined
      ? { limit: input.limit }
      : { limit: input.limit, after: input.after };
  },
  rows: (output) => {
    const identity = { viewId: "recent-outputs", title: "Recent Outputs" };
    const refused = methodRefusalSchema.safeParse(output);
    if (refused.success)
      return refused.data.error === "not_granted"
        ? {
            ...identity,
            state: "error",
            rows: [],
            error: "Choose a Computer and allow Prints to list its files.",
            recovery: { kind: "configure", param: "computer" },
          }
        : {
            ...identity,
            state: "error",
            rows: [],
            error:
              refused.data.error === "library_unavailable"
                ? "Choose a library folder in Prints to see recorded outputs."
                : "Recorded outputs couldn't be read. Open Prints to check the library and access.",
            recovery: { kind: "open" },
          };
    const page = outputPageSchema.parse(output);
    if (page.items.length === 0)
      return {
        ...identity,
        state: "empty",
        rows: [],
        emptyText: "Nothing made yet. Make your first image in Prints.",
        action: { kind: "open" },
      };
    const rows = page.items.map(({ print, path, typed }) => {
      const duration = print.durationSeconds;
      const length =
        print.kind === "image" || duration === null
          ? ""
          : ` · ${playLength(duration)}`;
      const picture = { format: `fungi:${print.kind}` as const };
      const timed =
        duration === null ? picture : { ...picture, durationSeconds: duration };
      // Only an image has a small picture; a widget never downloads a video.
      const media = print.kind === "image" ? { ...timed, path } : timed;
      return {
        id: print.printId,
        title: promptTitle(typed.prompt, print.kind),
        detail: `${relativeTime(print.createdAt)} · ${kindNames[print.kind]}${length}`,
        media,
        open: { params: [{ key: "print", value: print.printId }] },
      };
    });
    return page.next === null
      ? { ...identity, state: "full", rows }
      : { ...identity, state: "full", rows, next: JSON.stringify(page.next) };
  },
});
