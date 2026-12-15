import type { LatLon } from "./geo";

/**
 * Principle 18, Postel's law: be liberal in what you accept.
 * Coordinates get pasted from maps, messages and German keyboards,
 * so comma decimals, stray spaces, brackets, hemisphere letters and
 * labels all parse. Anything that cannot be read returns null and
 * the UI explains, in plain words, what would work.
 */

/**
 * One loose number: "52.52", "52,52", " 52.52 ", "+52.52", "52.52°",
 * European thousands style "1.234,5". Null when it is not a number.
 */
export function parseLooseNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  let text = raw
    .trim()
    .replace(/[°\s\u00a0\u202f]/g, "")
    .replace(/^\+/, "");
  if (!text) return null;
  if (text.includes(",") && text.includes(".")) {
    // Whichever separator comes last is the decimal point.
    if (text.lastIndexOf(",") > text.lastIndexOf(".")) {
      text = text.replace(/\./g, "").replace(",", ".");
    } else {
      text = text.replace(/,/g, "");
    }
  } else if (text.includes(",")) {
    text = text.replace(",", ".");
  }
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

interface Token {
  value: number;
  hemisphere: "N" | "S" | "E" | "W" | null;
}

function tokenise(text: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /([NSEW])?\s*(-?\d+(?:[.,]\d+)?)\s*°?\s*([NSEW])?/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = parseLooseNumber(match[2]);
    if (value === null) continue;
    const letter = (match[1] ?? match[3] ?? "").toUpperCase();
    tokens.push({
      value,
      hemisphere:
        letter === "N" || letter === "S" || letter === "E" || letter === "W"
          ? letter
          : null,
    });
  }
  return tokens;
}

function validLatLon(lat: number, lon: number): LatLon | null {
  if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
  // Pasted lon first and it cannot be a latitude: swap, do not scold.
  if (Math.abs(lon) <= 90 && Math.abs(lat) <= 180) {
    return { lat: lon, lon: lat };
  }
  return null;
}

/**
 * A coordinate pair in almost any shape a person might paste:
 * "52.5200, 13.4050", "52,5200 13,4050", "52.52;13.40",
 * "(52.52, 13.40)", "52.52°N 13.40°E", "13.40°E, 52.52°N",
 * "lat=52.52 lon=13.40", "52.52 13.40".
 */
export function parseCoordinatePair(
  raw: string | null | undefined,
): LatLon | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;

  const labelledLat = text.match(
    /(?:lat|latitude|breite)\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)/i,
  );
  const labelledLon = text.match(
    /(?:lon|lng|long|longitude|länge|laenge)\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)/i,
  );
  if (labelledLat && labelledLon) {
    const lat = parseLooseNumber(labelledLat[1]);
    const lon = parseLooseNumber(labelledLon[1]);
    if (lat !== null && lon !== null) return validLatLon(lat, lon);
  }

  // Comma decimals separated by a space: "52,5200 13,4050". Checked
  // before tokenising, which would read four integers instead.
  const commaPair = text.match(
    /^\(?\s*(-?\d+),(\d+)[\s;|]+(-?\d+),(\d+)\s*\)?$/,
  );
  if (commaPair) {
    const lat = parseLooseNumber(`${commaPair[1]}.${commaPair[2]}`);
    const lon = parseLooseNumber(`${commaPair[3]}.${commaPair[4]}`);
    if (lat !== null && lon !== null) return validLatLon(lat, lon);
  }

  const tokens = tokenise(text);
  if (tokens.length < 2) return null;
  const [first, second] = tokens;
  const signed = (token: Token) =>
    token.hemisphere === "S" || token.hemisphere === "W"
      ? -Math.abs(token.value)
      : token.value;
  const isLon = (token: Token) =>
    token.hemisphere === "E" || token.hemisphere === "W";
  const isLat = (token: Token) =>
    token.hemisphere === "N" || token.hemisphere === "S";
  if (isLon(first) && isLat(second)) {
    return validLatLon(signed(second), signed(first));
  }
  return validLatLon(signed(first), signed(second));
}

/**
 * Search text normalised the forgiving way: case, extra spaces and
 * umlauts do not matter, so "  neukolln " finds Neukölln and
 * "schoeneberg" finds Schöneberg.
 */
export function normalizeSearchText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ae/g, "a")
    .replace(/oe/g, "o")
    .replace(/ue/g, "u")
    .replace(/\s+/g, " ");
}

export function matchesSearch(query: string, candidate: string): boolean {
  const q = normalizeSearchText(query);
  if (!q) return true;
  return normalizeSearchText(candidate).includes(q);
}
