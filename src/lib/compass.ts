import { normalizeHeading, signedTurn } from "./geo";

/**
 * Display smoothing for the compass, so the arrow glides even when
 * sensor readings arrive in jumps. Pure maths: the App feeds it a
 * target heading and a frame delta, it returns the heading to show.
 * Always travels the shortest way around the circle, so crossing
 * north (359 to 0) never swings the long way through south.
 */

/** Interpolate between two headings along the shortest arc. */
export function lerpAngle(fromDeg: number, toDeg: number, t: number): number {
  const safeT = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  return normalizeHeading(fromDeg + signedTurn(fromDeg, toDeg) * safeT);
}

/**
 * Frame-rate independent low-pass factor: how much of the remaining
 * gap to close in `dtMs`, given time constant `tauMs`. The same
 * real-world motion looks the same at 30, 60 or 120 frames a second,
 * and a dropped frame just takes a proportionally bigger step.
 */
export function smoothingAlpha(dtMs: number, tauMs: number): number {
  if (!Number.isFinite(dtMs) || dtMs <= 0) return 0;
  if (!Number.isFinite(tauMs) || tauMs <= 0) return 1;
  return 1 - Math.exp(-dtMs / tauMs);
}

export interface SmoothedStep {
  heading: number;
  /** True once close enough that the animation loop can stop. */
  settled: boolean;
}

/**
 * One animation-frame step of the displayed heading towards the
 * sensor target. Small gaps ease gently (kills jitter), big gaps
 * close faster (a real turn never feels like lag). Inside the
 * deadband it snaps exactly onto the target and reports settled,
 * so the loop stops instead of creeping forever.
 */
export function stepSmoothedHeading(
  currentDeg: number,
  targetDeg: number,
  dtMs: number,
  options: { deadbandDeg?: number } = {},
): SmoothedStep {
  const target = normalizeHeading(targetDeg);
  if (!Number.isFinite(currentDeg)) return { heading: target, settled: true };
  const gap = signedTurn(currentDeg, target);
  const deadband = options.deadbandDeg ?? 0.05;
  if (Math.abs(gap) <= deadband) return { heading: target, settled: true };
  // Adaptive time constant: 160 ms for jitter, down to 60 ms when
  // the phone has genuinely turned a long way.
  const tauMs = Math.min(160, Math.max(60, 160 - Math.abs(gap) * 1.2));
  const heading = lerpAngle(currentDeg, target, smoothingAlpha(dtMs, tauMs));
  const settled = Math.abs(signedTurn(heading, target)) <= deadband;
  return { heading: settled ? target : heading, settled };
}
