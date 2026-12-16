/**
 * Validation for data the app did not create itself: localStorage
 * written by older versions or other tools, network payloads, and
 * share links copied through messengers. Anything that fails a check
 * is dropped or replaced with a safe default, never trusted as-is,
 * so one corrupt entry cannot crash the compass.
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isLatitude(value: unknown): value is number {
  return isFiniteNumber(value) && value >= -90 && value <= 90;
}

export function isLongitude(value: unknown): value is number {
  return isFiniteNumber(value) && value >= -180 && value <= 180;
}

/** Trimmed string capped at maxLength, or null when not a string. */
export function cleanString(
  value: unknown,
  maxLength: number,
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

/**
 * fetch with a hard deadline. A hung request on flaky mobile data
 * must fail fast so callers can fall back to cache or the next
 * endpoint instead of spinning forever. Uses AbortController
 * directly because AbortSignal.timeout is missing on older Safari.
 */
export async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
