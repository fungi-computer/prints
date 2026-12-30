/**
 * Trusted worker inside the locked frame. Only this worker holds the page's
 * port. The scene runs one worker deeper; neither its port messages nor its
 * global postMessage traffic can reach a window thread before validation.
 */
import * as z from "zod";
import {
  sceneReplySchema,
  type GuardReply,
  type SceneRequest,
} from "./contract.js";

z.config({ jitless: true });
// Decode only the turn first: an unsolicited flood must not pay to decode its
// payload before it is stopped. Derive this from the same reply contract.
const replyTurnSchema = sceneReplySchema.options[0].pick({ turn: true });

addEventListener(
  "message",
  (event: MessageEvent<string>) => {
    const page = event.ports.at(0);
    if (!page) return;
    const url = URL.createObjectURL(
      new Blob([event.data], { type: "text/javascript" }),
    );
    const scene = new Worker(url);
    URL.revokeObjectURL(url);
    const { port1: port, port2: far } = new MessageChannel();
    let pending: SceneRequest | null = null;
    let stopped = false;
    const tell = (reply: GuardReply, transfer: Transferable[] = []) => {
      page.postMessage(reply, transfer);
    };
    const stop = (message: string, line = 0, column = 0) => {
      if (stopped) return;
      stopped = true;
      // Terminate on the first violation, before reading another queued message.
      scene.terminate();
      port.close();
      tell({ kind: "stopped", message: message.slice(0, 1900), line, column });
      page.close();
    };
    const outOfTurn = () => {
      stop("the scene spoke out of turn and was stopped");
    };
    scene.addEventListener("message", outOfTurn);
    scene.addEventListener("messageerror", outOfTurn);
    scene.addEventListener("error", (failure) => {
      failure.preventDefault();
      stop(failure.message, failure.lineno, failure.colno);
    });
    port.addEventListener("messageerror", outOfTurn);
    port.addEventListener("message", (message: MessageEvent<unknown>) => {
      if (stopped) return;
      if (!pending) {
        outOfTurn();
        return;
      }
      const turn = replyTurnSchema.safeParse(message.data);
      if (!turn.success || turn.data.turn !== pending.turn) {
        outOfTurn();
        return;
      }
      // Structured clone, not in-process scene objects. Zod owns decoding; all
      // traversal, including rejected large replies, stays off the main thread.
      const read = sceneReplySchema.safeParse(message.data);
      if (!read.success) {
        stop("the scene sent an invalid reply and was stopped");
        return;
      }
      const reply = read.data;
      if (
        reply.turn !== pending.turn ||
        (reply.kind !== "problem" &&
          reply.kind !== (pending.kind === "open" ? "opened" : "drawn"))
      ) {
        if (reply.kind === "drawn") reply.picture.close();
        outOfTurn();
        return;
      }
      pending = null;
      tell(
        { kind: "reply", reply },
        reply.kind === "drawn" ? [reply.picture] : [],
      );
    });
    page.addEventListener("message", ({ data }: MessageEvent<SceneRequest>) => {
      if (stopped) return;
      // The page is trusted and serializes requests. Never open a second slot.
      if (pending) {
        outOfTurn();
        return;
      }
      pending = data;
      port.postMessage(data);
    });
    port.start();
    page.start();
    scene.postMessage(null, [far]);
  },
  { once: true },
);
