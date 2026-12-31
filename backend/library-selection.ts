import { AppMethodRefusal } from "@fungi.computer/agar/backend-definition";
import { mediaLibraryPathSchema } from "@fungi.computer/agar/media-library";
import * as Schema from "effect/Schema";
import {
  libraryUnavailableSchema,
  noComputerSelectedMessage,
} from "./method-contracts.js";
import type { PrintsMethodContext } from "./methods.js";

/** The library folder chosen on one Computer, or null when none is chosen. */
export function selectedLibrary(
  context: PrintsMethodContext,
  computerId: string,
): string | null {
  return libraryOnComputer(context.ctx.storage.sql, computerId);
}

/** The same selected library scope for server provenance and App methods. */
export function libraryOnComputer(
  sql: SqlStorage,
  computerId: string,
): string | null {
  const folder = sql
    .exec<{ path: string }>(
      "SELECT path FROM media_library_folders WHERE computer_id=?",
      computerId,
    )
    .toArray()[0];
  if (!folder) return null;
  const decoded = Schema.decodeUnknownOption(mediaLibraryPathSchema)(
    folder.path,
  );
  return decoded._tag === "Some" ? decoded.value : null;
}

export const missingLibrary = () =>
  libraryUnavailableSchema.parse({
    error: "library_unavailable",
    message: "Choose a Prints library folder on the selected Computer.",
  });

/** The admitted Computer and its library folder, or the refusal to return. */
export function libraryOf(
  context: PrintsMethodContext,
  caller: Readonly<{ computerId: string | null }>,
) {
  if (caller.computerId === null)
    throw new AppMethodRefusal("invalid", noComputerSelectedMessage);
  const selected = selectedLibrary(context, caller.computerId);
  if (selected === null) return missingLibrary();
  return { computerId: caller.computerId, selected };
}
