import { useEffect, useSyncExternalStore } from "react";
import {
  loadedToaster,
  preloadToaster,
  subscribeToaster,
} from "./deferred-toast.js";

/** How long a busy page may put off loading its toasts. */
const idleDeadlineMs = 2_000;

/**
 * Prints' toasts. Their code loads once the first view has settled, or with the
 * first toast if that comes sooner.
 */
export function PrintsToaster() {
  const Toaster = useSyncExternalStore(
    subscribeToaster,
    () => loadedToaster()?.Toaster,
    () => undefined,
  );
  useEffect(() => {
    const page: Partial<
      Pick<Window, "requestIdleCallback" | "cancelIdleCallback">
    > = window;
    // Safari has no idle callback; there the deadline alone decides.
    const idle = page.requestIdleCallback?.(preloadToaster, {
      timeout: idleDeadlineMs,
    });
    const timer =
      idle === undefined
        ? window.setTimeout(preloadToaster, idleDeadlineMs)
        : undefined;
    return () => {
      if (idle !== undefined) page.cancelIdleCallback?.(idle);
      window.clearTimeout(timer);
    };
  }, []);
  return Toaster === undefined ? null : (
    <Toaster id="prints-generation-notices" />
  );
}
