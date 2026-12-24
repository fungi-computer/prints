import type { AppRoot } from "@fungi.computer/agar";
import { useQueries, useQuery, type QueryClient } from "@tanstack/react-query";
import type { MediaReference } from "./reference-mentions.js";
import { withReadDeadline } from "./read-deadline.js";
import { capabilityQuery, queryKeys } from "@fungi.computer/agar/query";
import { appMethods } from "@fungi.computer/agar/backend";
import * as z from "zod";
import type { PrintLineage } from "./print-iteration.js";
import type { GalleryImage } from "./media-gallery.js";

// Only the generation facts the drawer shows; getOutput's owner validates the rest.
const outputDetailsSchema = z.object({
  print: z.object({
    printId: z.string(),
    source: z.enum(["recorded", "file"]),
    kind: z.enum(["image", "video", "audio"]),
    model: z.string(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    steps: z.number().nullable(),
    durationSeconds: z.number().nullable().optional(),
    /** What the generation was charged, as metered when it completed. */
    costMilliunits: z.number(),
    createdAt: z.number(),
  }),
  typed: z.object({ prompt: z.string(), references: z.number() }),
  references: z.array(
    z.object({ path: z.string(), computerId: z.string().optional() }),
  ),
  characters: z.array(z.string()),
  /** Stopped by a person, so the admitted price may not be what was charged. */
  stopped: z.boolean(),
});
export type OutputDetails = z.output<typeof outputDetailsSchema>;

export const lineageOf = (
  details: OutputDetails,
  style: string | null,
): PrintLineage => ({
  style,
  kind: details.print.kind,
  model: details.print.model,
  typed: details.typed,
  references: details.references,
  steps: details.print.steps,
  width: details.print.width,
  height: details.print.height,
});

/** The existing provenance read, scoped to this App's selected Computer. */
function outputDetailsQuery(
  app: AppRoot | null,
  reference: Readonly<{ computerId: string; path: string }> | null,
) {
  const computerId = reference?.computerId ?? null;
  const path = reference?.path ?? null;
  return {
    ...capabilityQuery(
      app,
      appMethods,
      queryKeys.of(app, "prints", "output-details", computerId, path),
      async (methods, signal) => {
        const reply = await withReadDeadline("Print details", () =>
          methods.call("getOutput", JSON.stringify({ path })),
        );
        signal.throwIfAborted();
        const details = outputDetailsSchema.safeParse(reply);
        return details.success ? details.data : null;
      },
    ),
    enabled: Boolean(
      app &&
      path &&
      computerId &&
      app.context.get().computerId === computerId &&
      app.capabilities.has(appMethods),
    ),
    retry: false,
  };
}

/** The recorded model and references of a Computer file, when it is a print. */
export function useOutputDetails(image: GalleryImage, app: AppRoot | null) {
  return useQuery(
    outputDetailsQuery(
      app,
      image.source.kind === "computer" ? image.source : null,
    ),
  );
}

/** A recorded generation, not an imported file or a guessed filename. */
const generatedImage = (details: OutputDetails | null | undefined) =>
  details?.print.source === "recorded" && details.print.kind === "image";

// The provider flag applies to every image in the run. Unknown or foreign
// references need the person's explicit choice; one generated image cannot
// silently mark another uploaded image as an AI character.
function referenceQueries(
  app: AppRoot | null,
  computerId: string | null,
  references: readonly MediaReference[],
) {
  if (
    !app ||
    !computerId ||
    app.context.get().computerId !== computerId ||
    references.length === 0 ||
    references.some(
      (reference) => (reference.computerId ?? computerId) !== computerId,
    )
  )
    return [];
  const paths = [...new Set(references.map((reference) => reference.path))];
  return paths.map((path) => outputDetailsQuery(app, { computerId, path }));
}

/** Show the automatic default from the same provenance used on submission. */
export function useGeneratedReferenceDefault(
  app: AppRoot | null,
  computerId: string | null,
  references: readonly MediaReference[],
): boolean {
  const queries = referenceQueries(app, computerId, references);
  const results = useQueries({ queries });
  return (
    queries.length > 0 && results.every((result) => generatedImage(result.data))
  );
}

/** Refresh provenance before dispatch; omission in old stored requests stays unchanged. */
export async function generatedReferenceDefault(
  client: QueryClient,
  app: AppRoot,
  computerId: string,
  references: readonly MediaReference[],
): Promise<boolean> {
  const queries = referenceQueries(app, computerId, references);
  if (queries.length === 0) return false;
  const details = await Promise.all(
    queries.map((query) => client.query({ ...query, staleTime: 0 })),
  );
  return details.every(generatedImage);
}
