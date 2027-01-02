import type {
  CapabilityDirectory,
  MediaGenerationInput,
} from "@fungi.computer/agar";
import * as z from "zod";
import { voiceRefSchema } from "@fungi.computer/darkroom/browser";
import { callMemberMethod, memberMethods } from "./member-methods.js";
import { composePrompt } from "./prompt-styles.js";
import { modelName } from "./model-name.js";
import {
  expandReferenceMentions,
  type MediaReference,
  referenceLabel,
  referenceWording,
} from "./reference-mentions.js";

export const MAX_CHARACTERS = 50;
export const CHARACTER_NAME_LIMIT = 32;
export const CHARACTER_DESCRIPTION_LIMIT = 500;
export const MAX_CHARACTER_REFERENCES = 8;
const MAX_SUGGESTIONS = 8;

/**
 * A name the prompt can mention as `@name`: letters, digits, `_` and `-`.
 * `image1`, `image2`, ... name attached references, so characters cannot.
 */
export const characterName = z
  .string()
  .min(1)
  .max(CHARACTER_NAME_LIMIT)
  // Keep lexical validity here: the JSON Schema round-trip loses regex flags.
  .refine(
    (value) => /^(?![iI][mM][aA][gG][eE]\d+$)[\p{L}\p{N}_-]+$/u.test(value),
    "Use letters, numbers, _ or -; image1, image2 and so on are reserved",
  )
  .describe(
    "1–32 letters, numbers, _ or -; image1, image2 and so on are reserved",
  );
const characterDescription = z.string().max(CHARACTER_DESCRIPTION_LIMIT);
const referencePath = z.string().min(1).max(4096);
const characterReferences = z
  .array(z.strictObject({ path: referencePath }))
  .max(MAX_CHARACTER_REFERENCES);

// Cairn owns validity; expose the wire string, not its branded decoding transform.
export const voiceReference = z
  .string()
  .refine((value) => voiceRefSchema.safeParse(value).success);
export const characterVoiceSchema = z.strictObject({
  voice: voiceReference,
  voiceLabel: z.string().min(1).max(32),
});
export const characterFields = {
  id: z.number().int(),
  name: characterName,
  description: characterDescription,
  references: characterReferences,
};
/** The page, store and Agent methods use this same character grammar. */
export const characterSchema = z.union([
  z.strictObject(characterFields),
  z.strictObject({ ...characterFields, ...characterVoiceSchema.shape }),
]);
export type PromptCharacter = z.output<typeof characterSchema>;
export const promptCharactersSchema = z.strictObject({
  characters: z.array(characterSchema).max(MAX_CHARACTERS),
});

/**
 * The answer `listCharacters` has given since before 2 January: no id, and
 * voice with its label when one is assigned. Saved Workflow steps pin this
 * method's shape, so it is kept exactly as it was; ids and the character
 * grammar above travel in `listSavedCharacters`.
 */
export const keptPromptCharactersSchema = z.strictObject({
  characters: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(CHARACTER_NAME_LIMIT),
        description: z.string().max(CHARACTER_DESCRIPTION_LIMIT),
        references: z
          .array(
            z.strictObject({
              path: z.string().min(2).max(4096).regex(/^\/.*/),
            }),
          )
          .max(MAX_CHARACTER_REFERENCES),
        voice: z.string().min(1).max(64).optional(),
        voiceLabel: z.string().min(1).max(32).optional(),
      }),
    )
    .max(MAX_CHARACTERS),
});

/** The same characters without their ids, for the kept answer. */
export function keptCharacters(
  characters: readonly PromptCharacter[],
): z.output<typeof keptPromptCharactersSchema>["characters"] {
  return characters.map((character) => {
    const kept: z.output<
      typeof keptPromptCharactersSchema
    >["characters"][number] = {
      name: character.name,
      description: character.description,
      references: character.references,
    };
    if ("voice" in character) {
      kept.voice = character.voice;
      kept.voiceLabel = character.voiceLabel;
    }
    return kept;
  });
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const mention = /(?<![\p{L}\p{N}_@-])@([\p{L}\p{N}_-]+)/gu;

/** Name each `@mention` the prompt contains, in order of first appearance. */
export function mentionedNames(prompt: string): string[] {
  const names: string[] = [];
  for (const match of prompt.matchAll(mention)) {
    const name = match.at(1);
    if (name !== undefined && !names.some((seen) => sameName(seen, name)))
      names.push(name);
  }
  return names;
}

/**
 * Weave characters into a prompt. The first `@name` of a saved character
 * becomes `name (description)`; later ones stay the plain name. Unsaved
 * `@words` are left as typed. `characters` lists the saved characters used,
 * in order of first appearance.
 */
export function expandCharacters(
  prompt: string,
  saved: readonly PromptCharacter[],
) {
  const used: PromptCharacter[] = [];
  const expanded = prompt.replace(mention, (typed, name: string) => {
    const character = saved.find((entry) => sameName(entry.name, name));
    if (character === undefined) return typed;
    const first = !used.includes(character);
    if (first) used.push(character);
    return first && character.description.trim() !== ""
      ? `${character.name} (${character.description.trim()})`
      : character.name;
  });
  return { prompt: expanded, characters: used };
}

/**
 * How many characters a picked style and the expanded `@characters` add to
 * the typed prompt, so the counter shows the length the model receives.
 */
export function addedPromptLength(
  typed: string,
  styleText: string | undefined,
  saved: readonly PromptCharacter[],
): number {
  const prompt = typed.trim();
  return (
    composePrompt(styleText, expandCharacters(prompt, saved).prompt).length -
    prompt.length
  );
}

/** Put `@name` in front of the prompt for each name it does not yet mention. */
export function mentionNames(prompt: string, names: readonly string[]): string {
  const present = mentionedNames(prompt);
  const missing = names.filter(
    (name) => !present.some((seen) => sameName(seen, name)),
  );
  return missing.length === 0
    ? prompt
    : `${missing.map((name) => `@${name}`).join(" ")} ${prompt}`;
}

/**
 * The references plus each character's, in order, without repeating a file.
 * A character's references live on the selected Computer, so a bare path and
 * an explicit reference naming that Computer are the same file; a reference
 * on any other Computer stays distinct.
 */
function withCharacterReferences(
  references: readonly MediaReference[],
  characters: readonly PromptCharacter[],
  computerId: string | null,
): readonly MediaReference[] {
  const sameFile = (entry: MediaReference, path: string) =>
    entry.path === path &&
    (entry.computerId === undefined || entry.computerId === computerId);
  const merged: MediaReference[] = [...references];
  for (const character of characters)
    for (const reference of character.references)
      if (!merged.some((entry) => sameFile(entry, reference.path)))
        merged.push({ path: reference.path });
  return merged;
}

export type CharacterPlan =
  | Readonly<{
      kind: "ready";
      prompt: string;
      references: NonNullable<MediaGenerationInput["settings"]["references"]>;
      characters: readonly PromptCharacter[];
    }>
  | Readonly<{ kind: "refused"; message: string }>;

/** A prompt sent as typed: audio takes no characters, references or `@image` mentions. */
export function plainPlan(prompt: string): CharacterPlan {
  return { kind: "ready", prompt, references: [], characters: [] };
}

/** A selected character's identity and human label always travel together. */
export type VoicedCharacter = Extract<PromptCharacter, { voice: string }>;
export type SpeechPlan =
  | Readonly<{
      kind: "ready";
      prompt: string;
      references: readonly never[];
      characters: readonly PromptCharacter[];
      voice: VoicedCharacter | null;
    }>
  | Readonly<{ kind: "refused"; message: string }>;

/** Speech removes character mentions, never adds descriptions or image references. */
export function planSpeech(
  input: Readonly<{
    prompt: string;
    names?: readonly string[] | undefined;
    saved: readonly PromptCharacter[];
  }>,
): SpeechPlan {
  const used: PromptCharacter[] = [];
  const include = (name: string) => {
    const character = input.saved.find((entry) => sameName(entry.name, name));
    if (character !== undefined && !used.includes(character))
      used.push(character);
    return character;
  };
  for (const name of input.names ?? [])
    if (include(name) === undefined)
      return {
        kind: "refused",
        message: `No saved Prints character named ${name}.`,
      };
  const prompt = input.prompt
    .replace(mention, (typed, name: string) =>
      include(name) === undefined ? typed : "",
    )
    .trim();
  const voices = used.filter(
    (character): character is VoicedCharacter => "voice" in character,
  );
  if (voices.length > 1)
    return {
      kind: "refused",
      message: "Use speakDialogue for more than one voiced character.",
    };
  if (prompt === "")
    return {
      kind: "refused",
      message: "Write the words this character should say.",
    };
  return {
    kind: "ready",
    prompt,
    references: [],
    characters: used,
    voice: voices.at(0) ?? null,
  };
}

/**
 * Expand a prompt's characters and count their references against the model.
 * `names` are characters picked outside the prompt text (the agent tool).
 * `computerId` is the selected Computer, whose explicit references dedupe
 * against character paths; null when none is selected.
 */
export function planCharacters(
  input: Readonly<{
    prompt: string;
    names?: readonly string[] | undefined;
    saved: readonly PromptCharacter[];
    references: NonNullable<MediaGenerationInput["settings"]["references"]>;
    computerId: string | null;
    model: Readonly<{ label: string; maxReferences: number }> | undefined;
    /**
     * Label number of each of `references`, as the prompt names them. Absent,
     * `@imageN` is the Nth reference (the agent tool, which never removes one).
     */
    labels?: readonly number[] | undefined;
    /** What the model should read for each of the merged references; absent, "image N" in order. */
    wording?:
      ((merged: readonly MediaReference[]) => readonly string[]) | undefined;
  }>,
): CharacterPlan {
  const typed = mentionNames(input.prompt, input.names ?? []);
  const expansion = expandCharacters(typed, input.saved);
  const references = withCharacterReferences(
    input.references,
    expansion.characters,
    input.computerId,
  );
  const wording = (
    input.wording ?? ((merged) => referenceWording(merged, undefined))
  )(references);
  const imaged = expandReferenceMentions(
    typed,
    input.labels ?? input.references.map((_reference, at) => at + 1),
    wording.slice(0, input.references.length),
  );
  if (imaged.kind === "missing")
    return {
      kind: "refused",
      message: `${imaged.labels.map((label) => `@${label}`).join(", ")} ${imaged.labels.length === 1 ? "names a reference that is" : "name references that are"} not attached. Remove ${imaged.labels.length === 1 ? "it" : "them"} from the prompt or attach the image again.`,
    };
  const added = references.length - input.references.length;
  if (
    input.model !== undefined &&
    added > 0 &&
    references.length > input.model.maxReferences
  ) {
    const who = expansion.characters.map((entry) => entry.name).join(", ");
    return {
      kind: "refused",
      message:
        input.model.maxReferences === 0
          ? `${input.model.label} does not take reference images, so it cannot use ${who}.`
          : `${who} add ${String(added)} reference ${added === 1 ? "image" : "images"} to your ${String(input.references.length)}; ${modelName(input.model)} accepts at most ${String(input.model.maxReferences)}.`,
    };
  }
  return {
    kind: "ready",
    prompt: expandCharacters(imaged.prompt, input.saved).prompt,
    references,
    characters: expansion.characters,
  };
}

/** The `@word` being typed at the caret, and where it starts. */
export function mentionAt(
  draft: string,
  caret: number,
): Readonly<{ start: number; query: string }> | null {
  const found = /(?<![\p{L}\p{N}_@-])@([\p{L}\p{N}_-]*)$/u.exec(
    draft.slice(0, caret),
  );
  return found === null
    ? null
    : { start: found.index, query: found.at(1) ?? "" };
}

/** An attached reference the prompt can mention as `@image1`. */
export type ReferenceOption = Readonly<{
  number: number;
  /** The file name, shown beside the label. */
  name: string;
  url?: string | undefined;
}>;

/** One row of the `@` menu: an attached reference or a saved character. */
export type MentionOption =
  | Readonly<{ kind: "reference"; reference: ReferenceOption }>
  | Readonly<{ kind: "character"; character: PromptCharacter }>;

/** The attached references, then the saved characters, that match what was typed. */
export function suggestMentions(
  saved: readonly PromptCharacter[],
  references: readonly ReferenceOption[],
  query: string,
): readonly MentionOption[] {
  const wanted = query.toLowerCase();
  const label = (entry: ReferenceOption) =>
    referenceLabel(entry.number).toLowerCase();
  return [
    ...[
      ...references.filter((entry) => label(entry).startsWith(wanted)),
      ...references.filter(
        (entry) =>
          !label(entry).startsWith(wanted) && label(entry).includes(wanted),
      ),
    ].map((reference): MentionOption => ({ kind: "reference", reference })),
    ...suggestCharacters(saved, query).map((character): MentionOption => ({
      kind: "character",
      character,
    })),
  ];
}

/** Saved characters whose name starts with, then contains, what was typed. */
export function suggestCharacters(
  saved: readonly PromptCharacter[],
  query: string,
): readonly PromptCharacter[] {
  const wanted = query.toLowerCase();
  const names = (entry: PromptCharacter) => entry.name.toLowerCase();
  return [
    ...saved.filter((entry) => names(entry).startsWith(wanted)),
    ...saved.filter(
      (entry) =>
        !names(entry).startsWith(wanted) && names(entry).includes(wanted),
    ),
  ].slice(0, MAX_SUGGESTIONS);
}

export const decodeCharacters = (value: unknown) =>
  promptCharactersSchema.parse(value);

export async function listCharacters(
  capabilities: CapabilityDirectory,
  id: string,
) {
  return decodeCharacters(
    await callMemberMethod(
      capabilities,
      memberMethods.listCharacters,
      JSON.stringify({
        computerId: id,
      }),
    ),
  );
}
