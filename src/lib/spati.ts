import { bearingDegrees, distanceMeters, type LatLon } from "./geo";
import { isOpenNow } from "./openingHours";

export interface Spati {
  id: string;
  name: string;
  lat: number;
  lon: number;
  openingHours?: string;
  street?: string;
}

export interface RankedSpati extends Spati {
  distanceM: number;
  bearingDeg: number;
  open: boolean | null;
}

const CACHE_KEY = "spaeti-way.cache.v1";

export interface CacheShape {
  fetchedAt: number;
  centre: LatLon;
  radiusM: number;
  spatis: Spati[];
}

export function buildOverpassQuery(centre: LatLon, radiusM: number): string {
  const { lat, lon } = centre;
  return [
    "[out:json][timeout:25];",
    "(",
    `node["shop"~"^(convenience|kiosk)$"](around:${radiusM},${lat},${lon});`,
    `way["shop"~"^(convenience|kiosk)$"](around:${radiusM},${lat},${lon});`,
    ");",
    "out center tags;",
  ].join("\n");
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export function parseOverpass(payload: unknown): Spati[] {
  const elements = (payload as { elements?: OverpassElement[] })?.elements;
  if (!Array.isArray(elements)) return [];
  const seen = new Set<string>();
  const spatis: Spati[] = [];
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (typeof lat !== "number" || typeof lon !== "number") continue;
    const id = `${el.type}/${el.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const tags = el.tags ?? {};
    const street = [tags["addr:street"], tags["addr:housenumber"]]
      .filter(Boolean)
      .join(" ");
    spatis.push({
      id,
      name: tags.name?.trim() || "Spati",
      lat,
      lon,
      openingHours: tags.opening_hours,
      street: street || undefined,
    });
  }
  return spatis;
}

const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

export async function fetchSpatis(
  centre: LatLon,
  radiusM: number,
  fetchFn: typeof fetch = fetch,
): Promise<Spati[]> {
  const query = buildOverpassQuery(centre, radiusM);
  let lastError: unknown = null;
  for (const endpoint of ENDPOINTS) {
    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!response.ok) throw new Error(`Overpass answered ${response.status}`);
      return parseOverpass(await response.json());
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Could not reach OpenStreetMap");
}

export function rankSpatis(
  spatis: Spati[],
  from: LatLon,
  now: Date = new Date(),
): RankedSpati[] {
  return spatis
    .map((spati) => ({
      ...spati,
      distanceM: distanceMeters(from, spati),
      bearingDeg: bearingDegrees(from, spati),
      open: isOpenNow(spati.openingHours, now),
    }))
    .sort((a, b) => a.distanceM - b.distanceM);
}

/**
 * With the open-now filter on, places known to be closed drop out.
 * Places with unknown hours stay, labelled, because most Berlin
 * Spatis have no hours in OpenStreetMap and are open late anyway.
 */
export function filterOpenNow(
  ranked: RankedSpati[],
  openNowOnly: boolean,
): RankedSpati[] {
  if (!openNowOnly) return ranked;
  return ranked.filter((spati) => spati.open !== false);
}

export function saveCache(
  centre: LatLon,
  radiusM: number,
  spatis: Spati[],
  storage: Pick<Storage, "setItem"> = localStorage,
  fetchedAt: number = Date.now(),
): void {
  try {
    const cache: CacheShape = {
      fetchedAt,
      centre,
      radiusM,
      spatis,
    };
    storage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Cache is a bonus, never a blocker.
  }
}

/** Nearby enough to use the previous snapshot, without implying it covers a new Kiez. */
export function cacheCovers(cache: Pick<CacheShape, "centre">, centre: LatLon): boolean {
  return distanceMeters(cache.centre, centre) <= 500;
}

export function loadCache(
  storage: Pick<Storage, "getItem"> = localStorage,
): CacheShape | null {
  try {
    const raw = storage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheShape;
    if (
      !Array.isArray(parsed?.spatis) ||
      !Number.isFinite(parsed.fetchedAt) || parsed.fetchedAt <= 0 || parsed.fetchedAt > 8.64e15 ||
      !Number.isFinite(parsed.centre?.lat) || Math.abs(parsed.centre.lat) > 90 ||
      !Number.isFinite(parsed.centre?.lon) || Math.abs(parsed.centre.lon) > 180
    ) return null;
    return parsed;
  } catch {
    return null;
  }
}
