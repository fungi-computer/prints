import { appStorage } from "@fungi.computer/agar/storage";
import { createMemberStorageFixture } from "./member-storage.fixture.js";
import { createPreviewCommands } from "@fungi.computer/agar-browser";
import {
  deleteCharacterInputSchema,
  saveCharacterInputSchema,
  keepCharacterVoiceInputSchema,
} from "../src/prompt-character-mutations.js";
import { llmGeneration } from "@fungi.computer/agar/inference";
import { defaultMediaLibraryPath } from "../library-folder.js";
import { completeGenerationRequestSchema } from "../src/media-completion-contract.js";
import { DEFAULT_MODEL_ID } from "../src/generation-model.js";
import type {
  MediaGenerationAttemptHandle,
  MediaGenerationOutcome,
} from "@fungi.computer/agar/media";
import { appsOpen } from "@fungi.computer/agar/apps";
import { appMethods } from "@fungi.computer/agar/backend";
import { AppError } from "@fungi.computer/agar/errors";
import * as Schema from "effect/Schema";
import { summarizeCollection } from "../backend/collections.js";
import type { MediaGenerationSelection } from "@fungi.computer/agar";
import * as z from "zod";
import {
  failGenerationInputSchema,
  forgetGenerationInputSchema,
  listGenerationsInputSchema,
  normalizePendingGeneration,
  rememberGenerationInputSchema,
  startGenerationInputSchema,
  replaceGenerationInputSchema,
  type PendingGeneration,
} from "../src/media-recovery-contract.js";
import {
  computerInputSchema,
  dismissNoticesInputSchema,
  selectFolderInputSchema,
} from "../src/media-settings.js";
import { memberMethods } from "../src/member-methods.js";
import { saveTileSizeInputSchema, type TileSize } from "../src/tile-size.js";
import {
  BUILT_IN_STYLES,
  deleteStyleInputSchema,
  readPrintStyleInputSchema,
  saveStyleInputSchema,
  type PromptStyle,
} from "../src/prompt-styles.js";
import { type PromptCharacter } from "../src/prompt-characters.js";
import { episodeMethods, type EpisodeScenario } from "./episodes-fixture.js";
import {
  mediaGeneration,
  type AppRoot,
  createCapabilityRegistry,
  inertHostNavigation,
} from "@fungi.computer/agar";
import {
  computerList,
  computerReadFile,
  computerWriteFile,
} from "@fungi.computer/agar/computer";
import { computerSavedCopyHeader } from "@fungi.computer/agar/computer-contracts";
import { listMediaModels } from "@fungi.computer/darkroom";
import { synthClipBlob } from "./audio-fixtures.js";
import { mediaShare, type MediaShareStatus } from "@fungi.computer/agar/media";
import { RpcStub, RpcTarget } from "@fungi.computer/capnweb";
import type { WhistleJsonValue } from "@fungi.computer/whistle";
import { createNoticeCenter } from "@fungi.computer/agar/notices";

// Workbench-only sample pictures: Unsplash photographs checked in beside the
// fixtures (credits in docs/media/CREDITS.md). Never a product gallery or a
// generated-output claim. The first six keep the names the proofs refer to.
const samples = [
  { name: "alpine-lake", photo: "alpine-ridge", width: 960, height: 640 },
  { name: "forest-light", photo: "waterfall", width: 640, height: 900 },
  { name: "coast", photo: "coast-lookout", width: 960, height: 640 },
  { name: "desert", photo: "desert-dunes", width: 960, height: 640 },
  { name: "night-sky", photo: "island-peak", width: 960, height: 640 },
  { name: "mountain-air", photo: "golden-valley", width: 960, height: 640 },
  { name: "aegean-village", photo: "aegean-village", width: 960, height: 640 },
  { name: "grapes", photo: "grapes", width: 640, height: 900 },
  { name: "green-bicycle", photo: "green-bicycle", width: 640, height: 900 },
  { name: "jetty", photo: "jetty", width: 960, height: 640 },
  {
    name: "afternoon-blossom",
    photo: "cherry-blossom",
    width: 640,
    height: 900,
  },
  {
    name: "agricultural-field",
    photo: "harvest-field",
    width: 960,
    height: 640,
  },
  { name: "forest-stream", photo: "forest-stream", width: 960, height: 640 },
  { name: "old-door", photo: "old-door", width: 640, height: 900 },
  { name: "bay-boat", photo: "bay-boat", width: 960, height: 640 },
  { name: "morning-coffee", photo: "morning-coffee", width: 960, height: 640 },
];
/** The proofs' original six; a gallery shows these unless it asks for a wall. */
const baseSampleCount = 6;
const photoUrls = import.meta.glob<string>("./fixtures/photos/*.jpg", {
  eager: true,
  query: "?url",
  import: "default",
});
/**
 * What a browser proof reads and sets to watch Computer deletes: every
 * deleteFiles call the fixture saw, and a refusal to answer them with.
 */
type DeleteRefusal = "not_granted" | "invalid" | "unavailable";
class DeleteProbe {
  calls: string[][] = [];
  refusal: DeleteRefusal | undefined;
  /** Moves the window to another Computer, as the host's picker would. */
  switchComputer: (computerId: string) => void = () => undefined;
}
const deleteProbe = new DeleteProbe();
Object.assign(globalThis, { __printsDeleteProbe: deleteProbe });

export type Scenario =
  | "studio"
  | "empty"
  | "retry"
  | "unavailable"
  | "folder-loading"
  /** A host that accepts every read and never answers one. */
  | "host-stalled"
  | "folder-missing"
  | "folder-restoring"
  | "folder-failed"
  | "folder-unselected"
  | "folder-readonly"
  | "gallery-loading"
  | "images-loading"
  | "images-progressive"
  /** One picture the host refuses with a cause, one served from a saved copy. */
  | "images-unreachable"
  | "gill-navigate"
  | "library"
  | "viewer-images"
  | "viewer-actual-size"
  | "viewer-video"
  | "viewer-resumed";
export type CaptureOptions = {
  /** Answer the episode methods, from this starting point. */
  episodes?: EpisodeScenario;
  /** Seed the library with music and speech prints and one uploaded file. */
  tracks?: boolean;
  /** With `tracks`, plain sound files added until the library holds this many. */
  trackCount?: number;
  /** Long, unbroken image facts for inspector layout proofs. */
  longInfo?: boolean;
  /** Existing provenance facts returned by getOutput for the reference proof. */
  referenceSource?: "recorded" | "file";
  /** Studio shows this many sample pictures (default: the first six). */
  imageCount?: number;
  onRead?: (path: string) => void;
  imageCopies?: number;
  /** Show every sample picture instead of the proofs' first six. */
  wall?: boolean;
  noticeStore?: (
    computerId: string,
    keys?: readonly string[],
  ) => Promise<{ keys: readonly string[] }>;
  folder?: string | null;
  folderExists?: boolean;
  canGenerate?: boolean;
  /** False: a host that cannot price, so no estimate shows. */
  quote?: boolean;
  /** Ask a real host's `/media/quote` route (the Oyster proof) instead of the fixture price list. */
  quoteUrl?: string;
  writable?: boolean;
  /** False leaves the Team without an App for the files role (no Inkcap). */
  filesEditor?: boolean;
  mediaGen?: boolean;
  /** False leaves the App without public links, as on a standalone host. */
  mediaShare?: boolean;
  fail?:
    | "error"
    | "gateway-hosted"
    | "gateway-oyster"
    | "provider-timeout"
    | "provider-unreported"
    | "video-interrupted"
    | "reference-refused"
    | "timeout"
    | "refused"
    | "daily-limit"
    | "daily-meter-error"
    | null;
  pending?: boolean;
  modelsError?: boolean;
  characterVoices?: boolean;
  computerSelected?: boolean;
  teamHasComputers?: boolean | null;
  insufficientCredits?: boolean;
  libraryFailure?: "styles-read" | "style-save" | "characters-read";
  openTeamBilling?: AppRoot["ui"]["openTeamBilling"];
  openSetup?: AppRoot["ui"]["openSetup"];
  requestComputerChoice?: AppRoot["ui"]["requestComputerChoice"];
  /** What the host says about an image provider; omitted means it does not say. */
  mediaSetup?: "ready" | "missing";
  requestBrowserAction?: AppRoot["ui"]["requestBrowserAction"];
  /** The window's status bar; a story without a shell drops its items. */
  status?: Pick<AppRoot["ui"], "reportStatus" | "onStatusAction">;
  /** The window header's navigation; a story without a shell drops it. */
  navigation?: AppRoot["window"]["navigation"];
  writeFails?: boolean;
  /** Make the Favorites listing fail the way the backend does: it refuses with `{error}`. */
  favoritesFail?: boolean;
  finishUpload?: () => Promise<void>;
  /** Keep the real pending UI visible without an unfinishable fake job. */
  generationDelayMs?: number;
  finishGeneration?: () => Promise<void>;
  onGenerationComplete?: () => void;
  /** Controlled Computer response availability for loading/error stories. */
  beforeRead?: (path: string) => Promise<void>;
  /** Browser proof: real file HTTP responses, including headers and streaming bytes. */
  readFileUrl?: string;
  /** Hold real directory reads while a browser proof receives new prints. */
  beforeList?: (
    request: Readonly<{ path: string; limit: number; offset: number }>,
  ) => Promise<void>;
  /** Delay one real Library request at the host boundary for race proofs. */
  beforeLibraryMethod?: (method: string, input: string) => Promise<void>;
};
/** The fixture host's price list: video and music by the second, speech by the 100 characters, images flat. */
function fixturePrice(
  settings: Readonly<{
    model: string;
    prompt: string;
    durationSeconds?: number | undefined;
    targetMegapixels?: number | undefined;
  }>,
): number {
  const model = listMediaModels().find((entry) => entry.id === settings.model);
  if (model?.transform != null)
    return (
      model.transform.milliunits ??
      model.transform.sizes.find(
        (size) =>
          size.megapixels ===
          (settings.targetMegapixels ?? model.transform?.defaultMegapixels),
      )?.milliunits ??
      0
    );
  if (model?.audio != null)
    return (
      model.audio.milliunitsPerUnit *
      (model.audio.mode === "music"
        ? (settings.durationSeconds ?? model.audio.seconds?.default ?? 1)
        : Math.ceil(settings.prompt.length / 100))
    );
  return model?.kind === "video"
    ? 23_200 * (settings.durationSeconds ?? 1)
    : 4_000;
}

/** The recorded facts of a fixture print: a clip, a sound, or the painted picture. */
/** What the fixture host recorded for an image edit it ran: its model, source and label. */
type FixtureEdit = Readonly<{ model: string; source: string; prompt: string }>;
function fixtureOutput(path: string, edit?: FixtureEdit) {
  if (edit !== undefined) {
    const original = recordedFixtureOutput(edit.source);
    return {
      ...original,
      print: {
        ...original.print,
        printId: `fixture-edit-${path}`,
        model: edit.model,
        width: null,
        height: null,
        costMilliunits: 2_000,
        createdAt: Date.UTC(2026, 10, 14, 9, 15),
      },
      typed: { prompt: edit.prompt, references: 1 },
      path,
      references: [{ path: edit.source, printId: original.print.printId }],
      characters: [],
      stopped: false,
    };
  }
  return recordedFixtureOutput(path);
}
function recordedFixtureOutput(path: string) {
  const video = path.endsWith(".mp4");
  const audio = path.endsWith(".mp3");
  return {
    print: {
      printId: "fixture-print-mira",
      source: "recorded" as const,
      kind: video
        ? ("video" as const)
        : audio
          ? ("audio" as const)
          : ("image" as const),
      model: video
        ? "bytedance/seedance-2.0"
        : audio
          ? "elevenlabs/music-v2"
          : "openai/gpt-image-2",
      width: audio ? null : 1024,
      height: audio ? null : 1024,
      steps: null,
      costMilliunits: audio ? 7_500 : 116_000,
      durationSeconds: video ? 5 : audio ? 30 : null,
      createdAt: Date.UTC(2026, 9, 26, 14, 30),
    },
    typed: {
      prompt: video
        ? "@Mira walks through the empty arcade at night, neon reflecting off the wet floor. The camera follows from behind at shoulder height, slowly drifting closer as she passes the cabinets. Her red scarf moves in the draft from the open door. Keep the lighting moody and the colours saturated, with a soft film grain over everything."
        : audio
          ? "A quiet forest theme with gentle piano."
          : "@Mira and @Kenji waiting at a bus stop in the rain",
      references: audio ? 0 : 1,
    },
    path,
    references: audio
      ? []
      : /^\/media\/print-\d+\.png$/.test(path)
        ? // A gallery of generated prints references pictures inside it,
          // so the drawer shows real thumbnails.
          ["print-03", "print-05", "print-07"].map((name) => ({
            path: `/media/${name}.png`,
            printId: null,
          }))
        : ["coast", "forest-light", "alpine-lake"].map((name) => ({
            path: `/media/${name}.jpg`,
            printId: null,
          })),
    characters: audio ? [] : ["Mira", "Kenji"],
    stopped: false,
  };
}

async function videoFixture(url: URL): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Video fixture unavailable");
  return response.blob();
}
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(
        new Error("Fixture generation was cancelled", { cause: signal.reason }),
      );
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    const abort = () => {
      clearTimeout(timer);
      reject(
        new Error("Fixture generation was cancelled", { cause: signal.reason }),
      );
    };
    signal.addEventListener("abort", abort, { once: true });
  });
/**
 * Draw a deterministic sample locally so the workbench needs no network: a real
 * PNG where the browser can paint one (so Download and the provenance export
 * see a raster image, as they do for a real print), else the painted SVG.
 */
async function photograph(
  name: string,
  width: number,
  height: number,
): Promise<Blob> {
  const painted = paintedSample(name, width, height);
  if (!("document" in globalThis) || navigator.userAgent.includes("jsdom"))
    return painted;
  const photo = samples.find((sample) => sample.name === name)?.photo;
  const source = photo && photoUrls[`./fixtures/photos/${photo}.jpg`];
  if (source) {
    const response = await fetch(source);
    if (response.ok) return response.blob();
  }
  const url = URL.createObjectURL(painted);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.drawImage(image, 0, 0, width, height);
    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((blob) => {
        resolve(blob ?? painted);
      }, "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
/**
 * A generated picture has the size the run asked for, as a real model's does:
 * the sample's photo is cropped to fill that frame, so the wall tile the run
 * reserved is the tile its result settles into.
 */
async function photographAt(
  name: string,
  width: number,
  height: number,
): Promise<Blob> {
  const photo = samples.find((sample) => sample.name === name)?.photo;
  const source = photo && photoUrls[`./fixtures/photos/${photo}.jpg`];
  if (
    !source ||
    !("document" in globalThis) ||
    navigator.userAgent.includes("jsdom")
  )
    return photograph(name, width, height);
  const response = await fetch(source);
  if (!response.ok) return photograph(name, width, height);
  const image = await createImageBitmap(await response.blob());
  try {
    const scale = Math.max(width / image.width, height / image.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas
      .getContext("2d")
      ?.drawImage(
        image,
        (width - image.width * scale) / 2,
        (height - image.height * scale) / 2,
        image.width * scale,
        image.height * scale,
      );
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The fixture could not encode its picture"));
      }, "image/png");
    });
  } finally {
    image.close();
  }
}
function paintedSample(name: string, width: number, height: number): Blob {
  let hue = 0;
  for (const character of name)
    hue = (hue * 31 + character.charCodeAt(0)) % 360;
  const from = `hsl(${String(hue)} 60% 38%)`;
  const to = `hsl(${String((hue + 70) % 360)} 70% 68%)`;
  return new Blob(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" viewBox="0 0 ${String(width)} ${String(height)}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`,
    ],
    { type: "image/svg+xml" },
  );
}

/** The library's sounds: three made tracks, one spoken line and one plain file. */
const fixtureTracks = [
  {
    path: "/media/night-rooftop.mp3",
    mode: "music",
    seconds: 8,
    daysAgo: 0,
    favorite: true,
    prompt: "Night rooftop, slow city pop with warm synth chords",
  },
  {
    path: "/media/miras-theme.mp3",
    mode: "music",
    seconds: 6,
    daysAgo: 0,
    favorite: false,
    prompt: "Mira's theme, music box and strings",
  },
  {
    path: "/media/Rooftop/run-for-it.mp3",
    mode: "music",
    seconds: 4,
    daysAgo: 1,
    favorite: true,
    prompt: "Run for it, fast taiko chase",
  },
  {
    path: "/media/narration.mp3",
    mode: "voice",
    seconds: 5,
    daysAgo: 1,
    favorite: false,
    prompt: "The rain had not stopped for three days.",
  },
  {
    path: "/media/demo-take-3.mp3",
    mode: null,
    seconds: 5,
    daysAgo: 16,
    favorite: false,
    prompt: null,
  },
] as const;

const longInfoName = `generated-${"rain-soaked-inkcap-panel-".repeat(9)}final.jpg`;

const outputPathRequest = z.object({ path: z.string() });

/** Typed local implementations of the same Agar capabilities supplied by the host. */
export function createPrintsFixture(
  scenario: Scenario,
  onNavigate: (path: string) => void,
  computerId = "prints-workbench",
  opt: CaptureOptions = {},
): AppRoot {
  const dismissed = new Map<string, readonly string[]>();
  const noticeStore =
    opt.noticeStore ??
    ((id: string, keys: readonly string[] = []) => {
      const merged = [
        ...new Set([...(dismissed.get(id) ?? []), ...keys]),
      ].slice(-200);
      dismissed.set(id, merged);
      return Promise.resolve({ keys: merged });
    });
  const files = new Map<string, () => Promise<Blob>>();
  /** Reads a scenario answers itself, with a status or headers of its own. */
  const hostAnswers = new Map<string, () => Response>();
  const edits = new Map<string, FixtureEdit>();
  const photographs = Promise.all(
    samples.map((sample) =>
      photograph(sample.name, sample.width, sample.height),
    ),
  );
  const readPhotographs = () => photographs;
  if (
    scenario === "studio" ||
    scenario === "retry" ||
    scenario === "unavailable" ||
    (scenario === "library" && opt.imageCopies !== undefined)
  )
    for (const [index, sample] of samples
      .slice(0, opt.imageCount ?? baseSampleCount)
      .entries()) {
      for (let copy = 0; copy < (opt.imageCopies ?? 1); copy += 1) {
        const name =
          copy === 0 ? sample.name : `${sample.name}-${String(copy)}`;
        files.set(
          `/media/${name}.jpg`,
          async () => (await readPhotographs())[index],
        );
      }
    }
  // A nested destination: loose prints, Characters/Mira, Characters/Kenji and Locations/Forest.
  const favorites = new Set<string>();
  const videos = new Map<string, number>();
  if (scenario === "library") {
    let placed = 0;
    const place = (path: string, index: number) => {
      const pick = opt.wall
        ? placed++ % samples.length
        : index % baseSampleCount;
      const destination =
        opt.longInfo && path === "/media/alpine-lake.jpg"
          ? `/media/${longInfoName}`
          : path;
      files.set(destination, async () => (await readPhotographs())[pick]);
      if (opt.longInfo && destination.endsWith(longInfoName))
        favorites.add(destination);
    };

    ["alpine-lake", "forest-light", "coast"].forEach((name, index) => {
      place(`/media/${name}.jpg`, index);
    });
    ["mira-gate", "mira-rain", "mira-scarf"].forEach((name, index) => {
      place(`/media/Characters/Mira/${name}.jpg`, index + 1);
    });
    ["kenji-bus", "kenji-coat"].forEach((name, index) => {
      place(`/media/Characters/Kenji/${name}.jpg`, index + 3);
    });
    ["forest-dawn", "forest-fog", "forest-path"].forEach((name, index) => {
      place(`/media/Locations/Forest/${name}.jpg`, index + 2);
    });
    place("/media/upload-reference.jpg", 5);
    files.set("/media/mira-walks.mp4", () =>
      videoFixture(new URL("./fixtures/viewer-testsrc.mp4", import.meta.url)),
    );
    videos.set("/media/mira-walks.mp4", 5);
    favorites.add("/media/Characters/Mira/mira-gate.jpg");
    favorites.add("/media/coast.jpg");
    if (opt.tracks) {
      for (const [index, track] of fixtureTracks.entries()) {
        let sound: Blob | undefined;
        files.set(track.path, () =>
          Promise.resolve(
            (sound ??= synthClipBlob(
              track.seconds,
              track.mode === "voice" ? "speech" : "music",
              index + 1,
            )),
          ),
        );
        if (track.favorite) favorites.add(track.path);
      }
      let shared: Blob | undefined;
      for (
        let index = fixtureTracks.length;
        index < (opt.trackCount ?? 0);
        index += 1
      )
        files.set(`/media/take-${String(index).padStart(4, "0")}.mp3`, () =>
          Promise.resolve((shared ??= synthClipBlob(4, "music", 1))),
        );
    }
  }
  if (scenario === "images-loading" || scenario === "images-progressive") {
    for (let index = 0; index < 24; index += 1) {
      const extension =
        scenario === "images-progressive" && index === 0 ? "svg" : "png";
      const path = `/media/print-${String(index).padStart(2, "0")}.${extension}`;
      files.set(path, () => {
        opt.onRead?.(path);
        if (scenario === "images-progressive" && index === 0)
          return Promise.resolve(
            new Blob(
              [
                '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#7ab8a4"/><circle cx="200" cy="180" r="110" fill="#edd8ac"/><path d="M0 340L140 190L270 340L400 240V400H0Z" fill="#415e65"/></svg>',
              ],
              { type: "image/svg+xml" },
            ),
          );
        return new Promise<Blob>(() => undefined);
      });
    }
  }
  if (scenario === "images-unreachable") {
    const picture = (fill: string) =>
      new Blob(
        [
          `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${fill}"/></svg>`,
        ],
        { type: "image/svg+xml" },
      );
    let refusals = 2;
    let saved = 1;
    for (const [path, answer] of [
      [
        "/media/refused.png",
        () =>
          refusals-- > 0
            ? Response.json(
                {
                  error: "unavailable",
                  reason: "Couldn’t reach your Computer. Try again.",
                },
                { status: 503 },
              )
            : new Response(picture("#7ab8a4")),
      ],
      [
        "/media/saved.svg",
        () =>
          new Response(picture("#edd8ac"), {
            headers:
              saved-- > 0 ? { [computerSavedCopyHeader]: "1" } : undefined,
          }),
      ],
    ] as const) {
      files.set(path, () => Promise.resolve(picture("#415e65")));
      hostAnswers.set(path, () => {
        opt.onRead?.(path);
        return answer();
      });
    }
  }
  if (scenario === "gill-navigate") {
    for (let index = 0; index < 48; index += 1) {
      files.set(`/media/print-${String(index).padStart(2, "0")}.svg`, () =>
        Promise.resolve(
          new Blob(
            [
              `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="${index === 47 ? "#edd8ac" : "#7ab8a4"}"/><circle cx="200" cy="140" r="100" fill="#415e65"/><text x="20" y="280" fill="white" font-size="28">Print ${String(index)}</text></svg>`,
            ],
            { type: "image/svg+xml" },
          ),
        ),
      );
    }
  }
  if (
    scenario === "viewer-images" ||
    scenario === "viewer-actual-size" ||
    scenario === "viewer-video" ||
    scenario === "viewer-resumed"
  ) {
    // Browser-native PNG encoding makes Download exercise the real export path.
    // No network, generated-product claim or handwritten image encoder.
    const count = scenario === "viewer-images" ? 40 : 3;
    for (let index = 0; index < count; index += 1) {
      if (scenario !== "viewer-images" && index === 1) {
        files.set("/media/print-01.mp4", () =>
          videoFixture(
            new URL("./fixtures/viewer-testsrc.mp4", import.meta.url),
          ),
        );
        continue;
      }
      const path = `/media/print-${String(index).padStart(2, "0")}.png`;
      let encoded: Promise<Blob> | undefined;
      files.set(path, () => {
        opt.onRead?.(path);
        return (encoded ??= new Promise<Blob>((resolve, reject) => {
          const canvas = document.createElement("canvas");
          const portrait = index % 2 === 1;
          canvas.width =
            scenario === "viewer-actual-size" && index === 0
              ? 2048
              : portrait
                ? 600
                : 1200;
          canvas.height =
            scenario === "viewer-actual-size" && index === 0
              ? 1536
              : portrait
                ? 1000
                : 700;
          const context = canvas.getContext("2d");
          if (!context) {
            reject(new Error("Canvas unavailable"));
            return;
          }
          context.fillStyle = index % 3 === 0 ? "#7ab8a4" : "#edd8ac";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = "#415e65";
          context.beginPath();
          context.arc(canvas.width / 2, canvas.height / 2, 180, 0, Math.PI * 2);
          context.fill();
          context.fillStyle = "#ffffff";
          context.font = "48px sans-serif";
          context.fillText(
            `Fixture print ${String(index)}`,
            40,
            canvas.height - 40,
          );
          canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error("PNG encoding failed"));
          }, "image/png");
        }));
      });
    }
  }
  const capabilities = createCapabilityRegistry();
  const register = capabilities.provide;
  if (opt.characterVoices)
    register(llmGeneration, {
      open: () =>
        Promise.resolve({
          fetch: () =>
            Promise.resolve(
              Response.json({
                choices: [
                  {
                    message: {
                      content:
                        "If the wind steals my scarf, we are calling it an adventure.",
                    },
                  },
                ],
              }),
            ),
          close: () => Promise.resolve(),
          [Symbol.dispose]: () => undefined,
        }),
    });
  register(appStorage, createMemberStorageFixture());
  register(appsOpen, {
    open: () => Promise.resolve(),
    role: () =>
      Promise.resolve(
        opt.filesEditor === false ? null : { displayName: "Inkcap" },
      ),
  });
  const folders = new Set(
    scenario === "folder-missing"
      ? []
      : scenario === "library"
        ? [
            "/media",
            ...(opt.tracks ? ["/media/Rooftop"] : []),
            "/media/Characters",
            "/media/Characters/Mira",
            "/media/Characters/Mira/Winter",
            "/media/Characters/Mira/Winter/Night",
            "/media/Characters/Kenji",
            "/media/Locations",
            "/media/Locations/Forest",
            "/media/Archive",
          ]
        : ["/media"],
  );
  let mediaFolder: string | null =
    opt.folder === undefined
      ? scenario === "folder-unselected" || scenario === "folder-readonly"
        ? null
        : "/media"
      : opt.folder;
  if (opt.folderExists === false) folders.clear();
  const pendingGenerations = new Map<string, PendingGeneration>();
  const resumedRequestId = "fixture-resumed-video";
  if (scenario === "viewer-resumed")
    pendingGenerations.set(resumedRequestId, {
      reference: { requestId: resumedRequestId, computerId },
      input: {
        destination: { path: "/media/resumed-video.mp4" },
        settings: {
          model: "bytedance/seedance-2.0",
          prompt: "Recovered fixture video",
          width: 1280,
          height: 720,
          durationSeconds: 5,
        },
      },
      typed: { prompt: "Recovered fixture video", references: 0 },
      started: true,
    });
  const savedStyles: PromptStyle[] = [
    {
      id: 1,
      name: "Storybook gouache",
      text: "Gouache storybook illustration with soft edges and a warm palette.",
      builtIn: false,
    },
  ];
  const styleList = () => ({ styles: [...BUILT_IN_STYLES, ...savedStyles] });
  const savedCharacters: PromptCharacter[] = [
    {
      id: 1,
      name: "Mira",
      description: "a tall girl with silver hair and a red scarf",
      references: [{ path: "/media/forest-light.jpg" }],
    },
    {
      id: 2,
      name: "Kenji",
      description: "a quiet boy in a blue raincoat",
      references: [
        { path: "/media/alpine-lake.jpg" },
        { path: "/media/coast.jpg" },
      ],
    },
  ];
  if (opt.characterVoices) {
    const mira = savedCharacters.at(0);
    if (!mira) throw new Error("Missing fixture character");
    savedCharacters[0] = {
      ...mira,
      voice: "voice_111111111111111111111",
      voiceLabel: "George",
    };
  }
  const keptVoices = new Map<string, string>([
    ["voice_111111111111111111111", "George"],
  ]);
  const characterList = () => ({ characters: [...savedCharacters] });
  if (opt.pending)
    pendingGenerations.set("fixture-old-1", {
      reference: { requestId: "fixture-old-1", computerId },
      input: {
        destination: { path: "/media/print-2026-10-06-mushroom-knight.png" },
        settings: {
          model: DEFAULT_MODEL_ID,
          prompt: "a mushroom knight",
          width: 1024,
          height: 768,
        },
      },
      typed: { prompt: "a mushroom knight", references: 0 },
    });
  const underPath = (path: string) => (name: string) =>
    name === path || name.startsWith(`${path}/`);
  /** The Computer's directory listing over the fixture's files, as its `list` answers it. */
  const listFixture = async (path: string, limit: number, offset: number) => {
    await opt.beforeList?.({ path, limit, offset });
    if (scenario === "gallery-loading" && limit !== 1)
      return new Promise<{
        path: string;
        entries: readonly never[];
        nextOffset: null;
      }>(() => undefined);
    if (!folders.has(path)) return Promise.reject(new Error("Folder missing"));
    const base = path.replace(/\/$/, "");
    const direct = new Map<string, "file" | "directory">();
    for (const name of [...files.keys(), ...folders]) {
      if (!name.startsWith(`${base}/`)) continue;
      const rest = name.slice(base.length + 1).split("/");
      if (rest[0] === "") continue;
      if (rest.length === 1)
        direct.set(rest[0], files.has(name) ? "file" : "directory");
      else direct.set(rest[0], "directory");
    }
    const entries = [...direct]
      .map(([name, type]) => ({ name, type, size: 0, modifiedAt: 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return Promise.resolve({
      path,
      entries: entries.slice(offset, offset + limit),
      nextOffset: offset + limit < entries.length ? offset + limit : null,
    });
  };
  const libraryMethod = (method: string, input: string) => {
    const body: unknown = JSON.parse(input);
    if (method === "describeFiles") {
      const { paths } = z.object({ paths: z.array(z.string()) }).parse(body);
      return {
        files: paths.map((path) => {
          const known = files.has(path);
          const track = fixtureTracks.find((entry) => entry.path === path);
          if (known && track?.mode != null) {
            const label =
              track.mode === "voice" ? "Multilingual v2" : "Eleven Music v2";
            return {
              path,
              kind: "audio",
              model: label,
              modelLabel: label,
              audioMode: track.mode,
              durationSeconds: track.seconds,
              prompt: track.prompt,
              createdAt: Date.now() - track.daysAgo * 86_400_000,
              favorite: favorites.has(path),
            };
          }
          const model =
            track?.mode === null
              ? null
              : path.endsWith(".mp3")
                ? "elevenlabs/eleven-multilingual-v2"
                : path.endsWith(".mp4")
                  ? "Seedance 2.0"
                  : path.includes("/Characters/") ||
                      path.endsWith("alpine-lake.jpg") ||
                      (opt.longInfo && path.endsWith(longInfoName))
                    ? "GPT Image 2"
                    : null;
          return {
            path,
            kind:
              !known || model === null
                ? null
                : path.endsWith(".mp4")
                  ? "video"
                  : path.endsWith(".mp3")
                    ? "audio"
                    : "image",
            model,
            modelLabel: model,
            audioMode: known && path.endsWith(".mp3") ? "voice" : null,
            durationSeconds: videos.get(path) ?? null,
            prompt: null,
            createdAt: null,
            favorite: favorites.has(path),
          };
        }),
      };
    }
    if (method === "listCollections") {
      const { folder } = z
        .object({ folder: z.string().optional() })
        .parse(body);
      const parent = folder === undefined ? "/media" : `/media/${folder}`;
      return listFixture(parent, 100, 0).then(async (page) => {
        const collections = [];
        for (const entry of page.entries) {
          if (entry.type !== "directory") continue;
          const read = await summarizeCollection(
            (request) =>
              listFixture(request.path, request.limit, request.offset),
            `${parent}/${entry.name}`,
          );
          if ("refused" in read) return read.refused;
          collections.push({
            name: entry.name,
            folder:
              folder === undefined ? entry.name : `${folder}/${entry.name}`,
            ...read.summary,
          });
        }
        return { collections };
      });
    }
    if (method === "setFavorite") {
      const { paths, favorite } = z
        .object({ paths: z.array(z.string()), favorite: z.boolean() })
        .parse(body);
      for (const path of paths)
        if (favorite) favorites.add(path);
        else favorites.delete(path);
      return { favorite, count: paths.length };
    }
    if (method === "listFavorites") {
      if (opt.favoritesFail) return { error: "not_granted" };
      const { after, limit } = z
        .object({ after: z.string().nullable().optional(), limit: z.number() })
        .parse(body);
      const all = [...favorites].filter((path) => files.has(path)).sort();
      const page = all
        .filter((path) => after == null || path > after)
        .slice(0, limit);
      return {
        paths: page,
        next:
          page.length === limit && all.at(-1) !== page.at(-1)
            ? (page.at(-1) ?? null)
            : null,
      };
    }
    if (method === "deleteFiles") {
      const { paths } = z.object({ paths: z.array(z.string()) }).parse(body);
      deleteProbe.calls.push(paths);
      const refusal = deleteProbe.refusal;
      if (refusal !== undefined)
        return {
          deleted: [],
          failed: paths.map((path) => ({ path, error: refusal })),
        };
      for (const path of paths) {
        files.delete(path);
        favorites.delete(path);
      }
      return { deleted: paths, failed: [] };
    }
    if (method === "moveFiles") {
      const { paths, folder, name } = z
        .object({
          paths: z.array(z.string()),
          folder: z.string().optional(),
          name: z.string().optional(),
        })
        .parse(body);
      const target = folder === undefined ? "/media" : `/media/${folder}`;
      const moved: { from: string; to: string }[] = [];
      const failed: { path: string; error: string }[] = [];
      for (const from of paths) {
        const to = `${target}/${name ?? from.slice(from.lastIndexOf("/") + 1)}`;
        const exists = (path: string) => files.has(path) || folders.has(path);
        if (!files.has(from) && !folders.has(from))
          failed.push({ path: from, error: "not_found" });
        else if (exists(to)) failed.push({ path: from, error: "conflict" });
        else if (to.startsWith(`${from}/`))
          failed.push({ path: from, error: "invalid" });
        else {
          folders.add(target);
          for (const key of [...files.keys()].filter(underPath(from))) {
            const read = files.get(key);
            if (read === undefined) continue;
            files.delete(key);
            files.set(to + key.slice(from.length), read);
            if (favorites.delete(key))
              favorites.add(to + key.slice(from.length));
          }
          for (const dir of [...folders].filter(underPath(from))) {
            folders.delete(dir);
            folders.add(to + dir.slice(from.length));
          }
          moved.push({ from, to });
        }
      }
      return { moved, failed };
    }
    return undefined;
  };
  /** The person's saved thumbnail size, kept for the life of the fixture. */
  let savedTileSize: TileSize = "m";
  /** The member methods Prints' own window calls, answered from fixture state. */
  const memberMethod = (
    method: string,
    raw: string,
  ): Promise<WhistleJsonValue> => {
    const body: unknown = JSON.parse(raw);
    const input = <S extends Schema.Decoder<unknown>>(schema: S): S["Type"] =>
      Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(body);
    switch (method) {
      case memberMethods.readNotices:
        return noticeStore(input(computerInputSchema).computerId);
      case memberMethods.dismissNotices: {
        const command = input(dismissNoticesInputSchema);
        return noticeStore(command.computerId, command.keys);
      }
      case memberMethods.readTileSize:
        input(computerInputSchema);
        return Promise.resolve({ tileSize: savedTileSize });
      case memberMethods.saveTileSize: {
        const command = input(saveTileSizeInputSchema);
        savedTileSize = command.tileSize;
        return Promise.resolve({ tileSize: savedTileSize });
      }
      case memberMethods.listStyles:
        input(computerInputSchema);
        if (opt.libraryFailure === "styles-read")
          return Promise.reject(
            new AppError("Reading styles timed out", {
              code: "TIMEOUT",
              retryable: true,
            }),
          );
        return Promise.resolve(styleList());
      case memberMethods.saveStyle: {
        const command = input(saveStyleInputSchema);
        if (opt.libraryFailure === "style-save")
          return Promise.reject(
            new AppError("Style write denied", {
              code: "CAPABILITY_DENIED",
              retryable: false,
            }),
          );
        const index = savedStyles.findIndex((style) => style.id === command.id);
        const style = {
          id:
            command.id ??
            Math.max(0, ...savedStyles.map((saved) => saved.id)) + 1,
          name: command.name,
          text: command.text,
          builtIn: false,
        };
        if (index === -1) savedStyles.push(style);
        else savedStyles[index] = style;
        return Promise.resolve(styleList());
      }
      case memberMethods.deleteStyle: {
        const command = input(deleteStyleInputSchema);
        const index = savedStyles.findIndex((style) => style.id === command.id);
        if (index !== -1) savedStyles.splice(index, 1);
        return Promise.resolve(styleList());
      }
      case memberMethods.readPrintStyle:
        return Promise.resolve({
          // A style is for pictures; a recorded sound never has one.
          style:
            scenario === "studio" &&
            !input(readPrintStyleInputSchema).path.endsWith(".mp3")
              ? "Storybook gouache"
              : null,
        });
      case memberMethods.listCharacters:
        input(computerInputSchema);
        if (opt.libraryFailure === "characters-read")
          return Promise.reject(
            new AppError("Reading characters timed out", {
              code: "TIMEOUT",
              retryable: true,
            }),
          );
        return Promise.resolve(characterList());
      case memberMethods.keepCharacterVoice: {
        const command = keepCharacterVoiceInputSchema.parse(body);
        const presets =
          listMediaModels().find((model) => model.audio?.mode === "speech")
            ?.audio?.voices ?? [];
        const preset = presets.find((entry) => entry.id === command.presetId);
        if (!preset)
          throw new Error("This preset is not in the fixture catalog");
        const index = presets.indexOf(preset);
        const voice = `voice_${String(index + 1).padStart(21, "0")}`;
        const label = preset.label.split(" · ")[0] ?? preset.label;
        keptVoices.set(voice, label);
        return Promise.resolve({ voice, voiceLabel: label });
      }
      case memberMethods.saveCharacter: {
        const command = saveCharacterInputSchema.parse(body);
        const index = savedCharacters.findIndex(
          (character) => character.id === command.id,
        );
        const voiceLabel =
          command.voice === undefined
            ? undefined
            : keptVoices.get(command.voice);
        if (command.voice !== undefined && voiceLabel === undefined)
          throw new Error("This voice is not in the fixture library");
        let character: PromptCharacter = {
          id:
            command.id ??
            Math.max(0, ...savedCharacters.map((saved) => saved.id)) + 1,
          name: command.name,
          description: command.description,
          references: command.references,
        };
        if (command.voice !== undefined && voiceLabel !== undefined)
          character = { ...character, voice: command.voice, voiceLabel };
        if (index === -1) savedCharacters.push(character);
        else savedCharacters[index] = character;
        return Promise.resolve(characterList());
      }
      case memberMethods.deleteCharacter: {
        const command = deleteCharacterInputSchema.parse(body);
        const index = savedCharacters.findIndex(
          (character) => character.id === command.id,
        );
        if (index !== -1) savedCharacters.splice(index, 1);
        return Promise.resolve(characterList());
      }
      case memberMethods.rememberGeneration: {
        const record = normalizePendingGeneration(
          input(rememberGenerationInputSchema).record,
        );
        const previous = pendingGenerations.get(record.reference.requestId);
        // A retry re-remembers the same command, which clears a recorded failure.
        if (
          previous &&
          JSON.stringify({
            ...previous,
            failure: undefined,
            started: undefined,
          }) !== JSON.stringify(record)
        )
          return Promise.reject(
            new Error("Generation reference already has another input"),
          );
        const kept = normalizePendingGeneration({
          ...record,
          started: previous?.started,
        });
        pendingGenerations.set(record.reference.requestId, kept);
        return Promise.resolve(kept);
      }
      case memberMethods.startGeneration: {
        const { reference } = input(startGenerationInputSchema);
        const taken = pendingGenerations.get(reference.requestId);
        if (taken)
          pendingGenerations.set(reference.requestId, {
            ...taken,
            started: true,
          });
        return Promise.resolve({ started: taken !== undefined });
      }
      case memberMethods.replaceGeneration: {
        const { reference, successor } = input(replaceGenerationInputSchema);
        const previous = pendingGenerations.get(reference.requestId);
        if (!previous)
          return Promise.reject(
            new Error("No remembered generation matches this reference"),
          );
        pendingGenerations.delete(reference.requestId);
        pendingGenerations.set(successor.requestId, {
          ...previous,
          reference: successor,
          failure: undefined,
          started: undefined,
        });
        return Promise.resolve({ successor });
      }
      case memberMethods.failGeneration: {
        const command = input(failGenerationInputSchema);
        const previous = pendingGenerations.get(command.reference.requestId);
        if (!previous)
          return Promise.reject(
            new Error("No remembered generation matches this reference"),
          );
        const failed = { ...previous, failure: command.failure };
        pendingGenerations.set(command.reference.requestId, failed);
        return Promise.resolve(failed);
      }
      case memberMethods.completeGeneration: {
        const command = input(completeGenerationRequestSchema);
        pendingGenerations.delete(command.reference.requestId);
        opt.onGenerationComplete?.();
        return Promise.resolve({
          printId: command.reference.requestId,
          computerId: command.reference.computerId,
        });
      }
      case memberMethods.forgetGeneration: {
        const command = input(forgetGenerationInputSchema);
        const previous = pendingGenerations.get(command.reference.requestId);
        if (previous?.reference.computerId === command.reference.computerId)
          pendingGenerations.delete(command.reference.requestId);
        return Promise.resolve({ removed: true });
      }
      case memberMethods.listGenerations: {
        const command = input(listGenerationsInputSchema);
        const records = [...pendingGenerations.values()]
          .filter(
            (record) => record.reference.requestId > (command.after ?? ""),
          )
          .sort((a, b) =>
            a.reference.requestId.localeCompare(b.reference.requestId),
          );
        return Promise.resolve({ records, next: null });
      }
      case memberMethods.selectFolder:
        mediaFolder = input(selectFolderInputSchema).path;
        break;
      case memberMethods.readFolder:
        input(computerInputSchema);
        if (scenario === "folder-loading" || scenario === "host-stalled")
          return new Promise<{ path: string; configured: boolean }>(
            () => undefined,
          );
        // The host's own words for a read that failed: a Team coming back from
        // storage, and a failure that is ours with its ref.
        if (scenario === "folder-restoring")
          return Promise.reject(
            new AppError("App execution unavailable", {
              code: "HOST_FAILURE",
              retryable: true,
              reason: "restoring",
            }),
          );
        if (scenario === "folder-failed")
          return Promise.reject(
            new AppError("App execution unavailable", {
              code: "HOST_FAILURE",
              retryable: true,
              reason: "internal",
              ref: "ab12cd34",
            }),
          );
        break;
      default:
        return Promise.reject(new Error("No matching fixture member method"));
    }
    return Promise.resolve({
      path: mediaFolder ?? defaultMediaLibraryPath,
      configured: mediaFolder !== null,
    });
  };
  const isMemberMethod = (method: string): boolean =>
    Object.values<string>(memberMethods).includes(method);
  const episodes = episodeMethods(opt.episodes ?? "seeded");
  register(appMethods, {
    call: (method, input) =>
      episodes(method, input) ??
      (isMemberMethod(method)
        ? memberMethod(method, input)
        : (scenario === "library" || scenario === "viewer-images") &&
            [
              "describeFiles",
              "listCollections",
              "setFavorite",
              "listFavorites",
              "moveFiles",
              "deleteFiles",
            ].includes(method)
          ? (
              opt.beforeLibraryMethod?.(method, input) ?? Promise.resolve()
            ).then(() => libraryMethod(method, input) ?? {})
          : method === "getVideoReferenceDefault"
            ? Promise.resolve(
                z
                  .object({
                    references: z.array(
                      z.object({
                        path: z.string(),
                        computerId: z.string().optional(),
                      }),
                    ),
                  })
                  .parse(JSON.parse(input))
                  .references.every((reference) => {
                    const output = fixtureOutput(
                      reference.path,
                      edits.get(reference.path),
                    );
                    return (
                      (reference.computerId ?? context.computerId) ===
                        context.computerId &&
                      (opt.referenceSource ?? output.print.source) ===
                        "recorded" &&
                      output.print.kind === "image"
                    );
                  }),
              )
            : method === "getOutput" &&
                (scenario === "studio" ||
                  scenario === "viewer-images" ||
                  scenario === "library")
              ? Promise.resolve(
                  (() => {
                    const { path } = outputPathRequest.parse(JSON.parse(input));
                    const recorded = fixtureOutput(path, edits.get(path));
                    const output =
                      opt.referenceSource === undefined
                        ? recorded
                        : {
                            ...recorded,
                            print: {
                              ...recorded.print,
                              source: opt.referenceSource,
                            },
                          };
                    return opt.longInfo
                      ? {
                          ...output,
                          typed: {
                            ...output.typed,
                            prompt:
                              "A quiet forest in the rain. " +
                              "inkcap".repeat(90) +
                              "\n" +
                              "Keep the soft light and detailed foreground. ".repeat(
                                12,
                              ),
                          },
                        }
                      : output;
                  })(),
                )
              : method === "openOutput" && scenario === "gill-navigate"
                ? Promise.resolve({
                    printId: "fixture-last-output",
                    path: "/media/print-47.svg",
                    byteOffset: 0,
                    content: "PA==",
                    encoding: "base64",
                    truncated: true,
                  })
                : Promise.reject(new Error("No matching fixture output"))),
  });
  if (opt.computerSelected !== false) {
    register(computerList, {
      list: ({ path, limit, offset }) => listFixture(path, limit, offset),
    });
    register(computerReadFile, {
      open: ({ path, resize }) =>
        Promise.resolve(
          new RpcStub(
            new (class extends RpcTarget {
              readonly stop = new AbortController();
              async response() {
                await opt.beforeRead?.(path);
                const read = files.get(path);
                const query = new URLSearchParams({ path });
                for (const [name, value] of Object.entries(resize ?? {}))
                  query.set(name, String(value));
                return Object.assign(
                  opt.readFileUrl
                    ? await fetch(opt.readFileUrl + "?" + query.toString(), {
                        signal: this.stop.signal,
                      })
                    : (hostAnswers.get(path)?.() ??
                        new Response(read ? await read() : null, {
                          status: read ? 200 : 404,
                        })),
                  {
                    [Symbol.dispose]() {
                      /* In-memory response has no remote resource. */
                    },
                  },
                );
              }
              close() {
                this.stop.abort();
              }
            })(),
          ),
        ),
    });
  }
  if (
    opt.writable !== false &&
    opt.computerSelected !== false &&
    scenario !== "folder-readonly"
  )
    register(computerWriteFile, {
      mkdir: ({ path }) => {
        folders.add(path);
        return Promise.resolve();
      },
      replace: async ({ path, expectedContent, content }) => {
        if (opt.writeFails)
          throw new Error(
            "Fixture: the Computer refused the write (disk full).",
          );
        const read = files.get(path);
        if (read === undefined) return { kind: "conflict" };
        const current = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(await (await read()).arrayBuffer());
        if (current !== expectedContent || files.get(path) !== read)
          return { kind: "conflict" };
        const replacement = new Blob([content], {
          type: "text/plain;charset=utf-8",
        });
        files.set(path, () => Promise.resolve(replacement));
        return { kind: "replaced", path, bytes: replacement.size };
      },
      open: ({ path }) =>
        Promise.resolve(
          new RpcStub(
            new (class extends RpcTarget {
              async write(content: ReadableStream<Uint8Array>) {
                if (opt.writeFails) {
                  await new Promise((r) => setTimeout(r, 600));
                  throw new Error(
                    "Fixture: the Computer refused the write (disk full).",
                  );
                }
                const blob = await new Response(content).blob();
                if (opt.finishUpload) await opt.finishUpload();
                else await new Promise((resolve) => setTimeout(resolve, 1200));
                files.set(path, () => Promise.resolve(blob));
              }
              close() {
                /* The in-memory write has already settled. */
              }
            })(),
          ),
        ),
    });
  const attempts = new Map<string, MediaGenerationAttemptHandle>();
  const generations = new Map<string, AbortController>();
  const createFixtureAttempt = (requestId: string) => {
    const controller = new AbortController();
    generations.set(requestId, controller);
    let tries = 0;
    const attempt: MediaGenerationAttemptHandle = {
      reference: () => Promise.resolve({ requestId, computerId }),
      async generate(input) {
        await opt.finishGeneration?.();
        await pause(opt.generationDelayMs ?? 1800, controller.signal);
        tries += 1;
        if (opt.insufficientCredits)
          return {
            kind: "failed",
            failure: {
              code: "INSUFFICIENT_CREDIT",
              message:
                "Media generation needs Team credit. Add credit in Billing, then retry.",
              retryable: false,
            },
          } satisfies MediaGenerationOutcome;
        if (opt.fail === "daily-limit" || opt.fail === "daily-meter-error")
          return {
            kind: "failed",
            failure: {
              code:
                opt.fail === "daily-limit"
                  ? "DAILY_LIMIT_REACHED"
                  : "HOST_FAILURE",
              message:
                opt.fail === "daily-limit"
                  ? "Today's spending limit for this Oyster is used up. It resets at 00:00 UTC."
                  : "Couldn't check today's spending limit. Try again.",
              stage: "billing",
              retryable: false,
            },
          } satisfies MediaGenerationOutcome;
        if (opt.fail === "timeout")
          return {
            kind: "failed" as const,
            failure: {
              code: "TIMEOUT" as const,
              message: "Fixture: no answer.",
              retryable: true,
            },
          };
        if (opt.fail === "refused")
          // The shape the host sends for a provider's content refusal.
          return {
            kind: "failed" as const,
            failure: {
              code: "SAFETY_FILTER_REFUSED" as const,
              message: "The model refused this prompt.",
              stage: "provider" as const,
              provider: {
                category: "Error" as const,
                code: 3030,
                reason: "content_refused" as const,
              },
              retryable: false,
            },
          };
        if (opt.fail === "gateway-hosted" || opt.fail === "gateway-oyster")
          return {
            kind: "failed" as const,
            failure: {
              code: "MEDIA_PROVIDER_FAILURE_UNCHARGED" as const,
              message:
                opt.fail === "gateway-oyster"
                  ? "Images and video are not available right now. Set AI_GATEWAY_ID in your Oyster's configuration."
                  : "Images and video are not available right now. This is on our side.",
              stage: "provider" as const,
              provider: {
                category: "Error" as const,
                code: null,
                reason: "gateway_not_configured" as const,
              },
              retryable: false,
            },
          };
        if (
          opt.fail === "provider-timeout" ||
          opt.fail === "provider-unreported"
        )
          // The host's shape for an uncharged provider failure, with and
          // without the provider's allowlisted facts.
          return {
            kind: "failed" as const,
            failure: {
              code: "MEDIA_PROVIDER_FAILURE_UNCHARGED" as const,
              message:
                "The model couldn't complete this generation. You weren't charged. Change the prompt or model and send again.",
              stage: "provider" as const,
              ...(opt.fail === "provider-timeout" && {
                provider: {
                  category: "Error" as const,
                  code: 3007,
                  reason: "timeout" as const,
                },
              }),
              retryable: false,
            },
          };
        if (opt.fail === "reference-refused")
          return {
            kind: "failed" as const,
            failure: {
              code: "MEDIA_PROVIDER_FAILURE_UNCHARGED" as const,
              message: "The model couldn't complete this generation.",
              stage: "provider" as const,
              provider: {
                category: "Error" as const,
                code: 7003,
                reason: "reference_has_real_person" as const,
              },
              retryable: false,
            },
          };
        if (opt.fail === "video-interrupted")
          // A background video whose alarm died after dispatch: the Hub names
          // the interruption and confirmed it released the hold at zero units.
          return {
            kind: "failed" as const,
            failure: {
              code: "MEDIA_PROVIDER_FAILURE_UNCHARGED" as const,
              message: "The model couldn't complete this generation.",
              stage: "provider" as const,
              provider: {
                category: "media_service" as const,
                failure: "interrupted" as const,
              },
              retryable: false,
            },
          };
        if (opt.fail === "error")
          return {
            kind: "failed" as const,
            failure: {
              code: "HOST_FAILURE" as const,
              message: "Fixture: the model rejected this prompt.",
              retryable: false,
            },
          };
        if (scenario === "retry" && tries === 1)
          return {
            kind: "failed" as const,
            failure: {
              code: "HOST_FAILURE" as const,
              message:
                "Fixture: saving was interrupted. Retry this same generation.",
              retryable: true,
            },
          };
        const chosen = listMediaModels().find(
          (model) => model.id === input.settings.model,
        );
        if (chosen?.kind === "audio") {
          // The same decodable bytes under an .mp3 name; the viewer decodes by content.
          const sound = synthClipBlob(
            input.settings.durationSeconds ?? 8,
            chosen.audio?.mode === "music" ? "music" : "speech",
            input.settings.prompt.length,
          );
          files.set(input.destination.path, () => Promise.resolve(sound));
          return {
            kind: "succeeded" as const,
            result: {
              destination: { computerId, path: input.destination.path },
              model: input.settings.model,
              bytes: sound.size,
              costMilliunits: 0,
              format: "mp3" as const,
            },
          };
        }
        if (chosen?.transform != null) {
          // An image edit names no size: the cutout keeps the print's shape and
          // an upscale grows toward its target (kept small for the browser).
          const side =
            input.settings.targetMegapixels === undefined
              ? 1024
              : Math.min(
                  2048,
                  Math.round(Math.sqrt(input.settings.targetMegapixels * 1e6)),
                );
          const edited = await photograph(samples[0].name, side, side);
          files.set(input.destination.path, () => Promise.resolve(edited));
          const source = input.settings.references?.at(0);
          if (source !== undefined)
            edits.set(input.destination.path, {
              model: input.settings.model,
              source: source.path,
              prompt: input.settings.prompt,
            });
          return {
            kind: "succeeded" as const,
            result: {
              destination: { computerId, path: input.destination.path },
              model: input.settings.model,
              bytes: edited.size,
              costMilliunits: 0,
              format: "jpeg" as const,
            },
          };
        }
        const video = chosen?.kind === "video";
        if (
          video &&
          (input.settings.width !== 1280 ||
            input.settings.height !== 720 ||
            input.settings.durationSeconds !== 5)
        )
          return {
            kind: "failed" as const,
            failure: {
              code: "INVALID_ARGUMENT" as const,
              message:
                "The local video fixture supports 1280×720 for 5 seconds.",
              retryable: false,
            },
          };
        const blob = video
          ? await videoFixture(
              new URL("./fixtures/viewer-generation.mp4", import.meta.url),
            )
          : await photographAt(
              samples[0].name,
              input.settings.width ?? 1,
              input.settings.height ?? 1,
            );
        files.set(input.destination.path, () => Promise.resolve(blob));
        return {
          kind: "succeeded" as const,
          result: {
            destination: { computerId, path: input.destination.path },
            model: input.settings.model,
            width: input.settings.width,
            height: input.settings.height,
            bytes: blob.size,
            costMilliunits: 0,
            format: video ? ("mp4" as const) : ("jpeg" as const),
          },
        };
      },
    };
    attempts.set(requestId, attempt);
    return attempt;
  };
  if (scenario === "viewer-resumed") createFixtureAttempt(resumedRequestId);
  if (
    scenario !== "unavailable" &&
    opt.mediaGen !== false &&
    opt.computerSelected !== false
  )
    register(mediaGeneration, {
      describe: () =>
        scenario === "host-stalled"
          ? new Promise<never>(() => undefined)
          : opt.modelsError
            ? Promise.reject(
                new Error(
                  "Fixture: the Media model registry could not be reached.",
                ),
              )
            : Promise.resolve({
                computerId,
                canGenerate: opt.canGenerate ?? true,
                models: listMediaModels(),
              }),
      // A fixture host's own price list (the real Hub meters Darkroom's
      // estimate): video by the second, images flat; the UI only displays it.
      quote:
        opt.quote === false
          ? undefined
          : opt.quoteUrl !== undefined
            ? (settings) => quoteFromHost(opt.quoteUrl, settings)
            : (settings) =>
                Promise.resolve({
                  costMilliunits: fixturePrice(settings),
                }),
      restoreAttempt: (reference) => {
        const attempt = attempts.get(reference.requestId);
        if (reference.computerId !== computerId || attempt === undefined)
          return Promise.reject(new Error("Fixture generation is unavailable"));
        return Promise.resolve(attempt);
      },
      cancelAttempt: (reference) => {
        if (reference.computerId !== computerId)
          return Promise.reject(new Error("Fixture Computer does not match"));
        generations.get(reference.requestId)?.abort();
        return Promise.resolve();
      },
      createAttempt: () =>
        Promise.resolve(
          createFixtureAttempt(
            `fixture-generation-${String(attempts.size + 1)}`,
          ),
        ),
    });
  // Public links: one live share per Print, off until turned on.
  const shares = new Map<string, MediaShareStatus>();
  if (scenario !== "unavailable" && opt.mediaShare !== false)
    register(mediaShare, {
      status: (requestId) =>
        Promise.resolve(shares.get(requestId) ?? { shared: false }),
      share: ({ requestId, showPrompt }) => {
        const live = shares.get(requestId) ?? {
          shared: true as const,
          url: `https://fungi.computer/p/${String(shares.size + 1).padStart(22, "x")}`,
          showPrompt,
        };
        shares.set(requestId, live);
        return Promise.resolve(live);
      },
      stop: (requestId) => {
        shares.delete(requestId);
        return Promise.resolve({ shared: false as const });
      },
    });
  const setup: ReturnType<AppRoot["context"]["get"]>["setup"] =
    opt.mediaSetup === undefined
      ? undefined
      : {
          models: "ready",
          media: opt.mediaSetup,
          git: "ready",
          terminal: "ready",
        };
  let context: ReturnType<AppRoot["context"]["get"]> = {
    setup,
    computerId: opt.computerSelected === false ? null : computerId,
    focus: { editing: false, surface: null },
    openRequest: null,
    visibility: "visible",
  };
  if (opt.teamHasComputers !== undefined)
    context = { ...context, teamHasComputers: opt.teamHasComputers };
  const contextListeners = new Set<
    (value: ReturnType<AppRoot["context"]["get"]>) => void
  >();
  deleteProbe.switchComputer = (next) => {
    context = { ...context, computerId: next };
    for (const listener of contextListeners) listener(context);
  };
  return {
    notices: createNoticeCenter(),
    capabilities,
    commands: createPreviewCommands(),
    context: {
      get: () => context,
      subscribe: (listener) => {
        contextListeners.add(listener);
        return () => {
          contextListeners.delete(listener);
        };
      },
    },
    identity: { appId: "media", releaseId: "workbench", surfaceId: "prints" },
    lifecycle: { get: () => "connected", subscribe: () => () => undefined },
    theme: { get: () => "latte", subscribe: () => () => undefined },
    window: {
      onRecoverUnsavedText: () => () => undefined,
      onBeforeClose: () => () => undefined,
      navigation: opt.navigation ?? inertHostNavigation,
    },
    ui: {
      openNavigation: ({ path }) => {
        onNavigate(path);
        return Promise.resolve();
      },
      reportStatus: opt.status?.reportStatus ?? (() => Promise.resolve()),
      onStatusAction: opt.status?.onStatusAction ?? (() => () => undefined),
      requestAppPermissions: () => Promise.resolve("declined" as const),
      openTeamBilling: opt.openTeamBilling ?? (() => Promise.resolve()),
      requestComputerChoice:
        opt.requestComputerChoice ??
        (() => Promise.reject(new Error("No picker"))),
      requestBrowserAction:
        opt.requestBrowserAction ??
        (() => {
          throw new Error("Unexpected browser action");
        }),
      openSetup: opt.openSetup ?? (() => Promise.resolve("unavailable")),
      openDesktopSettings: () => Promise.resolve(),
      reportAgentSessionSelection: () => Promise.resolve(),
      notify: () => Promise.resolve(),
      clearNotice: () => Promise.resolve(),
      onNoticeAction: () => () => undefined,
    },
    dispose() {
      /* Story-local data is released with this fixture. */
    },
  };
}

/** The Oyster proof's price: the real `/media/quote` route, as an admitted owner. */
async function quoteFromHost(
  url: string | undefined,
  settings: MediaGenerationSelection,
) {
  if (url === undefined) throw new Error("No quote host");
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Oyster-Installation": "capability-fixture",
      "x-who": "owner",
    },
    body: JSON.stringify({ settings }),
  });
  if (!response.ok) throw new Error("The host could not price this");
  return Schema.decodeUnknownSync(
    Schema.Struct({ costMilliunits: Schema.Int }),
  )(await response.json());
}
