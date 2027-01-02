# Prints

**Make images and video from a prompt, and keep every one.** Prints is a gallery
on your Computer that fills as you generate, and your agents can generate into
it too.

![Prints with a wall of sixteen photographs, a folder tree on the left and the prompt bar below](docs/media/gallery.png)

<sub>Photographs from Unsplash stand in for generated pictures in this local
workbench; see [photo credits](docs/media/CREDITS.md).</sub>

## Why you'd want it

- **Prompt in, picture out.** Pick a model and a size, then make an image or a
  video. Files keep their model's native format: PNG where supported, JPEG
  otherwise, MP4 for video.
- **Your files, not ours.** Every print is a real file in a folder on your
  Computer, so Inkcap and your agents see it too. Make folders, drag prints into
  them and favorite the ones you love.
- **Keep a style.** Add your own images as references on models that accept
  them, and keep saved characters consistent from one print to the next.
- **Agents can make prints.** Through Oyster's agent tools, an agent can
  generate, list and organise prints in the same gallery.
- **Retries that don't double-charge.** A retry resumes the same attempt instead
  of generating again.

## Quick start

Prints is one of the starter Apps of
[Oyster](https://github.com/fungi-computer/oyster), the open-source App host you
run yourself. To try it on your own machine you need Node 24.2 or newer and Git:

```sh
npx @fungi.computer/oyster try
```

Open the sign-in link it prints. The desktop opens first; Prints appears in the
launcher once it has built. A local trial shows the gallery; generating images
needs a deployed Oyster with Workers AI.

On an Oyster deployed to your Cloudflare account (see
[Deploy to Cloudflare](https://github.com/fungi-computer/oyster#deploy-to-cloudflare)):

```sh
export OYSTER_URL=https://oyster.<your-subdomain>.workers.dev
export OYSTER_OWNER_KEY=<your owner key>
npx @fungi.computer/oyster install-apps
```

It builds the starter Apps (Tourtois, Bonsai, Shed, Inkcap, Trellis, Prints,
Grove and Settings), shows the permissions they ask for and installs them when
you confirm. Sign in at `$OYSTER_URL/login` with the owner key and open Prints
from the launcher.

## Common tasks

- Type a prompt, pick a model and a size, and generate an image or a video. Each
  file keeps its model's native format: PNG where the model supports it, JPEG
  otherwise, MP4 for video.
- Add your own images as style references, on models that accept them.
- Upload files into the same folder, or choose another folder for the gallery.
- Organize inside your folder. The Library sidebar shows the folder as a tree,
  with **All prints** and **Favorites** above it. Make folders such as
  Characters and Locations, drag prints and folders onto them, rename them from
  the row menu, or choose **Select** and **Move to…**; **Undo** puts a move
  back. A heart favorites a print for your whole Team. Folders are real folders
  on the Computer, so Inkcap and your Agents see them too. New prints and
  uploads land in the folder you are viewing.
- Browse the gallery newest first. Click a picture to see it fitted inside
  Prints; **Left** and **Right** step through the loaded wall, and **Esc**
  returns to the last-viewed tile. **Open in Inkcap** is an explicit editing
  action for files on a Computer.
- **Open output** from an Agent or a recent-output row opens that same viewer. A
  new open request selects its output even while you are viewing another print;
  **Image info** remains an explicit action.
- Open a video to play with sound and native playback controls; stepping away
  stops it. If the browser refuses autoplay, press Play. Video-focused arrow
  keys seek rather than changing prints. Hub and Oyster permit App-window
  fullscreen.
- Step into a loading file or a pending generation without leaving the viewer.
  Video jobs show their live elapsed time; a video that finishes while you are
  watching its placeholder stays paused. A fresh visit to the ready video plays
  it. Retry a failed file read/preview or retry and dismiss a failed job in
  place. Changing the folder, Computer or connection closes the viewer.
- Open **Image info** in the viewer or from a focused gallery tile (press
  **I**).
- Toggle **Actual size** to see an image at its natural pixel dimensions. Scroll
  the image with the browser's native scrolling; focused scroll-viewport arrows
  pan instead of stepping prints. Toggle it off to fit again. Stepping to
  another print or reopening the viewer starts fitted.
- **Download** an image from the viewer or Image info. The download drops the
  prompt and lineage and keeps the AI marker and the print's id; the file on the
  Computer stays as it is.
- **Share** a generated print from Image info, where the host offers it (the
  Fungi Hub does): a public, read-only page shows the picture or video, its
  model, size and date, and its prompt only if **Shared page: Show prompt** is
  on. That prompt includes the saved descriptions of its characters and the text
  of its style. Prints are private until you turn sharing on, and turning it off
  stops the link at once. Changing that switch while shared makes a new link.
  The sign-up page it leads to shows your name. Moving or renaming the file
  keeps the link; deleting, editing or replacing it ends the link for good, also
  when the file comes back. A file deleted by a background process on the
  Computer can stay visible until the next sync; turn sharing off if it has to
  be gone at once. With the prompt hidden, the page serves a copy made from the
  pixels alone, since a supplier may write the prompt into its file; a picture
  that cannot be copied, and any video, is only shared with its prompt. The link
  also ends when whoever shared it leaves the Team.
- Retry a failed attempt from its tile or from **Activity**, the key in the
  window's status bar. A retry resumes the same attempt instead of generating
  again, and **Resume** picks up an unfinished image after a reload.

<img alt="Prints on a phone in the light theme: a two-column wall of photographs above the prompt bar" src="docs/media/gallery-phone.png" width="300">

## Where next

Open it from the Tourtois launcher next to your other Apps. The reference below
has the details.

## Reference

### Get it

Prints installs with the other starter Apps. On a deployed Oyster (see the
[Oyster quick start](https://github.com/fungi-computer/oyster#deploy-to-cloudflare)),
run:

```sh
export OYSTER_URL=https://oyster.<your-subdomain>.workers.dev
export OYSTER_OWNER_KEY=<your owner key>
npx @fungi.computer/oyster install-apps
```

The installer clones this repository and the six others, seeds each on your
Oyster with `git push`, builds them on your Computer and installs them. Sign in
at `$OYSTER_URL/login` with the owner key and open Prints from the Tourtois
desktop. Run `install-apps` again to update; each App keeps its data. Generation
uses Workers AI on your Cloudflare account.

### Change it

Every installed App is also a template you can fork on your own Oyster. Fork
Prints into a Bonsai repository and clone it with ordinary `git`:

```sh
curl -X POST -H "Authorization: Bearer $OYSTER_OWNER_KEY" -H 'content-type: application/json' \
  -d '{"appId":"app_prints","name":"my-prints"}' \
  $OYSTER_URL/apps/bonsai/methods/apps.fork
git -c http.extraHeader="Authorization: Bearer $OYSTER_OWNER_KEY" \
  clone $OYSTER_URL/git/bonsai/my-prints.git
```

The reply names your fork's App id and repository. Push your edits, open the
repository in Bonsai and choose **Settings**, then **Build & install** with that
App id and your commit as `git:<sha>`. Install the Release at `prints` to
replace the running Prints, or at a new id to keep both.

To work from GitHub instead, fork this repository and point the installer at
your forks with `--repositories <base URL>` and `--ref <branch or tag>`. The
installer reads every starter App from that base, so fork them all under one
account. The Settings App's repository is called `terrarium`.

### Agent tools

Agents call Prints through Oyster's MCP endpoint, or at
`POST $OYSTER_URL/apps/prints/methods/<name>` with a key; see
[Git, keys and MCP](https://github.com/fungi-computer/oyster#connect-your-agents).

| Method                     | What it does                                                                                                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listModels`               | Lists image, video and audio models, their settings and reference limits; speech models include preset voice ids and labels.                                                              |
| `generateImage`            | Generates one image from a prompt and saves it to the gallery folder. Optional `characters` names saved characters to keep consistent.                                                    |
| `generateVideo`            | Generates one video. While it works, the method returns `{kind: "pending", retryAfterMs}`; call again with the same inputs after that delay.                                              |
| `listCharacters`           | Lists stable ids, names, descriptions, reference paths and saved voices. Use ids to edit or delete; names as `characters` or `@name`.                                                     |
| `saveCharacter`            | Creates or edits a character by stable id, with a description, up to 8 reference paths and an optional preset voice from `listModels`.                                                    |
| `deleteCharacter`          | Deletes a character by listed id, only when asked. Its pictures and earlier prints remain.                                                                                                |
| `listStyles`               | Lists the saved and built-in styles: name and text. Use a name as `style`.                                                                                                                |
| `listOutputs`              | Lists the prints this App made, newest first. `folder` and `recursive` list one folder or everything under it; each item has its model and a video's duration.                            |
| `getOutput`                | Reads one print by file path, from any folder: its prompt, model, characters, style and the reference images it used.                                                                     |
| `getVideoReferenceDefault` | Reads the server's AI-character default for the current reference pictures; generation methods freeze the same decision before sending.                                                   |
| `openOutput`               | Reads up to 128 KiB of one print per call.                                                                                                                                                |
| `listFolders`              | Lists the sub-folders of a folder in the library.                                                                                                                                         |
| `listCollections`          | Lists the collections (sub-folders) of a folder, each with its print count and the paths of its newest images, in one call.                                                               |
| `moveFiles`                | Moves files or folders into a library folder (`createFolder` makes it). Use it instead of `mv`: prints keep their prompt, references and favorite.                                        |
| `describeFiles`            | For up to 24 paths: whether Prints made each file, its model, a video or music track's duration, the typed words (`prompt`), when it was made (`createdAt`) and whether it is a favorite. |
| `setFavorite`              | Favorites or unfavorites files for the whole Team. `listFavorites` lists them.                                                                                                            |
| `generateSound`            | Generates one MP3, speech or music, with an audio model from `listModels`.                                                                                                                |
| `speakDialogue`            | Speaks up to 40 lines with each saved character's assigned voice.                                                                                                                         |
| `combineAudio`             | Lays a speech or dialogue print under a generated MP4.                                                                                                                                    |
| `deleteFiles`              | Deletes files from the library. This cannot be undone.                                                                                                                                    |

To create with `saveCharacter`, omit `id` and provide `name`, `description` and
`references`. To edit, pass the listed `id` and **only the requested fields**;
omitted fields keep their current stored values, not an earlier reading. Use
`description: ""`, `references: []` or `voice: null` to explicitly clear one.

`generateImage` and `generateVideo` take an optional `folder`, relative to the
library folder (`Characters/Mira`), and save there; it is created if missing.

Each generation carries a request id (`media_request_` and 21 lowercase letters
or digits). Retrying with the same id and inputs recovers the same generation
instead of paying for another. Agents and Workflows omit it: the host's own key
for the call names the generation. When a host gives no key, the refusal hands
over a ready id to pass. References are file paths, such as
`[{ path: "/canon/style.png" }]`. In a host with Agent Computer attachments,
`{ computerId: "computer-b", path: "/canon/style.png" }` reads from any attached
Computer using that Computer's own read authorization. Omit `computerId` for the
selected Computer; the output still saves there. Revoked or denied reads stop
generation before provider dispatch. Callers never pass image bytes or URLs.
Reference reads are not confined to the App's library folder: the Computer grant
is the boundary.

`listModels` includes a labelled `priceEstimate` for its stated default settings
(including the example prompt and no references). `basis: "team-price"` includes
the host's current Team markup; `"provider-cost"` is an unmarked provider
estimate. The image result's `costMilliunits` and human-readable `receipt` use
Media's admitted charge, not the catalogue hint. The receipt states that charge
plainly; only `priceEstimate` is an estimate. Changing dimensions, steps, prompt
or references can change the charge.

Seedance video methods and the window share one server-owned AI-character
default: omission enables it only when **every** reference and its entire source
ancestry are indexed, recorded generated pictures in this App's selected library
and Computer. Current file sizes must match the recorded sizes. Imported,
unknown, foreign, unreadable or cyclic ancestry never enables it automatically;
an imported photo's edit, upscale or background removal is not wholly generated.
There is no recorded content hash: same-size replacements remain undetectable.
An explicit `useVirtualAvatar: false` always wins. A person in their own window
may explicitly choose true; Agents, App deputies, Workflows, jobs and saved-shot
flags without an attributable setter need the same server agreement. Video
methods capture the effective setting once, after character/style composition;
pending calls replay that immutable command even if the library changes.

Seedance does not offer 9:21. A new request using a saved 9:21 selection is
refused with a correction, not silently changed to 9:16. Already captured
commands and admitted operations retain their original settings and lifecycle.
On a non-retryable refusal, explain it and wait for the person: do not repeat
unchanged input or start it again with a new id.

Set optional `settings.steps` only for models whose `input.steps` is not
`"fixed"`; obey `input.maxSteps` where present. Omission uses the model default.
Refusals retain Media's bounded provider diagnostic. The typed
`provider.reason === "credits_exhausted"` means Cloudflare AI Gateway couldn't
fund the request, not a Team credit refusal. Check the account's credits and
billing in the Cloudflare dashboard under AI Gateway or choose a Workers AI
model; do not retry a `retryable: false` result.

### Block-out scene isolation and limits

The local block-out command reads scene JavaScript as text; it never evaluates
it in Node. The App and command use the same no-origin frame, a fresh nonce-only
loader policy, and a trusted guard worker. The guard alone holds the page's
port, starts the scene as a nested worker, and decodes replies with the scene
contract before forwarding at most one answer per request. A first unsolicited,
out-of-turn, malformed or wrong-kind answer stops the scene, including traffic
sent with the scene's global `postMessage`.

Closing the player cancels opening too. Removing the frame cancels pending work;
descendant worker shutdown is asynchronous, not instantaneous. On the tested
Linux Chromium, three measured endless nested-worker threads were gone by the
second one-second sample after close/cancellation, and stayed gone through six
seconds with the page and browser still alive.

The command has one 120-second build/open/render/export budget, not a new budget
for each clip picture. `--timeout-ms 1..120000` may tighten it. Its watchdog
runs in Node, outside the page, and expiry closes the browser before returning a
plain error. Trusted bundling and browser cleanup are not hard real-time
operations. Scene-controlled terminal text is escaped, including errors,
handle/person names, newlines, C0 and C1 controls; the words remain untrusted
even when they cannot control the terminal.

**OPEN resource and graphics limits:**

- An **open** scene has no per-scene CPU or memory quota and no idle timeout.
  JavaScript restrictions in the drawing kit are conveniences, not containment
  for hostile code. Workers, allocations and raw WebGL can still consume host
  resources. The scene and page may share a renderer process; heap exhaustion
  can kill the page. The guard is not a memory sandbox.
- Run unknown scripts under an external memory/CPU-capped scope and a host
  timeout. The command does **not** create those resource caps itself. A browser
  tab relies on its browser/OS resource limits.
- Chromium's **renderer** sandbox is enabled, and the command has a private
  network namespace. This does **not** sandbox the whole browser. In the tested
  SwiftShader setup, the GPU process has no Chromium/seccomp sandbox and can see
  host files. The browser gets an explicit minimal environment, not the caller's
  credentials, but its filesystem is **not** hidden. A graphics-driver or
  Chromium vulnerability remains a host risk.
- A heavy GPU shader may delay other drawing/context operations beyond scene
  deadlines. No exploit resistance, hard GPU preemption, or whole-browser
  filesystem isolation is claimed.

`test/blockout-sandbox.browser.mjs` includes bounded adversarial message, 20 ms
ticker, command, source-line, bitmap/drawing, no-context and Linux thread-CPU
shutdown proofs. Evidence for the security correction is in
`test/evidence/blockout-a/`; it qualifies the tested branch only, not a later
Integration join, other browsers or real GPU hardware.

### Build and check

Prints is a React App built with Vite, with controls from
[Caps](https://github.com/fungi-computer/caps). Its backend keeps folder
choices, recovery records and the index of finished prints in the App's own
SQLite database.

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

[src/MediaPane.tsx](src/MediaPane.tsx) puts the composer, gallery and the
Activity status key together. [src/media-generation.ts](src/media-generation.ts)
owns attempts and retries, [src/media-gallery.ts](src/media-gallery.ts) the
gallery and uploads, and [backend/prints-index.ts](backend/prints-index.ts)
records each finished print. The agent tools are in
[backend/methods.ts](backend/methods.ts), and [package.json](package.json)
declares the permissions the App asks for.

### License

MIT. See [LICENSE](LICENSE).

## This repository

This repository is generated from the App's directory in the Fungi monorepo
for each release. Its `@fungi.computer` dependencies are pinned to their
published versions and `pnpm-lock.yaml` resolves them from npm, so
`pnpm install --frozen-lockfile` and `pnpm build` work here, and
`oyster install-apps` builds it. The App's tests share fixtures with the
rest of the monorepo, so they run there and are not part of this repository.
