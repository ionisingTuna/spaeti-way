import { bearingDegrees, distanceMeters, type LatLon } from "./geo";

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
    "[out:json][timeout:25];",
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

export function parsePlaces(payload: unknown, kind: PlaceKind): Place[] {
  const elements = (payload as { elements?: OverpassElement[] })?.elements;
  if (!Array.isArray(elements)) return [];
  const seen = new Set<string>();
  const places: Place[] = [];
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (typeof lat !== "number" || typeof lon !== "number") continue;
    const id = `${el.type}/${el.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const tags = el.tags ?? {};
    const name =
      tags.name?.trim() ||
      (kind === "atm" ? tags.operator?.trim() : undefined) ||
      KIND_FALLBACK_NAME[kind];
    places.push({
      id,
      kind,
      name,
      lat,
      lon,
      openingHours: tags.opening_hours,
    });
  }
  return places;
}

export function rankPlaces(places: Place[], from: LatLon): RankedPlace[] {
  return places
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
    const parsed = JSON.parse(raw) as { places?: Place[] };
    return Array.isArray(parsed.places) ? parsed.places : null;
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
    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(query)}`,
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
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Could not reach OpenStreetMap");
}
