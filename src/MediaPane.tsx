import { CollectionStacks } from "./collection-stacks.js";
import { useGeneratedReferenceDefault } from "./print-output-details.js";
import {
  useGenerationDraft,
  type GenerationDraftActions,
} from "./generation-draft.js";
import { isVideoPath, mediaKindLabel } from "./local-images.js";
import { usePrintNavigation } from "./print-navigation.js";
import {
  galleryImageKey,
  useGalleryMedia,
  type GalleryImage,
  type MediaConnection,
} from "./media-gallery.js";
import { useMediaGeneration } from "./media-generation.js";
import {
  APP_NAVIGATION_CRUMBS_MAX,
  APP_NAVIGATION_LABEL_MAX,
  type AppRoot,
} from "@fungi.computer/agar";
import { normalizeUploadFilename } from "@fungi.computer/agar/computer";
import {
  AudioLines,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  FolderOpen,
  Heart,
  Maximize2,
  PenLine,
  RotateCw,
  Settings2,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";

import { Loader } from "@fungi.computer/caps/components/loader";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { Button } from "@fungi.computer/caps/components/button";
import { KeycapButton } from "@fungi.computer/caps/components/keycap";
import { ScrollArea } from "@fungi.computer/caps/components/scroll-area";
import { Input } from "@fungi.computer/caps/components/input";
import { withToast } from "./deferred-toast.js";
import { PrintsToaster } from "./prints-toaster.js";
import {
  ReadDeadlineError,
  readFailureMessage,
  readFailureTitle,
} from "./read-deadline.js";
import { notifyPrintsError } from "./prints-error-toast.js";
import { Field } from "@fungi.computer/caps/components/field";
import { Select } from "@fungi.computer/caps/components/select";
import { Switch } from "@fungi.computer/caps/components/switch";
import { EmptyState } from "@fungi.computer/caps/blocks/empty-state";
import {
  useAppContext,
  useHostNavigation,
  useWindowStatus,
} from "@fungi.computer/agar/react";
import {
  failureCause,
  failureMessage,
  typedFailureMessage,
} from "@fungi.computer/agar/errors";
import {
  ComposerResizeHandle,
  useComposerLayout,
} from "./media-composer-size.js";
import { useGalleryControls } from "./gallery-controls.js";
import { libraryRailFrom, type RelativeFolder } from "./library-view.js";
import { usePaneWidth } from "./use-pane-width.js";
import { useLibrary } from "./use-library.js";
import { folderStatusItem } from "./folder-status.js";
import { ComposerShell } from "@fungi.computer/parakeet";
import {
  audioModeOfModel,
  audioOptionsOf,
  availableAudioModes,
  modelsForAudioMode,
} from "./audio-composer-mode.js";
import { GenerationModelKey } from "./generation-model-key.js";
import { useMediaFolder, type LibrarySection } from "./media-folder.js";
import { activityStatusItem, type PrintsNotice } from "./prints-activity.js";
import { noticesFor } from "./prints-notices.js";
import { useNoticeDismissals } from "./notice-dismissals.js";
import { reportCatchFailure } from "./log-event.js";
import type { UploadQueueProps } from "@fungi.computer/caps/blocks/upload-queue";

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  MediaMosaic,
  MediaGalleryLoading,
  type MediaFocus,
  type MediaMasonryItem,
} from "./media-masonry.js";
import { isAudioPath } from "./audio-media.js";
import {
  useAudioPlayerState,
  useCreateAudioPlayer,
  type AudioPlayerFailure,
  type AudioPlayerState,
} from "@fungi.computer/caps/lib/audio-player";
import { trackId, type PrintTrack } from "./music-track.js";
import { galleryWithSlots } from "./gallery-slots.js";
import {
  MediaComposerTextarea,
  promptOverMessage,
  MediaMentionTokens,
  mentionTokens,
  usePromptMentions,
  useReferenceLabels,
  useMediaSlashSheet,
  GenerateButton,
} from "./media-composer-pieces.js";
import {
  mentionedReferenceNumbers,
  referenceLabel,
} from "./reference-mentions.js";
import type { ReferenceSlide } from "./reference-lightbox.js";
import {
  quoteSettingsFor,
  useGenerationQuote,
  type GenerationQuote,
} from "./generation-quote.js";
import { usePromptCharacters } from "./use-prompt-characters.js";
import {
  addedPromptLength,
  expandCharacters,
  planSpeech,
  type PromptCharacter,
  type ReferenceOption,
} from "./prompt-characters.js";
import {
  DEFAULT_MODEL_ID,
  audioModelsOf,
  pictureModels,
  type GenerationDraft,
  type MediaModel,
  draftForModel,
  generateActionLabel,
  generationPendingLabel,
  isReferenceOnComputer,
  modelFor,
  nextReferenceRole,
  REFERENCE_ROLE_LABELS,
  referenceRolesFor,
  resolveReferenceRoles,
  matchReferenceSize,
  type PixelSize,
  ratioLabel,
  sizeChoicesFor,
  sizeLabel,
  shortSizeLabel,
  type SizeChoice,
  sizeForModel,
  SIZE_PRESETS,
  storedFailureNeedsCredit,
  storedFailureRetryable,
  storedFailureTile,
  maybeUnsent,
  UNFINISHED_TILE,
  UNSENT_TILE,
} from "./generation-model.js";
import { registerGenerationCommands } from "./generation-commands.js";
import { usePromptCommands } from "./prompt-commands.js";
import { usePromptStyles } from "./use-prompt-styles.js";
import {
  animateModelFor,
  iterationDraft,
  type Iteration,
  type PrintLineage,
} from "./print-iteration.js";
import { PromptStyleSelect } from "./prompt-style-controls.js";

import { DeferredPanel } from "./deferred-panel.js";
import type { EpisodePlace } from "./episode-place.js";
import type { GalleryShow, GallerySort } from "./media-gallery-query.js";
import type { TileSize } from "./tile-size.js";
import { messageNotice } from "@fungi.computer/agar/notices";

const AudioModeControl = lazy(async () => {
  const module = await import("./audio-composer-controls.js");
  return { default: module.AudioModeControl };
});

const AudioModelMenu = lazy(async () => {
  const module = await import("./audio-composer-controls.js");
  return { default: module.AudioModelMenu };
});

const AudioVoiceMenu = lazy(async () => {
  const module = await import("./audio-composer-controls.js");
  return { default: module.AudioVoiceMenu };
});

const AudioLengthMenu = lazy(async () => {
  const module = await import("./audio-composer-controls.js");
  return { default: module.AudioLengthMenu };
});

// Only a person choosing prints needs the selection bar.
const SelectBar = lazy(async () => {
  const module = await import("./select-bar.js");
  return { default: module.SelectBar };
});

const MediaSlashSheet = lazy(async () => {
  const module = await import("./media-completion-sheets.js");
  return { default: module.MediaSlashSheet };
});

const MediaMentionSheet = lazy(async () => {
  const module = await import("./media-completion-sheets.js");
  return { default: module.MediaMentionSheet };
});

const PrintsActivityTray = lazy(async () => {
  const module = await import("./prints-activity-tray.js");
  return { default: module.PrintsActivityTray };
});

const PromptStylesDialog = lazy(async () => {
  const module = await import("./prompt-styles-dialog.js");
  return { default: module.PromptStylesDialog };
});

const PromptCharactersDialog = lazy(async () => {
  const module = await import("./prompt-character-controls.js");
  return { default: module.PromptCharactersDialog };
});

const ReferenceLightbox = lazy(async () => {
  const module = await import("./reference-lightbox.js");
  return { default: module.ReferenceLightbox };
});

const MoveDialog = lazy(async () => {
  const module = await import("./library-dialogs.js");
  return { default: module.MoveDialog };
});

const NewFolderDialog = lazy(async () => {
  const module = await import("./library-dialogs.js");
  return { default: module.NewFolderDialog };
});

const LibraryFoldersDialog = lazy(async () => {
  const module = await import("./library-folders-dialog.js");
  return { default: module.LibraryFoldersDialog };
});

const MusicView = lazy(async () => {
  const module = await import("./music-view.js");
  return { default: module.MusicView };
});
const EpisodesView = lazy(async () => {
  const module = await import("./episodes-view.js");
  return { default: module.EpisodesView };
});
const MusicPlayerBar = lazy(async () => {
  const module = await import("./music-player-bar.js");
  return { default: module.MusicPlayerBar };
});
const LibraryRail = lazy(async () => {
  const module = await import("./library-rail.js");
  return { default: module.LibraryRail };
});

const PrintViewer = lazy(async () => {
  const module = await import("./print-viewer.js");
  return { default: module.PrintViewer };
});

const OriginalPrint = lazy(async () => {
  const module = await import("./print-viewer.js");
  return { default: module.OriginalPrint };
});

const PrintsFolderDialog = lazy(async () => {
  const module = await import("./prints-folder-dialog.js");
  return { default: module.PrintsFolderDialog };
});

const GallerySentinel = lazy(async () => {
  const module = await import("./gallery-sentinel.js");
  return { default: module.GallerySentinel };
});

const PrintInfoDrawer = lazy(async () => {
  const module = await import("./print-info-drawer.js");
  return { default: module.PrintInfoDrawer };
});

/** Where image setup is explained when the host cannot open it. */
const setupGuideUrl =
  "https://github.com/fungi-computer/oyster#deploy-to-cloudflare";

/** Starting points for an empty gallery; choosing one prepares an editable prompt. */
const promptSuggestions = [
  "a mushroom knight",
  "moss on a keyboard",
  "a tiny house made of mushrooms",
] as const;

type GenerationSubmit = (draft: GenerationDraft) => Promise<boolean>;

/** One generation-failure surface, using the existing Caps/Sonner owner. */
const hasTrack = (state: AudioPlayerState<PrintTrack>) => state.track !== null;
function TracksLoading() {
  return (
    <div className="prints-tracks-loading">
      <Loader label="Loading tracks" variant="bloom" />
    </div>
  );
}
function notifyTrackFailure({ track, cause }: AudioPlayerFailure<PrintTrack>) {
  reportCatchFailure("play-audio", cause);
  notifyPrintsError(
    `Couldn't play “${track.title}”: ${failureCause(cause)}`,
    "prints-playback-error",
  );
}

function notifyGenerationFailure(message: string) {
  withToast((toast) => {
    toast.error(message, {
      id: "prints-generation-error",
      toasterId: "prints-generation-notices",
    });
  });
}

/** Menu groups in first-seen order; a model with one kind of size gets a flat list. */
function sizeGroups(
  choices: readonly SizeChoice[],
): readonly { group: SizeChoice["group"]; choices: readonly SizeChoice[] }[] {
  const groups = [...new Set(choices.map((choice) => choice.group))];
  if (groups.length < 2) return [{ group: undefined, choices }];
  return groups.map((group) => ({
    group,
    choices: choices.filter((choice) => choice.group === group),
  }));
}

/** A Computer image the composer can attach, with its decoded pixel size. */
type ReferenceImage = Readonly<{
  path: string;
  url: string;
  width: number;
  height: number;
}>;

/**
 * The settings tray: the choices a creator sets once a session (style, size,
 * video length and audio, steps), and the doors to the style and character
 * libraries.
 */
function GenerationSettings({
  draft,
  values,
  selected,
  stylePicker,
  sizeChoices,
  sizeMode,
  onCustomSize,
  match,
  aiCharacter,
  onEditStyles,
  onEditCharacters,
}: {
  draft: GenerationDraftActions;
  values: GenerationDraft;
  selected: MediaModel | undefined;
  stylePicker: ReactNode;
  sizeChoices: readonly SizeChoice[];
  sizeMode: string;
  onCustomSize: (custom: boolean) => void;
  match: Readonly<{
    offered: boolean;
    /** The size the first reference resolves to, or undefined with none attached. */
    size: PixelSize | undefined;
    onChange: (on: boolean) => void;
  }>;
  aiCharacter: Readonly<{ offered: boolean; checked: boolean }>;
  onEditStyles: () => void;
  onEditCharacters: () => void;
}): React.JSX.Element {
  const providerSized = selected?.input.dimensions === "none";
  const catalogSized = selected !== undefined && selected.sizes !== null;
  const video = selected?.video ?? null;
  return (
    <div className="prints-settings">
      <Field label="Style" orientation="horizontal">
        {stylePicker}
      </Field>
      <Field label="Size" orientation="horizontal">
        <Select
          aria-label="Generation size"
          data-generation-size
          className="select-sm"
          disabled={providerSized}
          title={
            providerSized ? "This model chooses the output size." : undefined
          }
          onChange={(event) => {
            const value = event.currentTarget.value;
            match.onChange(value === "match");
            onCustomSize(value === "custom");
            const choice = sizeChoices.find((option) => option.value === value);
            if (choice) {
              draft.change({ width: choice.width });
              draft.change({ height: choice.height });
            }
          }}
          value={providerSized ? "provider" : sizeMode}
        >
          {providerSized ? (
            <option value="provider">Model default</option>
          ) : (
            <>
              {match.offered ? (
                <option value="match" disabled={match.size === undefined}>
                  {match.size === undefined
                    ? "Match first reference: attach an image first"
                    : `Match first reference · ${sizeLabel(match.size.width, match.size.height)}`}
                </option>
              ) : null}
              {catalogSized &&
              sizeMode !== "match" &&
              !sizeChoices.some((choice) => choice.value === sizeMode) ? (
                <option value={sizeMode} disabled>
                  Choose a supported resolution
                </option>
              ) : null}
              {sizeGroups(sizeChoices).map(({ group, choices }) =>
                group === undefined ? (
                  choices.map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))
                ) : (
                  <optgroup key={group} label={group}>
                    {choices.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </optgroup>
                ),
              )}
              {catalogSized ? null : (
                <option value="custom">Custom size</option>
              )}
            </>
          )}
        </Select>
      </Field>
      {!providerSized && !catalogSized && sizeMode === "custom" ? (
        <div className="prints-custom-size">
          <Field label="Width" orientation="horizontal">
            <Input
              className="input-sm"
              aria-label="Generation width"
              data-generation-width
              max={4096}
              min={1}
              onChange={(event) => {
                draft.change({ width: Number(event.currentTarget.value) || 1 });
              }}
              type="number"
              value={values.width}
            />
          </Field>
          <Field label="Height" orientation="horizontal">
            <Input
              className="input-sm"
              aria-label="Generation height"
              data-generation-height
              max={4096}
              min={1}
              onChange={(event) => {
                draft.change({
                  height: Number(event.currentTarget.value) || 1,
                });
              }}
              type="number"
              value={values.height}
            />
          </Field>
        </div>
      ) : null}
      {video ? (
        <Field label="Length" orientation="horizontal">
          <Select
            aria-label="Video length in seconds"
            className="select-sm"
            data-generation-duration
            onChange={(event) => {
              const value = event.currentTarget.value;
              draft.change({
                durationSeconds: video.durations.find(
                  (seconds) => String(seconds) === value,
                ),
              });
            }}
            value={
              values.durationSeconds === undefined
                ? ""
                : String(values.durationSeconds)
            }
          >
            {video.durations.map((seconds) => (
              <option key={seconds} value={String(seconds)}>
                {seconds} seconds
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {video?.supportsAudio ? (
        <>
          {video.defaultGenerateAudio === null ? (
            <Field label="Sound" orientation="horizontal">
              <Select
                aria-label="Video sound"
                className="select-sm"
                data-generation-audio
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  draft.change({
                    generateAudio: value === "" ? undefined : value === "on",
                  });
                }}
                value={
                  values.generateAudio === undefined
                    ? ""
                    : values.generateAudio
                      ? "on"
                      : "off"
                }
              >
                <option value="">Model default</option>
                <option value="on">On</option>
                <option value="off">Off</option>
              </Select>
            </Field>
          ) : (
            <Field label="Sound" orientation="horizontal">
              <Switch
                aria-label="Video sound"
                checked={values.generateAudio ?? true}
                data-generation-audio
                onCheckedChange={(value) => {
                  draft.change({ generateAudio: value });
                }}
              />
            </Field>
          )}
        </>
      ) : null}
      {aiCharacter.offered ? (
        <Field label="AI character" orientation="horizontal">
          <Switch
            aria-label="AI character"
            checked={aiCharacter.checked}
            onCheckedChange={(checked) => {
              draft.change({ useVirtualAvatar: checked });
            }}
          />
        </Field>
      ) : null}
      {selected && selected.input.steps !== "fixed" ? (
        <Field label="Steps" optional orientation="horizontal">
          <Input
            aria-label="Generation steps"
            className="input-sm"
            data-generation-steps
            max={selected.input.maxSteps ?? undefined}
            min={1}
            onChange={(event) => {
              draft.change({
                steps:
                  event.currentTarget.value === ""
                    ? undefined
                    : Number(event.currentTarget.value),
              });
            }}
            type="number"
            value={values.steps ?? ""}
          />
        </Field>
      ) : null}
      <div className="prints-settings-library">
        <Button
          size="xs"
          variant="ghost"
          type="button"
          onClick={() => {
            onEditStyles();
          }}
        >
          Edit styles…
        </Button>
        <Button
          size="xs"
          variant="ghost"
          type="button"
          onClick={() => {
            onEditCharacters();
          }}
        >
          Characters…
        </Button>
      </div>
    </div>
  );
}

/** One sentence for a notice shown beside or inside the prompt. */
function guidanceText(notice: PrintsNotice): string {
  if (notice.detail === undefined) return notice.title;
  return notice.group === "Images"
    ? notice.detail
    : `${notice.title}. ${notice.detail}`;
}

/** The price beside Generate: it stays while a changed draft is priced again. */
function GeneratePrice({ quote }: { quote: GenerationQuote }) {
  const { price, updating, unavailable } = quote;
  const text = unavailable
    ? "Price unavailable"
    : price === null
      ? updating
        ? "≈ …"
        : null
      : price.startsWith("<")
        ? price
        : `≈ ${price}`;
  if (text === null) return null;
  return (
    <span
      className="prints-generate-price"
      data-generation-price
      data-updating={updating || undefined}
      title={updating ? "Updating price" : "Estimated price"}
    >
      {text}
    </span>
  );
}

function GenerationComposer({
  actions,
  guidance,
  commandApp,
  draft,
  models,
  modelsLoading,
  mediaCapability,
  submitting,
  values,
  computerId,
  mediaDirectory,
  referenceImages,
  referenceLabels,
  quote,
  characters,
  characterDialog,
  onSubmit,
  styleControls,
  addedLength,
  aiCharacterDefault,
  hasAICharacterReferences,
  music,
  onLeaveMusic,
}: {
  /** The Music view is open: the composer makes music under its list. */
  music: boolean;
  onLeaveMusic: () => void;
  /** Characters the picked style and expanded `@characters` add to the prompt. */
  addedLength: number;
  aiCharacterDefault: boolean;
  hasAICharacterReferences: boolean;
  /** The style picker for the settings tray, and the style library dialog. */
  styleControls: (dialog: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }) => Readonly<{ picker: ReactNode; dialog: ReactNode }>;
  characters: readonly PromptCharacter[];
  characterDialog: (dialog: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }) => ReactNode;
  actions: ReactNode;
  guidance: PrintsNotice | undefined;
  commandApp: AppRoot | undefined;
  draft: GenerationDraftActions;
  models: readonly MediaModel[];
  modelsLoading: boolean;
  mediaCapability: boolean;
  /** Why generating is off until the person connects a model; shown on the controls. */
  submitting: boolean;
  values: GenerationDraft;
  computerId: string | null;
  mediaDirectory: string | null;
  referenceImages: readonly ReferenceImage[];
  /** Label number of each attached reference, as `@imageN` names it. */
  referenceLabels: readonly number[];
  /** The host's estimate for this draft, such as "$1.16"; null shows none. */
  quote: GenerationQuote;
  onSubmit: () => Promise<boolean>;
}): React.JSX.Element {
  const selected = modelFor(models, values.model);
  const composerDisabled =
    !mediaCapability || modelsLoading || models.length === 0;
  // A blocking setup notice explains the empty, disabled prompt: it speaks in
  // the placeholder, so it takes no row of its own.
  const placeholderGuidance =
    composerDisabled &&
    guidance?.group === "Setup" &&
    guidance.blocking === true &&
    // A notice with an action needs its row, where the text wraps beside Retry.
    guidance.actions === undefined
      ? guidance
      : undefined;
  const typedLength = values.prompt.trim().length;
  const promptOver =
    selected !== undefined &&
    typedLength > 0 &&
    typedLength + addedLength > selected.maxPromptLength;
  const roles = referenceRolesFor(selected);
  const video = selected?.video ?? null;
  const aiCharacter = {
    offered: video?.provider === "seedance" && hasAICharacterReferences,
    checked: values.useVirtualAvatar ?? aiCharacterDefault,
  };
  const namesReferences = mentionedReferenceNumbers(values.prompt).length > 0;
  const shownReferences = resolveReferenceRoles(
    values.references,
    selected,
    namesReferences,
  );
  const referenceLimit = selected?.input.maxReferences ?? 0;
  const referencesOver = values.references.length > referenceLimit;
  const promptRef = useRef<HTMLDivElement>(null);
  const regionId = useId();
  // The storage client is not needed to draw the composer, so it loads after it.
  const openSizeStore = useMemo(
    () =>
      commandApp === undefined
        ? null
        : async () => {
            const module = await import("./composer-size-storage.js");
            return module.openComposerSizeStore(commandApp);
          },
    [commandApp],
  );
  const layout = useComposerLayout(promptRef, openSizeStore);
  const [overflowing, setOverflowing] = useState(false);
  const promptLength = promptOver ? typedLength + addedLength : 0;
  const promptOverReason =
    selected !== undefined && promptOver
      ? promptOverMessage({
          addedLength,
          length: promptLength,
          maxLength: selected.maxPromptLength,
        })
      : undefined;
  const [customSize, setCustomSize] = useState(false);
  // "Match reference": the output takes the first attached image's shape.
  const [matchReference, setMatchReference] = useState(false);
  const firstReference = values.references.find(
    (reference) =>
      computerId !== null && isReferenceOnComputer(reference, computerId),
  );
  const referenceImage = referenceImages.find(
    (image) => image.path === firstReference?.path,
  );
  const matched =
    referenceImage === undefined
      ? undefined
      : matchReferenceSize(
          selected,
          referenceImage.width,
          referenceImage.height,
        );
  const sizeNow = useRef({ width: values.width, height: values.height });
  sizeNow.current = { width: values.width, height: values.height };
  useEffect(() => {
    if (!matchReference) return;
    if (matched === undefined) {
      // The reference or the model went away; keep the size, leave the mode,
      // and say so, since the next image would otherwise come out at a size
      // the person did not knowingly pick.
      setMatchReference(false);
      const { width, height } = sizeNow.current;
      withToast((toast) => {
        toast(
          `Size kept at ${String(width)} × ${String(height)}; Match first reference turned off`,
          { toasterId: "prints-generation-notices" },
        );
      });
      return;
    }
    draft.change({ width: matched.width });
    draft.change({ height: matched.height });
  }, [matchReference, matched?.width, matched?.height, draft.change]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Catalog-sized models offer only their sizes; others add presets and custom.
  const catalogSized = selected !== undefined && selected.sizes !== null;
  const sizeChoices = sizeChoicesFor(selected);
  const sizeMode = matchReference
    ? "match"
    : catalogSized
      ? `${String(values.width)}x${String(values.height)}`
      : customSize
        ? "custom"
        : (sizeChoices.find(
            (choice) =>
              choice.width === values.width && choice.height === values.height,
          )?.value ?? "custom");
  const [stylesOpen, setStylesOpen] = useState(false);
  const promptCommands = usePromptCommands(
    {
      clear: () => {
        draft.change({ prompt: "" });
      },
      useSize: (mode) => {
        setCustomSize(false);
        setMatchReference(false);
        draft.change({ width: SIZE_PRESETS[mode].width });
        draft.change({ height: SIZE_PRESETS[mode].height });
        draft.change({ prompt: "" });
      },
      openStyles: () => {
        draft.change({ prompt: "" });
        setStylesOpen(true);
      },
      clearStyle: () => {
        draft.change({ style: undefined });
        draft.change({ prompt: "" });
      },
    },
    commandApp,
  );
  const [charactersOpen, setCharactersOpen] = useState(false);
  const referenceOptions = values.references.map(
    (reference, index): ReferenceOption => ({
      number: referenceLabels[index] ?? index + 1,
      name: reference.path.split("/").at(-1) ?? reference.path,
      url:
        computerId !== null && isReferenceOnComputer(reference, computerId)
          ? referenceImages.find((image) => image.path === reference.path)?.url
          : undefined,
    }),
  );
  const mentions = usePromptMentions(
    characters,
    referenceOptions,
    values.prompt,
  );
  const mentionedTokens = mentionTokens(
    values.prompt,
    characters,
    referenceOptions,
    referenceImages,
  );
  const slash = useMediaSlashSheet(promptCommands.items, values.prompt);
  const promptId = useId();
  const slashListId = `${promptId}-commands`;
  const mentionListId = `${promptId}-characters`;
  const mentioned = expandCharacters(values.prompt, characters).characters;
  const pickSlash = (index: number) => {
    const item = slash.slashMatches.at(index);
    if (!item) return;
    slash.resetSlash();
    promptCommands.run(item.command);
  };
  const style = styleControls({
    open: stylesOpen,
    onOpenChange: setStylesOpen,
  });
  // The tray's chip reads back what the hidden choices are set to.
  const summary = [
    values.style,
    matchReference
      ? `Match · ${ratioLabel(values.width, values.height)}`
      : shortSizeLabel(selected, values.width, values.height),
    video && values.durationSeconds !== undefined
      ? `${String(values.durationSeconds)}s`
      : undefined,
    video?.supportsAudio && values.generateAudio === false
      ? "silent"
      : undefined,
    aiCharacter.offered && aiCharacter.checked ? "AI character" : undefined,
  ].filter((part) => part !== undefined && part !== null);
  const settings = (
    <GenerationSettings
      draft={draft}
      values={values}
      aiCharacter={aiCharacter}
      selected={selected}
      stylePicker={style.picker}
      sizeChoices={sizeChoices}
      sizeMode={sizeMode}
      onCustomSize={setCustomSize}
      match={{
        offered:
          selected?.kind === "image" && selected.input.dimensions === "own",
        size: matched,
        onChange: setMatchReference,
      }}
      onEditStyles={() => {
        setSettingsOpen(false);
        setStylesOpen(true);
      }}
      onEditCharacters={() => {
        setSettingsOpen(false);
        setCharactersOpen(true);
      }}
    />
  );
  /** Switch the draft to another model, carrying over only what that model takes. */
  const applyModel = (next: MediaModel) => {
    const nextDraft = draftForModel(values, next);
    const size = sizeForModel(values, next, selected);
    draft.change({ model: next.id });
    if (next.input.dimensions === "none" || next.sizes !== null)
      setCustomSize(false);
    draft.change({ width: size.width });
    draft.change({ height: size.height });
    draft.change({ durationSeconds: nextDraft.durationSeconds });
    draft.change({ voice: nextDraft.voice });
    draft.change({
      generateAudio: nextDraft.generateAudio,
      useVirtualAvatar: nextDraft.useVirtualAvatar,
    });
    // Audio takes no references; leaving pictures for it drops them.
    if (next.kind === "audio") draft.change({ references: [] });
    if (next.input.steps === "fixed" || !draft.edited("steps"))
      draft.change({ steps: nextDraft.steps });
  };
  const isAudio = selected?.kind === "audio";
  const [lightboxKey, setLightboxKey] = useState<string | null>(null);
  const referenceTray = useRef<HTMLDivElement>(null);
  const referenceCount = isAudio ? 0 : values.references.length;
  const audioChoices = audioOptionsOf(audioModelsOf(models));
  // The picture model to return to when the Audio key is pressed again.
  const lastPicture = useRef<string | null>(null);
  if (selected !== undefined && selected.kind !== "audio")
    lastPicture.current = selected.id;
  const toggleAudio = () => {
    const target = isAudio
      ? (modelFor(models, lastPicture.current ?? "") ??
        modelFor(models, DEFAULT_MODEL_ID) ??
        pictureModels(models).at(0))
      : modelFor(models, audioChoices.at(0)?.id ?? "");
    if (target) applyModel(target);
  };
  const audioMode = selected !== undefined ? audioModeOfModel(selected) : null;
  // Opening Music picks a music model; leaving gives the picture model back,
  // unless the composer was already making audio.
  const sawMusic = useRef(false);
  const switchedForMusic = useRef(false);
  useEffect(() => {
    if (audioChoices.length === 0 || sawMusic.current === music) return;
    sawMusic.current = music;
    if (!music) {
      if (switchedForMusic.current && isAudio) toggleAudio();
      switchedForMusic.current = false;
      return;
    }
    if (audioMode === "music") return;
    const target = modelFor(
      models,
      modelsForAudioMode(audioChoices, "music").at(0)?.id ?? "",
    );
    if (!target) return;
    switchedForMusic.current = !isAudio;
    applyModel(target);
  });
  const audioInMode =
    audioMode === null ? [] : modelsForAudioMode(audioChoices, audioMode);
  const speechPlan =
    audioMode === "voice"
      ? planSpeech({ prompt: values.prompt, saved: characters })
      : null;
  const audioControls =
    selected?.audio == null || audioMode === null ? null : (
      <Suspense fallback={null}>
        <AudioModeControl
          disabled={submitting}
          modes={availableAudioModes(audioChoices)}
          value={audioMode}
          onChange={(mode) => {
            const next = modelFor(
              models,
              modelsForAudioMode(audioChoices, mode).at(0)?.id ?? "",
            );
            if (next) applyModel(next);
          }}
        />
        {audioInMode.length > 1 ? (
          <AudioModelMenu
            disabled={submitting}
            models={audioInMode}
            value={selected.id}
            onChange={(id) => {
              const next = modelFor(models, id);
              if (next) applyModel(next);
            }}
          />
        ) : null}
        {selected.audio.mode === "speech" ? (
          <AudioVoiceMenu
            disabled={submitting}
            voices={selected.audio.voices}
            lockedLabel={
              speechPlan?.kind === "ready" && speechPlan.voice
                ? `${speechPlan.voice.name}'s voice`
                : undefined
            }
            value={values.voice ?? selected.audio.defaultVoiceId ?? ""}
            onChange={(voice) => {
              draft.change({ voice: voice });
            }}
          />
        ) : null}
        {selected.audio.seconds === null ? null : (
          <AudioLengthMenu
            disabled={submitting}
            seconds={selected.audio.seconds}
            value={values.durationSeconds ?? selected.audio.seconds.default}
            onChange={(seconds) => {
              draft.change({ durationSeconds: seconds });
            }}
          />
        )}
      </Suspense>
    );
  const referenceKey = (reference: (typeof values.references)[number]) =>
    JSON.stringify([reference.computerId ?? computerId, reference.path]);
  const referenceThumbnail = (reference: (typeof values.references)[number]) =>
    computerId !== null && isReferenceOnComputer(reference, computerId)
      ? referenceImages.find((image) => image.path === reference.path)
      : undefined;
  // The slot a reference fills: its video role, else the name `@imageN` gives it.
  const slotLabel = (index: number) => {
    const role = shownReferences[index]?.role;
    return role === undefined
      ? `@${referenceLabel(referenceLabels[index] ?? index + 1)}`
      : REFERENCE_ROLE_LABELS[role];
  };
  const lightboxSlides = values.references.flatMap(
    (reference, index): ReferenceSlide[] => {
      const thumbnail = referenceThumbnail(reference);
      return thumbnail === undefined
        ? []
        : [
            {
              key: referenceKey(reference),
              label: slotLabel(index),
              name: reference.path.split("/").at(-1) ?? reference.path,
              url: thumbnail.url,
            },
          ];
    },
  );
  const lightboxIndex = lightboxSlides.findIndex(
    (slide) => slide.key === lightboxKey,
  );
  return (
    <ComposerShell
      aria-label={isAudio ? "Audio generation" : "Image generation"}
      data-generation-form
      data-composer-collapsed={layout.collapsed ? "" : undefined}
      data-composer-fullscreen={layout.fullscreen ? "" : undefined}
      attachments={
        !isAudio && values.references.length > 0 ? (
          <>
            <div
              ref={referenceTray}
              className="prints-reference-tray"
              aria-label="Image references"
              data-over-limit={referencesOver ? "" : undefined}
              title={`${String(values.references.length)} / ${String(referenceLimit)} references`}
            >
              {values.references.map((reference, index) => {
                const thumbnail = referenceThumbnail(reference);
                const role = shownReferences[index]?.role;
                const next = nextReferenceRole(roles, shownReferences, index);
                return (
                  <div
                    className="prints-reference-tile"
                    data-reference-chip
                    key={referenceKey(reference)}
                    title={
                      reference.computerId === undefined
                        ? reference.path
                        : `${reference.computerId}:${reference.path}`
                    }
                  >
                    {thumbnail ? (
                      <button
                        type="button"
                        className="prints-reference-face prints-reference-open mask mask-squircle"
                        aria-label={`Enlarge ${slotLabel(index)}: ${reference.path.split("/").at(-1) ?? reference.path}`}
                        aria-haspopup="dialog"
                        data-reference-key={referenceKey(reference)}
                        onClick={() => {
                          setLightboxKey(referenceKey(reference));
                        }}
                      >
                        <img
                          src={thumbnail.url}
                          alt={reference.path.split("/").at(-1)}
                        />
                      </button>
                    ) : (
                      <div className="prints-reference-face mask mask-squircle">
                        <span>
                          {referenceLabel(referenceLabels[index] ?? index + 1)}
                        </span>
                      </div>
                    )}
                    <span
                      className="prints-reference-label"
                      data-reference-label
                    >
                      {referenceLabel(referenceLabels[index] ?? index + 1)}
                    </span>
                    {role === undefined ? null : next === undefined ? (
                      <span
                        className="prints-reference-role"
                        data-reference-role={role}
                      >
                        {REFERENCE_ROLE_LABELS[role]}
                      </span>
                    ) : (
                      <Button
                        size="xs"
                        variant="ghost"
                        type="button"
                        className="prints-reference-role"
                        data-reference-role={role}
                        aria-label={`Reference ${String(index + 1)}: ${REFERENCE_ROLE_LABELS[role]}. Use as ${REFERENCE_ROLE_LABELS[next]}`}
                        title={`Use as ${REFERENCE_ROLE_LABELS[next]}`}
                        onClick={() => {
                          draft.change({
                            references: shownReferences.map((item, at) =>
                              at === index ? { ...item, role: next } : item,
                            ),
                          });
                        }}
                      >
                        {REFERENCE_ROLE_LABELS[role]}
                      </Button>
                    )}
                    <IconButton
                      icon={<X />}
                      className="prints-reference-remove"
                      aria-label={`Remove reference ${String(index + 1)}`}
                      onClick={() => {
                        draft.change({
                          references: values.references.filter(
                            (_item, at) => at !== index,
                          ),
                        });
                      }}
                    />
                  </div>
                );
              })}
            </div>
            <DeferredPanel active={lightboxIndex >= 0}>
              <ReferenceLightbox
                slides={lightboxSlides}
                index={lightboxIndex < 0 ? null : lightboxIndex}
                onIndexChange={(next) => {
                  setLightboxKey(lightboxSlides[next]?.key ?? null);
                }}
                onClose={() => {
                  setLightboxKey(null);
                }}
                returnFocusTo={(key) =>
                  [
                    ...(referenceTray.current?.querySelectorAll<HTMLElement>(
                      "[data-reference-key]",
                    ) ?? []),
                  ].find(
                    (thumbnail) => thumbnail.dataset.referenceKey === key,
                  ) ?? null
                }
              />
            </DeferredPanel>
          </>
        ) : undefined
      }
      input={
        <>
          <form
            aria-busy={submitting}
            onSubmit={(event) => {
              event.preventDefault();
              void onSubmit();
            }}
          >
            <div
              className="prints-prompt"
              data-guidance-placeholder={placeholderGuidance ? "" : undefined}
              id={regionId}
              ref={promptRef}
              // Load the "/" and "@" menus before the first key that needs them.
              onFocusCapture={() => {
                void import("./media-completion-sheets.js");
              }}
            >
              {slash.slashOpen ? (
                <Suspense fallback={null}>
                  <MediaSlashSheet
                    index={slash.slashIndex}
                    listId={slashListId}
                    matches={slash.slashMatches}
                    onHighlight={slash.highlightSlash}
                    onPick={pickSlash}
                  />
                </Suspense>
              ) : null}
              {!slash.slashOpen && mentions.matches.length > 0 ? (
                <Suspense fallback={null}>
                  <MediaMentionSheet
                    images={referenceImages}
                    index={mentions.index}
                    listId={mentionListId}
                    matches={mentions.matches}
                    onHighlight={mentions.highlight}
                    onPick={(at) => {
                      const next = mentions.complete(at);
                      if (next !== null) draft.change({ prompt: next });
                    }}
                  />
                </Suspense>
              ) : null}
              <MediaComposerTextarea
                caretRequest={mentions.caretRequest}
                layout={layout}
                onOver={notifyGenerationFailure}
                onOverflow={setOverflowing}
                menu={
                  slash.slashOpen
                    ? {
                        open: slash.slashMatches.length > 0,
                        listId: slashListId,
                        selected: slash.slashIndex,
                      }
                    : {
                        open: mentions.matches.length > 0,
                        listId: mentionListId,
                        selected: mentions.index,
                      }
                }
                mentionCount={slash.slashOpen ? 0 : mentions.matches.length}
                onCaret={mentions.setCaret}
                onMentionDismiss={mentions.dismiss}
                onMentionMove={mentions.move}
                onMentionPick={() => {
                  const next = mentions.complete(mentions.index);
                  if (next !== null) draft.change({ prompt: next });
                }}
                disabled={composerDisabled || submitting}
                maxLength={selected?.maxPromptLength}
                addedLength={addedLength}
                onChange={(value) => {
                  draft.change({ prompt: value });
                }}
                onSend={onSubmit}
                onSlashMove={slash.moveSlash}
                onSlashPick={() => {
                  pickSlash(slash.slashIndex);
                }}
                placeholder={
                  placeholderGuidance
                    ? guidanceText(placeholderGuidance)
                    : selected?.audio?.mode === "speech"
                      ? "What should it say?"
                      : selected?.audio?.mode === "music"
                        ? "Describe the music"
                        : "What are we making?"
                }
                slashCount={slash.slashMatches.length}
                value={values.prompt}
              />
              {mentioned.length > 0 || mentionedTokens.length > 0 ? (
                <div className="prints-composer-notes">
                  <MediaMentionTokens tokens={mentionedTokens} />
                  {mentioned.length > 0 ? (
                    <span
                      className="prints-reference-count"
                      data-generation-characters
                    >
                      {`Characters: ${mentioned.map((entry) => entry.name).join(", ")}`}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </form>
          {guidance && !placeholderGuidance ? (
            <div
              className="prints-composer-guidance"
              role="status"
              data-composer-guidance
            >
              <span>{guidanceText(guidance)}</span>
              {guidance.actions?.map((action) => (
                <Button
                  key={action.label}
                  variant="ghost"
                  size="xs"
                  onClick={action.run}
                >
                  {action.label}
                </Button>
              ))}
            </div>
          ) : null}
        </>
      }
      row={{
        controls: (
          <>
            {layout.fullscreen ? null : (
              <KeycapButton
                aria-controls={regionId}
                aria-expanded={!layout.collapsed}
                aria-label={
                  layout.collapsed ? "Expand composer" : "Collapse composer"
                }
                data-composer-collapse
                icon={layout.collapsed ? <ChevronUp /> : <ChevronDown />}
                label={null}
                onClick={() => {
                  layout.setCollapsed(!layout.collapsed);
                }}
                onMouseDown={(event) => {
                  // Keep the caret in the prompt when the key is clicked.
                  event.preventDefault();
                }}
                title={
                  layout.collapsed ? "Expand composer" : "Collapse composer"
                }
              />
            )}
            {layout.collapsed && referenceCount > 0 ? (
              <span
                aria-label={`${String(referenceCount)} ${referenceCount === 1 ? "reference" : "references"} attached`}
                className="prints-composer-count"
                data-composer-count
                role="img"
                title={`${String(referenceCount)} ${referenceCount === 1 ? "reference" : "references"} attached`}
              >
                <ImageIcon aria-hidden="true" />
                {referenceCount}
              </span>
            ) : null}
            {layout.coarse && overflowing && !layout.collapsed ? (
              <KeycapButton
                aria-label="Open full-screen editor"
                data-composer-expand
                icon={<Maximize2 />}
                label={null}
                onClick={() => {
                  layout.setFullscreen(true);
                  promptRef.current?.querySelector("textarea")?.focus();
                }}
                title="Open full-screen editor"
              />
            ) : null}
            {placeholderGuidance
              ? placeholderGuidance.actions?.map((action) => (
                  <Button
                    key={action.label}
                    variant="ghost"
                    size="xs"
                    onClick={action.run}
                  >
                    {action.label}
                  </Button>
                ))
              : null}
            {isAudio ? null : actions}
            {audioChoices.length > 0 ? (
              <KeycapButton
                aria-label="Audio"
                data-generation-audio-key
                icon={<AudioLines />}
                label={null}
                pressed={isAudio}
                tone={isAudio ? "accent" : "neutral"}
                title={isAudio ? "Back to pictures" : "Make audio"}
                disabled={modelsLoading || !mediaCapability}
                onClick={() => {
                  toggleAudio();
                  if (!music) return;
                  switchedForMusic.current = false;
                  onLeaveMusic();
                }}
              />
            ) : null}
            {isAudio ? (
              audioControls
            ) : (
              <GenerationModelKey
                // An audio model is among the choices: have its controls ready.
                onOpen={() => {
                  void import("./audio-composer-controls.js");
                }}
                compact={layout.coarse}
                models={pictureModels(models)}
                emptyLabel={
                  computerId === null
                    ? "Choose a Computer"
                    : modelsLoading
                      ? "Loading models…"
                      : "Models unavailable"
                }
                disabled={modelsLoading || !mediaCapability}
                onChange={(id) => {
                  const next = modelFor(models, id);
                  if (next) applyModel(next);
                }}
                value={values.model}
              />
            )}
            {computerId && mediaDirectory ? (
              <span
                className="sr-only"
                data-generation-computer
                title="Where new prints are saved"
              >
                Saved in your Prints folder
              </span>
            ) : null}
          </>
        ),
        action: (
          <span className="prints-generate-action">
            <GeneratePrice quote={quote} />
            <GenerateButton
              busy={submitting}
              draft={values.prompt}
              disabled={
                !mediaCapability ||
                modelsLoading ||
                models.length === 0 ||
                submitting
              }
              disabledReason={promptOverReason}
              label={generateActionLabel(selected)}
              onGenerate={() => {
                void onSubmit();
              }}
              promptOver={promptOver}
            />
          </span>
        ),
        items: isAudio
          ? []
          : [
              {
                id: "settings",
                accessibleLabel: "Generation settings",
                title: "Settings",
                label: (
                  <span className="prints-settings-chip">
                    <SlidersHorizontal
                      aria-hidden="true"
                      className="size-[var(--stipe-icon-size-sm)]"
                    />
                    <span className="prints-settings-chip-text">
                      {summary.length > 0 ? summary.join(" · ") : "Settings"}
                    </span>
                  </span>
                ),
                content: settings,
              },
            ],
        openId: settingsOpen ? "settings" : null,
        onOpenChange: (id) => {
          setSettingsOpen(id === "settings");
        },
      }}
    >
      <ComposerResizeHandle layout={layout} />
      <div className="prints-composer-editor-bar" data-composer-editor-bar>
        <span>Prompt</span>
        <KeycapButton
          data-composer-done
          label="Done"
          onClick={() => {
            layout.setFullscreen(false);
            promptRef.current?.querySelector("textarea")?.focus();
          }}
        />
      </div>
      {style.dialog}
      {characterDialog({
        open: charactersOpen,
        onOpenChange: setCharactersOpen,
      })}
    </ComposerShell>
  );
}

export function MediaPane({
  connection,
}: {
  connection: MediaConnection | null;
}): React.JSX.Element {
  const pane = useRef<HTMLElement>(null);
  const connectionRef = useRef(connection);
  connectionRef.current = connection;
  const [section, setSection] = useState<LibrarySection>("library");
  const music = section === "music";
  const folder = useMediaFolder(connection?.app ?? null, section);
  const player = useCreateAudioPlayer(notifyTrackFailure);
  const playerShown = useAudioPlayerState(player, hasTrack);
  // A queue belongs to the Computer its files are on.
  useEffect(
    () => () => {
      player.close();
    },
    [player, connection?.app, folder.computerId],
  );
  // The host says up front whether a provider is connected; no send is wasted finding out.
  const appContext = useAppContext(connection?.app ?? null);
  const mediaSetupMissing = appContext?.setup?.media === "missing";
  const computersUnknown =
    folder.computerId === null && appContext?.teamHasComputers === null;
  const [setupWaiting, setSetupWaiting] = useState(false);
  const [setupUnavailable, setSetupUnavailable] = useState(false);
  const openMediaSetup = () => {
    const app = connection?.app;
    if (!app) return;
    setSetupWaiting(true);
    setSetupUnavailable(false);
    app.ui.openSetup("media").then(
      (outcome) => {
        setSetupWaiting(false);
        if (outcome === "unavailable") {
          setSetupUnavailable(true);
          notifyPrintsError(
            "Image setup is unavailable on this host.",
            "prints-image-setup",
          );
        }
      },
      (cause: unknown) => {
        setSetupWaiting(false);
        setSetupUnavailable(true);
        reportCatchFailure("open-media-setup", cause);
        notifyPrintsError(
          failureMessage("Image setup could not open", cause),
          "prints-image-setup",
        );
      },
    );
  };
  const setupHint = setupUnavailable ? (
    <>
      <a href={setupGuideUrl} target="_blank" rel="noreferrer">
        Open the image setup guide
      </a>
      .
    </>
  ) : (
    "Image generation isn’t set up yet."
  );
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [activityInset, setActivityInset] = useState<number | undefined>();
  const dismissed = useNoticeDismissals(
    connection?.app ?? null,
    folder.computerId,
  );
  const [infoImage, setInfoImage] = useState<GalleryImage | null>(null);
  const [viewerKey, setViewerKey] = useState<string | null>(null);
  const [viewerFocus, setViewerFocus] = useState<MediaFocus>();
  const viewerCloseSequence = useRef(0);
  useEffect(() => {
    setInfoImage(null);
    setViewerKey(null);
    setViewerFocus(undefined);
  }, [connection, folder.computerId, folder.path]);
  const mediaDirectory = folder.path;
  const [sort, setSort] = useState<GallerySort>("newest");
  const [show, setShow] = useState<GalleryShow>("all");
  const arrangement = useMemo(
    () =>
      music ? ({ sort: "newest", show: "audio" } as const) : { sort, show },
    [music, sort, show],
  );
  // The toolbar reads and saves the person's size; the wall follows it.
  const [tileSize, setTileSize] = useState<TileSize>("m");
  const galleryMedia = useGalleryMedia(connection, folder, arrangement);
  const {
    gallery,
    images,
    failed,
    loading,
    gallerySlots,
    canBrowse,
    canRead,
    canWrite,
    reserveSlot,
    failSlot,
    clearSlotError,
    removeSlot,
    addComputerFile,
    retryFile,
    uploads,
    uploadFiles,
  } = galleryMedia;
  const libraryVisible =
    connection !== null && folder.destination !== null && canBrowse && canRead;
  const library = useLibrary({
    app: connection?.app ?? null,
    destination: folder.destination,
    views: folder.views,
    section,
    setView: folder.setView,
    entries: gallery.entries,
    canWrite,
  });
  // Episodes is its own view beside the Library's sections, not a list of prints.
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [episodePlace, setEpisodePlace] = useState<EpisodePlace>({});
  const [episodeCount, setEpisodeCount] = useState<string | null>(null);
  useEffect(() => {
    setEpisodePlace({});
  }, [connection, folder.computerId, folder.destination]);
  const openSection = (next: LibrarySection) => {
    library.setSelecting(false);
    setInfoImage(null);
    setEpisodesOpen(false);
    setSection(next);
  };
  const openEpisodes = () => {
    library.setSelecting(false);
    setInfoImage(null);
    setSection("library");
    setEpisodesOpen(true);
  };
  const episodes = episodesOpen && libraryVisible;
  /** Up one level: a shot's board, or the board's list. */
  const episodeBack = () => {
    const { episode, shot } = episodePlace;
    setEpisodePlace(shot ? { episode } : {});
    return episode !== undefined;
  };
  useEffect(() => {
    if (folder.computerId === null || library.hidden.size === 0) return;
    const computerId = folder.computerId;
    player.drop(
      new Set([...library.hidden].map((path) => trackId(computerId, path))),
    );
  }, [player, library.hidden, folder.computerId]);
  /** The wide rail and the narrow Collections window edit the same tree. */
  const treeEdits = {
    onDrop: (paths: readonly string[], target: RelativeFolder | undefined) => {
      void library.move(paths, target);
    },
    onRename: (path: string, name: string) => {
      void library.move(
        [path],
        library.folderOf(folder.destination ?? "", path),
        { name },
      );
    },
    onMoveRows: library.setMoving,
    gone: library.gone,
  };
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(true);
  const paneWidth = usePaneWidth(pane);
  const railVisible = paneWidth >= libraryRailFrom && railOpen;
  // Nothing to select in an empty library; Select lives in the window header.
  const selectable =
    library.selecting ||
    gallery.entries.length > 0 ||
    galleryMedia.gallery.folders.length > 0;
  // The host owns the only view row. Keep folder paths in its bounded trail;
  // every ancestor remains reachable through the Collections tree. Without the
  // rail, the trail also says when All prints or Favorites is open.
  const path = (
    folder.view.kind === "folder"
      ? folder.view.folder !== undefined
      : !railVisible && !(music && folder.view.kind === "all")
  )
    ? library.crumbs
    : [];
  const headerPath =
    path.length > APP_NAVIGATION_CRUMBS_MAX
      ? [path[0], ...path.slice(1 - APP_NAVIGATION_CRUMBS_MAX)]
      : path;
  const episodeCrumbs = [
    episodePlace.episode ? { id: "episodes", label: "Episodes" } : null,
    episodePlace.episode
      ? { id: "episode", label: episodePlace.episode.name }
      : null,
    episodePlace.shot ? { id: "shot", label: episodePlace.shot.name } : null,
  ].flatMap((crumb) =>
    crumb
      ? [{ ...crumb, label: crumb.label.slice(0, APP_NAVIGATION_LABEL_MAX) }]
      : [],
  );
  useHostNavigation(libraryVisible ? connection.app.window.navigation : null, {
    canGoBack: episodesOpen
      ? episodePlace.episode !== undefined
      : library.history.canGoBack,
    canGoForward: !episodesOpen && library.history.canGoForward,
    views: [
      { id: "library", label: "Library" },
      { id: "music", label: "Music" },
      { id: "episodes", label: "Episodes" },
    ],
    view: episodesOpen ? "episodes" : section,
    onView: (id) => {
      if (id === "library" || id === "music") openSection(id);
      else if (id === "episodes") {
        // Choosing the open view again goes back to its list.
        if (episodesOpen) setEpisodePlace({});
        openEpisodes();
      }
    },
    crumbs: episodesOpen
      ? episodeCrumbs
      : headerPath.map((crumb, index) => ({
          id: `folder-${String(index)}`,
          label: crumb.label.slice(0, APP_NAVIGATION_LABEL_MAX),
        })),
    onCrumb: (id) => {
      if (episodesOpen) {
        if (id === "episodes") setEpisodePlace({});
        else if (id === "episode")
          setEpisodePlace(({ episode }) => ({ episode }));
        return;
      }
      // All prints and Favorites are one level: their crumb leads nowhere.
      if (folder.view.kind !== "folder") return;
      const crumb = headerPath.find(
        (_crumb, index) => `folder-${String(index)}` === id,
      );
      if (crumb)
        library.history.open({
          kind: "folder",
          folder: crumb.id === "" ? undefined : crumb.id,
        });
    },
    primary: episodesOpen
      ? []
      : [
          {
            id: "collections",
            label: "Collections",
            icon: "folder" as const,
            hint: railVisible ? "Hide collections" : "Show collections",
          },
          ...(selectable && !music ? [{ id: "select", label: "Select" }] : []),
        ],
    onAction: (id) => {
      if (id === "select") library.setSelecting(!library.selecting);
      else if (id === "collections") {
        if (paneWidth >= libraryRailFrom) setRailOpen((open) => !open);
        else setFoldersOpen(true);
      }
    },
    onBack: episodesOpen ? episodeBack : library.history.back,
    onForward: library.history.forward,
  });
  const [progressNow, setProgressNow] = useState(Date.now);
  const hasVideoSlot = gallerySlots.some(
    (slot) => slot.startedAt !== undefined && !slot.resolved && !slot.error,
  );
  useEffect(() => {
    if (!hasVideoSlot) return;
    const timer = setInterval(() => {
      setProgressNow(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [hasVideoSlot]);
  const printNavigation = usePrintNavigation(
    connection,
    (path, selectedConnection, computerId) => {
      gallery.refresh();
      return addComputerFile(path, selectedConnection, computerId);
    },
  );
  useLayoutEffect(() => {
    setViewerFocus(undefined);
    if (printNavigation.target) {
      // The opened print is found on the wall, whatever kind it is.
      setSection("library");
      // Reset before Mosaic's passive focus callback opens a cached output.
      setInfoImage(null);
      setViewerKey(null);
    }
  }, [printNavigation.target]);
  useEffect(() => {
    if (printNavigation.error)
      notifyPrintsError(
        "Could not open this print. It may no longer be available on this Computer.",
        "prints-navigation-error",
      );
  }, [printNavigation.error]);
  // A failed read of the folder or of the open view says why, once, in the wall.
  const wallFailure = folder.failure ?? gallery.error;
  const wallFailureMessage =
    wallFailure === null
      ? undefined
      : folder.failure !== null || wallFailure instanceof ReadDeadlineError
        ? readFailureMessage(wallFailure)
        : failureCause(wallFailure);
  const retryWall = folder.failure !== null ? folder.recheck : gallery.refresh;
  const navigationListed = gallery.entries.some(
    (entry) => entry.path === printNavigation.target?.path,
  );
  useEffect(() => {
    if (printNavigation.target && !navigationListed && gallery.nextPageReady) {
      gallery.loadMore();
    }
  }, [
    printNavigation.target,
    navigationListed,
    gallery.nextPageReady,
    gallery.loadMore,
  ]);
  const navigationImage = images.find(
    (image) =>
      image.source.kind === "computer" &&
      image.source.computerId === printNavigation.target?.computerId &&
      image.source.path === printNavigation.target.path,
  );
  const promptStyles = usePromptStyles(connection?.app ?? null);
  const promptCharacters = usePromptCharacters(connection?.app ?? null);
  /** Slots whose run saved and now wait for the picture to decode. */
  const [previewLoading, setPreviewLoading] = useState<ReadonlySet<string>>(
    new Set(),
  );
  // Another window (or one closed just after saving) may have put the picture
  // on the wall already: the file is the result, so nothing is unfinished.
  const savedPaths = useMemo(
    () => new Set(gallery.entries.map((entry) => entry.path)),
    [gallery.entries],
  );
  const generation = useMediaGeneration({
    connection,
    folder,
    savedPaths,
    styles: promptStyles.styles,
    characters: promptCharacters.characters,
    charactersReady: promptCharacters.ready,
    effects: {
      reserve: (slot) => {
        setPreviewLoading((keys) => {
          if (!keys.has(slot.key)) return keys;
          const next = new Set(keys);
          next.delete(slot.key);
          return next;
        });
        reserveSlot(slot);
      },
      failed: failSlot,
      release: removeSlot,
      notifyFailure: notifyGenerationFailure,
      saved: ({ result }, selectedConnection) => {
        setPreviewLoading((keys) =>
          new Set(keys).add(
            `${result.destination.computerId}:${result.destination.path}`,
          ),
        );
        if (canRead)
          void addComputerFile(
            result.destination.path,
            selectedConnection,
            result.destination.computerId,
          );
        else
          failSlot(
            `${result.destination.computerId}:${result.destination.path}`,
            "Image saved, but this App cannot read its preview.",
          );
      },
    },
  });
  const {
    state: generationState,
    models,
    modelsLoading,
    modelsError,
    canGenerate,
    mediaCapability,
    pendingGenerations,
    activeGenerations,
    recoveryError,
  } = generation;
  const modelsRef = useRef(models);
  const generationRef = useRef(generation);
  generationRef.current = generation;
  const scrollRef = useRef<HTMLDivElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const pasteSequence = useRef(0);
  /** Why an iterated draft differs from its print, while it keeps that model. */
  const [iterationNotice, setIterationNotice] = useState<{
    model: string;
    message: string;
  } | null>(null);
  const referenceLabelsRef = useRef<readonly number[]>([]);
  const generationSubmit = useRef<GenerationSubmit>((draft) =>
    generation.submit(draft, referenceLabelsRef.current),
  );
  generationSubmit.current = async (draft) => {
    const sentFrom = connectionRef.current;
    try {
      // Money is spent on send, so the price is on screen first.
      await quote.priced(quoteSettingsOf(draft));
    } catch (cause) {
      notifyPrintsError(
        `Nothing was sent: ${readFailureMessage(cause)} Generate again to send without a price.`,
        "prints:price",
      );
      return false;
    }
    if (connectionRef.current !== sentFrom) return false;
    const accepted = await generationRef.current.submit(
      draft,
      referenceLabelsRef.current,
    );
    if (accepted) setIterationNotice(null);
    return accepted;
  };
  const {
    actions: draft,
    values,
    submitting,
  } = useGenerationDraft(generationSubmit.current);
  const loadDraft = (next: GenerationDraft) => {
    draft.change({
      model: next.model,
      width: next.width,
      height: next.height,
      steps: next.steps,
      durationSeconds: next.durationSeconds,
      generateAudio: next.generateAudio,
      useVirtualAvatar: next.useVirtualAvatar,
      prompt: next.prompt,
      references: next.references,
      style: next.style,
      destination: undefined,
    });
  };
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const referenceLabels = useReferenceLabels(
    values.references,
    values.prompt,
    folder.computerId,
  );
  referenceLabelsRef.current = referenceLabels;
  // What the host would charge for this draft, asked while the form settles.
  const selectedModel = modelFor(models, values.model);
  const quoteSettingsOf = (draft: GenerationDraft) =>
    quoteSettingsFor({
      draft,
      model: modelFor(models, draft.model),
      styleText: promptStyles.styles.find((entry) => entry.name === draft.style)
        ?.text,
      characters: promptCharacters.characters,
      charactersReady: promptCharacters.ready,
      labels: referenceLabelsRef.current,
      computerId: folder.computerId,
    });
  const quoteSettings = quoteSettingsOf(values);
  const quote = useGenerationQuote(generation.session, quoteSettings);
  const aiCharacterReferences =
    selectedModel?.video?.provider === "seedance"
      ? (quoteSettings?.references ?? values.references)
      : [];
  const aiCharacterDefault = useGeneratedReferenceDefault(
    connection?.app ?? null,
    folder.computerId,
    aiCharacterReferences,
  );
  const commandApp = connection?.app;
  useEffect(() => {
    if (!commandApp) return;
    return registerGenerationCommands(commandApp, {
      readDraft: () => draftRef.current.read().values,
      readModels: () => modelsRef.current,
      setDraft: (patch) => {
        const current = draftRef.current;
        if (patch.model !== undefined) {
          const model = modelFor(modelsRef.current, patch.model);
          if (!model) throw new Error("Choose a model from the list.");
          const modelDraft = draftForModel(current.read().values, model);
          const previousModel = modelFor(
            modelsRef.current,
            current.read().values.model,
          );
          const size = sizeForModel(
            current.read().values,
            model,
            previousModel,
          );
          current.change({ model: modelDraft.model });
          current.change({ width: size.width });
          current.change({ height: size.height });
          current.change({ steps: modelDraft.steps });
          current.change({ durationSeconds: modelDraft.durationSeconds });
          current.change({
            generateAudio: modelDraft.generateAudio,
            useVirtualAvatar: modelDraft.useVirtualAvatar,
          });
        }
        if (patch.generateAudio !== undefined)
          current.change({ generateAudio: patch.generateAudio ?? undefined });
        if (patch.destination !== undefined)
          current.change({ destination: patch.destination ?? undefined });
        if (patch.height !== undefined)
          current.change({ height: patch.height });
        if (patch.prompt !== undefined)
          current.change({ prompt: patch.prompt });
        if (patch.references !== undefined)
          current.change({ references: patch.references });
        if (patch.steps !== undefined)
          current.change({ steps: patch.steps ?? undefined });
        if (patch.style !== undefined)
          current.change({ style: patch.style ?? undefined });
        if (patch.width !== undefined) current.change({ width: patch.width });
      },
      submit: () => {
        if (draftRef.current.read().submitting) return Promise.resolve(false);
        return draftRef.current.submit();
      },
    });
  }, [commandApp]);
  useEffect(() => {
    modelsRef.current = models;
  }, [models]);
  useEffect(() => {
    if (models.length === 0 || modelsError) return;
    const first =
      models.find((model) => model.id === DEFAULT_MODEL_ID) ??
      pictureModels(models).at(0) ??
      models[0];
    if (!draft.edited("model")) {
      const next = draftForModel(draft.read().values, first);
      draft.change({ model: next.model });
      if (!draft.edited("width")) draft.change({ width: next.width });
      if (!draft.edited("height")) draft.change({ height: next.height });
      if (!draft.edited("steps")) draft.change({ steps: next.steps });
    }
  }, [draft, modelsError, models]);

  const references = values.references;
  const referenceLimit = selectedModel?.input.maxReferences ?? 0;
  // Keep gallery data stable while the composer changes. Actions still use
  // the current connection and operation callbacks when invoked.
  const galleryActions = useRef({
    addComputerFile,
    retryPath: generation.retryPath,
    uploads,
  });
  galleryActions.current = {
    addComputerFile,
    retryPath: generation.retryPath,
    uploads,
  };
  const selectedImageKey = navigationImage
    ? galleryImageKey(navigationImage)
    : null;
  const items = useMemo<MediaMasonryItem[]>(
    () =>
      images.map((image) => ({
        key: galleryImageKey(image),
        selected: galleryImageKey(image) === selectedImageKey,
        path:
          image.source.kind === "computer"
            ? image.source.path
            : image.file.name,
        referenced: references.some(
          (reference) =>
            image.source.kind === "computer" &&
            isReferenceOnComputer(reference, image.source.computerId) &&
            reference.path === image.source.path,
        ),
        referenceDisabled:
          references.length >= referenceLimit &&
          !references.some(
            (reference) =>
              image.source.kind === "computer" &&
              isReferenceOnComputer(reference, image.source.computerId) &&
              reference.path === image.source.path,
          ),
        onToggleReference:
          image.source.kind === "computer" &&
          referenceLimit > 0 &&
          !isAudioPath(image.source.path)
            ? () => {
                if (image.source.kind !== "computer") return;
                const path = image.source.path;
                const computerId = image.source.computerId;
                const referenced = references.some(
                  (reference) =>
                    isReferenceOnComputer(reference, computerId) &&
                    reference.path === path,
                );
                draft.change({
                  references: referenced
                    ? references.filter(
                        (reference) =>
                          !isReferenceOnComputer(reference, computerId) ||
                          reference.path !== path,
                      )
                    : [...references, { path }],
                });
              }
            : undefined,
        onInfo: () => {
          setInfoImage(image);
        },
        url: image.url,
        savedCopy:
          image.source.kind === "computer" && image.source.savedCopy === true,
        width: image.width,
        height: image.height,
        onOpen: () => {
          setInfoImage(null);
          setViewerKey(galleryImageKey(image));
        },
      })),
    [images, references, referenceLimit, draft, selectedImageKey],
  );
  // Directory rows reserve space immediately. Masonic mounts only visible cells;
  // each mounted placeholder admits its native file query.
  const listedItems = useMemo<MediaMasonryItem[]>(() => {
    const computerId = folder.computerId;
    if (!computerId) return items;
    const ready = new Map(items.map((item) => [item.key, item]));
    // A deleted print leaves the wall at once, while its undo window is open.
    const listed = gallery.entries.filter(
      (entry) => !library.hidden.has(entry.path),
    );
    const rows = listed.map((entry) => {
      const key = `${computerId}:${entry.path}`;
      const row = ready.get(key) ?? {
        key,
        path: entry.path,
        width: 1,
        height: 1,
        url: "",
        pending: true,
        pendingLabel: "Loading print…",
        onOpen: () => undefined,
        onVisible: () => {
          gallery.loadFile(entry.path);
        },
        error: failed.includes(entry.name)
          ? (gallery.failureCauses.get(entry.path) ??
            "Could not load this print.")
          : undefined,
      };
      return {
        ...row,
        onRetry: () => {
          retryFile(entry.path);
        },
      };
    });
    const keys = new Set(rows.map((item) => item.key));
    // A navigated output belongs to its directory page, never an appended tail.
    return [
      ...rows,
      ...items.filter(
        (item) =>
          !keys.has(item.key) &&
          item.key !== selectedImageKey &&
          !library.hidden.has(item.path),
      ),
    ];
  }, [
    items,
    gallery.entries,
    gallery.loadFile,
    gallery.failureCauses,
    retryFile,
    failed,
    folder.computerId,
    selectedImageKey,
    library.hidden,
  ]);
  // An empty folder, All or Favorites says so, instead of inviting a first print.
  const libraryEmpty =
    libraryVisible && !(folder.view.kind === "folder" && !library.up)
      ? folder.view.kind === "all"
        ? {
            title: "No prints yet",
            description: "Prints in any collection of the library appear here.",
          }
        : {
            title: `Nothing in ${library.title} yet`,
            description:
              "New prints you make here land in it. You can also drop in images or move prints from another collection.",
          }
      : null;
  // The collections of the open folder show as stacks above its loose prints.
  const collectionsShown =
    !music &&
    connection !== null &&
    libraryVisible &&
    !library.selecting &&
    folder.view.kind === "folder" &&
    (gallery.folders.length > 0 || !railVisible);
  // The toolbar stays while a filter leaves nothing, so it can be undone.
  const toolbarShown =
    sort !== "newest" ||
    show !== "all" ||
    collectionsShown ||
    gallery.entries.length > 0;
  const activeRuns = [...activeGenerations].sort().join("|");
  const failedSlots = gallerySlots.filter(
    (slot) => slot.error !== undefined,
  ).length;
  const openBilling = useCallback(() => {
    const current = connectionRef.current;
    if (!current) return;
    void current.app.ui.openTeamBilling().catch((cause: unknown) => {
      reportCatchFailure("open-team-billing", cause);
      if (connectionRef.current === current)
        generationRef.current.reportRecoveryError(cause);
    });
  }, []);
  // A remembered command with no run behind it did not finish. It stays on the
  // wall as a failed tile, across reloads, until it is retried or dismissed.
  const interruptedItems = useMemo(
    () =>
      pendingGenerations
        .filter(
          (record) =>
            record.reference.computerId === folder.computerId &&
            !activeRuns.split("|").includes(record.reference.requestId) &&
            !savedPaths.has(record.input.destination.path) &&
            !gallerySlots.some(
              (slot) =>
                slot.computerId === record.reference.computerId &&
                slot.path === record.input.destination.path,
            ),
        )
        .map((record): MediaMasonryItem => ({
          key: `${record.reference.computerId}:${record.input.destination.path}`,
          path: record.input.destination.path,
          width: 1024,
          // A failed tile is at least 4:5, so its reason and buttons fit.
          height: 1280,
          url: "",
          pending: true,
          // The remembered reason stays in Activity; the tile keeps it quiet.
          error:
            record.failure !== undefined
              ? storedFailureTile(record.failure)
              : maybeUnsent(
                    modelFor(models, record.input.settings.model)?.kind,
                    record.started,
                  )
                ? UNSENT_TILE
                : UNFINISHED_TILE,
          prompt: record.typed.prompt,
          onOpen: () => undefined,
          onRetry:
            record.failure === undefined ||
            storedFailureRetryable(record.failure)
              ? () => {
                  generationRef.current.resume(record);
                }
              : undefined,
          onDismiss: () => {
            generationRef.current.discard(record);
          },
          onBilling:
            record.failure && storedFailureNeedsCredit(record.failure)
              ? openBilling
              : undefined,
        })),
    [
      pendingGenerations,
      folder.computerId,
      activeRuns,
      gallerySlots,
      savedPaths,
      models,
      openBilling,
    ],
  );
  const runAndListedItems = useMemo(
    () => [
      ...interruptedItems,
      ...galleryWithSlots(listedItems, gallerySlots, (slot) => {
        const upload = uploads.items.find((item) => item.id === slot.uploadId);
        const error =
          slot.error ??
          (upload?.status === "error" || upload?.status === "cancelled"
            ? upload.message
            : undefined);
        return {
          key: slot.key,
          path: slot.path,
          width: slot.width,
          height:
            error === undefined
              ? slot.height
              : Math.max(slot.height, slot.width * 1.25),
          url: "",
          pending: true,
          error,
          prompt:
            pendingGenerations.find(
              (record) =>
                record.reference.computerId === slot.computerId &&
                record.input.destination.path === slot.path,
            )?.typed.prompt ?? generation.promptAt(slot.path),
          pendingLabel:
            slot.delivery === "bringing-home"
              ? "Your video is made. We are bringing it home."
              : previewLoading.has(slot.key) ||
                  (slot.uploadId !== undefined && upload === undefined)
                ? "Loading preview…"
                : upload
                  ? "Uploading image…"
                  : slot.startedAt !== undefined
                    ? generationPendingLabel(
                        models.find((model) => model.kind === "video"),
                        progressNow - slot.startedAt,
                        slot.resumed,
                      )
                    : slot.pendingLabel,
          onOpen: () => undefined,
          onStop:
            error === undefined && slot.uploadId === undefined
              ? () => {
                  generationRef.current.stopPath(slot.path);
                }
              : undefined,
          onBilling:
            error &&
            generation.failures.some(
              (failure) =>
                failure.path === slot.path && failure.action === "billing",
            )
              ? openBilling
              : undefined,
          onRetry:
            error && generation.canRetryPath(slot.path) && (canRead || upload)
              ? () => {
                  clearSlotError(slot.key);
                  if (upload) {
                    galleryActions.current.uploads.retry(upload.id);
                    return;
                  }
                  if (
                    !slot.uploadId &&
                    galleryActions.current.retryPath(slot.path)
                  ) {
                    return;
                  } else if (connectionRef.current) {
                    void galleryActions.current.addComputerFile(
                      slot.path,
                      connectionRef.current,
                      slot.computerId,
                    );
                  }
                }
              : undefined,
          onDismiss: error
            ? () => {
                removeSlot(slot.key);
                if (slot.uploadId)
                  galleryActions.current.uploads.remove(slot.uploadId);
                else generationRef.current.dismissPath(slot.path);
              }
            : undefined,
        };
      }),
    ],
    [
      interruptedItems,
      pendingGenerations,
      failedSlots,
      generation.promptAt,
      previewLoading,
      listedItems,
      gallerySlots,
      generation.failures,
      openBilling,
      uploads.items,
      canRead,
      models,
      progressNow,
    ],
  );
  // Favorites lists hearted prints only: no running or failed generation, which
  // return in All prints and the folders.
  const favoritesOnly = folder.view.kind === "favorites";
  const shownItems = favoritesOnly ? listedItems : runAndListedItems;
  const wallItems = music
    ? shownItems.filter((item) => isAudioPath(item.path))
    : shownItems;
  const startersEnabled =
    !mediaSetupMissing &&
    mediaCapability &&
    canGenerate &&
    canWrite &&
    mediaDirectory !== null &&
    generationState.kind === "ready" &&
    !modelsLoading &&
    models.length > 0;
  const currentUploads = uploads.items.filter(
    (item) => item.computerId === folder.computerId,
  );
  // A refused admission, then one entry per failed run so none hides another.
  const generationErrors = [
    ...(generationState.kind === "error" && modelsError === null
      ? [
          {
            key: "generation:draft",
            mediaKind: generationState.mediaKind,
            message: generationState.message,
            billing:
              generationState.action === "billing" ? openBilling : undefined,
          },
        ]
      : []),
    ...generation.failures.map((failure) => ({
      key: failure.key,
      mediaKind: failure.mediaKind,
      message: failure.message,
      billing: failure.action === "billing" ? openBilling : undefined,
      prompt: failure.prompt,
      retry: failure.retry,
      dismiss: () => {
        // The tile and the Activity row go together with the remembered run.
        for (const slot of gallerySlots)
          if (slot.path === failure.path) removeSlot(slot.key);
        failure.dismiss();
      },
    })),
  ];
  const notices = noticesFor({
    connected: connection !== null,
    mediaCapability,
    modelsError,
    modelsErrorAction: generation.modelsErrorAction,
    retryModels: generation.retryModels,
    modelsLoading,
    models,
    canGenerate,
    mediaSetupMissing,
    canWrite,
    generationErrors,
    recoveryError,
    pendingGenerations: pendingGenerations.filter(
      (record) =>
        record.failure !== undefined ||
        record.reference.computerId !== folder.computerId ||
        !savedPaths.has(record.input.destination.path),
    ),
    activeGenerations,
    gallerySlots,
    computerId: folder.computerId,
    computersUnknown,
    failed,
    uploadError: uploads.error,
    uploads: currentUploads,
    openBilling,
    chooseComputer: () => {
      void connection?.app.ui
        .requestComputerChoice()
        .catch((cause: unknown) => {
          notifyPrintsError(
            typedFailureMessage("Computer selection could not open", cause),
            "prints-computer-selection",
          );
        });
    },
    permissions: () => {
      void connection?.app.ui
        .requestAppPermissions({})
        .catch((cause: unknown) => {
          generation.reportRecoveryError(cause);
        });
    },
    resume: (record) => {
      generation.resume(record);
    },
    discard: (record) => {
      generation.discard(record);
    },
    retryUpload: (id) => {
      uploads.retry(id);
    },
  });
  if (dismissed.error)
    notices.push({
      key: "dismissal-storage",
      group: "Setup",
      tone: "warning",
      blocking: true,
      short: "Activity not saved",
      title: "Activity not saved",
      detail: dismissed.error,
    });
  const visibleNotices = dismissed.visible(notices);
  const activity = {
    generating: activeGenerations.size,
    uploading: currentUploads.filter(
      (item) => item.status === "sending" || item.status === "queued",
    ).length,
  };
  const uploadQueueProps: UploadQueueProps = {
    items: currentUploads
      .filter((item) => item.status === "sending" || item.status === "queued")
      .map((item) => ({
        id: item.id,
        name: item.file.name,
        preview: { kind: "image" as const, url: item.previewUrl },
        progress: null,
        progressLabel: "",
        statusLabel: item.message,
        actions: {
          cancel: {
            label: "Cancel",
            accessibleLabel: `Cancel ${item.file.name}`,
          },
        },
      })),
    onCancel: (id: string) => {
      uploads.cancel(id);
    },
    onRetry: (id: string) => {
      uploads.retry(id);
    },
    onRemove: (id: string) => {
      uploads.remove(id);
    },
  };
  // The shell's window status bar draws these beside the window's Computer;
  // the folder item opens where Prints saves new images.
  const printCount = new Set([
    ...gallery.entries
      .filter((entry) => !library.hidden.has(entry.path))
      .map((entry) => `${folder.computerId ?? ""}:${entry.path}`),
    ...images
      .filter(
        (image) =>
          image.source.kind !== "computer" ||
          !library.hidden.has(image.source.path),
      )
      .map((image) =>
        image.source.kind === "computer"
          ? `${image.source.computerId}:${image.source.path}`
          : image.file.name,
      ),
  ]).size;
  const galleryControls = useGalleryControls({
    app: connection?.app ?? null,
    computerId: folder.computerId,
    tileSize,
    onTileSize: setTileSize,
    sort,
    onSort: setSort,
    show,
    onShow: setShow,
  });
  const galleryControlsShown =
    !music && !episodes && libraryVisible && !library.selecting && toolbarShown;
  const trackCount = gallery.entries.filter(
    (entry) => !library.hidden.has(entry.path),
  ).length;
  const activityItem = activityStatusItem(
    visibleNotices,
    activity,
    noticesOpen,
  );
  useWindowStatus(
    connection?.app,
    [
      ...(folder.available
        ? [
            folderStatusItem(folder.landingPath ?? folder.path, {
              checking: folder.busy && folder.path === null,
              editing: folder.editing,
            }),
          ]
        : []),
      ...(activityItem === null ? [] : [activityItem]),
      ...(galleryControlsShown ? galleryControls.items : []),
      ...(episodes && episodeCount !== null
        ? [{ kind: "text" as const, id: "prints", text: episodeCount }]
        : []),
      ...(canBrowse && !episodes
        ? [
            {
              kind: "text" as const,
              id: "prints",
              text: music
                ? `${String(trackCount)} ${trackCount === 1 ? "track" : "tracks"}`
                : `${String(printCount)} ${printCount === 1 ? "print" : "prints"}`,
            },
          ]
        : []),
    ],
    (action) => {
      if (galleryControlsShown && galleryControls.activate(action)) return true;
      if (action.itemId === "activity") {
        // The tray opens above the key the person used in the window's bar.
        setActivityInset(action.anchor?.start);
        setNoticesOpen((open) => !open);
        return true;
      }
      if (action.itemId !== "folder" || !folder.available) return false;
      folder.setEditing(true);
      return true;
    },
    (cause) => {
      // Say so in the window instead of leaving a stale bar silently.
      reportCatchFailure("prints.status.report", cause);
      void connection?.app.ui
        .notify(
          messageNotice("Prints couldn't update its status bar.", "error", {
            reach: "desktop",
          }),
        )
        .catch((toastCause: unknown) => {
          reportCatchFailure("prints.status.toast", toastCause);
        });
    },
  );
  const composerImages = images.flatMap((image) =>
    image.source.kind === "computer" &&
    !isAudioPath(image.source.path) &&
    !isVideoPath(image.source.path)
      ? [
          {
            path: image.source.path,
            url: image.url,
            width: image.width,
            height: image.height,
          },
        ]
      : [],
  );
  const closeViewer = (lastKey: string) => {
    setViewerKey(null);
    viewerCloseSequence.current += 1;
    setViewerFocus({
      key: lastKey,
      requestId: `viewer-close-${String(viewerCloseSequence.current)}`,
      onFocus: () => undefined,
    });
  };
  /** The Library's actions for one open print, when it is in the Library. */
  const libraryActionsFor = (image: GalleryImage) =>
    libraryVisible &&
    image.source.kind === "computer" &&
    folder.destination !== null &&
    image.source.path.startsWith(`${folder.destination}/`)
      ? (() => {
          const path = image.source.path;
          const favorite = library.isFavorite(path);
          return {
            favorite,
            onToggleFavorite: () => {
              library.toggleFavorite([path], !favorite);
            },
            onMove: canWrite
              ? () => {
                  library.setMoving([path]);
                }
              : undefined,
            onDelete: canWrite
              ? () => {
                  library.remove([path]);
                }
              : undefined,
            collection: library.folderOf(folder.destination, path) ?? "Library",
          };
        })()
      : undefined;
  /** Load a print into the composer to reuse, remix or animate it. */
  const iteratePrint = (
    image: GalleryImage,
    action: Iteration,
    lineage: PrintLineage,
  ) => {
    if (image.source.kind !== "computer") return null;
    const outcome = iterationDraft(action, {
      lineage,
      printComputerId: image.source.computerId,
      printPath: image.source.path,
      models,
      styles: promptStyles.styles.map((entry) => entry.name),
      current: draft.read().values,
    });
    if (outcome.kind === "refused") return outcome.message;
    loadDraft(outcome.draft);
    setIterationNotice(
      outcome.notice === null
        ? null
        : { model: outcome.draft.model, message: outcome.notice },
    );
    setInfoImage(null);
    if (viewerKey !== null) closeViewer(galleryImageKey(image));
    return null;
  };
  const renderPrintInfo = (
    preview: GalleryImage,
    onClose: () => void,
    surface: "gallery" | "viewer",
  ) => {
    const renderOriginal = (image: GalleryImage) => (
      <PrintInfoDrawer
        key={image.url}
        image={image}
        app={connection?.app ?? null}
        referenceImages={composerImages}
        models={models}
        canAnimate={animateModelFor(models) !== undefined}
        operations={{
          session: generation.session,
          onRun: async (operation, megapixels) => {
            if (image.source.kind !== "computer") return;
            const reason = await generation.operate(
              {
                computerId: image.source.computerId,
                path: image.source.path,
                width: image.width,
                height: image.height,
              },
              operation,
              megapixels,
            );
            if (reason !== null) {
              notifyGenerationFailure(reason);
              return;
            }
            setInfoImage(null);
            if (viewerKey !== null) closeViewer(galleryImageKey(image));
          },
        }}
        download={surface === "viewer" ? null : undefined}
        library={surface === "gallery" ? libraryActionsFor(image) : undefined}
        collection={libraryActionsFor(image)?.collection}
        onIterate={(action, lineage) => iteratePrint(image, action, lineage)}
        onClose={onClose}
      />
    );
    return (
      <Suspense
        fallback={
          <div className="prints-info-drawer">
            <div
              className="prints-info-scroll"
              role="region"
              aria-label={`${mediaKindLabel(preview.file.name)} information`}
            >
              <IconButton
                aria-label="Close image information"
                title="Close image information"
                icon={<X />}
                onClick={onClose}
              />
              <Loader label="Loading print details" variant="bloom" />
            </div>
          </div>
        }
      >
        <OriginalPrint key={preview.url} image={preview} onClose={onClose}>
          {renderOriginal}
        </OriginalPrint>
      </Suspense>
    );
  };
  const uploadAction = {
    label: "Upload images",
    onSelect: () => uploadInput.current?.click(),
    disabled: !canWrite || mediaDirectory === null,
    disabledReason: "Choose a writable Computer and folder to upload images.",
  };
  const imageSetupAction = (
    <Button variant="ghost" loading={setupWaiting} onClick={openMediaSetup}>
      Set up image generation
    </Button>
  );
  return (
    <main
      ref={pane}
      className="h-full w-full flex flex-col overflow-hidden"
      data-app-pane="media"
      data-generation-state={generationState.kind}
      data-computer-capability={canBrowse ? "connected" : "absent"}
      onPaste={(event) => {
        const pasted = Array.from(event.clipboardData.files);
        if (pasted.length && canWrite && !episodes) {
          event.preventDefault();
          void uploadFiles(
            pasted.map((file) => {
              pasteSequence.current += 1;
              return new File(
                [file],
                `paste-${String(pasteSequence.current)}-${normalizeUploadFilename(file.name)}`,
                { type: file.type, lastModified: file.lastModified },
              );
            }),
          );
        }
      }}
    >
      <PrintsToaster />
      {episodes ? (
        <Suspense fallback={<Loader label="Loading episodes" />}>
          <EpisodesView
            host={{ app: connection.app, computerId: folder.computerId ?? "" }}
            place={episodePlace}
            onPlace={setEpisodePlace}
            onCount={setEpisodeCount}
          />
        </Suspense>
      ) : null}
      <div
        hidden={episodes}
        className="prints-library"
        data-library={libraryVisible || undefined}
        data-rail-open={railOpen}
      >
        {libraryVisible && folder.destination ? (
          <Suspense
            fallback={
              <nav
                className="prints-rail"
                aria-label="Library"
                aria-busy="true"
              />
            }
          >
            <LibraryRail
              music={music}
              app={connection.app}
              root={folder.destination}
              view={folder.view}
              onView={library.history.open}
              canWrite={canWrite}
              version={library.version}
              onNewFolder={(parent) => {
                library.setNewFolder({ parent });
              }}
              {...treeEdits}
            />
          </Suspense>
        ) : null}
        <div
          className="prints-library-main"
          data-selecting={library.selecting || undefined}
        >
          {libraryVisible ? (
            <>
              {library.selecting ? (
                <Suspense
                  fallback={
                    // The bar's own shell keeps its height while it loads.
                    <div
                      className="prints-select-bar"
                      role="toolbar"
                      aria-label="Selection"
                      aria-busy="true"
                    />
                  }
                >
                  <SelectBar
                    count={library.selected.size}
                    total={gallery.entries.length}
                    canWrite={canWrite}
                    onToggleAll={() => {
                      library.selectAll(
                        library.selected.size === gallery.entries.length
                          ? []
                          : gallery.entries.map((entry) => entry.path),
                      );
                    }}
                    onMove={() => {
                      library.setMoving([...library.selected]);
                    }}
                    onFavorite={() => {
                      library.toggleFavorite([...library.selected], true);
                    }}
                    onDelete={() => {
                      library.remove([...library.selected]);
                    }}
                    onDone={() => {
                      library.setSelecting(false);
                    }}
                  />
                </Suspense>
              ) : null}
            </>
          ) : null}
          <div className="prints-gallery-region">
            <ScrollArea
              ref={scrollRef}
              className="prints-gallery-scroll flex-1 min-h-0"
              data-media-scroll
              aria-busy={loading || gallery.loading || folder.pending}
              onDragOver={(event) => {
                event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                const dropped = Array.from(event.dataTransfer.files);
                if (dropped.length && canWrite) void uploadFiles(dropped);
              }}
            >
              <div className="prints-gallery-content">
                {collectionsShown ? (
                  <CollectionStacks
                    app={connection.app}
                    parent={
                      folder.view.kind === "folder"
                        ? folder.view.folder
                        : undefined
                    }
                    folders={gallery.folders}
                    prints={wallItems.length > 0}
                    newCollection={
                      !railVisible
                        ? {
                            disabled: !canWrite,
                            onManage: () => {
                              setFoldersOpen(true);
                            },
                            onCreate: () => {
                              library.setNewFolder({
                                parent:
                                  folder.view.kind === "folder"
                                    ? folder.view.folder
                                    : undefined,
                              });
                            },
                          }
                        : undefined
                    }
                    onOpen={(next) => {
                      library.history.open({ kind: "folder", folder: next });
                    }}
                  />
                ) : null}
                {!computersUnknown &&
                wallItems.length > 0 &&
                wallFailure !== null ? (
                  <div
                    data-media-list-failure
                    role="status"
                    className="flex items-start gap-2 px-4 py-2 text-sm text-muted-foreground"
                  >
                    <span className="min-w-0 flex-1">{wallFailureMessage}</span>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={retryWall}
                    >
                      Retry
                    </Button>
                  </div>
                ) : null}
                {computersUnknown ? (
                  <EmptyState
                    data-media-failure
                    role="status"
                    variant="list"
                    title="Your Computers are unavailable"
                    description="Retry the Computer list in the desktop to continue."
                  />
                ) : wallItems.length > 0 && music && libraryVisible ? (
                  <Suspense fallback={<TracksLoading />}>
                    <MusicView
                      app={connection.app}
                      computerId={folder.computerId ?? ""}
                      describe={library.describe}
                      items={wallItems.map(library.enrich)}
                      modifiedAt={(path) =>
                        gallery.entries.find((entry) => entry.path === path)
                          ?.modifiedAt
                      }
                      player={player}
                      sourceFor={(path) =>
                        images.find(
                          (image) =>
                            image.source.kind === "computer" &&
                            image.source.path === path,
                        )?.source
                      }
                    />
                  </Suspense>
                ) : wallItems.length > 0 ? (
                  <MediaMosaic
                    tileSize={tileSize}
                    headed={collectionsShown}
                    items={
                      libraryVisible ? wallItems.map(library.enrich) : wallItems
                    }
                    scrollRef={scrollRef}
                    focus={
                      viewerKey !== null
                        ? undefined
                        : (viewerFocus ??
                          (navigationImage && printNavigation.target
                            ? {
                                key: `${printNavigation.target.computerId}:${printNavigation.target.path}`,
                                requestId: printNavigation.target.requestId,
                                onFocus: () => {
                                  setInfoImage(null);
                                  setViewerKey(
                                    galleryImageKey(navigationImage),
                                  );
                                },
                              }
                            : undefined))
                    }
                  />
                ) : collectionsShown &&
                  gallery.folders.length > 0 &&
                  wallFailure === null ? null : !(
                    loading ||
                    gallery.loading ||
                    folder.pending
                  ) && wallFailure !== null ? (
                  // A failed folder or view read is not an empty library: say why
                  // once, in the pane, with the retry in place.
                  <EmptyState
                    aria-live="polite"
                    data-media-failure
                    role="status"
                    variant="list"
                    title={
                      folder.failure instanceof ReadDeadlineError
                        ? readFailureTitle(folder.failure)
                        : `Couldn't load ${library.title}`
                    }
                    description={wallFailureMessage}
                    actionList={[
                      {
                        label: "Try again",
                        icon: <RotateCw />,
                        onSelect: retryWall,
                      },
                      ...(folder.failure !== null && folder.available
                        ? [
                            {
                              label: "Choose folder",
                              icon: <FolderOpen />,
                              onSelect: () => {
                                folder.setEditing(true);
                              },
                            },
                          ]
                        : []),
                    ]}
                  />
                ) : music &&
                  libraryVisible &&
                  !(loading || gallery.loading || folder.pending) ? (
                  <EmptyState
                    aria-live="polite"
                    data-absence
                    data-media-empty
                    role="status"
                    variant="list"
                    title={
                      favoritesOnly ? "No favorite tracks yet" : "No tracks yet"
                    }
                    description={
                      favoritesOnly
                        ? "Press the heart on a track and it is kept here."
                        : "Describe the music below and it lands here."
                    }
                  />
                ) : music ? (
                  <TracksLoading />
                ) : (favoritesOnly || show !== "all") &&
                  libraryVisible &&
                  !(loading || gallery.loading || folder.pending) ? (
                  <EmptyState
                    aria-live="polite"
                    data-absence
                    data-media-empty
                    data-favorites-empty={favoritesOnly || undefined}
                    role="status"
                    variant="list"
                    title={
                      favoritesOnly ? "No favorites yet" : `No ${show} here`
                    }
                    description={
                      favoritesOnly
                        ? "Favorite a print from the gallery or its viewer and it is kept here."
                        : "The Show filter leaves nothing to display."
                    }
                    actionList={[
                      {
                        label: "Show all prints",
                        icon: <Heart />,
                        onSelect: () => {
                          setShow("all");
                          if (favoritesOnly)
                            library.history.open({ kind: "all" });
                        },
                      },
                    ]}
                  />
                ) : !(loading || gallery.loading || folder.pending) ? (
                  <EmptyState
                    aria-live="polite"
                    data-absence
                    data-media-empty
                    role="status"
                    variant="list"
                    title={
                      mediaSetupMissing
                        ? "Image generation isn’t set up"
                        : (libraryEmpty?.title ?? "No prints yet")
                    }
                    description={
                      mediaSetupMissing
                        ? "Upload images to start your collection. Open any image to view or download it."
                        : libraryEmpty !== null
                          ? libraryEmpty.description
                          : folder.computerId === null
                            ? "Your images will appear here."
                            : "Describe something and it lands here, or drop in images from your Computer."
                    }
                    actionList={[
                      ...(mediaSetupMissing
                        ? [
                            setupUnavailable
                              ? {
                                  label: "Read the setup guide",
                                  icon: <Settings2 />,
                                  meta: "docs",
                                  onSelect: () => {
                                    globalThis.open(
                                      setupGuideUrl,
                                      "_blank",
                                      "noreferrer",
                                    );
                                  },
                                }
                              : {
                                  label: "Set up image generation",
                                  icon: <Settings2 />,
                                  pending: setupWaiting,
                                  onSelect: openMediaSetup,
                                },
                          ]
                        : libraryEmpty === null
                          ? promptSuggestions.slice(0, 2).map((prompt) => ({
                              label: `Try “${prompt}”`,
                              icon: <PenLine />,
                              disabled: !startersEnabled,
                              onSelect: () => {
                                draft.change({ prompt: prompt });
                                pane.current
                                  ?.querySelector<HTMLTextAreaElement>(
                                    "[data-generation-prompt]",
                                  )
                                  ?.focus();
                              },
                            }))
                          : []),
                      {
                        label: uploadAction.label,
                        icon: <Upload />,
                        disabled: uploadAction.disabled,
                        onSelect: uploadAction.onSelect,
                      },
                    ]}
                  />
                ) : (
                  <MediaGalleryLoading
                    tileSize={tileSize}
                    known={folder.destination !== null}
                  />
                )}
                {gallery.hasNextPage ? (
                  <Suspense fallback={null}>
                    <GallerySentinel
                      scrollRef={scrollRef}
                      loaded={gallery.entries.length}
                      onNear={gallery.loadMore}
                    />
                  </Suspense>
                ) : null}
              </div>
            </ScrollArea>
            {infoImage &&
            (infoImage.source.kind === "local" ||
              (infoImage.source.connection === connection &&
                infoImage.source.computerId === folder.computerId))
              ? renderPrintInfo(
                  infoImage,
                  () => {
                    setInfoImage(null);
                  },
                  "gallery",
                )
              : null}
          </div>
        </div>
      </div>
      {libraryVisible && folder.destination ? (
        <>
          <DeferredPanel active={library.moving !== null}>
            <MoveDialog
              app={connection.app}
              root={folder.destination}
              from={
                folder.view.kind === "folder"
                  ? { folder: folder.view.folder }
                  : null
              }
              canWrite={canWrite}
              count={library.moving?.length ?? 0}
              open={library.moving !== null}
              version={library.version}
              onClose={() => {
                library.setMoving(null);
              }}
              onMove={(target, create) => {
                const paths = library.moving ?? [];
                library.setMoving(null);
                library.setSelecting(false);
                void library.move(paths, target, { create });
              }}
            />
          </DeferredPanel>
          <DeferredPanel active={library.newFolder !== null}>
            <NewFolderDialog
              parent={library.newFolder?.parent}
              open={library.newFolder !== null}
              onClose={() => {
                library.setNewFolder(null);
              }}
              onCreate={(name) =>
                library.createFolder(library.newFolder?.parent, name)
              }
            />
          </DeferredPanel>
          <DeferredPanel active={foldersOpen}>
            <LibraryFoldersDialog
              music={music}
              open={foldersOpen}
              onOpenChange={setFoldersOpen}
              app={connection.app}
              root={folder.destination}
              view={folder.view}
              onView={(next) => {
                library.history.open(next);
                setFoldersOpen(false);
              }}
              canWrite={canWrite}
              version={library.version}
              onNewFolder={(parent) => {
                setFoldersOpen(false);
                library.setNewFolder({ parent });
              }}
              {...treeEdits}
            />
          </DeferredPanel>
        </>
      ) : null}
      {viewerKey !== null ? (
        <Suspense fallback={null}>
          <PrintViewer
            items={wallItems}
            images={images}
            viewerKey={viewerKey}
            app={connection?.app ?? null}
            onNavigate={setViewerKey}
            onClose={closeViewer}
            renderInfo={(image, onClose) =>
              renderPrintInfo(image, onClose, "viewer")
            }
            libraryFor={libraryActionsFor}
          />
        </Suspense>
      ) : null}
      {mediaSetupMissing && wallItems.length > 0 && !episodes ? (
        <div className="prints-library-actions">
          <Button
            size="sm"
            onClick={uploadAction.onSelect}
            disabled={uploadAction.disabled}
          >
            Upload images
          </Button>
          {imageSetupAction}
          {setupUnavailable ? (
            <div className="prints-image-setup">{setupHint}</div>
          ) : null}
        </div>
      ) : null}
      <div className="prints-composer-dock">
        <section aria-label="Computer uploads" className="prints-uploads">
          <input
            ref={uploadInput}
            type="file"
            disabled={!canWrite || mediaDirectory === null}
            accept="image/*"
            multiple
            hidden
            aria-label="Choose images to upload"
            onChange={(event) => {
              void uploadFiles(Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }}
          />
        </section>
        {mediaSetupMissing || episodes ? null : (
          <GenerationComposer
            music={music}
            onLeaveMusic={() => {
              openSection("library");
            }}
            addedLength={
              selectedModel?.kind === "audio"
                ? 0
                : addedPromptLength(
                    values.prompt,
                    promptStyles.styles.find(
                      (style) => style.name === values.style,
                    )?.text,
                    promptCharacters.characters,
                  )
            }
            styleControls={(dialog) => ({
              picker: (
                <PromptStyleSelect
                  styles={promptStyles.styles}
                  selected={values.style}
                  disabled={!mediaCapability || modelsLoading || submitting}
                  onSelect={(name) => {
                    draft.change({ style: name });
                  }}
                />
              ),
              dialog: (
                <DeferredPanel active={dialog.open}>
                  <PromptStylesDialog
                    open={dialog.open}
                    onOpenChange={dialog.onOpenChange}
                    styles={promptStyles.styles}
                    selected={values.style}
                    busy={promptStyles.busy}
                    error={promptStyles.error}
                    onSelect={(name) => {
                      draft.change({ style: name });
                    }}
                    onSave={promptStyles.save}
                    onDelete={(style, done) => {
                      promptStyles.remove(style.id, done);
                    }}
                  />
                </DeferredPanel>
              ),
            })}
            characters={promptCharacters.characters}
            characterDialog={(dialog) => (
              <DeferredPanel active={dialog.open}>
                <PromptCharactersDialog
                  open={dialog.open}
                  onOpenChange={dialog.onOpenChange}
                  characters={promptCharacters.characters}
                  images={composerImages}
                  busy={promptCharacters.busy}
                  error={promptCharacters.error}
                  canUpload={canWrite && mediaDirectory !== null}
                  onUpload={() => uploadInput.current?.click()}
                  voicePreview={{
                    presets:
                      models.find((model) => model.audio?.mode === "speech")
                        ?.audio?.voices ?? [],
                    disabled: promptCharacters.busy || !generation.canGenerate,
                    writeLine: async (character, signal) => {
                      if (!connection) throw new Error("Prints disconnected");
                      const { writeCharacterVoiceSample } =
                        await import("./character-voice-sample.js");
                      return writeCharacterVoiceSample(
                        connection.app.capabilities,
                        character,
                        signal,
                      );
                    },
                    speak: async (presetId, text) => {
                      const captured = connection;
                      const computerId = captured?.app.context.get().computerId;
                      const model = models.find(
                        (model) => model.audio?.mode === "speech",
                      );
                      if (!captured || !computerId || !model)
                        throw new Error(
                          "Select a Computer with a granted speech model",
                        );
                      const { speakCharacterVoiceSample } =
                        await import("./character-voice-sample.js");
                      return speakCharacterVoiceSample(
                        {
                          connection: captured,
                          computerId,
                          model: model.id,
                          currentConnection: () => connectionRef.current,
                          submit: generation.submit,
                        },
                        presetId,
                        text,
                      );
                    },
                  }}
                  onSave={promptCharacters.save}
                  onDelete={(character, done) => {
                    promptCharacters.remove(character.id, done);
                  }}
                />
              </DeferredPanel>
            )}
            guidance={
              visibleNotices.find(
                (notice) => notice.blocking && notice.group === "Setup",
              ) ??
              (iterationNotice !== null &&
              iterationNotice.model === values.model
                ? {
                    key: "iteration-model",
                    group: "Images",
                    tone: "warning",
                    short: "Model changed",
                    title: "Model changed",
                    detail: iterationNotice.message,
                    actions: [
                      {
                        label: "Dismiss",
                        run: () => {
                          setIterationNotice(null);
                        },
                      },
                    ],
                  }
                : undefined)
            }
            commandApp={commandApp}
            actions={
              <KeycapButton
                aria-label="Upload images"
                title={
                  canWrite
                    ? "Upload images to Computer"
                    : "Connect a writable Computer to upload"
                }
                icon={<Upload />}
                label={null}
                className="prints-upload-key"
                disabled={!canWrite || mediaDirectory === null}
                onClick={() => uploadInput.current?.click()}
              />
            }
            draft={draft}
            mediaCapability={
              mediaCapability &&
              canGenerate &&
              canWrite &&
              mediaDirectory !== null
            }
            models={models}
            modelsLoading={modelsLoading}
            onSubmit={draft.submit}
            submitting={submitting}
            values={values}
            computerId={folder.computerId}
            mediaDirectory={mediaDirectory}
            referenceImages={composerImages}
            referenceLabels={referenceLabels}
            aiCharacterDefault={aiCharacterDefault}
            hasAICharacterReferences={aiCharacterReferences.length > 0}
            quote={quote}
          />
        )}
        {playerShown ? (
          <Suspense fallback={null}>
            <MusicPlayerBar app={connection?.app ?? null} player={player} />
          </Suspense>
        ) : null}
        {/* The host tray has no footer row; its anchor must not add a pane gap. */}
        {activityItem === null ? null : (
          <DeferredPanel active={noticesOpen}>
            <PrintsActivityTray
              notices={visibleNotices}
              uploads={uploadQueueProps}
              open={noticesOpen}
              inset={activityInset}
              onOpenChange={setNoticesOpen}
              onDismiss={dismissed.dismiss}
              onDismissAll={() => {
                dismissed.dismissAll(notices);
              }}
              onLoadMore={generation.hasMore ? generation.loadMore : undefined}
            />
          </DeferredPanel>
        )}
      </div>
      {folder.editing ? (
        <Suspense fallback={null}>
          <PrintsFolderDialog folder={folder} />
        </Suspense>
      ) : null}
    </main>
  );
}
