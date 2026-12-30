import type { PerspectiveCamera } from "three";
import { Vector3 } from "three";
import * as z from "zod";
import { Person, pointOf, targetSchema, type Target } from "./kit-person.js";
import {
  eases,
  lerp,
  radians,
  share,
  shortTurn,
  startedBy,
  wander,
} from "./kit-timing.js";

const triple = z.tuple([z.number(), z.number(), z.number()]);
/** [x, y, z], or a handle in the air. */
const point = z
  .union([
    triple,
    z
      .object({ x: z.number(), y: z.number(), z: z.number() })
      .transform((at): z.output<typeof triple> => [at.x, at.y, at.z]),
  ])
  .describe("[x, y, z] or a handle { x, y, z }");
const lens = z.number().min(10).max(200);
const aim = z.union([targetSchema, point], {
  error: "a person, an object, or [x, y, z]",
});
const shared = {
  at: z.number().min(0),
  /** Millimetres on a full-size camera: 24 wide, 35 usual, 85 close. */
  lens: lens.default(35),
  lensTo: lens.optional(),
  ease: z.enum(["linear", "soft", "in", "out"]).default("soft"),
  /** Hand-held movement, 0 for none to 1. */
  shake: z.number().min(0).max(1).default(0),
  look: aim.optional(),
  lookTo: aim.optional(),
};
/** The kinds of shot, told apart by the one word each of them needs. */
const shotSchemas = {
  from: z.strictObject({
    ...shared,
    look: aim,
    from: point,
    to: point.optional(),
  }),
  orbit: z.strictObject({
    ...shared,
    orbit: z.strictObject({
      around: aim,
      radius: z.number().positive(),
      radiusTo: z.number().positive().optional(),
      height: z.number(),
      heightTo: z.number().optional(),
      /** Degrees round the target: 0 is the +z side, 90 the +x side. */
      start: z.number(),
      end: z.number(),
    }),
  }),
  follow: z.strictObject({
    ...shared,
    follow: z.instanceof(Person, { error: "a person made by kit.person" }),
    /** From the person: right of the picture is up to `turnsWith`. */
    offset: triple,
    offsetTo: triple.optional(),
    /** True keeps the offset behind or before them as they turn. */
    turnsWith: z.boolean().default(true),
  }),
} as const;
type ShotKind = keyof typeof shotSchemas;
const isShotKind = (name: string): name is ShotKind =>
  Object.hasOwn(shotSchemas, name);
export type Shot = z.input<(typeof shotSchemas)[keyof typeof shotSchemas]>;
/** A shot as read: every default filled in. */
export type ReadShot = z.output<(typeof shotSchemas)[keyof typeof shotSchemas]>;

/** Read a camera plan: shots in order, each a cut from the one before. */
export function readShots(list: readonly Shot[]): readonly ReadShot[] {
  if (list.length === 0) throw new Error("kit.shoot needs at least one shot");
  let last = -1;
  return list.map((entry, index) => {
    const where = `shot ${String(index + 1)}`;
    const kind = Object.keys(entry).find(isShotKind);
    if (kind === undefined)
      throw new Error(
        `${where} needs one of ${Object.keys(shotSchemas).join(", ")}`,
      );
    const read = shotSchemas[kind].safeParse(entry);
    if (!read.success)
      throw new Error(`${where} (${kind}): ${z.prettifyError(read.error)}`);
    if (index === 0 && read.data.at !== 0)
      throw new Error("the first shot starts at 0");
    if (read.data.at <= last)
      throw new Error(`${where} must start after the shot before it`);
    last = read.data.at;
    return read.data;
  });
}

/** A walker's heading, averaged over a moment so the camera does not twitch. */
function steadyFacing(person: Person, t: number): number {
  const now = person.whereAt(t).facing;
  const steps = 8;
  let turn = 0;
  for (let step = -steps; step <= steps; step += 1)
    turn += shortTurn(now, person.whereAt(Math.max(0, t + step / 10)).facing);
  return now + turn / (steps * 2 + 1);
}

const between = (from: Vector3, to: Vector3 | null, along: number) =>
  to ? from.clone().lerp(to, along) : from;

const aimPoint = (target: Target): Vector3 => {
  const found = pointOf(target);
  // Aim at the chest, so the head sits in the upper third.
  if (target instanceof Person) found.y -= target.height * 0.14;
  return found;
};

/** Put the camera where the plan has it at `t`. */
export function aimCamera(
  camera: PerspectiveCamera,
  shots: readonly ReadShot[],
  t: number,
  seconds: number,
): void {
  const shot = startedBy(shots, t, (entry) => entry.at) ?? shots.at(0);
  if (!shot) return;
  const next = shots.at(shots.indexOf(shot) + 1);
  // Past the last shot, at() would find nothing: that one runs to the end.
  const end = next?.at ?? seconds;
  const along = eases[shot.ease](share(t, shot.at, end));
  let look: Vector3;
  if ("orbit" in shot) {
    const { around, radius, height, start, end, ...ends } = shot.orbit;
    const middle = pointOf(around);
    const angle = radians(lerp(start, end, along));
    const far = lerp(radius, ends.radiusTo ?? radius, along);
    camera.position.set(
      middle.x + Math.sin(angle) * far,
      lerp(height, ends.heightTo ?? height, along),
      middle.z + Math.cos(angle) * far,
    );
    look = aimPoint(shot.look ?? around);
  } else if ("follow" in shot) {
    const { follow } = shot;
    const offset = between(
      new Vector3(...shot.offset),
      shot.offsetTo ? new Vector3(...shot.offsetTo) : null,
      along,
    ).clone();
    if (shot.turnsWith)
      offset.applyAxisAngle(
        new Vector3(0, 1, 0),
        radians(steadyFacing(follow, t)),
      );
    camera.position.set(
      follow.object.position.x + offset.x,
      offset.y,
      follow.object.position.z + offset.z,
    );
    look = aimPoint(shot.look ?? follow);
  } else {
    camera.position.copy(
      between(
        new Vector3(...shot.from),
        shot.to ? new Vector3(...shot.to) : null,
        along,
      ),
    );
    look = aimPoint(shot.look);
  }
  look = between(look, shot.lookTo ? aimPoint(shot.lookTo) : null, along);
  if (shot.shake > 0) {
    look = look.clone();
    const reach = shot.shake * 0.12;
    look.x += wander(t * 1.3, 1) * reach;
    look.y += wander(t * 1.5, 2) * reach;
    camera.position.y += wander(t * 1.2, 3) * reach * 0.6;
  }
  camera.up.set(0, 1, 0);
  camera.lookAt(look);
  setLens(camera, lerp(shot.lens, shot.lensTo ?? shot.lens, along));
}

/** A lens in millimetres: 36 mm of film spans the picture's longer edge. */
export function setLens(camera: PerspectiveCamera, millimetres: number): void {
  const longer = 2 * Math.atan(18 / millimetres);
  const upright =
    camera.aspect >= 1
      ? 2 * Math.atan(Math.tan(longer / 2) / camera.aspect)
      : longer;
  camera.fov = (upright * 180) / Math.PI;
  camera.updateProjectionMatrix();
}
