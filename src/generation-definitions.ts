import type { AppCommand } from "@fungi.computer/agar";
import * as Schema from "effect/Schema";
import { z } from "zod";

/** The image-form commands Prints registers; its Release declares exactly these. */
export const draftPatchSchema = Schema.Struct({
  destination: Schema.optionalKey(Schema.NullOr(Schema.String)),
  height: Schema.optionalKey(Schema.Int),
  model: Schema.optionalKey(Schema.String),
  prompt: Schema.optionalKey(Schema.String),
  references: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        computerId: Schema.optionalKey(Schema.String),
        path: Schema.String,
        role: Schema.optionalKey(
          Schema.Literals(["first-frame", "last-frame", "reference"]),
        ),
      }),
    ),
  ),
  generateAudio: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  steps: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  style: Schema.optionalKey(Schema.NullOr(Schema.String)),
  width: Schema.optionalKey(Schema.Int),
});
const draftPatchInputSchema = z.record(z.string(), z.json()).parse(
  structuredClone(
    Schema.toJsonSchemaDocument(draftPatchSchema, {
      onExcessProperty: "error",
    }).schema,
  ),
);
type CommandInputSchema = NonNullable<
  NonNullable<AppCommand["action"]>["inputSchema"]
>;

const command = (
  id: string,
  title: string,
  description: string,
  inputSchema?: CommandInputSchema,
): AppCommand => {
  const action =
    inputSchema === undefined
      ? { presentation: { type: "action" as const } }
      : { inputSchema, presentation: { type: "action" as const } };
  return {
    id,
    title,
    category: "Image generation",
    description,
    projections: { agent: {} },
    action,
  };
};

export const inspectCommand = command(
  "inspect-generation-draft",
  "Inspect image draft",
  "Read the current Prints image form and available models",
);
export const setDraftCommand = command(
  "set-generation-draft",
  "Edit image draft",
  "Set selected Prints image form fields; this does not generate an image",
  draftPatchInputSchema,
);
export const submitCommand = command(
  "submit-generation-draft",
  "Generate image",
  "Submit the current Prints image form using the same action as the Send button",
);
