import { getMediaModel } from "@fungi.computer/darkroom";
import type { WhistleJsonValue } from "@fungi.computer/whistle";
import { Base64 } from "effect/encoding";
import { indexedOutputAtPath, printReferences } from "./print-records.js";
import { libraryOnComputer } from "./library-selection.js";
import { byteRead } from "./computer-read.js";

export type ReadPicture = (input: {
  path: string;
  byteOffset: number;
  byteLength: number;
}) => Promise<WhistleJsonValue>;

/** Verify size from a two-byte EOF read; hosts mark nonempty ranged replies truncated. */
async function sameRecordedSize(
  read: ReadPicture,
  path: string,
  bytes: number,
): Promise<boolean> {
  const byteOffset = bytes - 1;
  try {
    const reply = byteRead.safeParse(
      await read({ path, byteOffset, byteLength: 2 }),
    );
    if (
      !reply.success ||
      reply.data.path !== path ||
      reply.data.byteOffset !== byteOffset
    )
      return false;
    const decoded = Base64.decode(reply.data.content);
    return decoded._tag === "Success" && decoded.success.byteLength === 1;
  } catch {
    // Missing, unreadable or refused files cannot establish generated origin.
    return false;
  }
}

/** One server decision: all pictures and their entire readable ancestry must be Fungi-owned. */
export async function generatedReferenceDefault(
  sql: SqlStorage,
  computerId: string,
  references: readonly Readonly<{
    path: string;
    computerId?: string | undefined;
  }>[],
  read: ReadPicture,
): Promise<boolean> {
  if (
    references.length === 0 ||
    references.some(
      (reference) => (reference.computerId ?? computerId) !== computerId,
    )
  )
    return false;
  const library = libraryOnComputer(sql, computerId);
  if (library === null) return false;
  const libraryRoot = library;
  const visiting = new Set<string>();
  const verified = new Map<string, string>();
  let examined = 0;
  async function generated(
    reference: Readonly<{
      path: string;
      computerId?: string | undefined;
      printId?: string | null;
    }>,
  ): Promise<boolean> {
    if ((reference.computerId ?? computerId) !== computerId) return false;
    const verifiedId = verified.get(reference.path);
    if (verifiedId !== undefined)
      return reference.printId == null || reference.printId === verifiedId;
    // Bound a corrupt/cyclic or unusually large ancestry without guessing.
    if (++examined > 64) return false;
    const output = indexedOutputAtPath(
      sql,
      computerId,
      reference.path,
      libraryRoot,
    );
    if (
      output?.print.source !== "recorded" ||
      output.print.kind !== "image" ||
      (reference.printId != null &&
        reference.printId !== output.print.printId) ||
      visiting.has(output.print.printId)
    )
      return false;
    const model = getMediaModel(output.print.model);
    if (model?.kind !== "image") return false;
    const sources = printReferences(sql, output.print.printId);
    if (model.transform !== null && sources.length === 0) return false;
    if (!(await sameRecordedSize(read, reference.path, output.print.bytes)))
      return false;
    visiting.add(output.print.printId);
    for (const source of sources) if (!(await generated(source))) return false;
    visiting.delete(output.print.printId);
    verified.set(reference.path, output.print.printId);
    return true;
  }
  for (const reference of references)
    if (!(await generated(reference))) return false;
  return true;
}
