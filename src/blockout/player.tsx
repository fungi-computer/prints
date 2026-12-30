import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { failureMessage } from "@fungi.computer/agar/errors";
import { Button } from "@fungi.computer/caps/components/button";
import { IconButton } from "@fungi.computer/caps/components/icon-button";
import { Loader } from "@fungi.computer/caps/components/loader";
import { Slider } from "@fungi.computer/caps/components/slider";
import { clipRate, SceneProblem, type Handles } from "./contract.js";
import { lastSecond, recordClip, pictureAt, drawSheet } from "./export.js";
import { FloorPlan } from "./floor-plan.js";
import { reportCatchFailure } from "../log-event.js";
import { SceneClosed, type OpenScene } from "./sandbox.js";
import { useScene } from "./use-scene.js";
import "./blockout.css";

const files = {
  first: { label: "First picture", name: "first.png" },
  last: { label: "Last picture", name: "last.png" },
  clip: { label: "Whole clip", name: "clip.mp4" },
  sheet: { label: "Eight pictures", name: "sheet.png" },
} as const;
type FileKind = keyof typeof files;
const fileKinds = ["first", "last", "clip", "sheet"] as const;

type Made = Readonly<{ kind: FileKind; url: string; blob: Blob }>;
type Making = Readonly<{ kind: FileKind; share: number; stop: () => void }>;

async function produceFile(
  scene: OpenScene,
  kind: FileKind,
  signal: AbortSignal,
  onProgress: (share: number) => void,
): Promise<Blob> {
  if (kind === "clip") return recordClip(scene, { signal, onProgress });
  if (kind === "sheet") return (await drawSheet(scene)).png;
  return pictureAt(scene, kind === "first" ? 0 : lastSecond(scene));
}

/** Plays one scene script and makes its pictures and clip. */
export function BlockoutPlayer({
  script,
  handles,
  onHandles,
  onSave,
}: Readonly<{
  /** The scene's code. Untrusted: it runs in the sandbox only. */
  script: string;
  /** A person's changes to the scene's handles. */
  handles: Handles;
  onHandles: (handles: Handles) => void;
  /** Keep a file that was made. */
  onSave: (name: string, file: Blob) => void;
}>) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { view, drawn, problem, second, show, retry } = useScene(
    script,
    handles,
    canvas,
  );
  const [playing, setPlaying] = useState(false);
  const [making, setMaking] = useState<Making | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const ready = view !== null && (drawn || problem !== null) && making === null;
  // Whole pictures: a slider rounds fractions its own way and reports them.
  const lastFrame = view ? Math.round(lastSecond(view.scene) * clipRate) : 0;
  const frame = Math.round(second * clipRate);

  const from = useRef(0);
  useEffect(() => {
    if (!playing) return;
    const start = performance.now();
    let asked = requestAnimationFrame(function step(now) {
      // The clip's own pictures, so what plays is what the clip will hold.
      const passed = Math.floor(((now - start) / 1000) * clipRate);
      const next = Math.min(lastFrame, from.current + Math.max(0, passed));
      show(next / clipRate);
      if (next === lastFrame) setPlaying(false);
      else asked = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(asked);
    };
  }, [playing, lastFrame, show]);
  useEffect(
    () => () => {
      if (made) URL.revokeObjectURL(made.url);
    },
    [made],
  );
  const stop = making?.stop;
  useEffect(() => () => stop?.(), [stop]);

  const make = async (kind: FileKind) => {
    if (!view) return;
    const control = new AbortController();
    const halt = () => {
      control.abort();
    };
    setPlaying(false);
    setFailure(null);
    setMade(null);
    setMaking({ kind, share: 0, stop: halt });
    try {
      const blob = await produceFile(
        view.scene,
        kind,
        control.signal,
        (share) => {
          setMaking({ kind, share, stop: halt });
        },
      );
      setMade({ kind, blob, url: URL.createObjectURL(blob) });
    } catch (cause) {
      // Stopped or closed by the person: that is no failure.
      if (cause === control.signal.reason || cause instanceof SceneClosed)
        return;
      reportCatchFailure(`blockout-${kind}`, cause);
      setFailure(
        cause instanceof SceneProblem
          ? cause.describe()
          : failureMessage(`${files[kind].label} could not be made`, cause),
      );
    } finally {
      setMaking(null);
    }
  };
  const time = `${second.toFixed(1)} / ${String(view?.facts.seconds ?? 0)} s`;
  return (
    <div className="prints-blockout">
      <div className="prints-blockout-main">
        <div className="prints-blockout-picture">
          <canvas
            ref={canvas}
            width={view?.size.width ?? 1280}
            height={view?.size.height ?? 720}
            role="img"
            aria-label={`The scene at ${second.toFixed(1)} seconds`}
          />
          {drawn || problem ? null : <Loader label="Opening the scene" />}
        </div>
        {(problem ?? failure) ? (
          <div role="alert" className="prints-blockout-problem">
            <span>{problem ?? failure}</span>
            {problem ? (
              <Button size="sm" variant="outline" onClick={retry}>
                Try again
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="prints-blockout-bar">
          <IconButton
            aria-label={playing ? "Pause" : "Play"}
            icon={playing ? <Pause /> : <Play />}
            iconSize="sm"
            size="sm"
            variant="accent"
            disabled={!ready}
            onClick={() => {
              from.current = frame >= lastFrame ? 0 : frame;
              setPlaying(!playing);
            }}
          />
          <Slider
            aria-label="Time"
            aria-valuetext={`${second.toFixed(1)} seconds`}
            size="xs"
            tone="accent"
            min={0}
            max={lastFrame}
            step={1}
            value={frame}
            disabled={!ready}
            onChange={(event) => {
              setPlaying(false);
              show(Number(event.currentTarget.value) / clipRate);
            }}
          />
          <output className="prints-blockout-time">{time}</output>
        </div>
        <div className="prints-blockout-files" role="group" aria-label="Make">
          {fileKinds.map((kind) => (
            <Button
              key={kind}
              size="sm"
              variant="outline"
              disabled={!ready}
              onClick={() => void make(kind)}
            >
              {files[kind].label}
            </Button>
          ))}
        </div>
        {making ? (
          <div role="status" className="prints-blockout-making">
            <span>
              Making {files[making.kind].label.toLowerCase()}
              {making.kind === "clip"
                ? `, ${String(Math.floor(making.share * 100))}%`
                : ""}
            </span>
            {making.kind === "clip" ? (
              <Button size="sm" variant="ghost" onClick={making.stop}>
                Stop
              </Button>
            ) : null}
          </div>
        ) : null}
        {made && view ? (
          <figure className="prints-blockout-made">
            {made.kind === "clip" ? (
              <video src={made.url} controls muted playsInline />
            ) : (
              <img src={made.url} alt={files[made.kind].label} />
            )}
            <figcaption>
              <span>
                {files[made.kind].label}
                {made.kind === "sheet"
                  ? ""
                  : `, ${String(view.size.width)} × ${String(view.size.height)}`}
              </span>
              <Button
                size="sm"
                onClick={() => {
                  onSave(files[made.kind].name, made.blob);
                }}
              >
                Save
              </Button>
            </figcaption>
          </figure>
        ) : null}
      </div>
      {view && Object.keys(view.facts.handles).length > 0 ? (
        <FloorPlan
          handles={view.facts.handles}
          changes={handles}
          disabled={making !== null}
          onChange={onHandles}
        />
      ) : null}
    </div>
  );
}
