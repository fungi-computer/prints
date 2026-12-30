/**
 * The worker a scene runs in. This text is put before the scene's own script,
 * inside a frame with no origin and no network (see `sandbox.ts`), one worker
 * below the trusted guard, and defines
 * the one global a scene calls: `defineScene`.
 */
import * as THREE from "three";
import * as z from "zod";
import {
  pictureSize,
  sceneFactsSchema,
  sceneRequestSchema,
  type Handles,
  type PictureSize,
  type RawProblem,
  type SceneFacts,
  type SceneReply,
  type SceneRequest,
} from "./contract.js";
import { createKit, type Kit } from "./kit.js";
import { randomFrom } from "./kit-timing.js";

// Zod's compiled parsers need eval, which this worker's policy refuses.
z.config({ jitless: true });

type Step = (t: number) => void;
type Tools = Readonly<{
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  kit: Kit;
  handles: Handles;
  seconds: number;
}>;
type Build = (tools: Tools) => Step | undefined;

const definitionSchema = z.strictObject({
  ...sceneFactsSchema.shape,
  build: z.custom<Build>(
    (value) => value instanceof Function,
    "build is a function",
  ),
});
type Definition = z.input<typeof definitionSchema>;

const mostObjects = 6000;
const mostTriangles = 3_000_000;

type Trace = RawProblem["trace"];
const traces = new WeakMap<Error, Trace>();
/** V8 hands over each call's line, so no stack text has to be read. */
Error.stackTraceLimit = 40;
Error.prepareStackTrace = (error, calls) => {
  traces.set(
    error,
    calls.flatMap((call) => {
      const line = call.getLineNumber();
      return line === null
        ? []
        : [{ line, column: call.getColumnNumber() ?? 1 }];
    }),
  );
  return String(error);
};

/** The cause of a throw in words, with the lines it came through. */
function explain(cause: unknown): Pick<RawProblem, "message" | "trace"> {
  if (!(cause instanceof Error))
    return { message: `the scene threw ${String(cause)}`, trace: [] };
  // Reading the stack is what fills `traces`.
  const text = cause.stack === undefined ? "" : cause.message;
  const message =
    cause instanceof z.ZodError
      ? z.prettifyError(cause)
      : cause.name === "Error"
        ? text
        : `${cause.name}: ${text}`;
  return { message: message.slice(0, 1900), trace: traces.get(cause) ?? [] };
}

let definition: z.output<typeof definitionSchema> | null = null;
/** Why the definition was refused; the page hears it when it asks to open. */
let refusal: Pick<RawProblem, "message" | "trace"> | null = null;

function defineScene(input: Definition): void {
  if (refusal) return;
  const read = definitionSchema.safeParse(input);
  if (definition) refusal = explain(new Error("defineScene was called twice"));
  else if (read.success) definition = read.data;
  else
    refusal = explain(new Error(`defineScene: ${z.prettifyError(read.error)}`));
}

/** Things that would make one second draw two different pictures, or reach out. */
const refusals = {
  Date: "a scene has no clock; use t, the second it is given",
  setTimeout: "a scene has no timers; work everything out from t",
  setInterval: "a scene has no timers; work everything out from t",
  requestAnimationFrame: "a scene does not draw itself; return a function of t",
  fetch: "a scene has no network",
  XMLHttpRequest: "a scene has no network",
  WebSocket: "a scene has no network",
  EventSource: "a scene has no network",
  importScripts: "a scene cannot load other scripts",
  Worker: "a scene cannot start workers",
} as const;
for (const [name, message] of Object.entries(refusals)) {
  const refuse = () => {
    throw new Error(`${name}: ${message}`);
  };
  Object.defineProperty(globalThis, name, {
    // A plain function, so `new` reaches the sentence too.
    value: Object.assign(
      function refused() {
        refuse();
      },
      { now: refuse },
    ),
  });
}
Object.defineProperty(performance, "now", {
  value: () => {
    throw new Error(`performance.now: ${refusals.Date}`);
  },
});
/** Every picture sees the same run of random numbers. */
const reseed = () => {
  Math.random = randomFrom(20261229);
};
reseed();
Object.defineProperty(globalThis, "defineScene", { value: defineScene });

type Stage = Readonly<{ facts: SceneFacts; draw: (t: number) => SceneReply }>;
let renderer: THREE.WebGLRenderer | null = null;
let stage: Stage | null = null;
let built: THREE.Scene | null = null;

function startRenderer(width: number, height: number): THREE.WebGLRenderer {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("webgl2", {
    alpha: false,
    antialias: true,
  });
  if (!context)
    throw new Error("this browser cannot draw 3D here: it offers no WebGL 2");
  const made = new THREE.WebGLRenderer({ canvas, context });
  made.setSize(width, height, false);
  made.shadowMap.enabled = true;
  made.shadowMap.type = THREE.PCFShadowMap;
  return made;
}

/** Free what the last build put on the graphics side. */
function clear(scene: THREE.Scene): void {
  scene.traverse((object) => {
    if (object instanceof THREE.Light) object.dispose();
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line)) return;
    const drawn: THREE.Mesh | THREE.Line = object;
    drawn.geometry.dispose();
    for (const paint of [drawn.material].flat()) {
      for (const value of Object.values(paint))
        if (value instanceof THREE.Texture) value.dispose();
      paint.dispose();
    }
  });
}

function layOver(own: Handles, changes: Handles): Handles {
  for (const name of Object.keys(changes))
    if (!Object.hasOwn(own, name))
      throw new Error(
        `there is no handle "${name}"; this scene has ${Object.keys(own).join(", ") || "none"}`,
      );
  return { ...own, ...changes };
}

function open(changes: Handles): Stage {
  if (!definition) throw new Error("the script never calls defineScene({ … })");
  const { build, ...own } = definition;
  const facts = { ...own, handles: layOver(own.handles, changes) };
  const size: PictureSize = pictureSize(facts.aspectRatio);
  const { width, height } = size;
  renderer ??= startRenderer(width, height);
  if (built) clear(built);
  reseed();
  const scene = new THREE.Scene();
  built = scene;
  const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 1000);
  camera.position.set(0, 1.6, 6);
  const kit = createKit(scene, facts.seconds);
  const step = build({
    THREE,
    scene,
    camera,
    kit: kit.tools,
    handles: structuredClone(facts.handles),
    seconds: facts.seconds,
  });
  if (step !== undefined && !(step instanceof Function))
    throw new Error(
      "build returns a function of t, or nothing; it cannot be async",
    );
  const paint = renderer;
  return {
    facts,
    draw: (t) => {
      reseed();
      kit.before(t);
      step?.(t);
      kit.after(t, camera);
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      checkNumbers(scene, camera);
      paint.render(scene, camera);
      const { triangles } = paint.info.render;
      if (triangles > mostTriangles)
        throw new Error(
          `the scene has ${String(triangles)} triangles; ${String(mostTriangles)} is the most`,
        );
      const { canvas } = paint.getContext();
      if (!(canvas instanceof OffscreenCanvas))
        throw new Error("the scene's canvas is gone");
      return {
        turn: 0,
        kind: "drawn",
        picture: canvas.transferToImageBitmap(),
        people: kit.sightings(camera),
      };
    },
  };
}

/** A NaN draws nothing and says nothing, so say it here. */
function checkNumbers(scene: THREE.Scene, camera: THREE.Camera): void {
  const broken = (object: THREE.Object3D) =>
    object.matrixWorld.elements.some((value) => !Number.isFinite(value));
  if (broken(camera))
    throw new Error("the camera's place is not a number; check what sets it");
  let count = 0;
  scene.traverse((object) => {
    count += 1;
    if (count > mostObjects)
      throw new Error(
        `the scene has more than ${String(mostObjects)} objects; share or merge some`,
      );
    if (broken(object))
      throw new Error(
        `the place, turn or size of ${object.name || object.type} is not a number`,
      );
  });
}

function answer(request: SceneRequest): SceneReply {
  const { turn } = request;
  const phase = request.kind === "open" ? "building" : "drawing";
  try {
    if (refusal)
      return {
        turn,
        kind: "problem",
        problem: { ...refusal, phase: "reading", second: null },
      };
    if (request.kind === "open") {
      stage = open(request.handles);
      return { turn, kind: "opened", facts: stage.facts };
    }
    if (!stage) throw new Error("the scene is not open");
    return { ...stage.draw(request.second), turn };
  } catch (cause) {
    return {
      turn,
      kind: "problem",
      problem: {
        ...explain(cause),
        phase,
        second: request.kind === "draw" ? request.second : null,
      },
    };
  }
}

addEventListener(
  "message",
  (event: MessageEvent) => {
    // This is the guard's scene port, never the port of the surrounding page.
    // Scene code can also hear it; guard.ts treats every reply as untrusted.
    const port = event.ports.at(0);
    if (!port) return;
    port.addEventListener("message", ({ data }: MessageEvent) => {
      const reply = answer(sceneRequestSchema.parse(data));
      port.postMessage(reply, reply.kind === "drawn" ? [reply.picture] : []);
    });
    port.start();
  },
  { once: true },
);
