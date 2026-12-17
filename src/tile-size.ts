import type { CapabilityDirectory } from "@fungi.computer/agar";
import * as Schema from "effect/Schema";
import { computerInputSchema } from "./media-settings.js";
import { callMemberMethod, memberMethods } from "./member-methods.js";

/** How large the gallery's thumbnails are: Small, Medium or Large. */
const tileSizeSchema = Schema.Literals(["s", "m", "l"]);
export type TileSize = typeof tileSizeSchema.Type;
/** Save the person's thumbnail size. */
export const saveTileSizeInputSchema = Schema.Struct({
  ...computerInputSchema.fields,
  tileSize: tileSizeSchema,
});
export const tileSizeReplySchema = Schema.Struct({ tileSize: tileSizeSchema });
const decodeTileSize = Schema.decodeUnknownSync(tileSizeReplySchema);

/** The signed-in person's thumbnail size; Medium until they choose. */
export async function readTileSize(
  capabilities: CapabilityDirectory,
  id: string,
): Promise<TileSize> {
  return decodeTileSize(
    await callMemberMethod(
      capabilities,
      memberMethods.readTileSize,
      JSON.stringify({ computerId: id }),
    ),
  ).tileSize;
}
export async function saveTileSize(
  capabilities: CapabilityDirectory,
  id: string,
  tileSize: TileSize,
): Promise<TileSize> {
  return decodeTileSize(
    await callMemberMethod(
      capabilities,
      memberMethods.saveTileSize,
      JSON.stringify({ computerId: id, tileSize }),
    ),
  ).tileSize;
}
