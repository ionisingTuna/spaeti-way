import { bearingDegrees, distanceMeters, type LatLon } from "./geo";
import {
  cleanString,
  isLatitude,
  isLongitude,
  isRecord,
} from "./validate";

/**
 * Secondary compass targets from OpenStreetMap: parks to sit in
 * after the Spati, plus toilets and cash machines as their own
 * modes. Same Overpass route as Spatis, cached on device.
 */

export type PlaceKind = "park" | "toilets" | "atm";

export interface Place {
  id: string;
  kind: PlaceKind;
  name: string;
  lat: number;
  lon: number;
  openingHours?: string;
}

export interface RankedPlace extends Place {
  distanceM: number;
  bearingDeg: number;
}

const KIND_FILTER: Record<PlaceKind, string> = {
  park: '["leisure"~"^(park|garden)$"]',
  toilets: '["amenity"="toilets"]',
  atm: '["amenity"="atm"]',
};

const KIND_FALLBACK_NAME: Record<PlaceKind, string> = {
  park: "Park",
  toilets: "Toilets",
  atm: "Cash machine",
};

export function buildPlaceQuery(
  kind: PlaceKind,
  centre: LatLon,
  radiusM: number,
): string {
  const filter = KIND_FILTER[kind];
  const { lat, lon } = centre;
  const around = `(around:${radiusM},${lat},${lon})`;
  return [
    "[out:json][timeout:12];",
    "(",
    `node${filter}${around};`,
    `way${filter}${around};`,
    kind === "park" ? `relation${filter}${around};` : "",
    ");",
    "out center tags;",
  ]
    .filter(Boolean)
    .join("\n");
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const MAX_PLACES = 500;

function cleanPlace(value: unknown, kind: PlaceKind): Place | null {
  if (!isRecord(value)) return null;
  const id = cleanString(value.id, 100);
  if (!id || !isLatitude(value.lat) || !isLongitude(value.lon)) return null;
  return {
    id,
    kind,
    name: cleanString(value.name, 200) ?? KIND_FALLBACK_NAME[kind],
    lat: value.lat,
    lon: value.lon,
    openingHours: cleanString(value.openingHours, 500) ?? undefined,
  };
}

export function parsePlaces(payload: unknown, kind: PlaceKind): Place[] {
  const elements = (payload as { elements?: OverpassElement[] })?.elements;
  if (!Array.isArray(elements)) return [];
  const seen = new Set<string>();
  const places: Place[] = [];
  for (const el of elements) {
    if (places.length >= MAX_PLACES) break;
    if (!isRecord(el)) continue;
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (!isLatitude(lat) || !isLongitude(lon)) continue;
    if (typeof el.type !== "string" || typeof el.id !== "number") continue;
    const id = `${el.type}/${el.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const tags = isRecord(el.tags) ? el.tags : {};
    const name =
      cleanString(tags.name, 200) ??
      (kind === "atm" ? cleanString(tags.operator, 200) : null) ??
      KIND_FALLBACK_NAME[kind];
    places.push({
      id,
      kind,
      name,
      lat,
      lon,
      openingHours: cleanString(tags.opening_hours, 500) ?? undefined,
    });
  }
  return places;
}

export function rankPlaces(places: Place[], from: LatLon): RankedPlace[] {
  if (!isLatitude(from.lat) || !isLongitude(from.lon)) return [];
  return places
    .filter((place) => isLatitude(place.lat) && isLongitude(place.lon))
    .map((place) => ({
      ...place,
      distanceM: distanceMeters(from, place),
      bearingDeg: bearingDegrees(from, place),
    }))
    .sort((a, b) => a.distanceM - b.distanceM);
}

const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const cacheKey = (kind: PlaceKind, centre: LatLon) =>
  `spaeti-way.places.${kind}.${centre.lat.toFixed(3)},${centre.lon.toFixed(3)}`;

export function loadPlaceCache(
  kind: PlaceKind,
  centre: LatLon,
  storage: Pick<Storage, "getItem"> = localStorage,
): Place[] | null {
  try {
    const raw = storage.getItem(cacheKey(kind, centre));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed.places)) return null;
    const places = parsed.places
      .slice(0, MAX_PLACES)
      .map((place) => cleanPlace(place, kind))
      .filter((place): place is Place => place !== null);
    return places.length > 0 ? places : null;
  } catch {
    return null;
  }
}

export async function fetchPlaces(
  kind: PlaceKind,
  centre: LatLon,
  radiusM: number,
  fetchFn: typeof fetch = fetch,
  storage: Pick<Storage, "setItem"> = localStorage,
): Promise<Place[]> {
  const query = buildPlaceQuery(kind, centre, radiusM);
  let lastError: unknown = null;
  for (const endpoint of ENDPOINTS) {
    const controller = new AbortController();
    // Keep the deadline active while consuming the response body.
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Overpass answered ${response.status}`);
      const places = parsePlaces(await response.json(), kind);
      try {
        storage.setItem(
          cacheKey(kind, centre),
          JSON.stringify({ fetchedAt: Date.now(), places }),
        );
      } catch {
        // Cache is a bonus.
      }
      return places;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Could not reach OpenStreetMap");
}
