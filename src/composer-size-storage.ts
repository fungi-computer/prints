import { Option, Schema } from "effect";
import type { AppRoot } from "@fungi.computer/agar";
import {
  appStorage,
  AppStorageError,
  type AppStorage,
} from "@fungi.computer/agar/storage";
import { reportCatchFailure } from "./log-event.js";
import {
  COMPOSER_MIN_MAX,
  DEFAULT_SIZE,
  type ComposerSize,
  type ComposerSizeStore,
} from "./media-composer-size.js";

/** The App storage key Prints declares for each person's composer size. */
export const composerSizeKey = "composer-size";
const saveAttempts = 4;

/** The part of Prints' App storage the composer size uses. */
export type SizeStorage = Pick<AppStorage, "read" | "write">;

const decodeStoredSize = Schema.decodeUnknownOption(
  Schema.Struct({ maxHeight: Schema.Finite, collapsed: Schema.Boolean }),
);

/** This person's saved size, or the defaults on first use or when it is malformed. */
export async function readComposerSize(
  storage: SizeStorage,
): Promise<ComposerSize> {
  const { member } = await storage.read(composerSizeKey);
  if (member === null) return DEFAULT_SIZE;
  const decoded = decodeStoredSize(member.value);
  if (Option.isNone(decoded)) {
    console.warn("Prints' saved composer size is unreadable", member.value);
    return DEFAULT_SIZE;
  }
  return {
    maxHeight: Math.max(decoded.value.maxHeight, COMPOSER_MIN_MAX),
    collapsed: decoded.value.collapsed,
  };
}

/** Save one size over whatever another window saved meanwhile. */
async function writeComposerSize(storage: SizeStorage, size: ComposerSize) {
  for (let attempt = 1; ; attempt += 1) {
    const { member } = await storage.read(composerSizeKey);
    try {
      await storage.write({
        key: composerSizeKey,
        scope: "member",
        basedOn: member?.revision ?? null,
        value: size,
      });
      return;
    } catch (cause) {
      const moved =
        cause instanceof AppStorageError && cause.code === "conflict";
      if (!moved || attempt === saveAttempts) throw cause;
    }
  }
}

/**
 * Saves sizes one write at a time. A drag sets many sizes; only the newest one
 * still waiting is written, so the saved size ends as the last one set.
 */
export function composerSizeSaver(
  storage: SizeStorage,
): (size: ComposerSize) => void {
  let waiting: ComposerSize | null = null;
  let writing = false;
  const drain = async () => {
    writing = true;
    for (let next = waiting; next !== null; next = waiting) {
      waiting = null;
      try {
        await writeComposerSize(storage, next);
      } catch (cause) {
        // The size stays for this visit; the next change tries again.
        reportCatchFailure("composer-size-write", cause);
      }
    }
    writing = false;
  };
  return (size) => {
    waiting = size;
    if (!writing) void drain();
  };
}

export function composerSizeStore(storage: SizeStorage): ComposerSizeStore {
  return {
    read: () => readComposerSize(storage),
    save: composerSizeSaver(storage),
  };
}

/** This host's store for the composer size; null on a host with no storage. */
export function openComposerSizeStore(app: AppRoot): ComposerSizeStore | null {
  return app.capabilities.has(appStorage)
    ? composerSizeStore(app.capabilities.require(appStorage))
    : null;
}
