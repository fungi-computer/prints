import { useLayoutEffect, useRef } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@fungi.computer/caps/components/dropdown-menu";
import { MoreButton, type Crumb } from "./library-crumb-parts.js";
import {
  isPendingOpen,
  useClearPendingOnMount,
  type PendingKey,
} from "./pending-press.js";

/** The folders between Library and the open one, each opening its folder. */
export default function LibraryCrumbMenu({
  hidden,
  onOpen,
  press,
}: Readonly<{
  hidden: readonly Crumb[];
  onOpen: (crumb: Crumb) => void;
  /** What was done to the stand-in key before this menu loaded, read once on mount. */
  press: PendingKey;
}>): React.JSX.Element {
  const start = useRef({
    focused: press.focused.current,
    open: isPendingOpen(press.id),
  });
  useClearPendingOnMount(press.id);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // Opening moves focus into the menu itself; otherwise keep it on the key.
    if (start.current.focused && !start.current.open) trigger.current?.focus();
  }, []);
  return (
    <DropdownMenu defaultOpen={start.current.open}>
      <DropdownMenuTrigger
        ref={trigger}
        render={(props) => <MoreButton {...props} />}
      />
      <DropdownMenuContent>
        {hidden.map((crumb) => (
          <DropdownMenuItem
            key={crumb.id}
            onSelect={() => {
              onOpen(crumb);
            }}
          >
            {crumb.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
