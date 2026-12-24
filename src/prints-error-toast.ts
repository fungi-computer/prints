import { withToast, type PrintsToast } from "./deferred-toast.js";

/**
 * Say why an action failed as one toast in Prints' own Toaster, so the failure
 * never takes layout room from the control that caused it. A repeated `id`
 * replaces its earlier toast instead of stacking.
 */
export function notifyPrintsError(
  message: string,
  id: string,
  action?: Readonly<{ label: string; onClick: () => void }>,
): void {
  const options: Parameters<PrintsToast["error"]>[1] = {
    id,
    toasterId: "prints-generation-notices",
  };
  if (action) options.action = action;
  withToast((toast) => {
    toast.error(message, options);
  });
}
