import { clipRate, SceneProblem, type Sighting } from "./contract.js";
import type { OpenScene } from "./sandbox.js";

/**
 * The files of a scene. They are made here, from pixels, by our own code: the
 * scene's worker never hands over a file.
 */

const frameCount = (scene: OpenScene) => scene.facts().seconds * clipRate;
/** The clip's last picture, so the picture and the clip agree. */
export const lastSecond = (scene: OpenScene) =>
  (frameCount(scene) - 1) / clipRate;

function paper(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d", { alpha: false });
  if (!pen) throw new Error("This browser cannot draw pictures");
  return { canvas, pen };
}

const toPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("This browser could not write a PNG"));
    }, "image/png");
  });

/** One picture at the video's exact size, as a PNG. */
export async function pictureAt(
  scene: OpenScene,
  second: number,
): Promise<Blob> {
  const { canvas, pen } = paper(scene.size.width, scene.size.height);
  const { picture } = await scene.draw(second);
  pen.drawImage(picture, 0, 0);
  picture.close();
  return toPng(canvas);
}

export type SheetNote = Readonly<{
  second: number;
  people: readonly Sighting[];
}>;
export type Sheet = Readonly<{ png: Blob; notes: readonly SheetNote[] }>;

const sheetPictures = 8;
const labelHeight = 30;
const gap = 6;

/**
 * Eight pictures from first to last on one PNG, each with its second. It also
 * draws one of them again out of order, and refuses a scene that then differs.
 */
export async function drawSheet(scene: OpenScene): Promise<Sheet> {
  const { size } = scene;
  const columns = size.width >= size.height ? 4 : 8;
  const rows = sheetPictures / columns;
  const width = columns === 4 ? 480 : 240;
  const height = Math.round((width * size.height) / size.width);
  const { canvas, pen } = paper(
    columns * (width + gap) + gap,
    rows * (height + labelHeight) + gap,
  );
  pen.fillStyle = "#16161e";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.font = "600 18px sans-serif";
  pen.textBaseline = "middle";
  const last = lastSecond(scene);
  const check = paper(size.width, size.height);
  const pixels = async (second: number) => {
    const { picture, people } = await scene.draw(second);
    check.pen.drawImage(picture, 0, 0);
    picture.close();
    const { data } = check.pen.getImageData(0, 0, size.width, size.height);
    return { data, people };
  };
  const notes: SheetNote[] = [];
  const probe = 3;
  let first: Uint8ClampedArray | null = null;
  for (let index = 0; index < sheetPictures; index += 1) {
    const frame = Math.round((index / (sheetPictures - 1)) * last * clipRate);
    const second = frame / clipRate;
    const { data, people } = await pixels(second);
    if (index === probe) first = data;
    notes.push({ second, people });
    const x = gap + (index % columns) * (width + gap);
    const y = gap + Math.floor(index / columns) * (height + labelHeight);
    pen.drawImage(check.canvas, x, y, width, height);
    pen.fillStyle = "#f2f2f7";
    pen.fillText(`${second.toFixed(1)} s`, x + 4, y + height + 13);
  }
  const again = notes.at(probe);
  if (first && again) {
    const { data } = await pixels(again.second);
    if (data.some((value, index) => value !== first[index]))
      throw new SceneProblem(
        "the same second drew two different pictures; work everything out from t, and never add to a place or keep a count between pictures",
        "drawing",
        null,
        again.second,
      );
  }
  return { png: await toPng(canvas), notes };
}

/** The whole clip as a silent MP4 (H.264) at the video's exact size and length. */
export async function recordClip(
  scene: OpenScene,
  options: Readonly<{
    onProgress?: (share: number) => void;
    signal?: AbortSignal;
  }> = {},
): Promise<Blob> {
  const {
    BufferTarget,
    CanvasSource,
    Mp4OutputFormat,
    Output,
    Quality,
    canEncodeVideo,
  } = await import("mediabunny");
  const { width, height } = scene.size;
  const quality = new Quality("high");
  if (!(await canEncodeVideo("avc", { width, height, quality })))
    throw new Error("This browser cannot write an H.264 clip");
  const { canvas, pen } = paper(width, height);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const source = new CanvasSource(canvas, { codec: "avc", quality });
  output.addVideoTrack(source, { frameRate: clipRate });
  await output.start();
  try {
    const frames = frameCount(scene);
    for (let frame = 0; frame < frames; frame += 1) {
      options.signal?.throwIfAborted();
      const { picture } = await scene.draw(frame / clipRate);
      pen.drawImage(picture, 0, 0);
      picture.close();
      await source.add(frame / clipRate, 1 / clipRate);
      options.onProgress?.((frame + 1) / frames);
    }
    await output.finalize();
  } catch (cause) {
    await output.cancel();
    throw cause;
  }
  if (!target.buffer) throw new Error("The clip came out empty");
  return new Blob([target.buffer], { type: "video/mp4" });
}

/** One line for each picture of the sheet, in words an Agent can act on. */
export function sheetWords(notes: readonly SheetNote[]): string[] {
  return notes.map(({ second, people }) => {
    const seen = people.map(({ name, x, tall, seen: state }) =>
      state === "out of picture"
        ? `${name} out of picture`
        : `${name} ${state} at ${String(Math.round(x * 100))}% across, ${String(Math.round(tall * 100))}% tall`,
    );
    return `${second.toFixed(1)} s: ${seen.join("; ") || "nobody named"}`;
  });
}
