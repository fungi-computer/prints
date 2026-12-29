/** Where the Episodes view is: the list, an episode's board, or a shot. */
export type EpisodePlace = Readonly<{
  episode?: Readonly<{ id: string; name: string }> | undefined;
  /** A shot with no id is a new one. */
  shot?: Readonly<{ id?: string | undefined; name: string }> | undefined;
}>;
