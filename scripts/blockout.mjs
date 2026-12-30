/**
 * Draw a block-out scene without a person at a screen.
 *
 *   node apps/prints/scripts/blockout.mjs <scene.js> [--out DIR] [--handles FILE] [--sheet]
 *
 * Writes sheet.png, first.png, last.png and clip.mp4 (not with --sheet), and
 * says where each person is in the pictures. A broken scene prints one line
 * with its file, line, column and second, and exits 1.
 *
 * The scene file is untrusted. It is only read as text here; it runs in the
 * locked frame of the page that `blockout-page.mjs` opens.
 */
import { Buffer } from "node:buffer";
import console from "node:console";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { clearTimeout, setTimeout } from "node:timers";
import { fileURLToPath, URL } from "node:url";
import { parseArgs } from "node:util";
import { buildBlockoutPage, openBlockoutPage } from "./blockout-page.mjs";

const entry = fileURLToPath(
  new URL("../src/blockout/command-page.ts", import.meta.url),
);

const totalLimit = 120_000;

/** Literal, single-line terminal text, never an escape sequence or new line. */
const terminal = (text) =>
  String(text).replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (character) =>
      ({
        "\n": "\\n",
        "\r": "\\r",
        "\t": "\\t",
      })[character] ??
      (character.codePointAt(0) > 0xffff
        ? `\\u{${character.codePointAt(0).toString(16)}}`
        : `\\u${character.codePointAt(0).toString(16).padStart(4, "0")}`),
  );

async function drawScene(script, handles, clip, timeoutMs) {
  const end = performance.now() + timeoutMs;
  const expired = () =>
    new Error(
      `the total block-out deadline of ${String(timeoutMs / 1000)} s was reached and the scene was stopped`,
    );
  const remaining = () => {
    const left = end - performance.now();
    if (left <= 0) throw expired();
    return left;
  };
  // Its own copy each time, so two runs at once do not share files.
  const built = await mkdtemp(join(tmpdir(), "blockout-page-"));
  try {
    await buildBlockoutPage(entry, built);
    const { page, crashed, close } = await openBlockoutPage(built, {
      timeoutMs: remaining(),
    });
    let timer;
    try {
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(expired()), remaining());
      });
      await Promise.race([
        page.waitForFunction(() => "drawBlockout" in globalThis),
        deadline,
      ]);
      const drawn = await Promise.race([
        page.evaluate((order) => globalThis.drawBlockout(order), {
          script,
          handles,
          clip,
        }),
        crashed,
        deadline,
      ]);
      if (drawn instanceof Error) throw drawn;
      return drawn;
    } finally {
      clearTimeout(timer);
      await close();
    }
  } finally {
    await rm(built, { recursive: true, force: true });
  }
}

async function main() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        out: { type: "string" },
        handles: { type: "string" },
        sheet: { type: "boolean", default: false },
        "timeout-ms": { type: "string" },
      },
    });
    const [file] = positionals;
    if (file === undefined || positionals.length > 1) {
      console.error(
        "Usage: blockout.mjs <scene.js> [--out DIR] [--handles FILE] [--sheet] [--timeout-ms 1..120000]",
      );
      process.exit(2);
    }
    const out =
      values.out ?? join(dirname(file), basename(file, extname(file)));
    const timeoutMs =
      values["timeout-ms"] === undefined
        ? totalLimit
        : Number(values["timeout-ms"]);
    if (
      !Number.isInteger(timeoutMs) ||
      timeoutMs <= 0 ||
      timeoutMs > totalLimit
    )
      throw new Error("--timeout-ms must be a whole number from 1 to 120000");
    const script = await readFile(file, "utf8");
    const handles =
      values.handles === undefined
        ? {}
        : JSON.parse(await readFile(values.handles, "utf8"));

    const result = await drawScene(script, handles, !values.sheet, timeoutMs);
    if (result.kind === "problem") {
      throw new Error(result.line.replace("SCENE", () => file));
    }
    await mkdir(out, { recursive: true });
    for (const { name, base64 } of result.files)
      await writeFile(join(out, name), Buffer.from(base64, "base64"));
    const { facts, size, people, took } = result;
    await writeFile(
      join(out, "report.json"),
      `${JSON.stringify({ facts, size, people, took }, null, 2)}\n`,
    );
    console.log(
      terminal(
        `${String(facts.seconds)} s, ${String(size.width)} by ${String(size.height)}. Look at ${join(out, "sheet.png")}`,
      ),
    );
    for (const line of people) console.log(terminal(line));
    return 0;
  } catch (cause) {
    console.error(terminal(cause instanceof Error ? cause.message : cause));
    return 1;
  }
}
process.exitCode = await main();
