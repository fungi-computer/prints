import type { StoryDefault } from "@ladle/react";
import { createQueryClient } from "@fungi.computer/agar/query";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { MediaPane } from "../src/MediaPane.js";
import { createPrintsFixture, type CaptureOptions } from "./fixtures.js";
import { fixtureNotices } from "./notice-store.js";
import { useWorkbenchStatusBar } from "./status-bar.fixture.js";
import { useWorkbenchWindowHeader } from "./window-header.fixture.js";
import "../src/media.css";
import "./workbench.css";
export default { title: "Activity" } satisfies StoryDefault;
function ActivityWorkbench({
  scenario = "studio",
  opt = {},
}: {
  scenario?: "studio" | "empty" | "retry" | "unavailable";
  opt?: CaptureOptions;
}) {
  const [billingOpen, setBillingOpen] = useState(false);
  const [setupOpens, setSetupOpens] = useState(0);
  const header = useWorkbenchWindowHeader();
  const statusBar = useWorkbenchStatusBar();
  const [client] = useState(createQueryClient);
  useEffect(
    () => () => {
      client.clear();
    },
    [client],
  );
  const [connection] = useState(() => ({
    app: createPrintsFixture(scenario, () => undefined, "prints-workbench", {
      ...opt,
      noticeStore: fixtureNotices,
      status: statusBar.status,
      navigation: header.navigation,
      openSetup:
        opt.openSetup ??
        (() => {
          setSetupOpens((count) => count + 1);
          return Promise.resolve("opened");
        }),
      openTeamBilling: () => {
        setBillingOpen(true);
        return Promise.resolve();
      },
    }),
  }));
  return (
    <div className="prints-study">
      {setupOpens > 0 ? (
        <output hidden aria-label="Workbench setup requests">
          {setupOpens}
        </output>
      ) : null}
      {billingOpen ? (
        <output aria-label="Workbench host action">Billing opened</output>
      ) : null}
      <header.Header />
      <div className="prints-study-surface">
        <QueryClientProvider client={client}>
          <MediaPane connection={connection} />
        </QueryClientProvider>
        {statusBar.bar}
      </div>
    </div>
  );
}
export const NoComputer = () => (
  <ActivityWorkbench scenario="empty" opt={{ computerSelected: false }} />
);
export const NoCredit = () => (
  <ActivityWorkbench scenario="empty" opt={{ insufficientCredits: true }} />
);
export const Empty = () => <ActivityWorkbench scenario="empty" />;
export const Studio = () => <ActivityWorkbench />;
export const GalleryPages = () => (
  <ActivityWorkbench opt={{ imageCopies: 5 }} />
);
export const NoFolder = () => (
  <ActivityWorkbench scenario="empty" opt={{ folder: null }} />
);
export const FolderMissing = () => (
  <ActivityWorkbench opt={{ folder: "/media", folderExists: false }} />
);
export const NotApproved = () => (
  <ActivityWorkbench opt={{ canGenerate: false }} />
);
export const NoMediaAccess = () => (
  <ActivityWorkbench opt={{ mediaGen: false }} />
);
export const ReadOnly = () => <ActivityWorkbench opt={{ writable: false }} />;
export const ModelsError = () => (
  <ActivityWorkbench opt={{ modelsError: true }} />
);
export const GenerateError = () => (
  <ActivityWorkbench opt={{ fail: "error" }} />
);
// Failure evidence needs the settled response; loading stories own the delay.
export const GenerateGatewayHosted = () => (
  <ActivityWorkbench opt={{ fail: "gateway-hosted", generationDelayMs: 0 }} />
);
export const GenerateGatewayOyster = () => (
  <ActivityWorkbench opt={{ fail: "gateway-oyster", generationDelayMs: 0 }} />
);
export const GenerateProviderTimeout = () => (
  <ActivityWorkbench opt={{ fail: "provider-timeout", generationDelayMs: 0 }} />
);
export const GenerateUnreported = () => (
  <ActivityWorkbench
    opt={{ fail: "provider-unreported", generationDelayMs: 0 }}
  />
);
export const GenerateRefused = () => (
  <ActivityWorkbench opt={{ fail: "refused", generationDelayMs: 0 }} />
);
export const GenerateReferenceRefused = () => (
  <ActivityWorkbench
    opt={{
      fail: "reference-refused",
      referenceSource: "file",
      generationDelayMs: 0,
    }}
  />
);
export const GenerateVideoInterrupted = () => (
  <ActivityWorkbench
    opt={{ fail: "video-interrupted", generationDelayMs: 0 }}
  />
);
export const GenerateTimeout = () => (
  <ActivityWorkbench opt={{ fail: "timeout" }} />
);
export const NoImageModel = () => (
  <ActivityWorkbench scenario="empty" opt={{ mediaSetup: "missing" }} />
);
export const NoImageModelWithPrints = () => (
  <ActivityWorkbench opt={{ mediaSetup: "missing" }} />
);
export const Retry = () => <ActivityWorkbench scenario="retry" />;
export const Unfinished = () => <ActivityWorkbench opt={{ pending: true }} />;
export const UploadFails = () => (
  <ActivityWorkbench opt={{ writeFails: true }} />
);

/** The proof decides when the write finishes, independent of host load. */
export function ControlledUpload() {
  const [write] = useState(() => {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  });
  return (
    <>
      <ActivityWorkbench opt={{ finishUpload: () => write.promise }} />
      <button
        type="button"
        style={{ position: "fixed", top: 8, right: 8 }}
        onClick={() => {
          write.resolve();
        }}
      >
        Finish fixture upload
      </button>
    </>
  );
}

export const Mixed = () => (
  <ActivityWorkbench opt={{ pending: true, modelsError: true }} />
);

export const LongLabel = () => (
  <ActivityWorkbench opt={{ pending: true, canGenerate: false }} />
);

export const StyleReadFailed = () => (
  <ActivityWorkbench opt={{ libraryFailure: "styles-read" }} />
);
export const StyleSaveDenied = () => (
  <ActivityWorkbench opt={{ libraryFailure: "style-save" }} />
);
export const CharactersReadFailed = () => (
  <ActivityWorkbench opt={{ libraryFailure: "characters-read" }} />
);
