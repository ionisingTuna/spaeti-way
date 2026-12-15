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

interface CacheShape {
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

const BERLIN_ENDPOINT = "https://overpass-ber.bbbike.org/v1.0/osm-001/api/interpreter";
const GLOBAL_ENDPOINT = "https://overpass.private.coffee/api/interpreter";

function inBerlinArea(at: LatLon): boolean {
  return at.lat >= 52.33 && at.lat <= 52.68 && at.lon >= 13.08 && at.lon <= 13.77;
}

export async function fetchSpatis(
  centre: LatLon,
  radiusM: number,
  fetchFn: typeof fetch = fetch,
): Promise<Spati[]> {
  const query = buildOverpassQuery(centre, radiusM);
  const endpoints = inBerlinArea(centre) ? [BERLIN_ENDPOINT, GLOBAL_ENDPOINT] : [GLOBAL_ENDPOINT];
  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        body: new URLSearchParams({ data: query }),
        signal: controller.signal,
      });
      if (!response.ok) continue;
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" ||
        !("elements" in payload) || !Array.isArray(payload.elements) ||
        ("remark" in payload && typeof payload.remark === "string" && payload.remark.trim())) continue;
      return parseOverpass(payload);
    } catch {
      // Timeouts, XML error pages and bad JSON are upstream failures, not empty shop searches.
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Live shop data is temporarily unavailable.");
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
): void {
  try {
    const cache: CacheShape = {
      fetchedAt: Date.now(),
      centre,
      radiusM,
      spatis,
    };
    storage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Cache is a bonus, never a blocker.
  }
}

export function loadCache(
  storage: Pick<Storage, "getItem"> = localStorage,
): CacheShape | null {
  try {
    const raw = storage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheShape;
    if (!Array.isArray(parsed.spatis)) return null;
    return parsed;
  } catch {
    return null;
  }
}

interface BerlinPack {
  fetchedAt: number;
  spatis: Spati[];
}

export function decodeBerlinPack(payload: unknown): BerlinPack | null {
  if (!payload || typeof payload !== "object") return null;
  const source = payload as { osmBaseTimestamp?: string; spatis?: unknown[] };
  const fetchedAt = Date.parse(source.osmBaseTimestamp ?? "");
  if (!Number.isFinite(fetchedAt) || !Array.isArray(source.spatis)) return null;
  const spatis: Spati[] = [];
  for (const row of source.spatis) {
    if (!Array.isArray(row)) continue;
    const [id, name, lat, lon, hours, street] = row;
    if (typeof id !== "string" || typeof name !== "string" ||
        typeof lat !== "number" || typeof lon !== "number" ||
        !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    spatis.push({ id, name, lat, lon, openingHours: typeof hours === "string" ? hours : undefined,
      street: typeof street === "string" ? street : undefined });
  }
  return spatis.length ? { fetchedAt, spatis } : null;
}

let berlinPack: Promise<BerlinPack | null> | null = null;

export async function nearbyBerlinPack(centre: LatLon): Promise<BerlinPack | null> {
  if (!inBerlinArea(centre)) return null;
  berlinPack ??= fetch(`${import.meta.env.BASE_URL}berlin-pack.json`)
    .then(async (response) => response.ok ? decodeBerlinPack(await response.json()) : null)
    .catch(() => null);
  const pack = await berlinPack;
  if (!pack) {
    berlinPack = null;
    return null;
  }
  const spatis = pack.spatis.filter((shop) => distanceMeters(centre, shop) <= 2000);
  return spatis.length ? { ...pack, spatis } : null;
}
