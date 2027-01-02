import { appMethods } from "@fungi.computer/agar/backend";
import type { CapabilityDirectory } from "@fungi.computer/agar";
import type { WhistleJsonValue } from "@fungi.computer/whistle";
import { withReadDeadline } from "./read-deadline.js";

/**
 * The hidden methods a signed-in member's own Prints window, and the Hub Media
 * library, call. The host names the caller (member, Computer) separately from
 * the input; each method refuses any other actor kind.
 */
export const memberMethods = {
  readNotices: "member.readNotices",
  dismissNotices: "member.dismissNotices",
  listStyles: "member.listStyles",
  saveStyle: "member.saveStyle",
  deleteStyle: "member.deleteStyle",
  readPrintStyle: "member.readPrintStyle",
  listCharacters: "member.listCharacters",
  saveCharacter: "member.saveCharacter",
  keepCharacterVoice: "member.keepCharacterVoice",
  deleteCharacter: "member.deleteCharacter",
  readTileSize: "member.readTileSize",
  saveTileSize: "member.saveTileSize",
  readFolder: "member.readFolder",
  selectFolder: "member.selectFolder",
  rememberGeneration: "member.rememberGeneration",
  replaceGeneration: "member.replaceGeneration",
  startGeneration: "member.startGeneration",
  failGeneration: "member.failGeneration",
  forgetGeneration: "member.forgetGeneration",
  forgetTake: "member.forgetTake",
  completeGeneration: "member.completeGeneration",
  listGenerations: "member.listGenerations",
} as const;
export type MemberMethod = (typeof memberMethods)[keyof typeof memberMethods];

// Only these methods read. Saves and generation bookkeeping keep their own
// host lifetime; an unanswered read must not leave the window waiting forever.
const reads = new Set<MemberMethod>([
  memberMethods.readNotices,
  memberMethods.listStyles,
  memberMethods.readPrintStyle,
  memberMethods.listCharacters,
  memberMethods.readTileSize,
  memberMethods.readFolder,
  memberMethods.listGenerations,
]);

/** Call one member method with its JSON body through the admitted `appMethods` transport. */
export function callMemberMethod(
  capabilities: CapabilityDirectory,
  method: MemberMethod,
  body: string,
): Promise<WhistleJsonValue> {
  const call = () => capabilities.require(appMethods).call(method, body);
  return reads.has(method) ? withReadDeadline("Prints", call) : call();
}
