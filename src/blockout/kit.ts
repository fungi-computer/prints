import type { ColorRepresentation, Object3D, Scene } from "three";
import { Vector3 } from "three";
import * as z from "zod";
import type { PerspectiveCamera } from "three";
import type { Sighting } from "./contract.js";
import { aimCamera, readShots, setLens, type Shot } from "./kit-camera.js";
import { Person, type PersonOptions } from "./kit-person.js";
import {
  glow,
  lightNames,
  lightScene,
  buildGround,
  buildProp,
  type GroundOptions,
  type LightName,
  type LightOptions,
  type PropKind,
  type PropOptions,
} from "./kit-set.js";
import {
  clamp,
  eases,
  facingTo,
  lerp,
  radians,
  randomFrom,
  share,
  startedBy,
  wander,
} from "./kit-timing.js";
import { sightingOf } from "./sighting.js";

const triple = z.tuple([z.number(), z.number(), z.number()]);
const moveSchema = z.strictObject({
  at: z.number().min(0),
  for: z.number().positive(),
  to: triple,
  /** The facing it ends with, in degrees. */
  facing: z.number().optional(),
  ease: z.enum(["linear", "soft", "in", "out"]).default("soft"),
});
type MoveStep = z.input<typeof moveSchema>;

const crowdSchema = z.strictObject({
  count: z.number().int().min(1).max(40),
  /** The lane they walk along, both ways, from one end to the other. */
  from: z.tuple([z.number(), z.number()]),
  to: z.tuple([z.number(), z.number()]),
  /** The width of the lane in metres. */
  width: z.number().min(0).default(3),
  /** The middle strip kept free for the main people. */
  clear: z.number().min(0).default(0),
  /** The share of them who stand and talk, 0 to 1. */
  standing: z.number().min(0).max(1).default(0.3),
  speed: z.number().positive().default(1.1),
  seed: z.number().default(1),
  colors: z
    .array(z.string())
    .min(1)
    .default(["#8d93a8", "#a39aa8", "#7f8ba0", "#9c9385"]),
});
type CrowdOptions = z.input<typeof crowdSchema>;

/** The good parts an Agent builds a scene from. One kit serves one build. */
export function createKit(scene: Scene, seconds: number) {
  const people: Person[] = [];
  const extras: Person[] = [];
  const movers: ((t: number) => void)[] = [];
  let shots: ReturnType<typeof readShots> | null = null;

  const person = (options: PersonOptions): Person => {
    if (people.some((other) => other.name === options.name))
      throw new Error(`there are two people named ${options.name}`);
    const made = new Person(options, people.length * 0.37);
    people.push(made);
    scene.add(made.object);
    return made;
  };

  const crowd = (options: CrowdOptions): readonly Person[] => {
    const plan = crowdSchema.parse(options);
    const random = randomFrom(plan.seed);
    const [fromX, fromZ] = plan.from;
    const [toX, toZ] = plan.to;
    const long = Math.hypot(toX - fromX, toZ - fromZ);
    if (long === 0) throw new Error("kit.crowd: from and to are the same spot");
    const along = { x: (toX - fromX) / long, z: (toZ - fromZ) / long };
    const spot = (far: number, side: number): [number, number] => [
      fromX + along.x * far - along.z * side,
      fromZ + along.z * far + along.x * side,
    ];
    const made = Array.from({ length: plan.count }, (_unused, index) => {
      const far = ((index + random()) / plan.count) * long;
      const sign = random() < 0.5 ? -1 : 1;
      const side =
        sign * (plan.clear / 2 + (random() * (plan.width - plan.clear)) / 2);
      const onward = random() < 0.5 ? -1 : 1;
      const [x, depth] = spot(far, side);
      const body = new Person(
        {
          name: `crowd ${String(extras.length + index + 1)}`,
          place: { x, z: depth, facing: random() * 360 },
          height: 1.55 + random() * 0.3,
          color: plan.colors[Math.floor(random() * plan.colors.length)],
          trousers: "#5a5f73",
          skin: "#cdb6a6",
          hair: random() < 0.4 ? "long" : "short",
          hairColor: "#55505e",
        },
        random() * 9,
      );
      if (random() < plan.standing) body.acts([{ at: 0, talk: true }]);
      else {
        const speed = plan.speed * (0.8 + random() * 0.4);
        body.acts([
          {
            at: 0,
            for: seconds + 1,
            walk: spot(far + onward * speed * (seconds + 1), side),
          },
        ]);
      }
      scene.add(body.object);
      return body;
    });
    extras.push(...made);
    return made;
  };

  /** Slide any object along its own list of steps, from where it stands now. */
  const move = <T extends Object3D>(
    object: T,
    steps: readonly MoveStep[],
  ): T => {
    let from = object.position.clone();
    let turned = object.rotation.y;
    const legs = z
      .array(moveSchema)
      .parse(steps)
      .map((step) => {
        const to = new Vector3(...step.to);
        const facing =
          step.facing === undefined ? turned : radians(step.facing);
        const leg = { ...step, from, to, turned, facing };
        from = to;
        turned = facing;
        return leg;
      });
    movers.push((t) => {
      const leg = startedBy(legs, t, (entry) => entry.at) ?? legs.at(0);
      if (!leg) return;
      const far = eases[leg.ease](share(t, leg.at, leg.at + leg.for));
      object.position.lerpVectors(leg.from, leg.to, far);
      object.rotation.y = lerp(leg.turned, leg.facing, far);
    });
    return object;
  };

  const prop =
    (kind: PropKind) =>
    (options: PropOptions = {}) => {
      const made = buildProp(kind, options);
      scene.add(made);
      return made;
    };
  const props = {
    box: prop("box"),
    wall: prop("wall"),
    building: prop("building"),
    bench: prop("bench"),
    table: prop("table"),
    railing: prop("railing"),
    stall: prop("stall"),
    car: prop("car"),
    tree: prop("tree"),
    lamp: prop("lamp"),
    lantern: prop("lantern"),
    ball: prop("ball"),
    pillar: prop("pillar"),
  } satisfies Record<PropKind, ReturnType<typeof prop>>;

  const tools = {
    ...props,
    person,
    crowd,
    move,
    ground: (options: GroundOptions = {}) => {
      const made = buildGround(options);
      scene.add(made);
      return made;
    },
    light: (name: LightName, options: LightOptions = {}) => {
      if (!lightNames.includes(name))
        throw new Error(
          `kit.light knows ${lightNames.join(", ")}, not "${name}"`,
        );
      return lightScene(scene, name, options);
    },
    glow: (parent: Object3D, y = 2, color: ColorRepresentation = "#ffb469") =>
      glow(parent, y, color),
    /** The camera plan: shots in order, each a cut from the last. */
    shoot: (list: readonly Shot[]) => {
      shots = readShots(list);
    },
    lens: setLens,
    eases,
    clamp,
    lerp,
    share,
    wander,
    radians,
    facingTo,
    randomFrom,
  };

  return {
    tools,
    /** Everything the kit animates, before the scene's own step. */
    before: (t: number) => {
      for (const mover of movers) mover(t);
      const all = [...people, ...extras];
      for (const one of all) one.place(t);
      for (const one of all) one.pose(t);
    },
    /** The camera plan, once everything has its place. */
    after: (t: number, camera: PerspectiveCamera) => {
      if (shots) aimCamera(camera, shots, t, seconds);
    },
    sightings: (camera: PerspectiveCamera): Sighting[] =>
      people.map((one) => sightingOf(one, scene, camera)),
  };
}
export type Kit = ReturnType<typeof createKit>["tools"];
