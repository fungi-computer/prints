import { readComputerFile } from "@fungi.computer/agar/computer";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { withReadProgressDeadline } from "./read-deadline.js";

// One page owns at most four file bodies. This is page-local admission, not
// a browser connection limit or coordination between Prints pages. Effect
// owns cancellable waiting/release.
const fileReads = Semaphore.makeUnsafe(4);
// AppFileRead exposes response/close, not actual browser dispatch. A resized
// preview may spend 5s in host admission and 45s waiting for its answer; the
// page's 60s no-byte fallback starts only after its own queue admits the read.
const previewReadDeadlineMs = 60_000;

/** Admit one page read before starting its byte-progress clock. */
export const readPrintsFile: typeof readComputerFile = async (
  capabilities,
  input,
  options,
) => {
  const result = await Effect.runPromise(
    Effect.result(
      fileReads.withPermits(1)(
        Effect.tryPromise({
          try: () =>
            withReadProgressDeadline(
              "The Computer file",
              (signal, received) =>
                readComputerFile(capabilities, input, {
                  ...options,
                  signal,
                  onBytes: (bytes) => {
                    received(bytes);
                    options.onBytes?.(bytes);
                  },
                }),
              options.resize === undefined ? undefined : previewReadDeadlineMs,
              options.signal,
            ),
          catch: (cause) => cause,
        }),
      ),
    ),
    { signal: options.signal },
  ).catch((cause: unknown) => {
    // Queue cancellation remains the caller's AbortError, not FiberFailure.
    options.signal?.throwIfAborted();
    throw cause;
  });
  if (result._tag === "Failure") throw result.failure;
  return result.success;
};
