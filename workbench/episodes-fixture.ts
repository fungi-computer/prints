import * as z from "zod";
import type { WhistleJsonValue } from "@fungi.computer/whistle";
import { episodeIds } from "../src/episode-ids.js";

/**
 * The episode methods, kept in sessionStorage so a reload reads what was saved.
 * The backend owns the rules; this holds only what the window's proofs need.
 */
export type EpisodeScenario = "seeded" | "empty" | "order-fails";

const settings = z.looseObject({
  model: z.string(),
  prompt: z.string(),
  durationSeconds: z.number(),
});
const shotSchema = z.object({
  shotId: z.string(),
  name: z.string(),
  revision: z.number(),
  style: z.string().optional(),
  characters: z.array(z.string()).optional(),
  settings,
  status: z.enum(["making", "picked", "refused", "failed", "choose", "empty"]),
  takeCount: z.number(),
});
const stored = z.array(
  z.object({
    episodeId: z.string(),
    name: z.string(),
    shots: z.array(shotSchema),
  }),
);
type Stored = z.output<typeof stored>;

const clip = "/media/mira-walks.mp4";
const refusal =
  "The model refused this generation, and you weren't charged. Change the prompt or reference image and send again.";
const key = "prints-workbench-episodes";

const seededShot = (
  name: string,
  status: Stored[number]["shots"][number]["status"],
  takeCount: number,
  durationSeconds = 5,
): Stored[number]["shots"][number] => ({
  shotId: episodeIds.shot.generate(),
  name,
  revision: 1,
  status,
  takeCount,
  settings: {
    model: "bytedance/seedance-2.0",
    prompt: `${name}, on a rooftop at night`,
    durationSeconds,
  },
});

const seed = (): Stored => [
  {
    episodeId: episodeIds.episode.generate(),
    name: "Rooftop, ep. 1",
    shots: [
      seededShot("Rooftop door", "picked", 2, 6),
      seededShot("Mira looks back", "picked", 3, 4),
      seededShot("Kato waits", "choose", 1, 6),
      seededShot("Face to face", "making", 1, 6),
      seededShot("The jump", "refused", 1, 4),
      seededShot("Over the city", "empty", 0, 6),
    ],
  },
];

const named = z.object({ episodeId: z.string() });

export function episodeMethods(scenario: EpisodeScenario) {
  const read = (): Stored => {
    const saved = sessionStorage.getItem(key);
    if (saved !== null) return stored.parse(JSON.parse(saved));
    const first = scenario === "empty" ? [] : seed();
    sessionStorage.setItem(key, JSON.stringify(first));
    return first;
  };
  const write = (episodes: Stored) => {
    sessionStorage.setItem(key, JSON.stringify(episodes));
  };
  const picked = (shot: Stored[number]["shots"][number]) =>
    shot.status === "picked" ? { takeId: shot.shotId, path: clip } : null;
  const board = (episode: Stored[number]) => ({
    episodeId: episode.episodeId,
    name: episode.name,
    shots: episode.shots.map((shot) => ({
      shotId: shot.shotId,
      name: shot.name,
      seconds: shot.settings.durationSeconds,
      revision: shot.revision,
      status: shot.status,
      takeCount: shot.takeCount,
      picked: picked(shot),
      reason: shot.status === "refused" ? refusal : null,
      poster:
        shot.status === "picked" || shot.status === "choose" ? clip : null,
    })),
  });
  const find = (episodes: Stored, episodeId: string) => {
    const episode = episodes.find((entry) => entry.episodeId === episodeId);
    if (!episode) throw new Error("No such episode");
    return episode;
  };
  // Each method parses its own input.
  const methods = {
    listEpisodes: () => ({
      episodes: read().map((episode) => ({
        episodeId: episode.episodeId,
        name: episode.name,
        shotCount: episode.shots.length,
        pickedCount: episode.shots.filter(picked).length,
        totalSeconds: episode.shots.reduce(
          (total, shot) => total + shot.settings.durationSeconds,
          0,
        ),
        thumbnails: episode.shots.some(picked) ? [clip] : [],
      })),
      next: null,
    }),
    getEpisode: (input: string) =>
      board(find(read(), named.parse(JSON.parse(input)).episodeId)),
    getShot: (input: string) => {
      const { shotId } = z
        .object({ shotId: z.string() })
        .parse(JSON.parse(input));
      const shot = read()
        .flatMap((episode) => episode.shots)
        .find((entry) => entry.shotId === shotId);
      return (
        shot && {
          ...shot,
          takes:
            shot.status === "refused"
              ? [{ status: "refused", message: refusal }]
              : [],
        }
      );
    },
    saveEpisode: (input: string) => {
      const { name } = z.object({ name: z.string() }).parse(JSON.parse(input));
      const episodes = read();
      if (episodes.some((episode) => episode.name === name))
        return {
          error: "conflict",
          message: `An episode named ${name} already exists.`,
        };
      const made = {
        episodeId: episodeIds.episode.generate(),
        name,
        shots: [],
      };
      write([made, ...episodes]);
      return board(made);
    },
    saveShot: (input: string) => {
      const saved = shotSchema
        .omit({ status: true, takeCount: true, revision: true })
        .extend({
          episodeId: z.string().optional(),
          revision: z.number().optional(),
        })
        .parse(JSON.parse(input));
      const episodes = read();
      const { episodeId, revision, ...content } = saved;
      if (revision === undefined)
        find(episodes, episodeId ?? "").shots.push({
          ...content,
          revision: 1,
          status: "empty",
          takeCount: 0,
        });
      else
        for (const episode of episodes)
          episode.shots = episode.shots.map((shot) =>
            shot.shotId === content.shotId
              ? { ...shot, ...content, revision: revision + 1 }
              : shot,
          );
      write(episodes);
      return { shotId: content.shotId };
    },
    orderShots: (input: string) => {
      if (scenario === "order-fails")
        return {
          error: "unavailable",
          message: "The Computer didn't answer",
        };
      const { episodeId, shotIds } = named
        .extend({ shotIds: z.array(z.string()) })
        .parse(JSON.parse(input));
      const episodes = read();
      const episode = find(episodes, episodeId);
      episode.shots = shotIds.flatMap(
        (id) => episode.shots.find((shot) => shot.shotId === id) ?? [],
      );
      write(episodes);
      return { episodeId };
    },
    deleteShot: (input: string) => {
      const { shotId } = z
        .object({ shotId: z.string() })
        .parse(JSON.parse(input));
      write(
        read().map((episode) => ({
          ...episode,
          shots: episode.shots.filter((shot) => shot.shotId !== shotId),
        })),
      );
      return { shotId };
    },
    deleteEpisode: (input: string) => {
      const { episodeId } = named.parse(JSON.parse(input));
      write(read().filter((episode) => episode.episodeId !== episodeId));
      return { episodeId };
    },
  };
  const methodName = z.enum([
    "listEpisodes",
    "getEpisode",
    "getShot",
    "saveEpisode",
    "saveShot",
    "orderShots",
    "deleteShot",
    "deleteEpisode",
  ]);
  return (
    method: string,
    input: string,
  ): Promise<WhistleJsonValue> | undefined => {
    if (!Object.hasOwn(methods, method)) return undefined;
    const run = methods[methodName.parse(method)];
    return Promise.resolve().then(() => z.json().parse(run(input)));
  };
}
