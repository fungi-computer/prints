import type { StoryDefault } from "@ladle/react";
import { lazy, Suspense, useState } from "react";
import { Button } from "@fungi.computer/caps/components/button";
import { Loader } from "@fungi.computer/caps/components/loader";
import type { Handles } from "../src/blockout/contract.js";
import chase from "./fixtures/blockout/chase.js?raw";
import quiet from "./fixtures/blockout/quiet.js?raw";
import talk from "./fixtures/blockout/walk-and-talk.js?raw";
import "../src/media.css";
import "./workbench.css";

export default { title: "Prints block-out" } satisfies StoryDefault;

// As the App will: nothing of the player or three.js until it opens.
const Player = lazy(async () => {
  const module = await import("../src/blockout/player.js");
  return { default: module.BlockoutPlayer };
});

function save(name: string, file: Blob) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function Bench({ script }: Readonly<{ script: string }>) {
  const [open, setOpen] = useState(false);
  const [handles, setHandles] = useState<Handles>({});
  return (
    <div className="prints-study" data-app-pane="media">
      <div className="prints-study-note">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? "Close the scene" : "Open the scene"}
        </Button>
      </div>
      {open ? (
        <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <Suspense fallback={<Loader label="Opening the scene" />}>
            <Player
              script={script}
              handles={handles}
              onHandles={setHandles}
              onSave={save}
            />
          </Suspense>
        </div>
      ) : null}
    </div>
  );
}

/** "Two friends walk along a night market, one stops, the camera swings round her." */
export const WalkAndTalk = () => <Bench script={talk} />;
/** "A boy steals a bag, a guard chases him, the camera follows." */
export const Chase = () => <Bench script={chase} />;
/** "An old woman sits alone at sunset; the camera turns slowly round her." */
export const Quiet = () => <Bench script={quiet} />;
/** A scene with a mistake says what broke, and where. */
export const Broken = () => (
  <Bench
    script={`defineScene({
  seconds: 5,
  aspectRatio: "9:16",
  build({ kit }) {
    kit.light("day");
    kit.ground();
    const mira = kit.person({ name: "Mira" });
    return (t) => {
      if (t > 2) mira.spin(t);
    };
  },
});`}
  />
);
