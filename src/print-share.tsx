import { useEffect, useState } from "react";
import type { AppRoot } from "@fungi.computer/agar";
import {
  mediaShare,
  type MediaShareHandle,
  type MediaShareStatus,
} from "@fungi.computer/agar/media";
import { AppError } from "@fungi.computer/agar/errors";
import { capabilityQuery, queryKeys } from "@fungi.computer/agar/query";
import { DataRow } from "@fungi.computer/caps/components/data-list";
import { KeycapButton } from "@fungi.computer/caps/components/keycap";
import { Switch } from "@fungi.computer/caps/components/switch";
import { Sigil } from "@fungi.computer/sigils";
import { notifyPrintsError } from "./prints-error-toast.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Globe, Link } from "lucide-react";

const shareKey = (app: AppRoot | null, printId: string) =>
  queryKeys.of(app, "prints", "share", printId);

type Change =
  | Readonly<{ kind: "share"; showPrompt: boolean }>
  /** A live page keeps what it showed: a new choice is a new link. */
  | Readonly<{ kind: "reshare"; showPrompt: boolean }>
  | Readonly<{ kind: "stop" }>;

async function change(
  handle: MediaShareHandle,
  { printId, path }: Readonly<{ printId: string; path: string }>,
  next: Change,
): Promise<MediaShareStatus> {
  if (next.kind === "stop") return handle.stop(printId);
  if (next.kind === "reshare") await handle.stop(printId);
  return handle.share({
    requestId: printId,
    path,
    showPrompt: next.showPrompt,
  });
}

const mediaNames = {
  image: "picture",
  video: "video",
  audio: "audio",
} as const;

/**
 * What a shared page makes public. The prompt it shows is the one the model
 * read: saved descriptions of its characters and its style's text are in it.
 * Reference files are never on the page.
 */
export function madePublic({
  kind,
  prompted,
  characters,
  style,
  sharer,
}: Readonly<{
  kind: keyof typeof mediaNames;
  prompted: boolean;
  characters: readonly string[];
  /** Undefined while it is not known: still loading, or its read failed. */
  style: string | null | undefined;
  sharer: string;
}>): string {
  const shown = [`The ${mediaNames[kind]}`, "its model and date"];
  if (prompted) {
    shown.push("its prompt");
    if (style === undefined) shown.push("the text of its style if it has one");
    else if (style !== null) shown.push(`the text of the ${style} style`);
    if (characters.length > 0)
      shown.push(
        `how ${characters.map((name) => `@${name}`).join(" and ")} ${characters.length === 1 ? "is" : "are"} described`,
      );
  }
  const all = `${shown.join(", ")}, and ${sharer}`;
  return kind === "video"
    ? `${all}. The file itself may hold the prompt, so a video always shows it`
    : all;
}

/**
 * The public link of one generated Print: off until its owner turns it on,
 * the prompt shown only when they choose, and off again at any time. Three
 * fact rows in the details panel, so it reads like the facts above it.
 */
export function PrintShareRows({
  app,
  printId,
  path,
  kind,
  characters,
  style,
}: {
  app: AppRoot;
  printId: string;
  kind: keyof typeof mediaNames;
  /** Saved characters and style written out in the prompt the model read. */
  characters: readonly string[];
  style: string | null | undefined;
  /** Where its file is now. */
  path: string;
}) {
  const client = useQueryClient();
  const key = shareKey(app, printId);
  const [showPrompt, setShowPrompt] = useState(true);
  const [copied, setCopied] = useState(false);
  const status = useQuery({
    ...capabilityQuery(app, mediaShare, key, (handle) =>
      handle.status(printId),
    ),
    enabled: app.capabilities.has(mediaShare),
  });
  const update = useMutation({
    mutationFn: (next: Change) =>
      change(app.capabilities.require(mediaShare), { printId, path }, next),
    onSuccess: (next) => {
      client.setQueryData(key, next);
      setCopied(false);
    },
    // A new choice that is refused has already ended the old link.
    onError: () => client.invalidateQueries({ queryKey: key }),
  });
  const shared = status.data?.shared === true ? status.data : null;
  // A video's file may hold its prompt, and nothing here can take it out.
  const alwaysPrompted = kind === "video";
  const prompted =
    alwaysPrompted || (shared === null ? showPrompt : shared.showPrompt);
  const busy = status.isPending || update.isPending;
  const failure = update.error ?? status.error;
  useEffect(() => {
    if (failure !== null)
      notifyPrintsError(
        // A refusal says why; anything else may work in a moment.
        failure instanceof AppError && failure.code === "INVALID_ARGUMENT"
          ? failure.message
          : "Sharing is unavailable right now. Try again.",
        "prints-share-error",
      );
  }, [failure]);
  return (
    <>
      <DataRow>
        <span className="prints-info-label">
          <Sigil name="connected" size={16} />
          Share
        </span>
        <span className="prints-info-value prints-share-value">
          <Switch
            aria-label="Public link"
            checked={shared !== null}
            disabled={busy || status.isError}
            onCheckedChange={(on) => {
              update.mutate(
                on ? { kind: "share", showPrompt: prompted } : { kind: "stop" },
              );
            }}
          />
          {shared === null ? (
            <span className="prints-share-note">Only your Team can see it</span>
          ) : (
            <KeycapButton
              density="compact"
              label={copied ? "Copied" : "Copy link"}
              icon={copied ? <Check /> : <Link />}
              onClick={() => {
                void navigator.clipboard.writeText(shared.url).then(
                  () => {
                    setCopied(true);
                  },
                  () => {
                    setCopied(false);
                  },
                );
              }}
            />
          )}
        </span>
      </DataRow>
      <DataRow>
        <span className="prints-info-label">
          <Sigil name="sendPrompts" size={16} />
          Shared page
        </span>
        <span className="prints-info-value prints-share-value">
          <Switch
            aria-label="Show prompt on shared page"
            checked={prompted}
            disabled={alwaysPrompted || busy || status.isError}
            onCheckedChange={(on) => {
              setShowPrompt(on);
              if (shared !== null)
                update.mutate({ kind: "reshare", showPrompt: on });
            }}
          />
          <span className="prints-share-note" aria-hidden={!alwaysPrompted}>
            {alwaysPrompted ? "Always on for a video" : "Show prompt"}
          </span>
        </span>
      </DataRow>
      <DataRow>
        <span className="prints-info-label">
          <Globe size={16} aria-hidden="true" />
          Made public
        </span>
        <span className="prints-info-value">
          {madePublic({
            kind,
            prompted,
            characters,
            style,
            sharer: shared === null ? "your name" : "the sharer’s name",
          })}
        </span>
      </DataRow>
    </>
  );
}
