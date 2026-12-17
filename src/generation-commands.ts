import type { AppCommand, AppRoot, Disposer } from "@fungi.computer/agar";
import * as Schema from "effect/Schema";
import {
  draftPatchSchema,
  inspectCommand,
  setDraftCommand,
  submitCommand,
} from "./generation-definitions.js";
import type { GenerationDraft, MediaModel } from "./generation-model.js";

export type GenerationCommandBinding = Readonly<{
  readDraft: () => GenerationDraft;
  readModels: () => readonly MediaModel[];
  setDraft: (patch: Schema.Schema.Type<typeof draftPatchSchema>) => void;
  submit: () => Promise<boolean>;
}>;

/** One App mount contributes its live image form to Whistle's Agent projection. */
export function registerGenerationCommands(
  app: Pick<AppRoot, "commands">,
  binding: GenerationCommandBinding,
): Disposer {
  let disposed = false;
  const releases = new Set<Disposer>();
  const register = (
    definition: AppCommand,
    handler: Parameters<AppRoot["commands"]["register"]>[1],
  ) => {
    void app.commands.register(definition, handler).then(
      (release) => {
        if (disposed) release();
        else releases.add(release);
      },
      () => undefined,
    );
  };

  register(inspectCommand, () => {
    if (disposed) return undefined;
    const draft = binding.readDraft();
    return {
      draft: {
        destination: draft.destination ?? null,
        height: draft.height,
        model: draft.model,
        prompt: draft.prompt,
        generateAudio: draft.generateAudio ?? null,
        references: draft.references.map((reference) => {
          const selected = {
            path: reference.path,
            role: reference.role ?? null,
          };
          if (reference.computerId === undefined) return selected;
          return { ...selected, computerId: reference.computerId };
        }),
        steps: draft.steps ?? null,
        style: draft.style ?? null,
        width: draft.width,
      },
      models: binding.readModels().map((model) => ({
        id: model.id,
        label: model.label,
        defaultHeight: model.input.defaultHeight,
        defaultWidth: model.input.defaultWidth,
        maxReferences: model.input.maxReferences,
      })),
    };
  });
  register(setDraftCommand, ({ arguments: input }) => {
    if (disposed) return undefined;
    const patch = Schema.decodeUnknownSync(draftPatchSchema, {
      onExcessProperty: "error",
    })(input);
    binding.setDraft(patch);
    return undefined;
  });
  register(submitCommand, async () => {
    if (disposed) return undefined;
    return { accepted: await binding.submit() };
  });

  return () => {
    if (disposed) return;
    disposed = true;
    for (const release of releases) release();
    releases.clear();
  };
}
