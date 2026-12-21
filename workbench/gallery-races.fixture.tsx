import { useEffect, useState } from "react";
import type { AppRoot } from "@fungi.computer/agar";
import { describeFiles } from "../src/library-methods.js";
import * as z from "zod";

/** Delays the first write, while keeping the real fixture storage and decoder. */
export function createGalleryRaceControl() {
  let finish: () => void = () => undefined;
  const generation = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let release: () => void = () => undefined;
  const firstWrite = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  let completions = 0;
  let path = "";
  const listeners = new Set<() => void>();
  return {
    finishGeneration: () => generation,
    finish: () => {
      finish();
    },
    release: () => {
      release();
    },
    writes: () => writes,
    completions: () => completions,
    onGenerationComplete: () => {
      completions += 1;
      for (const listener of listeners) listener();
    },
    path: () => path,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    beforeLibraryMethod: async (method: string, input: string) => {
      if (method !== "setFavorite") return;
      path = z.object({ paths: z.array(z.string()) }).parse(JSON.parse(input))
        .paths[0];
      writes += 1;
      for (const listener of listeners) listener();
      if (writes === 1) await firstWrite;
    },
  };
}

export function GalleryRaceControls({
  app,
  control,
}: {
  app: AppRoot;
  control: ReturnType<typeof createGalleryRaceControl>;
}) {
  const [writes, setWrites] = useState(0);
  const [completions, setCompletions] = useState(0);
  const [saved, setSaved] = useState("unread");
  useEffect(() => {
    const unsubscribe = control.subscribe(() => {
      setWrites(control.writes());
      setCompletions(control.completions());
    });
    return () => {
      unsubscribe();
      control.release();
      control.finish();
    };
  }, [control]);
  return (
    <aside
      data-race-proof
      data-writes={writes}
      data-completions={completions}
      data-saved={saved}
      style={{
        flex: "none",
        order: -1,
        display: "flex",
        flexWrap: "wrap",
        fontSize: 10,
      }}
    >
      <button type="button" onClick={control.finish}>
        Finish generation
      </button>
      <button type="button" onClick={control.release}>
        Release favorite
      </button>
      <button
        type="button"
        onClick={() => {
          void describeFiles(
            app,
            [control.path()],
            app.context.get().computerId,
          ).then((files) => {
            setSaved(String(files[0].favorite));
          });
        }}
      >
        Read saved favorite
      </button>
      <output>Saved favorite: {saved}</output>
    </aside>
  );
}
