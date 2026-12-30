import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { failureMessage } from "@fungi.computer/agar/errors";
import {
  SceneProblem,
  type Handles,
  type PictureSize,
  type SceneFacts,
} from "./contract.js";
import { reportCatchFailure } from "../log-event.js";
import { openScene, SceneClosed, type OpenScene } from "./sandbox.js";

/** What went wrong, in words for the person looking. */
const inWords = (cause: unknown) =>
  cause instanceof SceneProblem
    ? cause.describe()
    : failureMessage("The scene could not be shown", cause);

type View = Readonly<{
  scene: OpenScene;
  facts: SceneFacts;
  size: PictureSize;
}>;

/**
 * Runs one scene script while mounted and draws it on `canvas`. Only the last
 * second asked for is drawn, so a slow machine skips pictures and never lags.
 */
export function useScene(
  script: string,
  changes: Handles,
  canvas: RefObject<HTMLCanvasElement | null>,
) {
  const [view, setView] = useState<View | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [second, setSecond] = useState(0);
  const [drawn, setDrawn] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const wanted = useRef({ second: 0, changes });
  const shown = useRef<Handles | null>(null);
  const busy = useRef(false);
  const current = useRef<OpenScene | null>(null);

  const settle = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (;;) {
        const scene = current.current;
        const goal = wanted.current;
        if (!scene) return;
        if (shown.current !== goal.changes) {
          shown.current = goal.changes;
          await scene.rebuild(goal.changes);
          setView({ scene, facts: scene.facts(), size: scene.size });
        }
        const { picture } = await scene.draw(goal.second);
        canvas.current?.getContext("2d")?.drawImage(picture, 0, 0);
        picture.close();
        setSecond(goal.second);
        setDrawn(true);
        setProblem(null);
        if (wanted.current === goal) return;
      }
    } catch (cause) {
      // Closed on purpose: nothing failed, and nobody is left to tell.
      if (cause instanceof SceneClosed) return;
      reportCatchFailure("blockout-draw", cause);
      setProblem(inWords(cause));
      // Stay on the second that broke, so a person can move off it.
      setSecond(wanted.current.second);
    } finally {
      busy.current = false;
    }
  }, [canvas]);

  useEffect(() => {
    const life = { over: false };
    const controller = new AbortController();
    const opening = openScene(script, {
      handles: wanted.current.changes,
      signal: controller.signal,
    });
    shown.current = wanted.current.changes;
    opening.then(
      (scene) => {
        if (life.over) {
          scene.close();
          return;
        }
        current.current = scene;
        setView({ scene, facts: scene.facts(), size: scene.size });
        setProblem(null);
        void settle();
      },
      (cause: unknown) => {
        if (cause instanceof SceneClosed) return;
        reportCatchFailure("blockout-open", cause);
        if (!life.over) setProblem(inWords(cause));
      },
    );
    return () => {
      life.over = true;
      controller.abort();
      current.current?.close();
      current.current = null;
      setView(null);
      setDrawn(false);
    };
  }, [script, attempt, settle]);

  useEffect(() => {
    if (wanted.current.changes === changes) return;
    wanted.current = { ...wanted.current, changes };
    void settle();
  }, [changes, settle]);

  const show = useCallback(
    (next: number) => {
      wanted.current = { ...wanted.current, second: next };
      void settle();
    },
    [settle],
  );
  const retry = useCallback(() => {
    setProblem(null);
    setAttempt((count) => count + 1);
  }, []);
  return { view, drawn, problem, second, show, retry };
}
