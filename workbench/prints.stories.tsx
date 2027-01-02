import {
  createGalleryRaceControl,
  GalleryRaceControls,
} from "./gallery-races.fixture.js";
import {
  createPagingArrivalControl,
  PagingArrivalControls,
} from "./paging-arrivals.fixture.js";
import { correlationKey } from "@fungi.computer/cairn";
import type { StoryDefault } from "@ladle/react";
import { createQueryClient } from "@fungi.computer/agar/query";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { MediaPane } from "../src/MediaPane.js";
import { createPrintsFixture, type CaptureOptions } from "./fixtures.js";
import { fixtureNotices } from "./notice-store.js";
import { useWorkbenchStatusBar } from "./status-bar.fixture.js";
import { useWorkbenchWindowHeader } from "./window-header.fixture.js";
import { AppStatusItem as StatusReadout } from "@fungi.computer/caps/blocks/app-status-bar";
import "../src/media.css";
import "./workbench.css";
export default { title: "Prints" } satisfies StoryDefault;
function Workbench({
  scenario,
  generationDelayMs,
  beforeRead,
  beforeList,
  beforeLibraryMethod,
  readFileUrl,
  finishGeneration,
  mediaSetup,
  imageCount,
  imageCopies,
  fail,
  quoteUrl,
  favoritesFail,
  wall,
  tracks,
  trackCount,
  episodes,
  longInfo,
  characterVoices,
  pagingArrivals,
  galleryRaces,
}: {
  fail?: CaptureOptions["fail"];
  favoritesFail?: boolean;
  imageCount?: number;
  imageCopies?: number;
  wall?: boolean;
  tracks?: boolean;
  trackCount?: number;
  episodes?: CaptureOptions["episodes"];
  longInfo?: boolean;
  characterVoices?: boolean;
  pagingArrivals?: boolean;
  galleryRaces?: boolean;
  quoteUrl?: string;
  scenario: Parameters<typeof createPrintsFixture>[0] | "disconnected";
  generationDelayMs?: number;
  beforeRead?: CaptureOptions["beforeRead"];
  beforeList?: CaptureOptions["beforeList"];
  beforeLibraryMethod?: CaptureOptions["beforeLibraryMethod"];
  readFileUrl?: string;
  finishGeneration?: CaptureOptions["finishGeneration"];
  mediaSetup?: CaptureOptions["mediaSetup"];
}) {
  const [incoming] = useState(() =>
    pagingArrivals ? createPagingArrivalControl() : null,
  );
  const [races] = useState(() =>
    galleryRaces ? createGalleryRaceControl() : null,
  );
  const [navigation, setNavigation] = useState("");
  const [imageReads, setImageReads] = useState(0);
  const [download, setDownload] = useState("");
  const header = useWorkbenchWindowHeader();
  const statusBar = useWorkbenchStatusBar(
    <>
      <StatusReadout>Local fixture · no charges</StatusReadout>
      {navigation ? (
        <output> Open in editor requested: {navigation}</output>
      ) : null}
      {download ? (
        <output data-viewer-download> Download requested: {download}</output>
      ) : null}
    </>,
  );
  const [client] = useState(createQueryClient);
  useEffect(
    () => () => {
      client.clear();
    },
    [client],
  );
  const [connection] = useState(() => {
    if (scenario === "disconnected") return null;
    const options: NonNullable<Parameters<typeof createPrintsFixture>[3]> = {
      noticeStore: fixtureNotices,
      status: statusBar.status,
      navigation: header.navigation,
      onRead: () => {
        setImageReads((count) => count + 1);
      },
    };
    if (generationDelayMs !== undefined)
      options.generationDelayMs = generationDelayMs;
    if (mediaSetup !== undefined) options.mediaSetup = mediaSetup;
    if (fail !== undefined) options.fail = fail;
    if (imageCount !== undefined) options.imageCount = imageCount;
    if (trackCount !== undefined) options.trackCount = trackCount;
    if (imageCopies !== undefined) options.imageCopies = imageCopies;
    if (wall) options.wall = true;
    if (tracks) options.tracks = true;
    if (episodes !== undefined) options.episodes = episodes;
    if (longInfo) options.longInfo = true;
    if (characterVoices) options.characterVoices = true;
    if (quoteUrl !== undefined) options.quoteUrl = quoteUrl;
    if (favoritesFail !== undefined) options.favoritesFail = favoritesFail;
    if (beforeRead !== undefined) options.beforeRead = beforeRead;
    if (beforeList !== undefined) options.beforeList = beforeList;
    if (beforeLibraryMethod !== undefined)
      options.beforeLibraryMethod = beforeLibraryMethod;
    if (readFileUrl !== undefined) options.readFileUrl = readFileUrl;
    if (incoming) {
      options.beforeList = incoming.beforeList;
      options.beforeRead = incoming.beforeRead;
    }
    if (races) {
      options.beforeLibraryMethod = races.beforeLibraryMethod;
      options.finishGeneration = races.finishGeneration;
      options.onGenerationComplete = races.onGenerationComplete;
    }
    if (finishGeneration !== undefined)
      options.finishGeneration = finishGeneration;
    if (scenario === "viewer-images" || tracks) {
      options.requestBrowserAction = (action) => {
        if (action.kind !== "saveFile")
          throw new Error("Viewer fixture expects a file save");
        setDownload(
          `${action.name} (${action.mime}; ${String(action.bytes.byteLength)} bytes)`,
        );
        return Promise.resolve({ kind: "saved" as const });
      };
    }
    return {
      app: createPrintsFixture(
        scenario,
        setNavigation,
        "prints-workbench",
        options,
      ),
    };
  });
  return (
    <div className="prints-study" data-image-reads={imageReads}>
      <header.Header />
      <div className="prints-study-surface">
        <QueryClientProvider client={client}>
          <MediaPane connection={connection} />
        </QueryClientProvider>
        {statusBar.bar}
        {races && connection ? (
          <GalleryRaceControls app={connection.app} control={races} />
        ) : null}
        {incoming && connection ? (
          <PagingArrivalControls
            app={connection.app}
            client={client}
            control={incoming}
          />
        ) : null}
      </div>
    </div>
  );
}
export const CharacterVoices = () => (
  <Workbench scenario="studio" characterVoices />
);

/** Real fixture directory pages and metadata can be held independently. */
export const PageReads = () => {
  const [listingHeld, setListingHeld] = useState(false);
  const [detailsHeld, setDetailsHeld] = useState(false);
  const [pages, setPages] = useState(0);
  const [control] = useState(() => {
    let releaseListing!: () => void;
    let releaseDetails!: () => void;
    const listing = new Promise<void>((resolve) => {
      releaseListing = resolve;
    });
    const details = new Promise<void>((resolve) => {
      releaseDetails = resolve;
    });
    let listingReleased = false;
    let detailsReleased = false;
    let read = 0;
    return {
      beforeList: async ({
        path,
        limit,
        offset,
      }: Parameters<NonNullable<CaptureOptions["beforeList"]>>[0]) => {
        if (path !== "/media" || limit === 1) return;
        read += 1;
        setPages(read);
        if (offset === 0 || listingReleased) return;
        setListingHeld(true);
        await listing;
        setListingHeld(false);
      },
      beforeLibraryMethod: async (method: string) => {
        if (method !== "describeFiles" || detailsReleased) return;
        setDetailsHeld(true);
        await details;
        setDetailsHeld(false);
      },
      releaseListing: () => {
        listingReleased = true;
        releaseListing();
        setListingHeld(false);
      },
      releaseDetails: () => {
        detailsReleased = true;
        releaseDetails();
        setDetailsHeld(false);
      },
    };
  });
  useEffect(
    () => () => {
      control.releaseListing();
      control.releaseDetails();
    },
    [control],
  );
  return (
    <>
      <Workbench
        scenario="library"
        imageCopies={50}
        beforeList={control.beforeList}
        beforeLibraryMethod={control.beforeLibraryMethod}
      />
      <aside
        data-page-read-proof
        data-list-held={listingHeld}
        data-details-held={detailsHeld}
        data-list-reads={pages}
        style={{
          position: "fixed",
          zIndex: 1000,
          top: 2,
          right: 80,
          display: "flex",
          flexWrap: "wrap",
          gap: 4,
          fontSize: 10,
          maxWidth: "calc(100vw - 90px)",
        }}
      >
        <button type="button" onClick={control.releaseListing}>
          Release directory
        </button>
        <button type="button" onClick={control.releaseDetails}>
          Release details
        </button>
      </aside>
    </>
  );
};

export const Studio = () => <Workbench scenario="studio" />;
/** Full inspector controls with unbroken file and prompt text. */
export const InspectorLong = () => <Workbench scenario="library" longInfo />;
/**
 * The composer's `@` mentions: attach pictures as references from the wall,
 * then type `@` to name them; `test/reference-mentions.browser.mjs` drives it.
 */
export const ReferenceMentions = () => (
  <Workbench scenario="studio" imageCount={4} />
);
/**
 * Audio through the real composer: press the Audio key, write a script or a
 * description, and generate. Fixture sounds are synthesised, never paid for.
 */
export const AudioStudio = () => <Workbench scenario="studio" />;
/** A sound that takes a minute to make, for the generating tile. */
export const AudioGenerating = () => (
  <Workbench scenario="studio" generationDelayMs={60_000} />
);
/** Prints that take a minute to make, to run several at once. */
export const ParallelGenerating = () => (
  <Workbench scenario="studio" generationDelayMs={60_000} />
);
/** A sound the host refuses, for the failure toast. */
export const AudioFailed = () => <Workbench scenario="studio" fail="error" />;
/** A prompt the provider refuses, so the card names the reason. */
export const RefusedPrompt = () => (
  <Workbench scenario="studio" fail="refused" />
);
/** Oyster's HTTP-200 failed outcome must say why in a toast. */
export const DailyLimit = () => (
  <Workbench scenario="studio" fail="daily-limit" generationDelayMs={0} />
);
/** A failed meter RPC says which check failed rather than showing a generic error. */
export const DailyMeterUnavailable = () => (
  <Workbench scenario="studio" fail="daily-meter-error" generationDelayMs={0} />
);
/** Forty prints for the Library, to load as the wall is scrolled. */
export const LongLibrary = () => (
  <Workbench scenario="studio" imageCount={8} imageCopies={5} />
);
/** A platform that refuses to play audio, for the playback-failure toast. */
export function AudioPlaybackBlocked() {
  useEffect(() => {
    const original = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "play",
    );
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: () =>
        Promise.reject(
          new DOMException("Playback blocked", "NotSupportedError"),
        ),
    });
    return () => {
      if (original)
        Object.defineProperty(HTMLMediaElement.prototype, "play", original);
    };
  }, []);
  return <Workbench scenario="studio" />;
}
/**
 * The composer priced by a real host: `?oysterQuote=<url>` names an Oyster
 * `/media/quote` route that `packages/oyster`'s `proof:oyster-quote` serves.
 */
export const OysterQuote = () => (
  <Workbench
    scenario="studio"
    quoteUrl={
      new URLSearchParams(globalThis.location.search).get("oysterQuote") ??
      undefined
    }
  />
);
/** One picture: a deliberate showcase, never a window-high crop. */
export const Library = () => <Workbench scenario="library" />;
export const Music = () => <Workbench scenario="library" tracks />;
/** A long library, for how Music behaves with hundreds of tracks. */
export const MusicLong = () => (
  <Workbench scenario="library" tracks trackCount={305} />
);
export const MusicHuge = () => (
  <Workbench scenario="library" tracks trackCount={520} />
);
export const Episodes = () => <Workbench scenario="library" />;
export const EpisodesEmpty = () => (
  <Workbench scenario="library" episodes="empty" />
);
export const EpisodesOrderFails = () => (
  <Workbench scenario="library" episodes="order-fails" />
);
/** Every sample photograph, for the README screenshots. */
export const PhotoWall = () => (
  <Workbench scenario="studio" imageCount={16} wall />
);
export const PhotoLibrary = () => <Workbench scenario="library" wall />;
export const LibraryFavoritesFailed = () => (
  <Workbench scenario="library" favoritesFail />
);

export const SingleImage = () => <Workbench scenario="studio" imageCount={1} />;
/** Two pictures stay side by side inside the window. */
export const TwoImages = () => <Workbench scenario="studio" imageCount={2} />;

/** A portrait among landscapes: the sparse wall must show it whole. */
export const ThreeImages = () => <Workbench scenario="studio" imageCount={3} />;

/** Past the sparse limit: the same gutters and aspect rule, more columns. */
export const EightImages = () => (
  <Workbench scenario="studio" imageCount={4} imageCopies={2} />
);
/** Forty deterministic pictures for viewer geometry and virtualised return focus. */
export const ViewerImages = () => <Workbench scenario="viewer-images" />;
/** A two-second local MP4 between ready pictures; no external media requests. */
export const ViewerVideo = () => <Workbench scenario="viewer-video" />;
/** A decoded 2048×1536 PNG and native video for actual-size/fit transitions. */
export const ViewerActualSize = () => (
  <Workbench scenario="viewer-actual-size" />
);
/** Actual generation reservation/clock/completion, using the local MP4 fixture. */
export const ViewerLifecycle = () => (
  <Workbench scenario="viewer-video" generationDelayMs={15_000} />
);
/** A real stored video record with a restorable attempt, auto-resumed by Prints. */
export function ViewerResumed() {
  const [completion] = useState(() => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    return { finish, wait: () => pending };
  });
  return (
    <>
      <div className="prints-study-note">
        Fixture producer control:
        <button
          type="button"
          data-fixture-generation="complete"
          onClick={completion.finish}
        >
          Complete fixture generation
        </button>
      </div>
      <Workbench
        scenario="viewer-resumed"
        generationDelayMs={0}
        finishGeneration={completion.wait}
      />
    </>
  );
}
/** Real Computer read rejection and a held response; only the producer is controlled. */
export function ViewerReads() {
  const [producer] = useState(() => {
    let failed = true;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      beforeRead: async (path: string) => {
        if (path === "/media/print-01.png" && failed)
          throw new Error("Fixture Computer read is unavailable");
        if (path === "/media/print-02.png") await pending;
      },
      restore: () => {
        failed = false;
      },
      release,
    };
  });
  return (
    <>
      <div className="prints-study-note">
        Fixture Computer controls:
        <button
          type="button"
          data-fixture-read="restore"
          onClick={producer.restore}
        >
          Restore failed read
        </button>
        <button
          type="button"
          data-fixture-read="release"
          onClick={producer.release}
        >
          Finish held read
        </button>
      </div>
      <Workbench scenario="viewer-images" beforeRead={producer.beforeRead} />
    </>
  );
}
export const Empty = () => <Workbench scenario="empty" />;
export const ImageSetup = () => (
  <Workbench scenario="empty" mediaSetup="missing" />
);
/** A starter chip was chosen; the first print is being made. */
export const GeneratingFirstPrint = () => (
  <Workbench scenario="empty" generationDelayMs={120_000} />
);
export const Retry = () => <Workbench scenario="retry" />;
export const Unavailable = () => <Workbench scenario="unavailable" />;
export const Disconnected = () => <Workbench scenario="disconnected" />;

export const CheckingFolder = () => <Workbench scenario="folder-loading" />;
export const StalledHost = () => <Workbench scenario="host-stalled" />;
export const RestoringFolder = () => <Workbench scenario="folder-restoring" />;
export const FailedFolder = () => <Workbench scenario="folder-failed" />;
export const MissingFolder = () => <Workbench scenario="folder-missing" />;
export const ChooseFolder = () => <Workbench scenario="folder-unselected" />;
export const FolderNotWritable = () => <Workbench scenario="folder-readonly" />;
export const GalleryLoading = () => <Workbench scenario="gallery-loading" />;

export const ImagesLoading = () => <Workbench scenario="images-loading" />;

export const FirstRun = () => <Workbench scenario="folder-unselected" />;

export const ImagesProgressive = () => (
  <Workbench scenario="images-progressive" />
);

export const ImagesUnreachable = () => (
  <Workbench scenario="images-unreachable" />
);

/** A host navigate request selects an output beyond the first directory page. */
export function GillNavigate() {
  const [navigation, setNavigation] = useState("");
  const [client] = useState(createQueryClient);
  const [fixture] = useState(() => {
    const app = createPrintsFixture("gill-navigate", setNavigation);
    let context = app.context.get();
    const listeners = new Set<(value: typeof context) => void>();
    return {
      connection: {
        app: {
          ...app,
          context: {
            get: () => context,
            subscribe: (listener: (value: typeof context) => void) => {
              listeners.add(listener);
              return () => {
                listeners.delete(listener);
              };
            },
          },
        },
      },
      open: () => {
        context = {
          ...context,
          openRequest: {
            kind: "navigate",
            requestId: correlationKey(),
            params: [{ key: "print", value: "fixture-last-output" }],
          },
        };
        for (const listener of listeners) listener(context);
      },
    };
  });
  useEffect(
    () => () => {
      client.clear();
    },
    [client],
  );
  return (
    <div className="prints-study">
      <div className="prints-study-note">
        <button type="button" onClick={fixture.open}>
          Open fixture Gill output
        </button>{" "}
        · Local fixture, no generation charges.
        {navigation ? (
          <output> Open in editor requested: {navigation}</output>
        ) : null}
      </div>
      <div className="prints-study-surface">
        <QueryClientProvider client={client}>
          <MediaPane connection={fixture.connection} />
        </QueryClientProvider>
      </div>
    </div>
  );
}

/** External Computer writes arrive while the user is browsing older pages. */
export const PagingArrivals = () => (
  <Workbench scenario="studio" imageCopies={20} pagingArrivals />
);

export const GalleryRaces = () => (
  <Workbench scenario="library" imageCopies={12} galleryRaces />
);

/** The browser holds real readFile HTTP requests; no product failure is fabricated. */
export const HeldPictureRequests = () => (
  <Workbench
    scenario="studio"
    imageCount={3}
    readFileUrl={
      new URLSearchParams(location.search).get("readFileUrl") ??
      "/fixtures/readFile"
    }
  />
);

/** Forty visible previews may all wait for the Computer's preview queue. */
export const QueuedPictureRequests = () => (
  <Workbench
    scenario="studio"
    imageCount={8}
    imageCopies={5}
    readFileUrl={
      new URLSearchParams(location.search).get("readFileUrl") ??
      "/fixtures/readFile"
    }
  />
);
