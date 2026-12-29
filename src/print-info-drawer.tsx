import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AppRoot } from "@fungi.computer/agar";
import {
  appFailureToError,
  reportFailureAt,
} from "@fungi.computer/agar/failure";
import { typedFailureMessage } from "@fungi.computer/agar/errors";
import { useQuery } from "@tanstack/react-query";
import { lineageOf, useOutputDetails } from "./print-output-details.js";
import { printStyleQuery } from "./media-queries.js";
import { reportCatchFailure } from "./log-event.js";
import { notifyPrintsError } from "./prints-error-toast.js";
import { toast } from "@fungi.computer/caps/components/toaster";
import { KeycapButton } from "@fungi.computer/caps/components/keycap";
import { Skeleton } from "@fungi.computer/caps/components/skeleton";
import { readFailureMessage } from "./read-deadline.js";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { Surface } from "@fungi.computer/caps/components/surface";
import { DataList, DataRow } from "@fungi.computer/caps/components/data-list";
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleDollarSign,
  Clapperboard,
  Clock,
  Copy,
  Cpu,
  FileImage,
  FolderInput,
  Heart,
  Images,
  MessageSquareText,
  Palette,
  RotateCcw,
  Ruler,
  Shuffle,
  Users,
  Wand2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Iteration, PrintLineage } from "./print-iteration.js";
import {
  isReferenceOnComputer,
  modelFor,
  type MediaModel,
} from "./generation-model.js";
import { modelName } from "./model-name.js";
import type { GalleryImage } from "./media-gallery.js";
import { mediaKindLabel } from "./local-images.js";
import { isAudioPath } from "./audio-media.js";
import { formatDuration } from "@fungi.computer/caps/lib/audio-waveform";
import { formatPrintCost } from "./print-cost.js";
import { PrintShareRows } from "./print-share.js";
import { mediaShare } from "@fungi.computer/agar/media";
import { MediaMentionTokens, mentionTokens } from "./media-composer-pieces.js";
import type { ReferenceOption } from "./prompt-characters.js";
import type { MediaReference } from "./reference-mentions.js";
import {
  PrintOperationsPanel,
  type PrintOperations,
} from "./print-operations-panel.js";
import { OPERATION_LABELS } from "./print-operations.js";

const PrintDownloadButton = lazy(async () => {
  const module = await import("./print-download-button.js");
  return { default: module.PrintDownloadButton };
});

const kindNames = { image: "Image", video: "Video", audio: "Audio" } as const;

const divisor = (a: number, b: number): number =>
  b === 0 ? a : divisor(b, a % b);
const aspectOf = (width: number, height: number): string => {
  const common = divisor(width, height);
  return `${String(width / common)}:${String(height / common)}`;
};
const madeAt = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

/** One fact row: a fixed label column (icon and name) and a wrapping value. */
function Fact({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <DataRow>
      <span className="prints-info-label">
        <Icon size={16} aria-hidden />
        {label}
      </span>
      <span className="prints-info-value">{children}</span>
    </DataRow>
  );
}

/** Keeps a long file name's extension in view; the middle gives way first. */
function FileName({ name }: { name: string }) {
  const tail = name.length > fileNameTail ? name.slice(-fileNameTail) : "";
  return (
    <span className="prints-info-file" title={name} data-print-file>
      <span className="prints-info-file-head">
        {name.slice(0, name.length - tail.length)}
      </span>
      {tail ? <span className="prints-info-file-tail">{tail}</span> : null}
    </span>
  );
}
const fileNameTail = 10;
/** A prompt longer than this starts folded to a few lines. */
const promptFoldCharacters = 240;

/** The prompt as typed, its `@imageN` mentions drawn as thumbnails, with Copy, and Show more for a long one. */
function PromptText({
  prompt,
  references,
}: {
  prompt: string;
  references: readonly ReferenceOption[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyButton = useRef<HTMLButtonElement>(null);
  const copyReset = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const copyAttempt = useRef<object | null>(null);
  const currentPrompt = useRef(prompt);
  currentPrompt.current = prompt;
  useEffect(
    () => () => {
      copyAttempt.current = null;
      clearTimeout(copyReset.current);
      toast.dismiss("prints-copy-prompt");
    },
    [],
  );
  const long = prompt.length > promptFoldCharacters;
  const copy = async () => {
    const button = copyButton.current;
    if (!button?.isConnected || currentPrompt.current !== prompt) return;
    const attempt = {};
    copyAttempt.current = attempt;
    clearTimeout(copyReset.current);
    const isCurrent = () =>
      copyAttempt.current === attempt &&
      button.isConnected &&
      currentPrompt.current === prompt;
    const pageNavigator: Partial<Navigator> = navigator;
    const clipboard = pageNavigator.clipboard;
    try {
      if (!clipboard)
        throw new DOMException("Clipboard unavailable", "NotSupportedError");
      await clipboard.writeText(prompt);
      if (!isCurrent()) return;
      toast.dismiss("prints-copy-prompt");
      setCopied(true);
      clearTimeout(copyReset.current);
      copyReset.current = setTimeout(() => {
        setCopied(false);
      }, 1_500);
    } catch (cause) {
      if (!isCurrent()) return;
      const knownMessage =
        cause instanceof DOMException && cause.name === "NotAllowedError"
          ? "The browser did not allow clipboard access. Check this site's clipboard permission."
          : cause instanceof DOMException && cause.name === "SecurityError"
            ? "The browser blocked clipboard access on this page."
            : clipboard === undefined
              ? "This browser does not offer clipboard access on this page."
              : null;
      const message =
        knownMessage ??
        typedFailureMessage(
          "The browser could not copy the prompt",
          appFailureToError(reportFailureAt(null, cause, "prints.clipboard")),
        );
      if (knownMessage !== null) reportCatchFailure("copy-print-prompt", cause);
      if (!isCurrent()) return;
      notifyPrintsError(message, "prints-copy-prompt", {
        label: "Retry",
        onClick: () => {
          if (isCurrent()) void copy();
        },
      });
    }
  };
  return (
    <span className="prints-info-prompt">
      <span
        className="whitespace-pre-wrap"
        data-print-prompt
        data-folded={long && !expanded ? true : undefined}
      >
        {prompt}
      </span>
      <MediaMentionTokens tokens={mentionTokens(prompt, [], references, [])} />
      <span className="prints-info-prompt-tools">
        <button
          type="button"
          ref={copyButton}
          className="prints-info-link"
          onClick={() => {
            void copy();
          }}
        >
          {copied ? (
            <Check aria-hidden size={14} />
          ) : (
            <Copy aria-hidden size={14} />
          )}{" "}
          {copied ? "Copied" : "Copy"}
        </button>
        {long ? (
          <button
            type="button"
            className="prints-info-link"
            aria-expanded={expanded}
            onClick={() => {
              setExpanded(!expanded);
            }}
          >
            {expanded ? (
              <ChevronUp aria-hidden size={14} />
            ) : (
              <ChevronDown aria-hidden size={14} />
            )}{" "}
            {expanded ? "Show less" : "Show more"}
          </button>
        ) : null}
      </span>
    </span>
  );
}

/** One non-modal information panel owns file actions; tiles stay uncluttered. */
export function PrintInfoDrawer({
  image,
  app,
  download = (
    <Suspense fallback={null}>
      <PrintDownloadButton source={image.source} app={app} />
    </Suspense>
  ),
  referenceImages,
  models,
  canAnimate,
  onIterate,
  operations,
  library,
  collection,
  onClose,
}: {
  image: GalleryImage;
  app: AppRoot | null;
  /** A viewer can place Download outside this panel; null leaves it out here. */
  download?: ReactNode;
  /** Gallery images by path, for the reference thumbnails. */
  referenceImages: readonly { path: string; url: string }[];
  /** The granted catalog, for the recorded model's display name. */
  models: readonly MediaModel[];
  /** An image-to-video model is available. */
  canAnimate: boolean;
  /** Load the print into the composer; a message says why it could not. */
  onIterate: (action: Iteration, lineage: PrintLineage) => string | null;
  /** Remove background and Upscale; absent leaves them out. */
  operations?: PrintOperations;
  /** Library actions for this file, when the Library is open. */
  library?: Readonly<{
    favorite: boolean;
    onToggleFavorite: () => void;
    onMove: (() => void) | undefined;
  }>;
  collection?: string;
  onClose: () => void;
}) {
  const refuse = (refusal: string | null) => {
    if (refusal) notifyPrintsError(refusal, "prints-iterate-refusal");
  };
  const panel = useRef<HTMLDivElement>(null);
  const style = useQuery(
    printStyleQuery(
      app,
      image.source.kind === "computer" ? image.source.path : null,
    ),
  );
  const detailsRead = useOutputDetails(image, app);
  const details = detailsRead.data;
  useEffect(() => {
    if (detailsRead.error)
      notifyPrintsError(
        readFailureMessage(detailsRead.error),
        `prints-details:${image.url}`,
      );
  }, [detailsRead.error, image.url]);
  const lineage = details
    ? lineageOf(
        details,
        isAudioPath(image.file.name) ? null : (style.data?.style ?? null),
      )
    : null;
  const thumbnailOf = (reference: MediaReference) =>
    image.source.kind === "computer" &&
    isReferenceOnComputer(reference, image.source.computerId)
      ? referenceImages.find((entry) => entry.path === reference.path)
      : undefined;
  const recordedModel = details ? modelFor(models, details.print.model) : null;
  const cost = details ? formatPrintCost(details.print.costMilliunits) : null;
  // An image edit records its source as its one reference and the operation as
  // its model, so Image info can say which print it came from.
  const operation = recordedModel?.transform?.operation;
  const sourceReference = details?.references.at(0);
  const editedFrom =
    operation !== undefined && sourceReference !== undefined
      ? {
          operation: OPERATION_LABELS[operation],
          sourcePath: sourceReference.path,
        }
      : null;
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return (
    <Surface className="prints-info-drawer">
      <div
        ref={panel}
        className="prints-info-scroll"
        role="region"
        aria-label={`${mediaKindLabel(image.file.name)} information`}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="flex items-center justify-between gap-sm">
          <div className="prints-info-title">
            <h2 className="text-base font-semibold" title={image.file.name}>
              {image.file.name.replace(/\.[^.]+$/, "")}
            </h2>
            <span className="prints-info-subtitle">
              {details
                ? `${kindNames[details.print.kind]} · ${madeAt.format(details.print.createdAt)}`
                : `${mediaKindLabel(image.file.name)} info`}
            </span>
          </div>
          <IconButton
            className="prints-info-close"
            aria-label={`Close ${mediaKindLabel(image.file.name).toLowerCase()} information`}
            icon={<X />}
            onClick={onClose}
          />
        </div>
        <div
          className="prints-info-actions"
          role="group"
          aria-label="Image actions"
        >
          {lineage && image.source.kind === "computer" ? (
            <>
              {editedFrom === null ? (
                <KeycapButton
                  label="Reuse"
                  icon={<RotateCcw />}
                  disabled={style.isPending}
                  onClick={() => {
                    refuse(onIterate("reuse", lineage));
                  }}
                />
              ) : null}
              {lineage.kind === "audio" ? null : (
                <KeycapButton
                  label="Remix"
                  icon={<Shuffle />}
                  disabled={style.isPending}
                  onClick={() => {
                    refuse(onIterate("remix", lineage));
                  }}
                />
              )}
              {canAnimate && lineage.kind === "image" ? (
                <KeycapButton
                  label="Animate"
                  icon={<Clapperboard />}
                  disabled={style.isPending}
                  onClick={() => {
                    refuse(onIterate("animate", lineage));
                  }}
                />
              ) : null}
            </>
          ) : null}
          {library ? (
            <>
              <KeycapButton
                label={library.favorite ? "Unfavorite" : "Favorite"}
                icon={<Heart />}
                onClick={library.onToggleFavorite}
              />
              {library.onMove ? (
                <KeycapButton
                  label="Move to…"
                  icon={<FolderInput />}
                  onClick={library.onMove}
                />
              ) : null}
            </>
          ) : null}
          {download}
        </div>
        {operations &&
        details?.print.kind === "image" &&
        image.source.kind === "computer" ? (
          <PrintOperationsPanel
            models={models}
            source={{
              computerId: image.source.computerId,
              path: image.source.path,
              width: image.width,
              height: image.height,
            }}
            operations={operations}
          />
        ) : null}
        {/* Actions lead: the facts and Share are for reading after, below them. */}
        <DataList density="compact" className="prints-info-facts">
          <Fact icon={FileImage} label="File">
            <FileName name={image.file.name} />
          </Fact>
          {isAudioPath(image.file.name) ? null : (
            <Fact icon={Ruler} label="Size">
              {image.width} × {image.height} ·{" "}
              {aspectOf(image.width, image.height)}
            </Fact>
          )}
          {style.data?.style && !isAudioPath(image.file.name) ? (
            <Fact icon={Palette} label="Style">
              {style.data.style}
            </Fact>
          ) : null}
          {details && editedFrom === null ? (
            <Fact icon={MessageSquareText} label="Prompt">
              <PromptText
                prompt={details.typed.prompt}
                references={details.references.map(
                  (reference, index): ReferenceOption => ({
                    // A stored prompt names its references by attach order.
                    number: index + 1,
                    name: reference.path.split("/").at(-1) ?? reference.path,
                    url: thumbnailOf(reference)?.url,
                  }),
                )}
              />
            </Fact>
          ) : null}
          {!details ? (
            <Fact icon={MessageSquareText} label="Prompt">
              {detailsRead.isLoading ? (
                <span
                  className="flex flex-col gap-xs"
                  role="status"
                  aria-label="Loading print details"
                >
                  <Skeleton className="block h-4 w-full motion-reduce:animate-none" />
                  <Skeleton className="block h-4 w-3/4 motion-reduce:animate-none" />
                </span>
              ) : (
                <span>No recorded prompt is available for this file.</span>
              )}
            </Fact>
          ) : null}
          {collection ? (
            <Fact icon={FolderInput} label="Collection">
              {collection}
            </Fact>
          ) : null}
          {details ? (
            <Fact icon={Cpu} label="Model">
              <span data-print-model>
                {recordedModel
                  ? modelName(recordedModel)
                  : `${details.print.model} (no longer available)`}
              </span>
            </Fact>
          ) : null}
          {details && editedFrom !== null ? (
            <Fact icon={Wand2} label="Made from">
              <span data-print-source>
                {editedFrom.operation} of{" "}
                {editedFrom.sourcePath.split("/").at(-1) ??
                  editedFrom.sourcePath}
              </span>
            </Fact>
          ) : null}
          {details && details.characters.length > 0 ? (
            <Fact icon={Users} label="Characters">
              <span data-print-characters>
                {details.characters.map((name) => `@${name}`).join(", ")}
              </span>
            </Fact>
          ) : null}
          {details && details.references.length > 0 ? (
            <Fact icon={Images} label="References">
              <ul
                className="prints-info-references"
                data-print-references
                aria-label={`${String(details.references.length)} references`}
              >
                {details.references.map((reference, index) => {
                  const name = reference.path.split("/").at(-1);
                  const thumbnail = thumbnailOf(reference);
                  return (
                    <li
                      key={`${String(index)}:${reference.path}`}
                      title={reference.path}
                    >
                      {thumbnail ? <img src={thumbnail.url} alt="" /> : null}
                      <span data-print-reference-name>{name}</span>
                    </li>
                  );
                })}
              </ul>
            </Fact>
          ) : null}
          {details != null &&
          details.print.kind !== "image" &&
          details.print.durationSeconds != null ? (
            <Fact icon={Clock} label="Duration">
              <span data-print-duration>
                {formatDuration(details.print.durationSeconds)}
              </span>
            </Fact>
          ) : null}
          {details?.print.source === "recorded" && cost !== null ? (
            <Fact icon={CircleDollarSign} label="Cost">
              <span data-print-cost>
                {details.stopped
                  ? "Stopped. Billing shows what was charged."
                  : cost}
              </span>
            </Fact>
          ) : null}
          {details ? (
            <Fact icon={Clock} label="Made">
              {madeAt.format(details.print.createdAt)}
            </Fact>
          ) : null}
          {app &&
          details?.print.source === "recorded" &&
          image.source.kind === "computer" &&
          app.capabilities.has(mediaShare) ? (
            <PrintShareRows
              app={app}
              printId={details.print.printId}
              path={image.source.path}
              kind={details.print.kind}
              characters={details.characters}
              style={
                isAudioPath(image.file.name)
                  ? null
                  : style.data === undefined
                    ? undefined
                    : (style.data.style ?? null)
              }
            />
          ) : null}
        </DataList>
      </div>
    </Surface>
  );
}
