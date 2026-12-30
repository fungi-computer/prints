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
 * Bound the wait for a read to be answered, not the transfer that follows, so
 * a large video on a slow link is not cut off. Past the limit the read is
 * aborted.
 */
export async function withAnswerDeadline<T>(
  what: string,
  read: (signal: AbortSignal, onAnswer: () => void) => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  const stop = new AbortController();
  let onAnswer = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    onAnswer = resolve;
  });
  const reading = read(AbortSignal.any([signal, stop.signal]), onAnswer);
  try {
    await withReadDeadline(
      what,
      () => Promise.race([answered, reading]),
      printsReadDeadlineMs,
      signal,
    );
  } catch (cause) {
    stop.abort(cause);
    throw cause;
  }
  return await reading;
}

/** How long a host may take to say whether a generation stopped. */
const stopDeadlineMs = 8_000;

/** Ask the host to stop; one that does not answer counts as a refused stop. */
export const withStopDeadline = (stop: () => Promise<void>): Promise<void> =>
  withReadDeadline("The request to stop", stop, stopDeadlineMs);
