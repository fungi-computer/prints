import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { readComputerFile } from "@fungi.computer/agar/computer";
import { queryKeys } from "@fungi.computer/agar/query";
import type { EpisodeHost } from "./episode-client.js";

/** True once the element has come near the screen. */
function useSeen() {
  const element = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = element.current;
    if (node === null || seen) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [seen]);
  return { element, seen };
}

/** A picked clip's first frame, read from the Computer when it comes on screen. */
export function ClipFrame({
  host,
  path,
}: Readonly<{ host: EpisodeHost; path: string }>) {
  const { element, seen } = useSeen();
  const file = useQuery({
    queryKey: queryKeys.of(
      host.app,
      "prints",
      "episode-clip",
      host.computerId,
      path,
    ),
    queryFn: ({ signal }) =>
      readComputerFile(host.app.capabilities, { path }, { signal }),
    enabled: seen,
    staleTime: Infinity,
    structuralSharing: false,
  });
  const url = useMemo(
    () => (file.data === undefined ? null : URL.createObjectURL(file.data)),
    [file.data],
  );
  useEffect(
    () => () => {
      if (url !== null) URL.revokeObjectURL(url);
    },
    [url],
  );
  return (
    <span ref={element} className="prints-shot-clip">
      {url === null ? null : (
        <video src={url} muted playsInline preload="metadata" />
      )}
    </span>
  );
}
