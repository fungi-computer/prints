import { clamp, degrees, lerp, radians } from "./kit-timing.js";

/**
 * A body's pose as plain numbers: joint angles in degrees. Forward is positive
 * for arms and thighs; bends are how far an elbow or knee is folded.
 */
const restPose = {
  /** Leaning the whole upper body forward. */
  lean: 0,
  /** Turning the chest against the hips. */
  twist: 0,
  sway: 0,
  headTurn: 0,
  headNod: 0,
  headTilt: 0,
  leftArm: 0,
  rightArm: 0,
  /** Lifting an arm out to the side. */
  leftArmOut: 6,
  rightArmOut: 6,
  leftElbow: 10,
  rightElbow: 10,
  leftThigh: 0,
  rightThigh: 0,
  leftKnee: 0,
  rightKnee: 0,
  /** Off the ground, in body heights. */
  lift: 0,
};
export type Pose = typeof restPose;
export type Joint = keyof Pose;
export const stand: Readonly<Pose> = restPose;
export const isJoint = (name: string): name is Joint =>
  Object.hasOwn(restPose, name);
const joints = Object.keys(restPose).filter(isJoint);

/** `base` moved towards the joints `over` names, by `weight`. */
export function blend(
  base: Readonly<Pose>,
  over: Readonly<Partial<Pose>>,
  weight: number,
): Pose {
  const next = { ...base };
  for (const joint of joints) {
    const wanted = over[joint];
    if (wanted !== undefined) next[joint] = lerp(base[joint], wanted, weight);
  }
  return next;
}

/** Leg lengths in body heights, shared by the body and its steps. */
export const thighLength = 0.245;
export const shinLength = 0.235;
export const footDrop = 0.03;

/** How low a leg reaches under the hip, in body heights. */
const reach = (thigh: number, knee: number) =>
  Math.cos(radians(thigh)) * thighLength +
  Math.cos(radians(thigh - knee)) * shinLength +
  footDrop;
/** The hip height that puts the lower foot on the ground. */
export const hipHeight = (pose: Readonly<Pose>) =>
  Math.max(
    reach(pose.leftThigh, pose.leftKnee),
    reach(pose.rightThigh, pose.rightKnee),
  ) + pose.lift;

/** One full step cycle, both feet, in body heights. */
export const walkStride = 0.84;
export const runStride = 1.55;

const turn = Math.PI * 2;
/** Mid-swing the foot folds up and passes under the body. */
const swing = (phase: number) => Math.max(0, Math.cos(phase));

/** A walk at `phase` turns of its cycle. */
export function walkPose(phase: number): Pose {
  const angle = phase * turn;
  const wave = Math.sin(angle);
  return {
    ...restPose,
    lean: 3,
    twist: wave * 6,
    sway: Math.cos(angle) * 1.5,
    leftThigh: 2 + wave * 25,
    rightThigh: 2 - wave * 25,
    leftKnee: 5 + swing(angle) * 48,
    rightKnee: 5 + swing(angle + Math.PI) * 48,
    leftArm: -wave * 24,
    rightArm: wave * 24,
    leftElbow: 16 + Math.max(0, -wave) * 14,
    rightElbow: 16 + Math.max(0, wave) * 14,
  };
}

/** A run: longer steps, folded arms, and both feet off the ground twice. */
export function runPose(phase: number): Pose {
  const angle = phase * turn;
  const wave = Math.sin(angle);
  return {
    ...restPose,
    lean: 13,
    twist: wave * 11,
    leftThigh: 12 + wave * 46,
    rightThigh: 12 - wave * 46,
    leftKnee: 18 + swing(angle) * 88,
    rightKnee: 18 + swing(angle + Math.PI) * 88,
    leftArm: 4 - wave * 48,
    rightArm: 4 + wave * 48,
    leftArmOut: 10,
    rightArmOut: 10,
    leftElbow: 88,
    rightElbow: 88,
    headNod: -9,
    lift: Math.abs(wave) * 0.035,
  };
}

/** Standing still, breathing, so a held pose is not a statue. */
export const breathe = (
  pose: Readonly<Pose>,
  t: number,
  seed: number,
): Pose => ({
  ...pose,
  lean: pose.lean + Math.sin(t * 1.6 + seed) * 0.7,
  sway: pose.sway + Math.sin(t * 0.8 + seed * 2) * 0.6,
  leftArm: pose.leftArm + Math.sin(t * 1.6 + seed) * 1.2,
  rightArm: pose.rightArm + Math.sin(t * 1.5 + seed) * 1.2,
});

/** Sitting with the hips `hip` body heights up: shins upright, feet down. */
export function sitPose(hip: number): Partial<Pose> {
  const drop = clamp((hip - shinLength - footDrop) / thighLength, -0.85, 1);
  const thigh = degrees(Math.acos(drop));
  return {
    lean: 3,
    leftThigh: thigh,
    rightThigh: thigh,
    leftKnee: thigh - 3,
    rightKnee: thigh + 3,
    // Hands rest on the thighs.
    leftArm: 21,
    rightArm: 21,
    leftElbow: 42,
    rightElbow: 42,
    leftArmOut: -3,
    rightArmOut: -3,
  };
}

export const wavePose = (since: number): Partial<Pose> => ({
  rightArm: 14,
  rightArmOut: 148 + Math.sin(since * 11) * 9,
  rightElbow: 28 + Math.sin(since * 11) * 26,
  headTilt: 5,
});

/** Hands and head that go with speech; there is no mouth to read. */
export const talkPose = (since: number, seed: number): Partial<Pose> => ({
  headNod: Math.sin(since * 5.1 + seed) * 5 + Math.sin(since * 2.3) * 3,
  headTilt: Math.sin(since * 1.7 + seed) * 5,
  rightArm: 30 + Math.sin(since * 2.9 + seed) * 16,
  rightElbow: 76 + Math.sin(since * 4.3 + seed) * 20,
  rightArmOut: 12 + Math.sin(since * 2.1) * 8,
  leftArm: 14 + Math.sin(since * 1.9 + seed) * 10,
  leftElbow: 46 + Math.sin(since * 2.6) * 16,
});
