import type { AudioTrack } from "@fungi.computer/caps/lib/audio-player";

/** A queued audio print: the player's track, and where its file is. */
export type PrintTrack = AudioTrack &
  Readonly<{ path: string; computerId: string }>;

/** A track's queue identity: a file on one Computer. */
export const trackId = (computerId: string, path: string): string =>
  `${computerId}:${path}`;

/** The day a track was made, as the list shows it. */
export function trackDay(time: number, now: number = Date.now()): string {
  const made = new Date(time);
  const today = new Date(now);
  const day = (date: Date) =>
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const ago = Math.round((day(today) - day(made)) / 86_400_000);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return made.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: made.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}
