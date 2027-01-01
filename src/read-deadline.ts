import { AppError, describeAppError } from "@fungi.computer/agar/errors";
import { answerWithin, NoAnswerError } from "@fungi.computer/cairn/deadline";

/**
 * How long a first read (models, folder, library page) may take before Prints
 * stops waiting and says so. A healthy read answers in well under a second, so
 * this is generous; it bounds a host that never answers.
 */
const printsReadDeadlineMs = 20_000;

/** A read that ran out of time; its message names the read and the wait. */
export class ReadDeadlineError extends AppError {}

/** The cause to show for a failed read: our own deadline says what it waited for. */
export function readFailureMessage(cause: unknown): string {
  return cause instanceof ReadDeadlineError
    ? `${cause.message}.`
    : describeAppError(cause).message;
}

/** The heading for a failed read: a deadline is a failure, not a wait. */
export function readFailureTitle(cause: unknown): string {
  return cause instanceof ReadDeadlineError
    ? "Couldn’t reach your Computer"
    : describeAppError(cause).title;
}

/**
 * Bound one read. Past the deadline it fails with a TIMEOUT that names what
 * was being read, so the surface shows that cause with Retry and never stays
 * in "loading".
 */
export async function withReadDeadline<T>(
  what: string,
  read: (signal: AbortSignal) => Promise<T>,
  deadlineMs: number = printsReadDeadlineMs,
  signal?: AbortSignal,
): Promise<T> {
  try {
    return await answerWithin({ service: what, ms: deadlineMs, signal }, read);
  } catch (cause) {
    if (cause instanceof NoAnswerError && !signal?.aborted)
      throw new ReadDeadlineError(
        `${what} did not answer within ${String(deadlineMs / 1000)} seconds`,
        { code: "TIMEOUT", retryable: true },
      );
    throw cause;
  }
}

/** The line a tile shows when the Computer did not answer its read. */
export const unreachableComputerLine =
  "Couldn’t reach your Computer. Try again.";

/**
 * One byte read, called once. Received bytes renew the existing page wait;
 * neither opening a handle nor receiving headers counts as byte progress.
 * The outer wait also ends if transport cleanup itself stops answering.
 */
export async function withReadProgressDeadline<T>(
  what: string,
  read: (signal: AbortSignal, received: (bytes: number) => void) => Promise<T>,
  deadlineMs: number = printsReadDeadlineMs,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const stop = new AbortController();
  const ownedSignal = signal
    ? AbortSignal.any([signal, stop.signal])
    : stop.signal;
  let progressedAt = Date.now();
  const reading = read(ownedSignal, (bytes) => {
    if (bytes > 0) progressedAt = Date.now();
  });
  for (;;) {
    let waitingSignal: AbortSignal | undefined;
    try {
      return await answerWithin(
        {
          service: what,
          ms: Math.max(0, progressedAt + deadlineMs - Date.now()),
          signal,
        },
        (deadlineSignal) => {
          waitingSignal = deadlineSignal;
          return reading;
        },
      );
    } catch (cause) {
      if (
        !(cause instanceof NoAnswerError) ||
        !waitingSignal?.aborted ||
        signal?.aborted
      )
        throw cause;
      // Renew only the wait, never the request. A healthy transfer may take
      // much longer than its idle allowance in total.
      if (Date.now() < progressedAt + deadlineMs) continue;
      const failure = new ReadDeadlineError(
        what +
          " made no byte progress for " +
          String(deadlineMs / 1000) +
          " seconds",
        {
          code: "TIMEOUT",
          retryable: true,
        },
      );
      stop.abort(failure);
      throw failure;
    }
  }
}

/** How long a host may take to say whether a generation stopped. */
const stopDeadlineMs = 8_000;

/** Ask the host to stop; one that does not answer counts as a refused stop. */
export const withStopDeadline = (stop: () => Promise<void>): Promise<void> =>
  withReadDeadline("The request to stop", stop, stopDeadlineMs);
