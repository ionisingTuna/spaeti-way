/**
 * Distance rings on the compass dial. The dial radius maps to
 * 500 m, so the 100, 300 and 500 m rings sit at honest scale and
 * other Spatis appear as dots where they really are relative to
 * you. Beyond 500 m a dot is clamped to the rim and marked far.
 */

export const RING_DISTANCES_M = [100, 300, 500] as const;
export const RING_MAX_M = 500;

/** Fraction of the dial radius for a distance, 0 at centre, 1 at rim. */
export function ringFraction(distanceM: number): number {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return 0;
  return Math.min(1, distanceM / RING_MAX_M);
}

export interface RingPoint {
  /** -1 to 1, right is positive. Multiply by dial radius in px. */
  x: number;
  /** -1 to 1, down is positive (screen coordinates). */
  y: number;
  /** True when the real distance is past the outer ring. */
  clamped: boolean;
}

/**
 * Position of a place on the dial. `relativeDeg` is its bearing
 * relative to where the phone faces (0 ahead, 90 right), or its
 * compass bearing when heading is unknown (north-up dial).
 */
export function ringPoint(distanceM: number, relativeDeg: number): RingPoint {
  const fraction = ringFraction(distanceM);
  const rad = (relativeDeg * Math.PI) / 180;
  return {
    x: Math.sin(rad) * fraction,
    y: -Math.cos(rad) * fraction,
    clamped: distanceM > RING_MAX_M,
  };
}
