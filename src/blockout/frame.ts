/**
 * The script of the locked frame: it starts one worker from the text it is
 * given as the trusted guard, and hands only that guard the page's port.
 * The scene is a nested worker, never a peer of this window. The no-origin
 * frame's nonce policy is inherited by both workers. Removing the frame ends
 * its worker tree; Chromium's descendant shutdown is asynchronous (see proof).
 */
import type { FrameNotice, FrameOrder } from "./contract.js";

const tell = (notice: FrameNotice) => {
  // The page around it may have no origin to name either.
  parent.postMessage(notice, "*");
};

// Only the page around it is heard, and that is our own code.
addEventListener("message", (event: MessageEvent<FrameOrder>) => {
  const port = event.ports.at(0);
  if (event.source !== parent || !port) return;
  const { script, guard } = event.data;
  const url = URL.createObjectURL(
    new Blob([guard], { type: "text/javascript" }),
  );
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  worker.addEventListener("error", (failure) => {
    failure.preventDefault();
    tell({
      kind: "crashed",
      message: "The 3D sandbox guard failed",
      line: 0,
      column: 0,
    });
  });
  worker.postMessage(script, [port]);
});
tell({ kind: "ready" });
