import { signedTurn } from "./geo";

/**
 * Pocket cues and compass health, as pure logic so they can be
 * tested without a phone. The App owns the actual vibration and
 * sound; this module only decides when.
 */

export const FACING_ENTER_DEG = 15;
export const FACING_EXIT_DEG = 25;

/**
 * Facing-target state with hysteresis, so standing near the edge
 * does not buzz over and over. `relativeDeg` is how far the target
 * is from straight ahead. Returns the new state and whether a cue
 * should fire now (only on entering the facing zone).
 */
export function facingCue(
  wasFacing: boolean,
  relativeDeg: number | null,
): { facing: boolean; cue: boolean } {
  if (relativeDeg === null) return { facing: false, cue: false };
  const abs = Math.abs(signedTurn(0, relativeDeg));
  if (!wasFacing && abs <= FACING_ENTER_DEG) {
    return { facing: true, cue: true };
  }
  if (wasFacing && abs > FACING_EXIT_DEG) {
    return { facing: false, cue: false };
  }
  return { facing: wasFacing, cue: false };
}

export const NEAR_M = 50;

/** True once when arriving within NEAR_M of a target. */
export function nearCue(
  alreadyCuedFor: string | null,
  targetId: string | null,
  distanceM: number | null,
): { cuedFor: string | null; cue: boolean } {
  if (!targetId || distanceM === null) {
    return { cuedFor: alreadyCuedFor, cue: false };
  }
  if (distanceM <= NEAR_M && alreadyCuedFor !== targetId) {
    return { cuedFor: targetId, cue: true };
  }
  if (distanceM > NEAR_M * 2 && alreadyCuedFor === targetId) {
    return { cuedFor: null, cue: false }; // walked away, re-arm
  }
  return { cuedFor: alreadyCuedFor, cue: false };
}

/**
 * Sound tick interval by alignment, for pocket use: fast ticks when
 * facing the target, slow when it is behind you. Null means silent
 * (no heading or no target).
 */
export function tickIntervalMs(relativeDeg: number | null): number | null {
  if (relativeDeg === null) return null;
  const abs = Math.abs(signedTurn(0, relativeDeg)); // 0 ahead, 180 behind
  const fastest = 150;
  const slowest = 1400;
  return Math.round(fastest + (abs / 180) * (slowest - fastest));
}

/**
 * Heading jitter: mean absolute turn between consecutive samples.
 * A healthy compass held still barely moves; a confused one jumps
 * around. Needs at least 8 samples to judge.
 */
export function headingJitter(samples: number[]): number | null {
  if (samples.length < 8) return null;
  let total = 0;
  for (let i = 1; i < samples.length; i += 1) {
    total += Math.abs(signedTurn(samples[i - 1], samples[i]));
  }
  return total / (samples.length - 1);
}

export const JITTER_THRESHOLD_DEG = 12;

export function headingUnreliable(samples: number[]): boolean {
  const jitter = headingJitter(samples);
  return jitter !== null && jitter > JITTER_THRESHOLD_DEG;
}
