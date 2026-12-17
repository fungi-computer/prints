import { useEffect, useRef } from "react";
import type { MediaScrollRef } from "./media-masonry.js";

/** How far below the viewport, in px, the next page starts to load. */
const lookahead = 800;

/**
 * An empty marker below the wall. When it comes within a screen of the
 * viewport it asks for the next page, and asks again after each page lands
 * while it is still that close, so a wall that is shorter than the window
 * fills without a click. `loaded` is how many prints are on the wall: every
 * change re-arms the observer.
 */
export function GallerySentinel({
  scrollRef,
  loaded,
  onNear,
}: Readonly<{
  scrollRef: MediaScrollRef;
  loaded: number;
  onNear: () => void;
}>): React.JSX.Element {
  const marker = useRef<HTMLDivElement>(null);
  const near = useRef(onNear);
  near.current = onNear;
  useEffect(() => {
    const element = marker.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) near.current();
      },
      {
        root: scrollRef.current,
        rootMargin: `0px 0px ${String(lookahead)}px 0px`,
      },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [scrollRef, loaded]);
  return <div ref={marker} data-media-sentinel aria-hidden="true" />;
}
