import { ChevronRight } from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { MoreButton, type Crumb } from "./library-crumb-parts.js";
import { usePendingPress } from "./pending-press.js";

let menuModule: Promise<typeof import("./library-crumb-menu.js")> | undefined;
/** Loads the ancestors menu's code once; the first paint with a deep path asks for it. */
function loadMenu() {
  menuModule ??= import("./library-crumb-menu.js");
  return menuModule;
}
const LazyCrumbMenu = lazy(() => import("./library-crumb-menu.js"));

/** Paths this short show every folder; a longer one hides the middle behind a menu. */
const shownInline = 3;
/** The row width, in rem, from which the parent folder shows beside the open one. */
const parentNeeds = 17;

/** Whether the element is at least `rem` wide, kept current as it resizes. */
function useFits(element: RefObject<HTMLElement | null>, rem: number): boolean {
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const target = element.current;
    if (target === null || !Reflect.has(globalThis, "ResizeObserver")) return;
    const minimum =
      rem *
      parseFloat(
        getComputedStyle(globalThis.document.documentElement).fontSize,
      );
    const observer = new ResizeObserver((entries) => {
      const last = entries.at(-1);
      if (last) setFits(last.contentRect.width >= minimum);
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [element, rem]);
  return fits;
}

/**
 * Where the open folder sits: Library, then the folders down to the open one.
 * Each ancestor opens its folder. The open folder is plain text. A deep path
 * keeps the root, the parent when it fits, and the open folder, and puts the
 * rest in the menu behind the ellipsis.
 */
export function LibraryCrumbs({
  crumbs,
  onOpen,
}: Readonly<{
  crumbs: readonly Crumb[];
  onOpen: (folder: string | undefined) => void;
}>): React.JSX.Element {
  const deep = crumbs.length > shownInline;
  const nav = useRef<HTMLElement>(null);
  const parentFits = useFits(nav, parentNeeds);
  const { key: pressKey, handlers } = usePendingPress(() => void loadMenu());
  useEffect(() => {
    if (!deep) return;
    const timer = setTimeout(() => void loadMenu(), 0);
    return () => {
      clearTimeout(timer);
    };
  }, [deep]);
  const open = (crumb: Crumb): void => {
    onOpen(crumb.id === "" ? undefined : crumb.id);
  };
  const current = crumbs.at(-1);
  const root = crumbs[0];
  const between = crumbs.slice(1, -1);
  // The parent shows beside the open folder when the row has room; else it is in the menu.
  const parent = deep && parentFits ? crumbs.at(-2) : undefined;
  const hidden = parent === undefined ? between : between.slice(0, -1);
  const inline = deep ? [] : between;
  const link = (crumb: Crumb, className?: string) => (
    <li key={crumb.id} className={className}>
      <ChevronRight size={12} aria-hidden="true" />
      <button
        type="button"
        title={crumb.label}
        onClick={() => {
          open(crumb);
        }}
      >
        {crumb.label}
      </button>
    </li>
  );
  return (
    <nav ref={nav} className="prints-crumbs" aria-label="Location">
      <ol>
        <li className="prints-crumb-root">
          {root.id === current?.id ? (
            <span
              aria-current="page"
              className="text-base-content/60 font-normal"
            >
              {root.label}
            </span>
          ) : (
            <button
              type="button"
              title={root.label}
              onClick={() => {
                open(root);
              }}
            >
              {root.label}
            </button>
          )}
        </li>
        {deep ? (
          <li className="prints-crumb-more">
            <ChevronRight size={12} aria-hidden="true" />
            <Suspense fallback={<MoreButton {...handlers} />}>
              <LazyCrumbMenu hidden={hidden} onOpen={open} press={pressKey} />
            </Suspense>
          </li>
        ) : null}
        {parent === undefined ? null : link(parent, "prints-crumb-parent")}
        {inline.map((crumb) => link(crumb, "prints-crumb-middle"))}
        {current === undefined || current === root ? null : (
          <li className="prints-crumb-current">
            <ChevronRight size={12} aria-hidden="true" />
            <span
              aria-current="page"
              title={current.label}
              className="text-base-content/60 font-normal"
            >
              {current.label}
            </span>
          </li>
        )}
      </ol>
    </nav>
  );
}
