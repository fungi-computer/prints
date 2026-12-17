import { Ellipsis } from "lucide-react";
import { forwardRef, type ComponentPropsWithoutRef } from "react";

/** One level of the open folder's path; `id` is its folder relative to the library, "" for the root. */
export type Crumb = Readonly<{ id: string; label: string }>;

/** The ellipsis key: the menu's trigger renders it, and so does first paint before the menu code loads. */
export const MoreButton = forwardRef<
  HTMLButtonElement,
  Omit<ComponentPropsWithoutRef<"button">, "children">
>(function MoreButton(props, ref) {
  return (
    <button
      type="button"
      aria-label="Show collections in this path"
      title="Show collections in this path"
      {...props}
      ref={ref}
    >
      <Ellipsis size={14} aria-hidden="true" />
    </button>
  );
});
