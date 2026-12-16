export interface LatLon {
  lat: number;
  lon: number;
}

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Normalise any angle to the range [0, 360). */
export function normalizeHeading(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

/** Shortest signed turn from one heading to another, in (-180, 180]. */
export function signedTurn(fromDeg: number, toDegValue: number): number {
  const diff = normalizeHeading(toDegValue - fromDeg);
  return diff > 180 ? diff - 360 : diff;
}

/** Great-circle distance in metres. */
export function distanceMeters(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b, degrees clockwise from north. */
export function bearingDegrees(a: LatLon, b: LatLon): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLon = toRad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeHeading(toDeg(Math.atan2(y, x)));
}

const CARDINALS = [
  "north",
  "north-east",
  "east",
  "south-east",
  "south",
  "south-west",
  "west",
  "north-west",
] as const;

export function cardinalDirection(bearing: number): string {
  const index = Math.round(normalizeHeading(bearing) / 45) % 8;
  return CARDINALS[index];
}

/**
 * Plain walking hint for a target at `relativeDeg` from where the
 * phone is facing. 0 is straight ahead, positive is to the right.
 */
export function directionHint(relativeDeg: number): string {
  const turn = signedTurn(0, relativeDeg);
  const abs = Math.abs(turn);
  if (abs <= 20) return "Straight ahead";
  if (abs >= 160) return "Behind you, turn around";
  const side = turn > 0 ? "right" : "left";
  if (abs <= 60) return `Ahead to your ${side}`;
  if (abs <= 120) return `To your ${side}`;
  return `Behind to your ${side}`;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "unknown distance";
  if (meters < 950) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/** Rough walking time at 5 km/h, minimum 1 minute. */
export function walkingMinutes(meters: number): number {
  if (!Number.isFinite(meters) || meters <= 0) return 1;
  return Math.max(1, Math.round(meters / (5000 / 60)));
}

/**
 * Circular smoothing for compass headings, so 359 and 1 average
 * near 0 instead of 180. `weight` is how much the new reading counts.
 */
export function smoothHeading(
  previous: number | null,
  next: number,
  weight = 0.25,
): number {
  const target = normalizeHeading(next);
  if (previous === null || !Number.isFinite(previous)) return target;
  const safeWeight = Number.isFinite(weight)
    ? Math.min(1, Math.max(0, weight))
    : 0.25;
  const turn = signedTurn(previous, target);
  return normalizeHeading(previous + turn * safeWeight);
}
