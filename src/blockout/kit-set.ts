import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  PointLight,
  SphereGeometry,
  type BufferGeometry,
  type ColorRepresentation,
  type Object3D,
  type Scene,
} from "three";
import * as z from "zod";
import { radians } from "./kit-timing.js";

const color = z.union([z.string(), z.number()]);
/** Where a prop stands: its middle on the floor, and its facing in degrees. */
const placed = {
  x: z.number().default(0),
  z: z.number().default(0),
  /** The height of its underside. */
  y: z.number().default(0),
  facing: z.number().default(0),
};
const metres = z.number().positive().max(400);
const sized = (width: number, height: number, depth: number, paint: string) =>
  z.strictObject({
    ...placed,
    width: metres.default(width),
    height: metres.default(height),
    depth: metres.default(depth),
    color: color.default(paint),
  });

const propSchemas = {
  box: sized(1, 1, 1, "#a9adbd"),
  wall: sized(4, 2.6, 0.2, "#b9bcc9"),
  building: sized(6, 9, 6, "#8f94a8"),
  bench: sized(1.6, 0.45, 0.45, "#94806c"),
  table: sized(1.2, 0.74, 0.7, "#94806c"),
  railing: sized(4, 1.05, 0.06, "#8b90a3"),
  stall: sized(2.4, 2.4, 1.4, "#c4574f"),
  car: sized(1.8, 1.45, 4.2, "#c4574f"),
  tree: sized(2.6, 4.2, 2.6, "#6f9a6c"),
  lamp: sized(0.3, 3.4, 0.3, "#ffd9a0"),
  lantern: sized(0.34, 0.42, 0.34, "#ff9a4d"),
  ball: sized(0.4, 0.4, 0.4, "#d9a441"),
  pillar: sized(0.5, 3, 0.5, "#b9bcc9"),
} as const;
export type PropKind = keyof typeof propSchemas;
export type PropOptions = z.input<(typeof propSchemas)["box"]>;
type Prop = z.output<(typeof propSchemas)["box"]>;

const cube = new BoxGeometry(1, 1, 1);
const drum = new CylinderGeometry(0.5, 0.5, 1, 20);
const globe = new SphereGeometry(0.5, 20, 14);
const crown = new IcosahedronGeometry(0.5, 1);

type Triple = readonly [number, number, number];

/** Adds painted parts to one group; sizes and places are in metres. */
function builder(group: Group, paint: ColorRepresentation) {
  const main = new MeshLambertMaterial({ color: paint });
  const shade = new MeshLambertMaterial({
    color: new Color(paint).multiplyScalar(0.62),
  });
  const add = (
    geometry: BufferGeometry,
    material: MeshLambertMaterial | MeshBasicMaterial,
    [width, height, depth]: Triple,
    [x, y, z]: Triple,
  ) => {
    const mesh = new Mesh(geometry, material);
    mesh.scale.set(width, height, depth);
    mesh.position.set(x, y, z);
    mesh.castShadow = material instanceof MeshLambertMaterial;
    mesh.receiveShadow = mesh.castShadow;
    group.add(mesh);
    return mesh;
  };
  return { main, shade, add };
}

const parts = {
  box: solid(cube),
  wall: solid(cube),
  pillar: solid(drum),
  ball: solid(globe),
  building: (group, { width, height, depth, color: paint }) => {
    const { main, shade, add } = builder(group, paint);
    add(cube, main, [width, height, depth], [0, height / 2, 0]);
    // Window bands give a plain block a size to read.
    const storeys = Math.min(24, Math.floor(height / 3));
    for (let storey = 0; storey < storeys; storey += 1) {
      const middle: Triple = [0, storey * 3 + 1.9, 0];
      add(cube, shade, [width * 0.86, 1.1, depth + 0.06], middle);
      add(cube, shade, [width + 0.06, 1.1, depth * 0.86], middle);
    }
  },
  bench: (group, { width, height, depth, color: paint }) => {
    const { main, shade, add } = builder(group, paint);
    add(cube, main, [width, 0.07, depth], [0, height - 0.035, 0]);
    add(cube, main, [width, 0.3, 0.05], [0, height + 0.3, -depth / 2]);
    for (const side of [-1, 1])
      add(
        cube,
        shade,
        [0.07, height, depth * 0.9],
        [side * width * 0.42, height / 2, 0],
      );
  },
  table: (group, { width, height, depth, color: paint }) => {
    const { main, shade, add } = builder(group, paint);
    add(cube, main, [width, 0.05, depth], [0, height - 0.025, 0]);
    for (const x of [-1, 1])
      for (const deep of [-1, 1])
        add(
          cube,
          shade,
          [0.05, height, 0.05],
          [x * width * 0.45, height / 2, deep * depth * 0.42],
        );
  },
  railing: (group, { width, height, depth, color: paint }) => {
    const { main, add } = builder(group, paint);
    for (const y of [height, height * 0.55])
      add(cube, main, [width, 0.06, depth], [0, y, 0]);
    const posts = Math.max(1, Math.round(width / 1.5));
    for (let post = 0; post <= posts; post += 1)
      add(
        cube,
        main,
        [0.06, height, depth],
        [(post / posts - 0.5) * width, height / 2, 0],
      );
  },
  stall: (group, { width, height, depth, color: paint }) => {
    const { main, shade, add } = builder(group, paint);
    const wood = new MeshLambertMaterial({ color: "#8d7a68" });
    add(cube, wood, [width, 0.9, depth * 0.6], [0, 0.45, depth * 0.1]);
    const canopy = add(
      cube,
      main,
      [width * 1.08, 0.08, depth * 1.25],
      [0, height, depth * 0.1],
    );
    canopy.rotation.x = radians(12);
    for (const side of [-1, 1])
      add(
        cube,
        wood,
        [0.06, height, 0.06],
        [side * width * 0.48, height / 2, -depth * 0.4],
      );
    for (let item = 0; item < 5; item += 1)
      add(
        globe,
        item % 2 === 0 ? main : shade,
        [0.24, 0.2, 0.24],
        [(item / 4 - 0.5) * width * 0.75, 0.98, depth * 0.12],
      );
  },
  car: (group, { width, height, depth, color: paint }) => {
    const { main, add } = builder(group, paint);
    const glass = new MeshLambertMaterial({ color: "#3b4256" });
    const rubber = new MeshLambertMaterial({ color: "#26262e" });
    add(cube, main, [width, height * 0.42, depth], [0, height * 0.42, 0]);
    add(
      cube,
      glass,
      [width * 0.88, height * 0.36, depth * 0.5],
      [0, height * 0.8, -depth * 0.05],
    );
    for (const x of [-1, 1])
      for (const along of [-1, 1]) {
        const wheel = add(
          drum,
          rubber,
          [0.64, 0.22, 0.64],
          [x * width * 0.46, 0.32, along * depth * 0.31],
        );
        wheel.rotation.z = Math.PI / 2;
      }
  },
  tree: (group, { width, height, depth, color: paint }) => {
    const { main, add } = builder(group, paint);
    const bark = new MeshLambertMaterial({ color: "#7a6252" });
    add(drum, bark, [0.24, height * 0.5, 0.24], [0, height * 0.25, 0]);
    add(crown, main, [width, height * 0.62, depth], [0, height * 0.68, 0]);
  },
  lamp: (group, { height, width, color: paint }) => {
    const { add } = builder(group, paint);
    const metal = new MeshLambertMaterial({ color: "#4a4f63" });
    add(drum, metal, [0.09, height, 0.09], [0, height / 2, 0]);
    add(
      globe,
      new MeshBasicMaterial({ color: paint }),
      [width, width, width],
      [0, height, 0],
    );
  },
  lantern: (group, { width, height, depth, color: paint }) => {
    const { add } = builder(group, paint);
    add(
      globe,
      new MeshBasicMaterial({ color: paint }),
      [width, height, depth],
      [0, height / 2, 0],
    );
  },
} satisfies Record<PropKind, (group: Group, prop: Prop) => void>;

function solid(geometry: BufferGeometry) {
  return (group: Group, { width, height, depth, color: paint }: Prop) => {
    const { main, add } = builder(group, paint);
    add(geometry, main, [width, height, depth], [0, height / 2, 0]);
  };
}

/** One simple prop, standing on the floor unless `y` lifts it. */
export function buildProp(kind: PropKind, options: PropOptions): Group {
  const read = propSchemas[kind].safeParse(options);
  if (!read.success)
    throw new Error(`kit.${kind}: ${z.prettifyError(read.error)}`);
  const prop = read.data;
  const group = new Group();
  group.name = kind;
  parts[kind](group, prop);
  group.position.set(prop.x, prop.y, prop.z);
  group.rotation.y = radians(prop.facing);
  return group;
}

const groundSchema = z.strictObject({
  size: metres.default(80),
  color: color.default("#c9ccd6"),
  /** Lines every metre or so help a video model see the camera move. */
  lines: z.number().min(0).max(20).default(2),
  lineColor: color.optional(),
});
export type GroundOptions = z.input<typeof groundSchema>;

export function buildGround(options: GroundOptions): Group {
  const { size, color: paint, lines, lineColor } = groundSchema.parse(options);
  const group = new Group();
  group.name = "ground";
  const floor = new Mesh(
    new PlaneGeometry(size, size),
    new MeshLambertMaterial({ color: paint }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
  if (lines > 0) {
    const line = lineColor ?? new Color(paint).multiplyScalar(0.86);
    const grid = new GridHelper(size, Math.round(size / lines), line, line);
    grid.position.y = 0.006;
    // Far lines crowd into noise; let them sink into the floor instead.
    for (const paint of [grid.material].flat())
      Object.assign(paint, { transparent: true, opacity: 0.55 });
    group.add(grid);
  }
  return group;
}

/** The sky, the light from it, the sun or moon, and the haze, by time of day. */
const lights = {
  day: {
    sky: "#dfe5ee",
    above: "#ffffff",
    below: "#9a9fb0",
    sun: "#fff4e0",
    fill: 1.9,
    strength: 2.4,
    from: [8, 14, 9],
  },
  sunset: {
    sky: "#f0b48f",
    above: "#ffd6bd",
    below: "#6d6286",
    sun: "#ff9d5c",
    fill: 1.6,
    strength: 2.8,
    from: [-14, 6, 5],
  },
  night: {
    sky: "#232a47",
    above: "#8d9bd6",
    below: "#3a3654",
    sun: "#a9b8ff",
    fill: 2.3,
    strength: 1.9,
    from: [-7, 14, 8],
  },
  indoor: {
    sky: "#d8cfc4",
    above: "#fff6ea",
    below: "#a3978c",
    sun: "#ffe9cc",
    fill: 2.1,
    strength: 1.4,
    from: [4, 9, 7],
  },
} as const;
export type LightName = keyof typeof lights;
export const lightNames = Object.keys(lights).filter(
  (name): name is LightName => Object.hasOwn(lights, name),
);

const lightSchema = z.strictObject({
  /** Metres to where the haze hides everything; 0 for none. */
  haze: z.number().min(0).max(1000).default(70),
  /** The middle and reach of the shadows. */
  x: z.number().default(0),
  z: z.number().default(0),
  reach: z.number().min(2).max(100).default(20),
});
export type LightOptions = z.input<typeof lightSchema>;

/** Light the whole scene; returns the lights so a scene can change them. */
export function lightScene(
  scene: Scene,
  name: LightName,
  options: LightOptions,
) {
  const mood = lights[name];
  const { haze, x, z: depth, reach } = lightSchema.parse(options);
  scene.background = new Color(mood.sky);
  scene.fog = haze > 0 ? new Fog(mood.sky, haze * 0.35, haze) : null;
  const sky = new HemisphereLight(mood.above, mood.below, mood.fill);
  const sun = new DirectionalLight(mood.sun, mood.strength);
  const [right, up, toward] = mood.from;
  sun.position.set(x + right * 2, up * 2, depth + toward * 2);
  sun.target.position.set(x, 0, depth);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, {
    left: -reach,
    right: reach,
    top: reach,
    bottom: -reach,
    far: 90,
  });
  scene.add(sky, sun, sun.target);
  return { sky, sun };
}

/** A small warm light without shadows, for lamps and stalls. */
export function glow(parent: Object3D, y: number, paint: ColorRepresentation) {
  const light = new PointLight(paint, 14, 9, 1.6);
  light.position.y = y;
  parent.add(light);
  return light;
}
