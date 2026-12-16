import type { CapabilityDirectory } from "@fungi.computer/agar";
import { callMemberMethod, memberMethods } from "./member-methods.js";
import { decodeCharacters, characterVoiceSchema } from "./prompt-characters.js";
import * as Schema from "effect/Schema";
import { characterFields, voiceReference } from "./prompt-characters.js";
const computerId = Schema.NonEmptyString;

/** Keep a public catalog preset through the already admitted Team Media binding. */
export const keepCharacterVoiceInputSchema = Schema.Struct({
  computerId,
  presetId: Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(64))),
});

/** Characters belong to this Prints installation; a Computer id only admits the call. */
export const saveCharacterInputSchema = Schema.Struct({
  computerId,
  /** Omitted to create; present to rename or rewrite that character. */
  id: Schema.optional(Schema.Int),
  name: characterFields.name,
  description: characterFields.description,
  references: characterFields.references,
  voice: Schema.optional(voiceReference),
});
export const deleteCharacterInputSchema = Schema.Struct({
  computerId,
  id: Schema.Int,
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
  return Schema.decodeUnknownSync(characterVoiceSchema)(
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
