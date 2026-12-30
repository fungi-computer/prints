/** Time and number helpers. All of them answer from their arguments alone. */

export const clamp = (value: number, low = 0, high = 1) =>
  Math.min(high, Math.max(low, value));
export const lerp = (from: number, to: number, share: number) =>
  from + (to - from) * share;
/** The last of a list in time order that has started by `t`. */
export const startedBy = <T>(
  list: readonly T[],
  t: number,
  start: (entry: T) => number,
): T | undefined => list.filter((entry) => start(entry) <= t).at(-1);
/** How far `t` is from `start` to `end`, 0 before and 1 after. */
export const share = (t: number, start: number, end: number) =>
  end <= start ? (t < start ? 0 : 1) : clamp((t - start) / (end - start));

export const eases = {
  linear: (x: number) => x,
  /** Starts and stops softly. */
  soft: (x: number) => x * x * (3 - 2 * x),
  /** Starts slowly, ends at speed. */
  in: (x: number) => x * x,
  /** Starts at speed, ends softly. */
  out: (x: number) => 1 - (1 - x) * (1 - x),
} as const;

/** A repeatable list of random numbers from 0 to 1 (mulberry32). */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** Slow, smooth wandering between -1 and 1 for hand-held cameras and flicker. */
export function wander(t: number, seed = 1): number {
  return (
    (Math.sin(t * 1.7 + seed * 12.9) +
      Math.sin(t * 2.9 + seed * 4.1) * 0.6 +
      Math.sin(t * 5.3 + seed * 7.7) * 0.3) /
    1.9
  );
}

export const radians = (degrees: number) => (degrees * Math.PI) / 180;
export const degrees = (angle: number) => (angle * 180) / Math.PI;
/** The turn from one facing to another the short way round, in degrees. */
export const shortTurn = (from: number, to: number) =>
  ((((to - from) % 360) + 540) % 360) - 180;
/** The facing from one spot on the floor to another; 0 is +z, 90 is +x. */
export const facingTo = (
  from: Readonly<{ x: number; z: number }>,
  to: Readonly<{ x: number; z: number }>,
) => degrees(Math.atan2(to.x - from.x, to.z - from.z));
