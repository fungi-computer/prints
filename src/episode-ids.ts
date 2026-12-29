import { defineIdFamily } from "@fungi.computer/cairn/id";

/**
 * Episode and shot ids. The window names a new shot itself, so saving it twice
 * adds it once, and the backend makes the rest from the same family.
 */
export const episodeIds = defineIdFamily({
  family: "prints-episode",
  version: 1,
  kinds: {
    episode: { prefix: "episode" },
    shot: { prefix: "shot" },
  },
});
