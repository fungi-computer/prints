import { Option, Schema } from "effect";
import {
  AppStorageError,
  type AppStorage,
  type ResolvedAppStorage,
} from "@fungi.computer/agar/storage";

type Layer = NonNullable<ResolvedAppStorage["member"]>;
const decodeLayer = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ value: Schema.Json, revision: Schema.Finite }),
  ),
);

/**
 * A stand-in for the host's App storage: this person's layer only, with the
 * host's revision compare-and-set. The real store outlives a reload, so each
 * key is kept in the tab's session storage; a fresh browser starts empty.
 * Prints only reads and writes, so a watch is refused as unavailable.
 */
export function createMemberStorageFixture(): AppStorage {
  const stored = (key: string) => `prints-workbench:storage:${key}`;
  const layerOf = (key: string): Layer | null => {
    const decoded = decodeLayer(sessionStorage.getItem(stored(key)));
    return Option.getOrNull(decoded);
  };
  const admit = (key: string, basedOn: number | null) => {
    if ((layerOf(key)?.revision ?? null) !== basedOn)
      throw new AppStorageError("conflict");
  };
  const put = (key: string, layer: Layer | null) => {
    if (layer === null) sessionStorage.removeItem(stored(key));
    else sessionStorage.setItem(stored(key), JSON.stringify(layer));
  };
  const read = (key: string): ResolvedAppStorage => {
    const member = layerOf(key);
    return {
      value: member?.value ?? null,
      source: member === null ? "none" : "member",
      team: null,
      member,
      canWriteTeam: false,
    };
  };
  const memberOnly = (scope: "member" | "team") => {
    if (scope !== "member") throw new AppStorageError("owner_required");
  };
  return {
    read: (key) => Promise.resolve().then(() => read(key)),
    write: ({ key, scope, basedOn, value }) =>
      Promise.resolve().then(() => {
        memberOnly(scope);
        admit(key, basedOn);
        const revision = (layerOf(key)?.revision ?? 0) + 1;
        put(key, { value, revision });
        return { revision };
      }),
    reset: ({ key, scope, basedOn }) =>
      Promise.resolve().then(() => {
        memberOnly(scope);
        admit(key, basedOn);
        const revision = (layerOf(key)?.revision ?? 0) + 1;
        put(key, null);
        return { revision };
      }),
    claim: ({ key, scope, value }) =>
      Promise.resolve().then(() => {
        memberOnly(scope);
        const held = layerOf(key);
        if (held !== null) return { ...held, claimed: false };
        put(key, { value, revision: 1 });
        return { value, revision: 1, claimed: true };
      }),
    watch: () => Promise.reject(new AppStorageError("unavailable")),
  };
}
