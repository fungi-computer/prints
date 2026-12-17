import * as z from "zod";
import type { WhistleJsonValue } from "@fungi.computer/whistle";
import { maximumListEntries } from "@fungi.computer/computer-contract/limits";

/** Cards one collection's stack shows. */
export const coverCount = 4;
/** Listings read per collection; a larger collection reports an open count. */
const listingBudget = 6;
const imageName = /\.(avif|gif|jpe?g|png|webp)$/i;
const mediaName = /\.(avif|gif|jpe?g|png|svg|webp|mp4|mp3)$/i;

const listing = z.object({
  path: z.string(),
  entries: z.array(
    z.object({
      name: z.string().min(1),
      type: z.string(),
      modifiedAt: z.number().optional(),
    }),
  ),
  nextOffset: z.number().int().nonnegative().nullable(),
});

/** One collection as the Collections page draws it. */
export type CollectionSummary = Readonly<{
  /** Prints counted: every image, video and sound beneath it that was read. */
  count: number;
  /** False when the read stopped at its budget, so more prints may follow. */
  exact: boolean;
  /** Absolute paths of the newest images, newest first, at most {@link coverCount}. */
  covers: readonly string[];
}>;

/**
 * Read one collection breadth first for its newest images and its count, in
 * a bounded number of Computer listings, so a stack costs one backend call
 * however many prints it holds. A listing the Computer refused ends the read
 * and says so by returning that refusal.
 */
export async function summarizeCollection(
  list: (request: {
    path: string;
    limit: number;
    offset: number;
  }) => Promise<WhistleJsonValue>,
  root: string,
): Promise<{ summary: CollectionSummary } | { refused: WhistleJsonValue }> {
  const queue: { path: string; offset: number }[] = [{ path: root, offset: 0 }];
  const images: { path: string; modifiedAt: number }[] = [];
  let count = 0;
  for (let read = 0; read < listingBudget; read += 1) {
    const next = queue.shift();
    if (next === undefined) break;
    const reply = await list({
      path: next.path,
      limit: maximumListEntries,
      offset: next.offset,
    });
    const page = listing.safeParse(reply);
    if (!page.success) return { refused: reply };
    const base = next.path.replace(/\/$/, "");
    for (const entry of page.data.entries) {
      if (entry.name.startsWith(".")) continue;
      const path = `${base}/${entry.name}`;
      if (entry.type === "directory") queue.push({ path, offset: 0 });
      else if (mediaName.test(entry.name)) {
        count += 1;
        if (imageName.test(entry.name))
          images.push({ path, modifiedAt: entry.modifiedAt ?? 0 });
      }
    }
    if (page.data.nextOffset !== null)
      queue.unshift({ path: next.path, offset: page.data.nextOffset });
  }
  images.sort(
    (a, b) =>
      b.modifiedAt - a.modifiedAt ||
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
  return {
    summary: {
      count,
      exact: queue.length === 0,
      covers: images.slice(0, coverCount).map((image) => image.path),
    },
  };
}
