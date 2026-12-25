import { backgroundProviderTimeoutMs } from "@fungi.computer/darkroom/browser";

/** Past the provider timeout no run can still be going; the slack before we say so. */
const staleMarginMs = 3 * 60_000;

/**
 * How long a run can still be going, from when it started. Stopping or
 * dismissing a run ends what was not sent yet; a provider call already running
 * goes on, so its result is still expected for this long.
 *
 * Nothing here limits how many run at once: each is paid for when it starts,
 * so the Team's credit is the limit.
 */
export const generationHoldMs = backgroundProviderTimeoutMs + staleMarginMs;

/**
 * How long after pressing Retry an answer that the old request is over may
 * start a new one. Later than this the person was only waiting for the old
 * result, and a new paid request takes a new press.
 */
export const retryPressMs = 10_000;
