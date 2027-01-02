import type { CaptureOptions } from "./fixtures.js";
import { useEffect, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { AppRoot } from "@fungi.computer/agar";
import {
  readComputerFile,
  writeComputerFile,
} from "@fungi.computer/agar/computer";
import { galleryKeys } from "../src/media-gallery-query.js";

/** A delayed real listing, rather than a replacement React Query result. */
export function createPagingArrivalControl() {
  let held = false;
  let unlock: () => void = () => {
    /* No listing held initially. */
  };
  let unlockPreviews: () => void = () => {
    /* No previews held initially. */
  };
  let previewsHeld = false;
  let previewGate = Promise.resolve();
  let pendingPreviews = 0;
  let gate = Promise.resolve();
  let pending = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    pending: () => pending,
    pendingPreviews: () => pendingPreviews,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hold() {
      held = true;
      previewsHeld = true;
      previewGate = new Promise<void>((resolve) => {
        unlockPreviews = resolve;
      });
      gate = new Promise<void>((resolve) => {
        unlock = resolve;
      });
    },
    release() {
      held = false;
      unlock();
    },
    releasePreviews() {
      previewsHeld = false;
      unlockPreviews();
    },
    beforeRead: async () => {
      if (!previewsHeld) return;
      pendingPreviews += 1;
      notify();
      try {
        await previewGate;
      } finally {
        pendingPreviews -= 1;
        notify();
      }
    },
    beforeList: async ({
      path,
      limit,
    }: Parameters<NonNullable<CaptureOptions["beforeList"]>>[0]) => {
      if (!held || path !== "/media" || limit === 1) return;
      pending += 1;
      notify();
      try {
        await gate;
      } finally {
        pending -= 1;
        notify();
      }
    },
  };
}

/** A second writer uses the ordinary Computer interface; no image/UI stubs. */
export function PagingArrivalControls({
  app,
  client,
  control,
}: {
  app: AppRoot;
  client: QueryClient;
  control: ReturnType<typeof createPagingArrivalControl>;
}) {
  const [phase, setPhase] = useState("ready");
  const [pending, setPending] = useState(0);
  const [previews, setPreviews] = useState(0);
  useEffect(() => {
    const unsubscribe = control.subscribe(() => {
      setPending(control.pending());
      setPreviews(control.pendingPreviews());
    });
    return () => {
      unsubscribe();
      control.release();
      control.releasePreviews();
    };
  }, [control]);
  const arrive = async () => {
    setPhase("writing");
    const content = await readComputerFile(
      app.capabilities,
      { path: "/media/alpine-lake.jpg" },
      {},
    );
    await Promise.all(
      [0, 1, 2].map((index) =>
        writeComputerFile(
          app.capabilities,
          {
            path: `/media/000-incoming-${String(index)}.jpg`,
            content,
          },
          {},
        ),
      ),
    );
    control.hold();
    setPhase("listing-held");
    await Promise.all([
      client.invalidateQueries({ queryKey: galleryKeys.listings(app) }),
      client.invalidateQueries({ queryKey: galleryKeys.describedAll(app) }),
    ]);
    setPhase("settled");
  };
  return (
    <aside
      data-paging-proof
      data-phase={phase}
      data-pending-listings={pending}
      data-pending-previews={previews}
      style={{
        position: "fixed",
        zIndex: 1000,
        top: 2,
        right: 90,
        display: "flex",
        flexWrap: "wrap",
        gap: 4,
        fontSize: 10,
        maxWidth: "calc(100vw - 100px)",
      }}
    >
      <button
        type="button"
        disabled={phase !== "ready"}
        onClick={() => {
          void arrive();
        }}
      >
        Receive new prints
      </button>
      <button
        type="button"
        onClick={() => {
          control.release();
        }}
      >
        Release listing
      </button>
      <button
        type="button"
        onClick={() => {
          control.releasePreviews();
        }}
      >
        Release previews
      </button>
      <output>{phase}</output>
    </aside>
  );
}
