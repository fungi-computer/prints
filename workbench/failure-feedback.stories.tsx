import { useEffect, useState } from "react";
import type { StoryDefault } from "@ladle/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@fungi.computer/agar/query";
import { AppError } from "@fungi.computer/agar/errors";
import { computerWriteFile } from "@fungi.computer/agar/computer";
import { MediaPane } from "../src/MediaPane.js";
import { createPrintsFixture } from "./fixtures.js";
import { useWorkbenchStatusBar } from "./status-bar.fixture.js";
import { useWorkbenchWindowHeader } from "./window-header.fixture.js";
import "../src/media.css";
import "./workbench.css";

export default { title: "Prints failures" } satisfies StoryDefault;
function FailureFeedback({ code }: { code: "FILE_EXISTS" | "FILE_READ_ONLY" }) {
  const header = useWorkbenchWindowHeader();
  const statusBar = useWorkbenchStatusBar();
  const [calls, setCalls] = useState(0);
  const [client] = useState(createQueryClient);
  const [connection] = useState(() => {
    const app = createPrintsFixture(
      "library",
      () => undefined,
      "prints-failures",
      {
        status: statusBar.status,
        navigation: header.navigation,
      },
    );
    Object.assign(app.capabilities.require(computerWriteFile), {
      mkdir: () => {
        setCalls((count) => count + 1);
        return Promise.reject(
          new AppError("Private implementation diagnostic", {
            code,
            retryable: false,
          }),
        );
      },
    });
    return { app };
  });
  useEffect(
    () => () => {
      client.clear();
    },
    [client],
  );
  return (
    <div className="prints-study" data-collection-write-calls={calls}>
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
export const CollectionConflict = () => <FailureFeedback code="FILE_EXISTS" />;
export const CollectionReadOnly = () => (
  <FailureFeedback code="FILE_READ_ONLY" />
);
