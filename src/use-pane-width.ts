import { useLayoutEffect, useState, type RefObject } from "react";

/** The content width of an element in px, kept current as it resizes; 0 before it is measured. */
export function usePaneWidth(element: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const target = element.current;
    if (target === null || !Reflect.has(globalThis, "ResizeObserver")) return;
    const observer = new ResizeObserver((entries) => {
      const last = entries.at(-1);
      if (last) setWidth(last.contentRect.width);
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return width;
}
