/**
 * The browser page that block-out scenes are drawn in away from the App: built
 * from one entry, served from disk to one browser, and cut off from everything
 * else.
 */
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, URL } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";
import { launchIsolatedChromium } from "../../../tooling/proof-runner/isolated-chromium.mjs";

/** Loopback, so the page may encode video; only our own browser finds it. */
export const blockoutOrigin = "http://blockout.localhost/";

/** Bundle `entry`, with the sandbox's frame and runtime, into `directory`. */
export async function buildBlockoutPage(entry, directory) {
  await build({
    configFile: false,
    root: dirname(entry),
    base: "./",
    logLevel: "error",
    build: {
      outDir: directory,
      emptyOutDir: true,
      modulePreload: false,
      rolldownOptions: {
        input: entry,
        output: { entryFileNames: "page.js" },
      },
    },
  });
}

const ownPolicy = `default-src 'none'; script-src ${blockoutOrigin}; connect-src ${blockoutOrigin}; worker-src blob:; base-uri 'none'; form-action 'none'`;

/**
 * Serve the built files on a loopback port. What a page asks of an `.invalid`
 * address arrives here too, and `refused` keeps all that was not ours to answer.
 */
async function servePage(directory, policy) {
  const root = join(directory, "/");
  const refused = [];
  const requested = [];
  const answer = async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    requested.push(url.href);
    const headers = {
      "access-control-allow-origin": "*",
      "content-security-policy": policy,
    };
    const file = resolve(root, `.${url.pathname}`);
    if (url.origin === new URL(blockoutOrigin).origin) {
      if (url.pathname === "/") {
        response.writeHead(200, { ...headers, "content-type": "text/html" });
        response.end(
          '<!doctype html><title>Block-out</title><link rel="icon" href="data:,"><body><script type="module" src="page.js"></script>',
        );
        return;
      }
      if (file.startsWith(root) && extname(file) === ".js") {
        const script = await readFile(file);
        response.writeHead(200, {
          ...headers,
          "content-type": "text/javascript",
        });
        response.end(script);
        return;
      }
    }
    refused.push(url.href);
    response.writeHead(404);
    response.end();
  };
  const server = createServer((request, response) => {
    answer(request, response).catch((cause) => {
      refused.push(`${request.url}: ${String(cause)}`);
      response.destroy(cause);
    });
  });
  // An encrypted request to some other address is no HTTP to this server.
  server.on("clientError", (cause, socket) => {
    refused.push(`an unreadable request: ${cause.message}`);
    socket.destroy();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: server.address().port,
    refused,
    requested,
    close: async () => {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

const sandboxedChromium = fileURLToPath(
  new URL("sandboxed-chromium.sh", import.meta.url),
);

/**
 * Chromium renderer sandbox enabled, in a private network where only `port`
 * answers. This is NOT a sandbox for the whole browser: the SwiftShader GPU
 * process is unsandboxed and can see the host filesystem (see README limits).
 */
async function launchChromium(port, timeoutMs) {
  const settings = await mkdtemp(join(tmpdir(), "blockout-chromium-"));
  const clean = () => rm(settings, { recursive: true, force: true });
  try {
    const browser = await launchIsolatedChromium(chromium, [port], {
      chromiumSandbox: true,
      timeout: timeoutMs,
      executablePath: sandboxedChromium,
      args: [
        `--host-resolver-rules=MAP blockout.localhost 127.0.0.1:${String(port)}, MAP *.invalid 127.0.0.1:${String(port)}`,
      ],
      env: {
        // Shell, namespace runner and Chromium only. Do not copy credentials,
        // proxy settings, Node injection options or the caller's environment.
        PATH: "/usr/bin:/bin",
        HOME: settings,
        LANG: "C.UTF-8",
        TMPDIR: tmpdir(),
        BLOCKOUT_CHROMIUM: chromium.executablePath(),
        XDG_CONFIG_HOME: settings,
      },
    });
    const close = async () => {
      await browser.close();
      await clean();
    };
    return { browser, close };
  } catch (cause) {
    await clean();
    throw cause;
  }
}

/**
 * Open the built page. It can load the files in `directory` and nothing else;
 * `refused` lists what it tried. `crashed` answers with the error if the page
 * dies, and otherwise never: race work on the page against it.
 */
export async function openBlockoutPage(
  directory,
  { policy = ownPolicy, timeoutMs = 30_000 } = {},
) {
  const end = performance.now() + timeoutMs;
  const server = await servePage(directory, policy);
  try {
    const { browser, close: closeBrowser } = await launchChromium(
      server.port,
      timeoutMs,
    );
    const close = async () => {
      await closeBrowser();
      await server.close();
    };
    try {
      const page = await browser.newPage();
      const crashed = new Promise((answer) => {
        page.on("crash", () => {
          answer(new Error("the browser ran out of memory; draw much less"));
        });
      });
      await page.goto(blockoutOrigin, {
        timeout: Math.max(1, end - performance.now()),
      });
      return {
        page,
        crashed,
        refused: server.refused,
        requested: server.requested,
        close,
      };
    } catch (cause) {
      await closeBrowser();
      throw cause;
    }
  } catch (cause) {
    await server.close();
    throw cause;
  }
}
