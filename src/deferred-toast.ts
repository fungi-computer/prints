import { reportCatchFailure } from "./log-event.js";

export type ToasterModule =
  typeof import("@fungi.computer/caps/components/toaster");
/** The calls that say and withdraw a toast. */
export type PrintsToast = ToasterModule["toast"];

let loaded: ToasterModule | undefined;
let loading: Promise<ToasterModule> | undefined;
const waiting = new Set<() => void>();

/** What draws a toast, once it is here. */
export const loadedToaster = (): ToasterModule | undefined => loaded;

/** Hear when it arrives. */
export function subscribeToaster(notify: () => void): () => void {
  waiting.add(notify);
  return () => {
    waiting.delete(notify);
  };
}

/** Load what draws a toast. It stays out of the first view: nothing is said before something happened. */
function loadToaster(): Promise<ToasterModule> {
  loading ??= import("@fungi.computer/caps/components/toaster").then(
    (module) => {
      loaded = module;
      for (const notify of waiting) notify();
      return module;
    },
    (cause: unknown) => {
      loading = undefined;
      throw cause;
    },
  );
  return loading;
}

/**
 * Say or withdraw a toast: at once when toasts are loaded, else as soon as they
 * are, in the order asked. A toast said before the Toaster stands is replayed
 * to it.
 */
export function withToast(use: (toast: PrintsToast) => void): void {
  if (loaded !== undefined) {
    use(loaded.toast);
    return;
  }
  loadToaster()
    .then(({ toast }) => {
      use(toast);
    })
    .catch((cause: unknown) => {
      reportCatchFailure("prints-load-toaster", cause);
    });
}

/** Fetch it ahead of the first toast. A failure is retried by that toast. */
export function preloadToaster(): void {
  loadToaster().catch((cause: unknown) => {
    reportCatchFailure("prints-load-toaster", cause);
  });
}
