import frameUrl from "./frame.ts?worker&url";
import runtimeUrl from "./runtime.ts?worker&url";
import guardUrl from "./guard.ts?worker&url";
import {
  frameNoticeSchema,
  pictureSize,
  SceneProblem,
  type FrameOrder,
  type GuardReply,
  type Handles,
  type PictureSize,
  type RawProblem,
  type SceneFacts,
  type SceneReply,
  type SceneRequest,
  type Sighting,
} from "./contract.js";

/** How long a scene may take, in milliseconds, before it is stopped. */
export type SceneLimits = Readonly<{ open: number; draw: number }>;
/** Room for software drawing, whose first picture also compiles its shaders. */
const usualLimits: SceneLimits = { open: 20_000, draw: 15_000 };

export type Drawn = Readonly<{
  /** Close it once it is used. */
  picture: ImageBitmap;
  people: readonly Sighting[];
}>;

/** A scene running in its own locked worker. */
export type OpenScene = Readonly<{
  facts: () => SceneFacts;
  size: PictureSize;
  draw: (second: number) => Promise<Drawn>;
  /** Build it again with a person's changes to the handles. */
  rebuild: (handles: Handles) => Promise<void>;
  /** Cancels work and removes its frame; descendant thread exit is asynchronous. */
  close: () => void;
}>;

/** The scene was closed on purpose; whoever still waited on it is told so. */
export class SceneClosed extends Error {
  override readonly name = "SceneClosed";
  constructor() {
    super("The scene was closed");
  }
}

let runtimeText: string | null = null;
let guardText: string | null = null;
async function readGuard(): Promise<string> {
  if (guardText !== null) return guardText;
  const response = await fetch(guardUrl);
  if (!response.ok)
    throw new Error(`The 3D guard answered ${String(response.status)}`);
  guardText = await response.text();
  return guardText;
}
/**
 * The runtime as text: the worker's one script must hold it and the scene. Only
 * a good answer is kept, so opening a scene again after a failure asks again.
 */
async function readRuntime(): Promise<string> {
  if (runtimeText !== null) return runtimeText;
  const response = await fetch(runtimeUrl);
  if (!response.ok)
    throw new Error(`The 3D runtime answered ${String(response.status)}`);
  runtimeText = `"use strict";${await response.text()}\n`;
  return runtimeText;
}

const lineCount = (text: string) => text.split("\n").length - 1;

type Waiting = Readonly<{
  turn: number;
  resolve: (reply: SceneReply) => void;
  reject: (cause: Error) => void;
}>;

/**
 * Run an untrusted scene script. It gets a frame with no origin whose policy
 * lets nothing in or out. A trusted guard inside it owns the scene worker and
 * validates its replies off the main thread. The page sees only guard traffic.
 */
export async function openScene(
  script: string,
  options: Readonly<{
    handles?: Handles;
    limits?: SceneLimits;
    signal?: AbortSignal;
  }> = {},
): Promise<OpenScene> {
  if (options.signal?.aborted) throw new SceneClosed();
  const runtime = await readRuntime();
  return startScene(runtime, script, options);
}

/** `openScene` with a runtime of the caller's, for tests of the walls alone. */
export async function startScene(
  runtime: string,
  script: string,
  {
    handles = {},
    limits = usualLimits,
    signal,
  }: Parameters<typeof openScene>[1] = {},
): Promise<OpenScene> {
  if (signal?.aborted) throw new SceneClosed();
  const guard = await readGuard();
  if (signal?.aborted) throw new SceneClosed();
  const before = lineCount(runtime);
  const { port1: port, port2: far } = new MessageChannel();
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.hidden = true;
  frame.title = "3D scene";
  let waiting: Waiting | null = null;
  let ended: Error | null = null;
  let started = false;

  /** The scene's own place in the joined script, when it is one of its lines. */
  const placed = (trace: RawProblem["trace"]) => {
    const last = before + lineCount(script) + 1;
    const own = trace.find(({ line }) => line > before && line <= last);
    return own ? { line: own.line - before, column: own.column } : null;
  };
  const close = (why: Error = new SceneClosed()) => {
    if (ended) return;
    ended = why;
    signal?.removeEventListener("abort", onAbort);
    removeEventListener("message", onNotice);
    port.close();
    frame.remove();
    waiting?.reject(why);
    waiting = null;
  };
  const onAbort = () => {
    close();
  };
  const onNotice = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return;
    const notice = frameNoticeSchema.safeParse(event.data);
    if (!notice.success) return;
    if (notice.data.kind === "ready") {
      if (started || ended) return;
      started = true;
      const order: FrameOrder = { script: runtime + script, guard };
      frame.contentWindow?.postMessage(order, "*", [far]);
      return;
    }
    const { message, line, column } = notice.data;
    close(
      new SceneProblem(
        message.replace(/^Uncaught /u, ""),
        "reading",
        placed([{ line, column }]),
        null,
      ),
    );
  };
  addEventListener("message", onNotice);
  port.addEventListener("message", ({ data }: MessageEvent<GuardReply>) => {
    if (ended) return;
    if (data.kind === "stopped") {
      close(
        new SceneProblem(
          data.message.replace(/^Uncaught /u, ""),
          "reading",
          placed([{ line: data.line, column: data.column }]),
          null,
        ),
      );
      return;
    }
    const { reply } = data;
    // Only the guard has this port. Its validated reply consumes one slot.
    if (reply.turn !== waiting?.turn) {
      if (reply.kind === "drawn") reply.picture.close();
      close(new Error("The 3D sandbox guard answered out of turn"));
      return;
    }
    const { resolve } = waiting;
    waiting = null;
    resolve(reply);
  });
  port.start();

  const frameSource = new URL(frameUrl, document.baseURI).href;
  const nonce = btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))),
  );
  const policy = `default-src 'none'; script-src 'nonce-${nonce}'; worker-src blob:; base-uri 'none'; form-action 'none'`;
  const page = document.implementation.createHTMLDocument();
  const meta = page.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = policy;
  const loader = page.createElement("script");
  // This detached HTMLDocument is serialized into srcdoc. Set the attribute,
  // not the live-document nonce property, so the nonce survives serialization.
  loader.setAttribute("nonce", nonce);
  loader.src = frameSource;
  page.head.append(meta, loader);
  frame.srcdoc = `<!doctype html>${page.documentElement.outerHTML}`;
  signal?.addEventListener("abort", onAbort, { once: true });
  document.body.append(frame);

  let turns = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const send = (request: SceneRequest, limit: number) =>
    new Promise<SceneReply>((resolve, reject) => {
      if (ended) {
        reject(ended);
        return;
      }
      const timer = setTimeout(() => {
        // Nothing of the scene has run yet, so nothing in it is to blame.
        if (!started) {
          close(new Error("The 3D sandbox did not start"));
          return;
        }
        const second = request.kind === "draw" ? request.second : null;
        close(
          new SceneProblem(
            `it did not finish within ${String(limit / 1000)} s and was stopped; look for a loop that never ends, or far too much to draw`,
            request.kind === "draw" ? "drawing" : "building",
            null,
            second,
          ),
        );
      }, limit);
      const settle = () => {
        clearTimeout(timer);
      };
      waiting = {
        turn: request.turn,
        resolve: (reply) => {
          settle();
          if (reply.kind !== "problem") {
            resolve(reply);
            return;
          }
          const { message, phase, trace, second } = reply.problem;
          reject(new SceneProblem(message, phase, placed(trace), second));
        },
        reject: (cause) => {
          settle();
          reject(cause);
        },
      };
      port.postMessage(request);
    });
  /** One at a time, in the order asked. A failure goes to whoever asked. */
  const ask = (request: SceneRequest, limit: number) => {
    const next = Promise.allSettled([queue]).then(() => send(request, limit));
    queue = next;
    return next;
  };

  const build = async (changes: Handles) => {
    turns += 1;
    const reply = await ask(
      { turn: turns, kind: "open", handles: changes },
      limits.open,
    );
    if (reply.kind !== "opened") throw new Error("The scene gave no facts");
    return reply.facts;
  };
  let facts: SceneFacts;
  try {
    facts = await build(handles);
  } catch (cause) {
    close();
    throw cause;
  }
  const size = pictureSize(facts.aspectRatio);
  return {
    facts: () => facts,
    size,
    draw: async (second) => {
      turns += 1;
      const reply = await ask(
        { turn: turns, kind: "draw", second },
        limits.draw,
      );
      if (reply.kind !== "drawn") throw new Error("The scene gave no picture");
      const { picture, people } = reply;
      if (picture.width !== size.width || picture.height !== size.height) {
        picture.close();
        throw new SceneProblem(
          `the picture is ${String(picture.width)} by ${String(picture.height)}, not ${String(size.width)} by ${String(size.height)}; leave the canvas size alone`,
          "drawing",
          null,
          second,
        );
      }
      return { picture, people };
    },
    rebuild: async (changes) => {
      facts = await build(changes);
    },
    close,
  };
}
