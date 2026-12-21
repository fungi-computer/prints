import { Skeleton } from "@fungi.computer/caps/components/skeleton";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AppRoot } from "@fungi.computer/agar";
import { mediaShare } from "@fungi.computer/agar/media";
import { DataList } from "@fungi.computer/caps/components/data-list";
import { KeycapButton } from "@fungi.computer/caps/components/keycap";
import {
  FolderInput,
  Heart,
  RotateCcw,
  Share2,
  Shuffle,
  Clapperboard,
  Trash2,
} from "lucide-react";
import type { GalleryImage } from "./media-gallery.js";
import { isAudioPath } from "./audio-media.js";
import { modelFor, type MediaModel } from "./generation-model.js";
import { modelName } from "./model-name.js";
import { printStyleQuery } from "./media-queries.js";
import type { Iteration, PrintLineage } from "./print-iteration.js";
import { lineageOf, useOutputDetails } from "./print-output-details.js";
import { PrintShareRows } from "./print-share.js";
import { notifyPrintsError } from "./prints-error-toast.js";
import { readFailureMessage } from "./read-deadline.js";

/** The Library's actions for the open print; absent outside a Library. */
export type PanelLibrary = Readonly<{
  favorite: boolean;
  onToggleFavorite: () => void;
  onMove: (() => void) | undefined;
  onDelete: (() => void) | undefined;
  /** The collection the print is in, as the person names it. */
  collection: string;
}>;

const madeAt = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});
/** A prompt longer than this starts folded to a few lines. */
const foldedCharacters = 220;

/**
 * Everything a person does with the open print, in one place: the actions as
 * a row of keys, the prompt with Reuse prompt, and its Info. Beside the
 * picture on a wide window; below it, with the keys last, on a phone.
 */
export function ViewerPanel({
  image,
  app,
  models,
  canAnimate,
  library,
  download,
  layout,
  onIterate,
}: Readonly<{
  image: GalleryImage;
  app: AppRoot | null;
  models: readonly MediaModel[];
  canAnimate: boolean;
  library: PanelLibrary | undefined;
  /** The Download key, which prepares its bytes while the print is open. */
  download: ReactNode;
  layout: "side" | "stack";
  /** Load the print into the composer; the message says why it could not. */
  onIterate: (action: Iteration, lineage: PrintLineage) => string | null;
}>): React.JSX.Element {
  const source = image.source;
  const detailsRead = useOutputDetails(image, app);
  const details = detailsRead.data;
  useEffect(() => {
    if (detailsRead.error)
      notifyPrintsError(
        readFailureMessage(detailsRead.error),
        `prints-details:${image.url}`,
      );
  }, [detailsRead.error, image.url]);
  const style = useQuery(
    printStyleQuery(app, source.kind === "computer" ? source.path : null),
  );
  const [shareOpen, setShareOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const lineage = details
    ? lineageOf(
        details,
        isAudioPath(image.file.name) ? null : (style.data?.style ?? null),
      )
    : null;
  const recorded = details ? modelFor(models, details.print.model) : null;
  // An edit records its source as its model's operation, not a prompt to reuse.
  const edited = recorded?.transform?.operation !== undefined;
  const share =
    app !== null &&
    details?.print.source === "recorded" &&
    app.capabilities.has(mediaShare)
      ? { app, printId: details.print.printId }
      : null;
  const prompt = details?.typed.prompt ?? null;
  const long = prompt !== null && prompt.length > foldedCharacters;
  const iterate = (action: Iteration) => {
    if (lineage === null) return;
    const refusal = onIterate(action, lineage);
    if (refusal) notifyPrintsError(refusal, "prints-iterate-refusal");
  };
  const key = (
    label: string,
    icon: ReactNode,
    onClick: () => void,
    extra?: { pressed?: boolean; expanded?: boolean },
  ) => (
    <KeycapButton
      type="button"
      label={null}
      aria-label={label}
      title={label}
      pressed={extra?.pressed}
      expanded={extra?.expanded}
      icon={icon}
      onClick={onClick}
    />
  );
  return (
    <aside
      className="prints-viewer-panel"
      data-layout={layout}
      aria-label="Print details"
      data-print-panel
    >
      <div
        className="prints-panel-keys"
        role="group"
        aria-label="Print actions"
      >
        {library
          ? key(
              library.favorite ? "Unfavorite" : "Favorite",
              <Heart fill={library.favorite ? "currentColor" : "none"} />,
              library.onToggleFavorite,
              { pressed: library.favorite },
            )
          : null}
        {download}
        {library?.onMove
          ? key("Move to collection", <FolderInput />, library.onMove)
          : null}
        {share !== null
          ? key(
              "Share",
              <Share2 />,
              () => {
                setShareOpen(!shareOpen);
              },
              { expanded: shareOpen },
            )
          : null}
        {library?.onDelete ? key("Delete", <Trash2 />, library.onDelete) : null}
      </div>
      {shareOpen && share !== null ? (
        <DataList density="compact" className="prints-panel-share">
          <PrintShareRows app={share.app} printId={share.printId} />
        </DataList>
      ) : null}
      <section
        className="prints-panel-card"
        aria-labelledby="prints-panel-prompt"
      >
        <h3 id="prints-panel-prompt" className="prints-panel-heading">
          Prompt
        </h3>
        {prompt === null ? (
          detailsRead.isLoading ? (
            <div
              className="flex flex-col gap-xs"
              role="status"
              aria-label="Loading print details"
            >
              <Skeleton className="block h-4 w-full motion-reduce:animate-none" />
              <Skeleton className="block h-4 w-3/4 motion-reduce:animate-none" />
            </div>
          ) : (
            <p className="prints-panel-muted">
              No recorded prompt is available for this file.
            </p>
          )
        ) : (
          <>
            <p
              className="prints-panel-prompt"
              data-print-prompt
              data-folded={long && !expanded ? true : undefined}
            >
              {prompt}
            </p>
            {long ? (
              <button
                type="button"
                className="prints-info-link"
                aria-expanded={expanded}
                onClick={() => {
                  setExpanded(!expanded);
                }}
              >
                {expanded ? "Show less" : "Show more"}
              </button>
            ) : null}
          </>
        )}
        {lineage && source.kind === "computer" ? (
          <div className="prints-panel-prompt-keys">
            {edited ? null : (
              <KeycapButton
                type="button"
                density="compact"
                label="Reuse prompt"
                icon={<RotateCcw />}
                disabled={style.isPending}
                onClick={() => {
                  iterate("reuse");
                }}
              />
            )}
            {lineage.kind === "audio" ? null : (
              <KeycapButton
                type="button"
                density="compact"
                label="Remix"
                icon={<Shuffle />}
                disabled={style.isPending}
                onClick={() => {
                  iterate("remix");
                }}
              />
            )}
            {canAnimate && lineage.kind === "image" ? (
              <KeycapButton
                type="button"
                density="compact"
                label="Animate"
                icon={<Clapperboard />}
                disabled={style.isPending}
                onClick={() => {
                  iterate("animate");
                }}
              />
            ) : null}
          </div>
        ) : null}
      </section>
      <section
        className="prints-panel-card"
        aria-labelledby="prints-panel-info"
      >
        <h3 id="prints-panel-info" className="prints-panel-heading">
          Info
        </h3>
        <dl className="prints-panel-info">
          {details ? (
            <>
              <dt>Model</dt>
              <dd data-print-model>
                {recorded
                  ? modelName(recorded)
                  : `${details.print.model} (no longer available)`}
              </dd>
            </>
          ) : null}
          {details?.print.width != null && details.print.height != null ? (
            <>
              <dt>Size</dt>
              <dd>
                {details.print.width} × {details.print.height}
              </dd>
            </>
          ) : null}
          {details ? (
            <>
              <dt>Made</dt>
              <dd>{madeAt.format(details.print.createdAt)}</dd>
            </>
          ) : null}
          {library ? (
            <>
              <dt>Collection</dt>
              <dd data-print-collection>{library.collection}</dd>
            </>
          ) : null}
        </dl>
      </section>
    </aside>
  );
}
