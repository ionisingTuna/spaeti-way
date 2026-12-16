import { bearingDegrees, distanceMeters, type LatLon } from "./geo";
import { isOpenNow } from "./openingHours";
import { sortFactor } from "./confidence";

export type CardPayment = "yes" | "no";

export interface Spati {
  id: string;
  name: string;
  lat: number;
  lon: number;
  openingHours?: string;
  street?: string;
  suburb?: string;
  /** From OSM payment tags. Undefined means unknown, never guessed. */
  card?: CardPayment;
}

const CARD_KEYS = [
  "payment:credit_cards",
  "payment:debit_cards",
  "payment:visa",
  "payment:mastercard",
  "payment:maestro",
  "payment:girocard",
  "payment:contactless",
  "payment:apple_pay",
  "payment:google_pay",
];

/**
 * Card acceptance from OSM payment tags. Any explicit yes wins.
 * "no" needs evidence: both credit and debit refused, or every
 * recorded card method refused. Anything else stays unknown.
 */
export function parseCardPayment(
  tags: Record<string, string>,
): CardPayment | undefined {
  const values = CARD_KEYS.map((key) => tags[key]).filter(Boolean);
  if (values.some((value) => value === "yes")) return "yes";
  if (
    tags["payment:credit_cards"] === "no" &&
    tags["payment:debit_cards"] === "no"
  ) {
    return "no";
  }
  if (values.length > 0 && values.every((value) => value === "no")) {
    return "no";
  }
  return undefined;
}

export function cardLabel(card: CardPayment | undefined): string {
  if (card === "yes") return "Card payment listed";
  if (card === "no") return "Cash only (listed)";
  return "Card payment unknown";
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
      suburb: tags["addr:suburb"] || undefined,
      card: parseCardPayment(tags),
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

/**
 * Likely-open sorting: nearest wins, but distance is weighted by
 * open-now confidence (see confidence.ts), so a confirmed-open
 * place a little further away beats an unknown one next door.
 * Late-night mode pulls 24/7 and late-closing places to the front.
 */
export function sortRanked(
  ranked: RankedSpati[],
  now: Date = new Date(),
  lateNight = false,
): RankedSpati[] {
  return [...ranked].sort(
    (a, b) =>
      a.distanceM * sortFactor(a.openingHours, now, lateNight) -
      b.distanceM * sortFactor(b.openingHours, now, lateNight),
  );
}

/**
 * Card filter. With it on, only places with card payment listed in
 * OpenStreetMap stay. Unknown is labelled in the list, and drops
 * out here, because the point of the filter is certainty.
 */
export function filterCard(
  ranked: RankedSpati[],
  cardOnly: boolean,
): RankedSpati[] {
  if (!cardOnly) return ranked;
  return ranked.filter((spati) => spati.card === "yes");
}

