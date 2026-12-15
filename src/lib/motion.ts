/**
 * Motion and UX timing rules, as pure logic so they can be tested
 * without a phone. The App owns the actual animation; this module
 * decides how long it runs, how much it overshoots, and when it
 * should not run at all.
 *
 * The rules come from the 20 principles Bren asked for: squash and
 * stretch, anticipation, staging, pose to pose, follow through,
 * slow in and slow out, arcs, secondary action, snappy timing,
 * exaggerated feedback, solid drawing, appeal, Fitts, hit areas,
 * Hick, Miller, Doherty, Postel, Jakob, and frequency of use.
 * Postel lives in input.ts; the rest that need numbers live here.
 */

/** Principle 9, snappy timing: no frequent action animates longer. */
export const SNAPPY_MAX_MS = 300;
/** Principle 17, Doherty threshold: feedback must land inside this. */
export const DOHERTY_MS = 400;
/** Principle 14, bigger hit areas: minimum touch target, in px. */
export const MIN_HIT_AREA_PX = 48;
/** Principle 16, Miller: keep visible groups at or under this size. */
export const MILLER_GROUP_MAX = 7;
/** Arrival pose starts inside this distance, matching the buzz cue. */
export const ARRIVED_WITHIN_M = 50;

/**
 * Principle 4, pose to pose: the compass is always in one of three
 * readable key poses, and transitions run between them.
 */
export type Pose = "searching" | "locked" | "arrived";

export function derivePose(input: {
  hasTarget: boolean;
  distanceM: number | null;
}): Pose {
  if (!input.hasTarget || input.distanceM === null) return "searching";
  return input.distanceM <= ARRIVED_WITHIN_M ? "arrived" : "locked";
}

export type ReduceMotionSetting = "auto" | "on" | "off";

/**
 * Reduced motion resolution: an explicit in-app choice wins, "auto"
 * follows the device setting. Either source asking for less motion
 * is honoured, never argued with.
 */
export function resolveReducedMotion(
  systemPrefersReduced: boolean,
  setting: ReduceMotionSetting,
): boolean {
  if (setting === "on") return true;
  if (setting === "off") return false;
  return systemPrefersReduced;
}

export type MotionAction =
  | "target-switch"
  | "mode-switch"
  | "filter"
  | "toggle"
  | "panel"
  | "refresh"
  | "find";

const BASE_DURATION_MS: Record<MotionAction, number> = {
  "target-switch": 280,
  "mode-switch": 220,
  filter: 160,
  toggle: 140,
  panel: 240,
  refresh: 200,
  find: 240,
};

/**
 * Principle 20, frequency of use: the more often an action is used,
 * the less it animates. First uses get the full, teaching motion;
 * by the eighth use it is a nudge; heavy use is instant.
 */
export function frequencyFactor(useCount: number): number {
  if (!Number.isFinite(useCount) || useCount < 3) return 1;
  if (useCount < 8) return 0.65;
  if (useCount < 20) return 0.4;
  return 0;
}

export interface MotionPlan {
  /** False means: change state instantly, no animation at all. */
  animate: boolean;
  /** Total duration including anticipation, never over SNAPPY_MAX_MS. */
  durationMs: number;
  /** Principle 2, anticipation: wind-up time before the main move. */
  anticipationMs: number;
  /** Principle 5, follow through: degrees of overshoot before settling. */
  overshootDeg: number;
  /** Principle 1, squash and stretch: peak scale distortion, 0 to 1. */
  squash: number;
  /** Principle 7, arcs: sideways lift of the arrow mid-swing, in px. */
  arcPx: number;
}

export function planMotion(input: {
  action: MotionAction;
  useCount: number;
  reducedMotion: boolean;
  /** Signed turn the arrow is about to make, when relevant. */
  turnDeg?: number;
}): MotionPlan {
  const still: MotionPlan = {
    animate: false,
    durationMs: 0,
    anticipationMs: 0,
    overshootDeg: 0,
    squash: 0,
    arcPx: 0,
  };
  if (input.reducedMotion) return still;
  const factor = frequencyFactor(input.useCount);
  if (factor === 0) return still;
  const durationMs = Math.min(
    SNAPPY_MAX_MS,
    Math.round(BASE_DURATION_MS[input.action] * factor),
  );
  if (durationMs < 50) return still;
  const turn = Math.abs(input.turnDeg ?? 0);
  const isTargetSwitch = input.action === "target-switch";
  return {
    animate: true,
    durationMs,
    // Wind up only for a real swing, and only while it is still novel.
    anticipationMs:
      isTargetSwitch && turn > 15 && input.useCount < 8
        ? Math.round(60 * factor)
        : 0,
    overshootDeg: isTargetSwitch
      ? Math.min(10, turn * 0.08) * factor
      : 0,
    squash: (isTargetSwitch ? 0.06 : 0.03) * factor,
    arcPx: isTargetSwitch ? Math.min(14, turn * 0.08) * factor : 0,
  };
}

/**
 * Principle 2: the wind-up angle, a small counter-rotation opposite
 * the coming swing, so the eye reads where the arrow is about to go.
 */
export function anticipationDeg(turnDeg: number, plan: MotionPlan): number {
  if (plan.anticipationMs <= 0 || turnDeg === 0) return 0;
  return -Math.sign(turnDeg) * Math.min(9, Math.abs(turnDeg) * 0.12);
}

/** Principle 6, slow in and slow out: cubic ease in-out. */
export function easeSlowInOut(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/**
 * Principle 5, follow through: ease-out with overshoot past the
 * target, then settling back. `strength` scales the overshoot.
 */
export function easeFollowThrough(t: number, strength = 1.2): number {
  const x = clamp01(t);
  const c1 = strength;
  const c3 = c1 + 1;
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
}

/** Principle 7, arcs: lift is highest mid-swing, zero at both ends. */
export function arcLift(t: number, arcPx: number): number {
  return Math.sin(Math.PI * clamp01(t)) * arcPx;
}

/**
 * Principle 1, squash and stretch: stretch along the arrow while it
 * swings, a brief squash as it lands, exactly 1 at rest so the pose
 * never ends distorted.
 */
export function squashAt(
  t: number,
  amount: number,
): { scaleX: number; scaleY: number } {
  const x = clamp01(t);
  let stretch = amount * Math.sin(Math.PI * x);
  if (x > 0.8) {
    stretch -= amount * 0.9 * Math.sin((Math.PI * (x - 0.8)) / 0.2);
  }
  return { scaleX: 1 - stretch * 0.7, scaleY: 1 + stretch };
}

function clamp01(t: number): number {
  if (!Number.isFinite(t)) return 0;
  return Math.min(1, Math.max(0, t));
}

/** Principle 16, Miller: split a list into readable chunks. */
export function chunk<T>(items: readonly T[], size = 5): T[][] {
  const per = Math.max(1, Math.min(size, MILLER_GROUP_MAX));
  const groups: T[][] = [];
  for (let i = 0; i < items.length; i += per) {
    groups.push(items.slice(i, i + per));
  }
  return groups;
}

/**
 * Principle 20 bookkeeping: how often each action has been used,
 * kept on the device only. Counts cap out so storage stays tiny.
 */
export type UsageCounts = Record<string, number>;

const USAGE_KEY = "spaeti-way.usage.v1";
const USAGE_CAP = 999;

export function bumpUsage(
  counts: UsageCounts,
  action: MotionAction,
): UsageCounts {
  return {
    ...counts,
    [action]: Math.min(USAGE_CAP, (counts[action] ?? 0) + 1),
  };
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadUsage(
  storage: Pick<Storage, "getItem"> = localStorage,
): UsageCounts {
  try {
    const raw = storage.getItem(USAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const counts: UsageCounts = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        counts[key] = Math.min(USAGE_CAP, Math.floor(value));
      }
    }
    return counts;
  } catch {
    return {};
  }
}

export function saveUsage(
  counts: UsageCounts,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  try {
    storage.setItem(USAGE_KEY, JSON.stringify(counts));
  } catch {
    // Usage counts are a nicety, never a blocker.
  }
}

export type { StorageLike as MotionStorageLike };
