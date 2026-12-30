import {
  CapsuleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type ColorRepresentation,
} from "three";
import * as z from "zod";
import {
  blend,
  breathe,
  hipHeight,
  isJoint,
  runPose,
  runStride,
  shinLength,
  sitPose,
  stand,
  talkPose,
  thighLength,
  walkPose,
  walkStride,
  wavePose,
  footDrop,
  type Pose,
} from "./kit-pose.js";
import {
  clamp,
  degrees,
  eases,
  facingTo,
  lerp,
  radians,
  share,
  shortTurn,
  startedBy,
} from "./kit-timing.js";

const second = z.number().min(0);
const length = z.number().positive();
const spot = z.tuple([z.number(), z.number()]);
const color = z.union([z.string(), z.number()]);

/** Something to look or point at: a person, any object, or [x, y, z]. */
export type Target = Person | Object3D | readonly [number, number, number];
export const targetSchema = z.custom<Target>(
  (value) =>
    value instanceof Person ||
    value instanceof Object3D ||
    z.tuple([z.number(), z.number(), z.number()]).safeParse(value).success,
  "a person, an object, or [x, y, z]",
);

const personSchema = z.strictObject({
  name: z.string().min(1).max(80),
  place: z
    .object({ x: z.number(), z: z.number(), facing: z.number().optional() })
    .default({ x: 0, z: 0 }),
  /** Metres, head to toe. */
  height: z.number().min(0.3).max(6).default(1.68),
  color: color.default("#5b87e6"),
  trousers: color.optional(),
  skin: color.default("#f0c9a8"),
  hair: z.enum(["short", "long", "bun", "none"]).default("short"),
  hairColor: color.default("#2f2a3a"),
  wears: z.enum(["trousers", "skirt", "coat"]).default("trousers"),
});
export type PersonOptions = z.input<typeof personSchema>;

const timing = { at: second, for: length.optional() };
const poseSchema = z
  .record(z.string(), z.number())
  .superRefine((pose, context) => {
    for (const name of Object.keys(pose))
      if (!isJoint(name))
        context.addIssue({
          code: "custom",
          message: `there is no joint "${name}"; use ${Object.keys(stand).join(", ")}`,
        });
  });
const travel = z.union([spot, z.array(spot).min(1).max(40)], {
  error: "[x, z], or a list of [x, z] to pass through",
});
/** What a person can do. Moves fill the body in turn; gestures lie over them. */
const actSchemas = {
  walk: z.strictObject({ ...timing, walk: travel }),
  run: z.strictObject({ ...timing, run: travel }),
  turn: z.strictObject({
    ...timing,
    turn: z.union([z.number(), targetSchema]),
  }),
  sit: z.strictObject({
    ...timing,
    /** The seat's height in metres. */
    sit: z.number().min(0).max(2),
  }),
  stand: z.strictObject({ ...timing, stand: z.literal(true) }),
  wave: z.strictObject({ ...timing, wave: z.literal(true) }),
  talk: z.strictObject({ ...timing, talk: z.literal(true) }),
  look: z.strictObject({ ...timing, look: targetSchema }),
  point: z.strictObject({ ...timing, point: targetSchema }),
  pose: z.strictObject({ ...timing, pose: poseSchema }),
} as const;
type ActName = keyof typeof actSchemas;
const isActName = (name: string): name is ActName =>
  Object.hasOwn(actSchemas, name);
export type Act = z.input<(typeof actSchemas)[keyof typeof actSchemas]>;

type Spot = Readonly<{ x: number; z: number }>;
type Stance = Readonly<{
  x: number;
  z: number;
  facing: number;
  /** The seat's height in metres, or standing. */
  seat: number | null;
}>;
type Move = Readonly<{
  start: number;
  end: number;
  before: Stance;
  after: Stance;
  /** Where they are, and how far they have come, at a share of the way. */
  path: ((along: number) => Spot & { facing: number; far: number }) | null;
  gait: "walk" | "run" | null;
  softStart: boolean;
}>;
type Gesture = Readonly<{
  start: number;
  end: number;
  joints: (since: number, person: Person) => Partial<Pose>;
}>;

const usualSpeed = { walk: 1.35, run: 4.2 } as const;
const blendSeconds = 0.28;
const turnSeconds = 0.4;
const headLimit = 70;

/** A line through `points`, measured, with its direction at every share of it. */
function pathThrough(points: readonly Spot[]) {
  const lengths = [0];
  for (const [index, next] of points.slice(1).entries()) {
    const last = points.at(index) ?? next;
    lengths.push(
      (lengths.at(-1) ?? 0) + Math.hypot(next.x - last.x, next.z - last.z),
    );
  }
  const total = lengths.at(-1) ?? 0;
  const pointAt = (far: number): Spot => {
    const index = Math.max(
      1,
      lengths.findIndex((reached) => reached >= far),
    );
    const from = points[index - 1] ?? { x: 0, z: 0 };
    const to = points[index] ?? from;
    const along = share(far, lengths[index - 1] ?? 0, lengths[index] ?? 0);
    return { x: lerp(from.x, to.x, along), z: lerp(from.z, to.z, along) };
  };
  // Corners are cut by looking a little behind and ahead, so nobody snaps round.
  const corner = Math.min(0.6, total / 4);
  return {
    total,
    at: (along: number) => {
      const far = along * total;
      const behind = pointAt(clamp(far - corner, 0, total));
      const ahead = pointAt(clamp(far + corner, 0, total));
      const middle = pointAt(clamp(far, 0, total));
      const ends = Math.min(1, Math.min(far, total - far) / (corner || 1));
      const cut = ends * 0.5;
      return {
        x: lerp(middle.x, (behind.x + ahead.x) / 2, cut),
        z: lerp(middle.z, (behind.z + ahead.z) / 2, cut),
        facing: facingTo(behind, ahead),
        far,
      };
    },
  };
}

/** Shared shapes, so a crowd costs one set of them. */
const unit = {
  limb: new CapsuleGeometry(0.5, 1, 4, 10),
  ball: new SphereGeometry(0.5, 20, 14),
  tube: new CylinderGeometry(0.5, 0.5, 1, 20),
  skirt: new CylinderGeometry(0.3, 0.5, 1, 20),
  chest: new CylinderGeometry(0.5, 0.38, 1, 20),
};
/** A capsule's length with its two round ends. */
const limbLength = 2;

type Side = "left" | "right";

/** A posable stand-in. Made by `kit.person`, moved by `acts`. */
export class Person {
  /** In the scene already; its origin is the spot between the feet. */
  readonly object = new Group();
  /** Add an object to a hand and the person holds it. */
  readonly hands = { left: new Group(), right: new Group() };
  readonly head = new Group();
  readonly height: number;
  readonly name: string;
  readonly #hips = new Group();
  readonly #spine = new Group();
  readonly #arms: Record<Side, readonly [Group, Group]>;
  readonly #legs: Record<Side, readonly [Group, Group]>;
  /** The skirt or coat below the waist, which follows the thighs. */
  readonly #drape = new Group();
  readonly #start: Stance;
  readonly #seed: number;
  #moves: readonly Move[] = [];
  #gestures: readonly Gesture[] = [];

  constructor(options: PersonOptions, seed: number) {
    const { name, place, height, wears, hair, ...look } =
      personSchema.parse(options);
    this.name = name;
    this.height = height;
    this.#seed = seed;
    this.#start = {
      x: place.x,
      z: place.z,
      facing: place.facing ?? 0,
      seat: null,
    };
    this.object.name = name;
    const paint = (value: ColorRepresentation) =>
      new MeshLambertMaterial({ color: value });
    const cloth = paint(look.color);
    const legs = paint(look.trousers ?? "#3b4058");
    const skin = paint(look.skin);
    const hairPaint = paint(look.hairColor);
    const dark = paint("#23212c");

    const body = new Group();
    body.scale.setScalar(height);
    this.object.add(body);
    body.add(this.#hips);
    this.#hips.add(this.#spine, this.#drape);

    const part = (
      parent: Object3D,
      geometry: BufferGeometry,
      material: MeshLambertMaterial,
      [width, tall, deep]: readonly [number, number, number],
      [x, y, depth]: readonly [number, number, number],
    ) => {
      const mesh = new Mesh(geometry, material);
      mesh.scale.set(width, tall, deep);
      mesh.position.set(x, y, depth);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
    };
    const bone = (
      parent: Object3D,
      material: MeshLambertMaterial,
      width: number,
      long: number,
    ) => {
      part(
        parent,
        unit.limb,
        material,
        [width, (long + width * 0.6) / limbLength, width],
        [0, -long / 2, 0],
      );
    };

    part(this.#hips, unit.ball, legs, [0.19, 0.12, 0.13], [0, 0.01, 0]);
    part(this.#spine, unit.chest, cloth, [0.235, 0.33, 0.135], [0, 0.13, 0]);
    part(this.#spine, unit.ball, cloth, [0.235, 0.07, 0.135], [0, 0.295, 0]);
    part(this.#spine, unit.tube, skin, [0.055, 0.07, 0.055], [0, 0.34, 0]);
    if (wears === "skirt")
      part(this.#drape, unit.skirt, cloth, [0.34, 0.22, 0.28], [0, -0.06, 0]);
    if (wears === "coat")
      part(this.#drape, unit.skirt, cloth, [0.33, 0.36, 0.25], [0, -0.11, 0]);

    this.head.position.y = 0.37;
    this.#spine.add(this.head);
    part(this.head, unit.ball, skin, [0.145, 0.165, 0.15], [0, 0.07, 0]);
    part(this.head, unit.ball, skin, [0.02, 0.025, 0.03], [0, 0.055, 0.077]);
    for (const side of [-1, 1])
      part(
        this.head,
        unit.ball,
        dark,
        [0.022, 0.034, 0.014],
        [side * 0.034, 0.075, 0.069],
      );
    if (hair !== "none") {
      part(
        this.head,
        unit.ball,
        hairPaint,
        [0.165, 0.13, 0.165],
        [0, 0.112, -0.014],
      );
      part(
        this.head,
        unit.ball,
        hairPaint,
        [0.158, 0.15, 0.1],
        [0, 0.075, -0.042],
      );
    }
    if (hair === "long")
      part(
        this.head,
        unit.limb,
        hairPaint,
        [0.15, 0.14, 0.07],
        [0, -0.02, -0.062],
      );
    if (hair === "bun")
      part(
        this.head,
        unit.ball,
        hairPaint,
        [0.08, 0.08, 0.08],
        [0, 0.18, -0.07],
      );

    const arm = (side: Side): readonly [Group, Group] => {
      const sign = side === "left" ? 1 : -1;
      const upper = new Group();
      upper.position.set(sign * 0.128, 0.285, 0);
      this.#spine.add(upper);
      bone(upper, cloth, 0.058, 0.155);
      const lower = new Group();
      lower.position.y = -0.155;
      upper.add(lower);
      bone(lower, cloth, 0.048, 0.14);
      const hand = this.hands[side];
      hand.position.y = -0.155;
      // Things a hand holds are in metres, not body heights.
      hand.scale.setScalar(1 / height);
      lower.add(hand);
      part(lower, unit.ball, skin, [0.05, 0.062, 0.05], [0, -0.165, 0]);
      return [upper, lower];
    };
    this.#arms = { left: arm("left"), right: arm("right") };
    const shins = wears === "skirt" ? skin : legs;
    const leg = (side: Side): readonly [Group, Group] => {
      const upper = new Group();
      upper.position.x = (side === "left" ? 1 : -1) * 0.05;
      this.#hips.add(upper);
      bone(upper, shins, 0.078, thighLength);
      const lower = new Group();
      lower.position.y = -thighLength;
      upper.add(lower);
      bone(lower, shins, 0.06, shinLength);
      part(
        lower,
        unit.ball,
        dark,
        [0.065, 0.05, 0.14],
        [0, -shinLength - footDrop / 6, 0.028],
      );
      return [upper, lower];
    };
    this.#legs = { left: leg("left"), right: leg("right") };
    this.place(0);
    this.pose(0);
  }

  /** What they do and when, in seconds. Between moves they stand. */
  acts(list: readonly Act[]): this {
    const moves: Move[] = [];
    const gestures: Gesture[] = [];
    let stance = this.#start;
    for (const [index, entry] of list.entries()) {
      const kind = Object.keys(entry).find(isActName);
      const where = `${this.name}, act ${String(index + 1)}`;
      if (kind === undefined)
        throw new Error(
          `${where} needs one of ${Object.keys(actSchemas).join(", ")}`,
        );
      const read = actSchemas[kind].safeParse(entry);
      if (!read.success)
        throw new Error(`${where} (${kind}): ${z.prettifyError(read.error)}`);
      const act = read.data;
      const gesture = this.#gesture(act);
      if (gesture) {
        gestures.push(gesture);
        continue;
      }
      const last = moves.at(-1);
      if (last && act.at < last.end - 0.001)
        throw new Error(
          `${where} (${kind}) starts at ${String(act.at)} s, but the move before it ends at ${last.end.toFixed(2)} s`,
        );
      const move = this.#move(act, stance, last);
      moves.push(move);
      stance = move.after;
    }
    this.#moves = moves;
    this.#gestures = gestures;
    return this;
  }

  #move(
    act: z.output<(typeof actSchemas)[ActName]>,
    before: Stance,
    last: Move | undefined,
  ): Move {
    const still = { path: null, gait: null, softStart: true, before };
    // Whatever starts at 0 is already so in the first picture.
    const span = (usual: number, opening = 0) => ({
      start: act.at,
      end: act.at + (act.for ?? (act.at === 0 ? opening : usual)),
    });
    if ("walk" in act || "run" in act) {
      const gait = "walk" in act ? "walk" : "run";
      const given = "walk" in act ? act.walk : act.run;
      const many = z.array(spot).safeParse(given);
      const stops = many.success ? many.data : [spot.parse(given)];
      const path = pathThrough([
        before,
        ...stops.map(([x, depth]) => ({ x, z: depth })),
      ]);
      const end = path.at(1);
      return {
        ...span(
          Math.max(0.3, path.total / usualSpeed[gait]),
          Math.max(0.3, path.total / usualSpeed[gait]),
        ),
        before,
        after: {
          x: end.x,
          z: end.z,
          facing: path.total > 0.01 ? end.facing : before.facing,
          seat: null,
        },
        path: path.total > 0.01 ? path.at : null,
        gait,
        // Someone moving as the shot opens, or still moving, is at speed.
        softStart: act.at > 0 && !(last?.gait && last.end >= act.at - 0.05),
      };
    }
    if ("turn" in act) {
      const wanted = z.number().safeParse(act.turn);
      const target = wanted.success ? null : targetSchema.parse(act.turn);
      const facing = wanted.success
        ? wanted.data
        : facingTo(before, pointOf(target ?? this, act.at));
      const after = {
        ...before,
        facing: before.facing + shortTurn(before.facing, facing),
      };
      return { ...still, ...span(0.6), after };
    }
    return {
      ...still,
      ...span(0.9),
      after: { ...before, seat: "sit" in act ? act.sit : null },
    };
  }

  #gesture(act: z.output<(typeof actSchemas)[ActName]>): Gesture | null {
    const times = {
      start: act.at,
      end: act.for === undefined ? Infinity : act.at + act.for,
    };
    const seed = this.#seed;
    if ("wave" in act)
      return { ...times, end: act.at + (act.for ?? 1.8), joints: wavePose };
    if ("talk" in act)
      return { ...times, joints: (since) => talkPose(since, seed) };
    if ("pose" in act) return { ...times, joints: () => act.pose };
    if ("look" in act)
      return {
        ...times,
        joints: (_since, person) => person.#towards(act.look),
      };
    if ("point" in act)
      return {
        ...times,
        joints: (_since, person) => {
          const { headTurn, headNod } = person.#towards(act.point);
          return {
            headTurn,
            headNod,
            twist: headTurn * 0.4,
            rightArm: 88 - headNod,
            rightArmOut: 4,
            rightElbow: 4,
          };
        },
      };
    return null;
  }

  /** The head turn and nod that face `target` from where they stand now. */
  #towards(target: Target) {
    const eyes = this.object.position.clone();
    eyes.y += this.height * 0.9;
    const goal = pointOf(target);
    const flat = Math.hypot(goal.x - eyes.x, goal.z - eyes.z);
    const turn = shortTurn(
      degrees(this.object.rotation.y),
      facingTo(eyes, goal),
    );
    return {
      headTurn: clamp(turn, -headLimit, headLimit),
      headNod: clamp(degrees(Math.atan2(eyes.y - goal.y, flat)), -45, 45),
    };
  }

  /** Where their acts put them at `t`: the spot, the facing and the move. */
  whereAt(t: number) {
    const move = startedBy(this.#moves, t, (entry) => entry.start);
    if (!move)
      return { ...this.#start, far: 0, moving: 0, move: null, seated: 0 };
    const along = share(t, move.start, move.end);
    if (move.path) {
      const next = this.#moves.at(this.#moves.indexOf(move) + 1);
      const softEnd = !(next?.gait && next.start <= move.end + 0.05);
      const eased = softened(along, move, softEnd);
      const here = move.path(eased);
      const turned = share(t, move.start, move.start + turnSeconds);
      const from = move.softStart ? move.before.facing : here.facing;
      return {
        x: here.x,
        z: here.z,
        far: here.far,
        facing: from + shortTurn(from, here.facing) * eases.soft(turned),
        seat: null,
        seated: 0,
        moving:
          (move.softStart
            ? share(t, move.start, move.start + blendSeconds)
            : 1) *
          (softEnd ? 1 - share(t, move.end - blendSeconds, move.end) : 1),
        move,
      };
    }
    const eased = eases.soft(along);
    return {
      x: move.after.x,
      z: move.after.z,
      far: 0,
      facing: lerp(move.before.facing, move.after.facing, eased),
      seat: move.after.seat ?? move.before.seat,
      seated: lerp(
        move.before.seat === null ? 0 : 1,
        move.after.seat === null ? 0 : 1,
        eased,
      ),
      moving: 0,
      move,
    };
  }

  /** Put them on their spot for `t`. The kit calls this before every picture. */
  place(t: number): void {
    const { x, z: depth, facing } = this.whereAt(t);
    this.object.position.set(x, this.object.position.y, depth);
    this.object.rotation.y = radians(facing);
  }

  /** Set every joint for `t`, once everyone is on their spot. */
  pose(t: number): void {
    const now = this.whereAt(t);
    let pose = breathe(stand, t, this.#seed);
    if (now.move?.gait && now.moving > 0) {
      const running = now.move.gait === "run";
      const stride = (running ? runStride : walkStride) * this.height;
      const phase = now.far / stride + this.#seed;
      pose = blend(
        pose,
        running ? runPose(phase) : walkPose(phase),
        eases.soft(now.moving),
      );
    }
    const seatHip = (now.seat ?? 0) / this.height + 0.045;
    if (now.seated > 0) pose = blend(pose, sitPose(seatHip), now.seated);
    for (const gesture of this.#gestures) {
      const weight =
        (gesture.start === 0
          ? 1
          : share(t, gesture.start, gesture.start + 0.3)) *
        (gesture.end === Infinity
          ? 1
          : 1 - share(t, gesture.end - 0.3, gesture.end));
      if (weight > 0)
        pose = blend(
          pose,
          gesture.joints(t - gesture.start, this),
          eases.soft(weight),
        );
    }
    this.#apply(pose, lerp(hipHeight(pose), seatHip, now.seated));
  }

  #apply(pose: Readonly<Pose>, hip: number): void {
    this.#hips.position.y = hip;
    this.#drape.rotation.x =
      -radians(pose.leftThigh + pose.rightThigh) * 0.5 * 0.8;
    this.#spine.rotation.set(
      radians(pose.lean),
      radians(pose.twist),
      radians(pose.sway),
    );
    this.head.rotation.set(
      radians(pose.headNod - pose.lean * 0.6),
      radians(pose.headTurn - pose.twist),
      radians(pose.headTilt),
      "YXZ",
    );
    for (const side of ["left", "right"] as const) {
      const sign = side === "left" ? 1 : -1;
      const [upperArm, foreArm] = this.#arms[side];
      upperArm.rotation.set(
        -radians(pose[`${side}Arm`]),
        0,
        sign * radians(pose[`${side}ArmOut`]),
      );
      foreArm.rotation.x = -radians(pose[`${side}Elbow`]);
      const [thigh, shin] = this.#legs[side];
      thigh.rotation.x = -radians(pose[`${side}Thigh`]);
      shin.rotation.x = radians(pose[`${side}Knee`]);
    }
  }
}

/** A share of the way that gathers speed and slows only at a real start or stop. */
function softened(along: number, move: Move, softEnd: boolean): number {
  const seconds = move.end - move.start;
  const edge = Math.min(0.4, 0.45 / seconds);
  const rise = move.softStart ? edge : 0;
  const fall = softEnd ? edge : 0;
  const speed = 1 / (1 - rise / 2 - fall / 2);
  if (along < rise) return (speed * along * along) / (2 * rise);
  if (along > 1 - fall) {
    const left = 1 - along;
    return 1 - (speed * left * left) / (2 * fall);
  }
  return speed * (along - rise / 2);
}

/** A target's point in the world: a person's face, an object's middle. */
export function pointOf(target: Target, t?: number): Vector3 {
  if (target instanceof Person) {
    const spotNow =
      t === undefined ? target.object.position : target.whereAt(t);
    return new Vector3(
      spotNow.x,
      target.object.position.y + target.height * 0.88,
      spotNow.z,
    );
  }
  if (target instanceof Object3D) return target.getWorldPosition(new Vector3());
  const [x, y, depth] = target;
  return new Vector3(x, y, depth);
}
