import * as Schema from "effect/Schema";
import * as z from "zod";
import { voiceRefSchema, type Voice } from "@fungi.computer/darkroom";
import {
  CHARACTER_DESCRIPTION_LIMIT,
  CHARACTER_NAME_LIMIT,
  MAX_CHARACTERS,
  characterSchema,
  type PromptCharacter,
} from "../src/prompt-characters.js";

const decodePromptCharacter = Schema.decodeUnknownSync(characterSchema, {
  onExcessProperty: "error",
});

const characterRow = z.strictObject({
  id: z.number().int(),
  name: z.string().min(1).max(CHARACTER_NAME_LIMIT),
  description: z.string().max(CHARACTER_DESCRIPTION_LIMIT),
  voice_ref: voiceRefSchema.nullable(),
  voice_label: z.string().min(1).max(32).nullable(),
});
const referenceRow = z.strictObject({
  character_id: z.number().int(),
  path: z.string().min(1).max(4096),
});

/** Characters belong to the installation. A print keeps only the names used
 * when it was made, so deleting or renaming a character never touches a print. */
export function ensurePromptCharacterTables(sql: SqlStorage): void {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS prompt_characters (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, description TEXT NOT NULL) STRICT",
  );
  const columns = z
    .array(z.object({ name: z.string() }))
    .parse(sql.exec("PRAGMA table_info(prompt_characters)").toArray());
  if (!columns.some((column) => column.name === "voice_ref"))
    sql.exec("ALTER TABLE prompt_characters ADD COLUMN voice_ref TEXT");
  // This is a projection of an admitted keep reply, never a provider recipe.
  // It lets existing character reads and edits retain their grant-free contract.
  sql.exec(
    "CREATE TABLE IF NOT EXISTS prompt_character_voices (voice_ref TEXT PRIMARY KEY, label TEXT NOT NULL) STRICT",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS prompt_character_references (character_id INTEGER NOT NULL, position INTEGER NOT NULL, path TEXT NOT NULL, computer_id TEXT, PRIMARY KEY(character_id,position)) STRICT",
  );
  // The Computer whose moves a reference follows. Null on a reference saved
  // before it was recorded, which follows a move on any Computer.
  const referenceColumns = z
    .array(z.object({ name: z.string() }))
    .parse(
      sql.exec("PRAGMA table_info(prompt_character_references)").toArray(),
    );
  if (!referenceColumns.some((column) => column.name === "computer_id"))
    sql.exec(
      "ALTER TABLE prompt_character_references ADD COLUMN computer_id TEXT",
    );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS print_characters (print_id TEXT NOT NULL, position INTEGER NOT NULL, character_name TEXT NOT NULL, PRIMARY KEY(print_id,position)) STRICT",
  );
}

/** Saved characters by name, each with its reference images in order. */
export function listPromptCharacters(sql: SqlStorage): PromptCharacter[] {
  const references = sql
    .exec(
      "SELECT character_id,path FROM prompt_character_references ORDER BY character_id,position",
    )
    .toArray()
    .map((row) => referenceRow.parse(row));
  return sql
    .exec(
      `SELECT c.id,c.name,c.description,c.voice_ref,v.label AS voice_label
      FROM prompt_characters c LEFT JOIN prompt_character_voices v ON v.voice_ref=c.voice_ref ORDER BY c.name`,
    )
    .toArray()
    .map((row) => {
      const { voice_ref, voice_label, ...character } = characterRow.parse(row);
      const projected = {
        ...character,
        references: references
          .filter((reference) => reference.character_id === character.id)
          .map(({ path }) => ({ path })),
      };
      return decodePromptCharacter(
        voice_ref === null
          ? projected
          : { ...projected, voice: voice_ref, voiceLabel: voice_label },
      );
    });
}

export type SaveCharacterOutcome =
  | Readonly<{ kind: "saved" }>
  | Readonly<{ kind: "name-taken" }>
  | Readonly<{ kind: "not-found" }>
  | Readonly<{ kind: "voice-not-found" }>
  | Readonly<{ kind: "full" }>;

/** Create (no id) or rewrite/rename (id) one character; names are unique. */
export function savePromptCharacter(
  sql: SqlStorage,
  input: Readonly<{
    id?: number | undefined;
    name: string;
    description: string;
    references: readonly { path: string }[];
    voice?: string | undefined;
  }>,
  computerId: string,
): SaveCharacterOutcome {
  if (input.voice !== undefined) {
    const owned = sql
      .exec(
        "SELECT voice_ref FROM prompt_character_voices WHERE voice_ref=?",
        input.voice,
      )
      .toArray();
    if (owned.length === 0) return { kind: "voice-not-found" };
  }
  const sameName = sql
    .exec<{ id: number }>(
      "SELECT id FROM prompt_characters WHERE name=?",
      input.name,
    )
    .toArray()[0];
  if (sameName !== undefined && sameName.id !== input.id)
    return { kind: "name-taken" };
  let characterId = input.id;
  // An edit made on another Computer leaves an unchanged picture where it is.
  const homes = new Map(
    sql
      .exec<{ path: string; computer_id: string | null }>(
        "SELECT path,computer_id FROM prompt_character_references WHERE character_id=?",
        characterId ?? null,
      )
      .toArray()
      .map((row) => [row.path, row.computer_id]),
  );
  if (characterId === undefined) {
    const count = sql
      .exec<{ total: number }>(
        "SELECT COUNT(*) AS total FROM prompt_characters",
      )
      .one().total;
    if (count >= MAX_CHARACTERS) return { kind: "full" };
    sql.exec(
      "INSERT INTO prompt_characters(name,description,voice_ref) VALUES (?,?,?)",
      input.name,
      input.description,
      input.voice ?? null,
    );
    characterId = sql
      .exec<{ id: number }>(
        "SELECT id FROM prompt_characters WHERE name=?",
        input.name,
      )
      .one().id;
  } else {
    const existing = sql
      .exec("SELECT id FROM prompt_characters WHERE id=?", characterId)
      .toArray();
    if (existing.length === 0) return { kind: "not-found" };
    sql.exec(
      "UPDATE prompt_characters SET name=?, description=?, voice_ref=? WHERE id=?",
      input.name,
      input.description,
      input.voice ?? null,
      characterId,
    );
    sql.exec(
      "DELETE FROM prompt_character_references WHERE character_id=?",
      characterId,
    );
  }
  input.references.forEach((reference, position) => {
    sql.exec(
      "INSERT INTO prompt_character_references(character_id,position,path,computer_id) VALUES (?,?,?,?)",
      characterId,
      position,
      reference.path,
      homes.has(reference.path) ? homes.get(reference.path) : computerId,
    );
  });
  return { kind: "saved" };
}

/** Remember only the identity and label returned by this installation's admitted Media keep. */
export function rememberPromptCharacterVoice(
  sql: SqlStorage,
  voice: Voice,
): void {
  sql.exec(
    "INSERT INTO prompt_character_voices(voice_ref,label) VALUES (?,?) ON CONFLICT(voice_ref) DO UPDATE SET label=excluded.label",
    voice.voiceRef,
    voice.label,
  );
}

export function deletePromptCharacter(sql: SqlStorage, id: number): void {
  sql.exec("DELETE FROM prompt_character_references WHERE character_id=?", id);
  sql.exec("DELETE FROM prompt_characters WHERE id=?", id);
}

/** Remember which characters made a print, in order; the first record wins. */
export function recordPrintCharacters(
  sql: SqlStorage,
  printId: string,
  names: readonly string[],
): void {
  names.forEach((name, position) => {
    sql.exec(
      "INSERT OR IGNORE INTO print_characters(print_id,position,character_name) VALUES (?,?,?)",
      printId,
      position,
      name,
    );
  });
}

/** The character names recorded for one print, in prompt order. */
export function printCharacters(sql: SqlStorage, printId: string): string[] {
  return sql
    .exec<{ character_name: string }>(
      "SELECT character_name FROM print_characters WHERE print_id=? ORDER BY position",
      printId,
    )
    .toArray()
    .map((row) =>
      z.string().min(1).max(CHARACTER_NAME_LIMIT).parse(row.character_name),
    );
}
