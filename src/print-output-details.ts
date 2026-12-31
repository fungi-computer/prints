import type { AppRoot } from "@fungi.computer/agar";
import { useQuery, type QueryClient } from "@tanstack/react-query";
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

/** The server owns the same provenance decision for window and Agent requests. */
function referenceDefaultQuery(
  app: AppRoot | null,
  computerId: string | null,
  references: readonly MediaReference[],
) {
  const input = references.map(({ path, computerId }) =>
    computerId === undefined ? { path } : { path, computerId },
  );
  return {
    ...capabilityQuery(
      app,
      appMethods,
      queryKeys.of(
        app,
        "prints",
        "video-reference-default",
        computerId,
        JSON.stringify(input),
      ),
      async (methods, signal) => {
        const reply = await withReadDeadline("Video reference default", () =>
          methods.call(
            "getVideoReferenceDefault",
            JSON.stringify({ references: input }),
          ),
        );
        signal.throwIfAborted();
        return z.boolean().parse(reply);
      },
    ),
    enabled: Boolean(
      app &&
      computerId &&
      references.length > 0 &&
      app.context.get().computerId === computerId &&
      app.capabilities.has(appMethods),
    ),
    retry: false,
  };
}

/** Show the automatic default from the same provenance used on submission. */
export function useGeneratedReferenceDefault(
  app: AppRoot | null,
  computerId: string | null,
  references: readonly MediaReference[],
): boolean {
  return (
    useQuery(referenceDefaultQuery(app, computerId, references)).data ?? false
  );
}

/** Refresh provenance before dispatch; omission in old stored requests stays unchanged. */
export async function generatedReferenceDefault(
  client: QueryClient,
  app: AppRoot,
  computerId: string,
  references: readonly MediaReference[],
): Promise<boolean> {
  const query = referenceDefaultQuery(app, computerId, references);
  if (!query.enabled) return false;
  return client.query({ ...query, staleTime: 0 });
}
