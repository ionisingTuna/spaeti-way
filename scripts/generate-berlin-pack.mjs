// Regenerates src/data/berlin-pack.json from OpenStreetMap via Overpass.
// Run: node scripts/generate-berlin-pack.mjs
// Data is real OSM data (ODbL). Nothing here is invented; if Overpass is
// unreachable the script fails and leaves the old pack untouched.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const QUERY = `[out:json][timeout:120];
area["name"="Berlin"]["admin_level"="4"]->.berlin;
(
  node["shop"~"^(convenience|kiosk)$"](area.berlin);
  way["shop"~"^(convenience|kiosk)$"](area.berlin);
);
out center tags;`;

const CARD_KEYS = [
  "payment:credit_cards", "payment:debit_cards", "payment:visa",
  "payment:mastercard", "payment:maestro", "payment:girocard",
  "payment:contactless", "payment:apple_pay", "payment:google_pay",
];
function cardPayment(tags) {
  const values = CARD_KEYS.map((k) => tags[k]).filter(Boolean);
  if (values.some((v) => v === "yes")) return "yes";
  const credit = tags["payment:credit_cards"];
  const debit = tags["payment:debit_cards"];
  if (credit === "no" && debit === "no") return "no";
  if (values.length > 0 && values.every((v) => v === "no")) return "no";
  return null;
}

const round5 = (n) => Math.round(n * 1e5) / 1e5;

async function main() {
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
  ];
  let payload = null;
  let lastError = null;
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "spaeti-way offline pack generator",
        },
        body: `data=${encodeURIComponent(QUERY)}`,
      });
      if (!res.ok) throw new Error(`${endpoint} answered ${res.status}`);
      payload = await res.json();
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!payload) throw lastError ?? new Error("Overpass unreachable");

  const seen = new Set();
  const rows = [];
  for (const el of payload.elements ?? []) {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (typeof lat !== "number" || typeof lon !== "number") continue;
    const id = `${el.type}/${el.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const tags = el.tags ?? {};
    const street = [tags["addr:street"], tags["addr:housenumber"]]
      .filter(Boolean).join(" ") || null;
    // Tuple: [id, name, lat, lon, openingHours, street, suburb, card]
    const row = [
      id,
      tags.name?.trim() || "Spati",
      round5(lat),
      round5(lon),
      tags.opening_hours || null,
      street,
      tags["addr:suburb"] || null,
      cardPayment(tags),
    ];
    while (row.length > 4 && row[row.length - 1] === null) row.pop();
    rows.push(row);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]));

  const pack = {
    generatedAt: new Date().toISOString().slice(0, 10),
    osmBaseTimestamp: payload.osm3s?.timestamp_osm_base ?? null,
    source: "OpenStreetMap via Overpass, shop=convenience|kiosk in Berlin (admin_level 4)",
    licence: "ODbL, OpenStreetMap contributors",
    count: rows.length,
    // [id, name, lat, lon, openingHours?, street?, suburb?, card?]
    spatis: rows,
  };
  const out = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..", "src", "data", "berlin-pack.json",
  );
  writeFileSync(out, JSON.stringify(pack) + "\n");
  console.log(`Wrote ${rows.length} Spatis to ${out}`);
}

main().catch((error) => {
  console.error("Pack generation failed, old pack kept:", error.message);
  process.exit(1);
});
