import {
  Mesh,
  Object3D,
  Raycaster,
  Vector3,
  type PerspectiveCamera,
  type Scene,
} from "three";
import type { Sighting } from "./contract.js";
import type { Person } from "./kit-person.js";

const inside = (point: Vector3) =>
  Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && point.z < 1;

/** What the camera sees of one person, so an Agent can read its framing. */
export function sightingOf(
  person: Person,
  scene: Scene,
  camera: PerspectiveCamera,
): Sighting {
  const face = person.head.getWorldPosition(new Vector3());
  const feet = person.object.position.clone();
  const top = face.clone();
  top.y += person.height * 0.15;
  const chest = face.clone().lerp(feet, 0.3);
  const ahead = camera
    .getWorldDirection(new Vector3())
    .dot(face.clone().sub(camera.position));
  const onPicture = (point: Vector3) => point.clone().project(camera);
  const [high, low, middle] = [
    onPicture(top),
    onPicture(feet),
    onPicture(face),
  ];
  const faceIn = ahead > 0 && inside(middle);
  const anyIn = ahead > 0 && [high, low, onPicture(chest)].some(inside);
  const hidden =
    (faceIn || anyIn) &&
    [face, chest].every((point) => isBlocked(person, point, scene, camera));
  return {
    name: person.name,
    x: ahead > 0 ? (middle.x + 1) / 2 : -1,
    tall: ahead > 0 ? Math.abs(high.y - low.y) / 2 : 0,
    seen: hidden
      ? "hidden"
      : faceIn
        ? "in picture"
        : anyIn
          ? "cut off"
          : "out of picture",
  };
}

/** Whether something else stands between the camera and `point`. */
function isBlocked(
  person: Person,
  point: Vector3,
  scene: Scene,
  camera: PerspectiveCamera,
): boolean {
  const way = point.clone().sub(camera.position);
  const far = way.length();
  const ray = new Raycaster(camera.position, way.normalize(), 0.05, far);
  ray.camera = camera;
  const first = ray
    .intersectObjects(scene.children, true)
    .find((hit) => hit.object instanceof Mesh);
  if (!first) return false;
  let owner: Object3D | null = first.object;
  while (owner && owner !== person.object) owner = owner.parent;
  return owner === null;
}
