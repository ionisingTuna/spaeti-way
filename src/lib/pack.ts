import type { LatLon } from "./geo";
import type { CardPayment, Spati } from "./spati";

/**
 * Offline Berlin pack: every shop=convenience and shop=kiosk in
 * Berlin from OpenStreetMap, bundled with the app and lazy-loaded
 * so first paint stays light. Gives instant results with no
 * network; a live Overpass refresh still replaces it when it lands.
 * Regenerate with: node scripts/generate-berlin-pack.mjs
 */

export interface BerlinPack {
  generatedAt: string;
  asOf: number | null;
  count: number;
  spatis: Spati[];
}

type PackRow = [
  string,
  string,
  number,
  number,
  (string | null)?,
  (string | null)?,
  (string | null)?,
  (string | null)?,
];

export function decodePack(payload: {
  generatedAt?: string;
  osmBaseTimestamp?: string;
  count?: number;
  spatis?: PackRow[];
}): BerlinPack {
  const rows = Array.isArray(payload.spatis) ? payload.spatis : [];
  const spatis: Spati[] = [];
  for (const row of rows) {
    const [id, name, lat, lon, hours, street, suburb, card] = row;
    if (typeof lat !== "number" || typeof lon !== "number") continue;
    spatis.push({
      id,
      name: name || "Spati",
      lat,
      lon,
      openingHours: hours ?? undefined,
      street: street ?? undefined,
      suburb: suburb ?? undefined,
      card: card === "yes" || card === "no" ? (card as CardPayment) : undefined,
    });
  }
  const asOf = Date.parse(payload.osmBaseTimestamp ?? "");
  return {
    asOf: Number.isFinite(asOf) ? asOf : null,
    generatedAt: payload.generatedAt ?? "unknown date",
    count: spatis.length,
    spatis,
  };
}

/** Rough Berlin bounding box; outside it the pack is no help. */
export function inBerlin(at: LatLon): boolean {
  return at.lat >= 52.33 && at.lat <= 52.68 && at.lon >= 13.08 && at.lon <= 13.77;
}

let packPromise: Promise<BerlinPack> | null = null;

export function loadBerlinPack(): Promise<BerlinPack> {
  if (!packPromise) {
    packPromise = import("../data/berlin-pack.json").then((module) =>
      decodePack(module.default as unknown as Parameters<typeof decodePack>[0]),
    );
  }
  return packPromise;
}

