import type { AppRoot } from "@fungi.computer/agar";
import type { WhistleJsonValue } from "@fungi.computer/whistle";
import * as z from "zod";
import { callPrints } from "./library-methods.js";
import { mentionedNames } from "./prompt-characters.js";

/** The window's side of the Prints episode methods. */

const path = z.string().min(1).max(4096);
const status = z.enum([
  "making",
  "picked",
  "refused",
  "failed",
  "choose",
  "empty",
]);
const episodePage = z.object({
  episodes: z.array(
    z.object({
      episodeId: z.string(),
      name: z.string(),
      shotCount: z.number(),
      pickedCount: z.number(),
      totalSeconds: z.number(),
      thumbnails: z.array(path),
    }),
  ),
  next: z.object({ createdAt: z.number(), episodeId: z.string() }).nullable(),
});
const episode = z.object({
  episodeId: z.string(),
  name: z.string(),
  shots: z.array(
    z.object({
      shotId: z.string(),
      name: z.string(),
      seconds: z.number(),
      revision: z.number(),
      status,
      takeCount: z.number(),
      picked: z.object({ takeId: z.string(), path }).nullable(),
      reason: z.string().nullable(),
      poster: path.nullable(),
    }),
  ),
});
/** Passed back whole on save, so a setting this window has no field for stays. */
const settings = z.looseObject({
  model: z.string(),
  prompt: z.string(),
  durationSeconds: z.number(),
  resolution: z.string().optional(),
  aspectRatio: z.string().optional(),
  generateAudio: z.boolean().optional(),
});
const shot = z.object({
  shotId: z.string(),
  name: z.string(),
  revision: z.number(),
  style: z.string().optional(),
  characters: z.array(z.string()).optional(),
  settings,
  /** Newest first. */
  takes: z.array(
    z.object({ status: z.string(), message: z.string().nullable() }),
  ),
});

export type Episode = z.output<typeof episode>;
export type BoardShot = Episode["shots"][number];
export type Shot = z.output<typeof shot>;
export type ShotSettings = z.output<typeof settings>;

/** Where a window call goes: this App, about this Computer. */
export type EpisodeHost = Readonly<{ app: AppRoot; computerId: string }>;

function ask<T>(
  { app, computerId }: EpisodeHost,
  method: string,
  input: Record<string, WhistleJsonValue | undefined>,
  reply: z.ZodType<T>,
): Promise<T> {
  return callPrints(app, method, input, reply, computerId);
}

export const listEpisodes = (
  host: EpisodeHost,
  after: z.output<typeof episodePage>["next"],
) => ask(host, "listEpisodes", { after }, episodePage);

export const readEpisode = (host: EpisodeHost, episodeId: string) =>
  ask(host, "getEpisode", { episodeId }, episode);

export const readShot = (host: EpisodeHost, shotId: string) =>
  ask(host, "getShot", { shotId }, shot);

export const newEpisode = (host: EpisodeHost, name: string) =>
  ask(host, "saveEpisode", { name }, episode);

export const saveShot = (
  host: EpisodeHost,
  input: Readonly<{
    episodeId?: string | undefined;
    shotId: string;
    revision?: number | undefined;
    name: string;
    style?: string | undefined;
    characters: readonly string[];
    settings: ShotSettings;
  }>,
) =>
  ask(
    host,
    "saveShot",
    {
      ...input,
      characters: [...input.characters],
      // A setting left to the model is absent on the wire, not undefined.
      settings: z
        .record(z.string(), z.json())
        .parse(JSON.parse(JSON.stringify(input.settings))),
    },
    z.object({ shotId: z.string() }),
  );

export const orderShots = (
  host: EpisodeHost,
  episodeId: string,
  shotIds: readonly string[],
) =>
  ask(
    host,
    "orderShots",
    { episodeId, shotIds: [...shotIds] },
    z.object({ episodeId: z.string() }),
  );

export const deleteShot = (host: EpisodeHost, shotId: string) =>
  ask(host, "deleteShot", { shotId }, z.object({ shotId: z.string() }));

export const deleteEpisode = (host: EpisodeHost, episodeId: string) =>
  ask(
    host,
    "deleteEpisode",
    { episodeId },
    z.object({ episodeId: z.string() }),
  );

/** The cause a take saved, or what is known when it saved none. */
export function whyNoClip(
  status: "refused" | "failed",
  message: string | null,
): string {
  if (message !== null && message.trim() !== "") return message;
  return status === "refused"
    ? "The model's safety filter refused it."
    : "It failed, and no reason was saved.";
}

/** The saved characters a prompt names, spelled as they were saved. */
export function namedCharacters(
  prompt: string,
  saved: readonly Readonly<{ name: string }>[],
): string[] {
  const named = new Set(
    mentionedNames(prompt).map((name) => name.toLowerCase()),
  );
  return saved
    .map((character) => character.name)
    .filter((name) => named.has(name.toLowerCase()));
}

/** `ids` with the one moved to where `over` is now. */
export function movedTo(
  ids: readonly string[],
  moved: string,
  over: string | undefined,
): readonly string[] {
  if (over === undefined) return ids;
  const from = ids.indexOf(moved);
  const to = ids.indexOf(over);
  if (from < 0 || to < 0 || from === to) return ids;
  const rest = ids.filter((id) => id !== moved);
  return [...rest.slice(0, to), moved, ...rest.slice(to)];
}

/** Minutes and seconds, as the board and list say a length. */
export function clock(seconds: number): string {
  return `${String(Math.floor(seconds / 60))}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
}
