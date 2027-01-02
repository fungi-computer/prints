import type { CapabilityDirectory } from "@fungi.computer/agar";
import { callMemberMethod, memberMethods } from "./member-methods.js";
import { decodeCharacters, characterVoiceSchema } from "./prompt-characters.js";
import * as z from "zod";
import { characterFields, voiceReference } from "./prompt-characters.js";
const computerId = z.string().min(1);

/** Keep a public catalog preset through the already admitted Team Media binding. */
export const keepCharacterVoiceInputSchema = z.strictObject({
  computerId,
  presetId: z.string().min(1).max(64),
});

/** Characters belong to this Prints installation; a Computer id only admits the call. */
export const saveCharacterInputSchema = z.strictObject({
  computerId,
  /** Omitted to create; present to rename or rewrite that character. */
  id: z.number().int().optional(),
  name: characterFields.name,
  description: characterFields.description,
  references: characterFields.references,
  voice: voiceReference.optional(),
});
/** Create requires the page fields; editing by id sends only requested changes. */
const agentCharacterFields = saveCharacterInputSchema
  .omit({ computerId: true })
  .extend({
    voice: voiceReference.nullable().optional(),
    voicePresetId: keepCharacterVoiceInputSchema.shape.presetId.optional(),
  });
export const agentSaveCharacterInputSchema = z
  .union([
    agentCharacterFields,
    agentCharacterFields
      .partial({ name: true, description: true, references: true })
      .required({ id: true }),
  ])
  .refine(
    (input) => input.voice === undefined || input.voicePresetId === undefined,
    "Choose either a saved voice reference or a preset, not both",
  );

export const deleteCharacterInputSchema = z.strictObject({
  computerId,
  id: z.number().int(),
});

export async function saveCharacter(
  capabilities: CapabilityDirectory,
  id: string,
  character: Readonly<{
    id?: number | undefined;
    name: string;
    description: string;
    references: readonly { path: string }[];
    voice?: string | undefined;
  }>,
) {
  return decodeCharacters(
    await callMemberMethod(
      capabilities,
      memberMethods.saveCharacter,
      JSON.stringify({
        computerId: id,
        id: character.id,
        name: character.name,
        description: character.description,
        references: character.references,
        voice: character.voice,
      }),
    ),
  );
}
/** Selection is free; speech previews use the ordinary metered generation path. */
export async function keepCharacterVoice(
  capabilities: CapabilityDirectory,
  computerId: string,
  presetId: string,
) {
  return characterVoiceSchema.parse(
    await callMemberMethod(
      capabilities,
      memberMethods.keepCharacterVoice,
      JSON.stringify({ computerId, presetId }),
    ),
  );
}
export async function deleteCharacter(
  capabilities: CapabilityDirectory,
  id: string,
  characterId: number,
) {
  return decodeCharacters(
    await callMemberMethod(
      capabilities,
      memberMethods.deleteCharacter,
      JSON.stringify({
        computerId: id,
        id: characterId,
      }),
    ),
  );
}
