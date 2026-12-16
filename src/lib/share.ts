import type { LatLon } from "./geo";
import { parseLooseNumber } from "./input";

/**
 * Share links, no backend and no accounts.
 *
 * Target link (?t=...): opens the compass pointing at the same Spati.
 * Meet link (?meet=...): encodes where the sender was standing, the
 * Spati they picked, and an expiry time. The receiver's compass
 * points at the sender's spot. Honest limit: without a backend this
 * cannot update live. It is a snapshot with an expiry, not tracking.
 */

export interface SharedTarget extends LatLon {
  id?: string;
  name: string;
}

export function encodeTargetParam(target: SharedTarget): string {
  const parts = [
    target.lat.toFixed(6),
    target.lon.toFixed(6),
    encodeURIComponent(target.name),
  ];
  if (target.id) parts.push(encodeURIComponent(target.id));
  return parts.join(",");
}

/**
 * Postel's law (principle 18): links get copied through messengers
 * that mangle them, so spaces, semicolons, plus signs, double
 * encoding and comma decimals all still decode. Only genuinely
 * unreadable coordinates return null.
 */
export function decodeTargetParam(raw: string | null): SharedTarget | null {
  if (!raw) return null;
  let text = raw.trim();
  if (/%[0-9a-f]{2}/i.test(text)) {
    try {
      text = decodeURIComponent(text);
    } catch {
      // Keep the raw text; the parts below may still parse.
    }
  }
  const parts = text.split(/[;,|]/).map((part) => part.trim());
  let lat: number | null;
  let lon: number | null;
  let rest: string[];
  // Comma decimals: "52,5200,13,4050,Name" splits into six parts.
  const commaDecimal =
    parts.length >= 4 &&
    /^-?\d+$/.test(parts[0]) &&
    /^\d{3,}$/.test(parts[1]) &&
    /^-?\d+$/.test(parts[2]) &&
    /^\d{3,}$/.test(parts[3]);
  if (commaDecimal) {
    lat = parseLooseNumber(`${parts[0]}.${parts[1]}`);
    lon = parseLooseNumber(`${parts[2]}.${parts[3]}`);
    rest = parts.slice(4);
  } else {
    lat = parseLooseNumber(parts[0]);
    lon = parseLooseNumber(parts[1]);
    rest = parts.slice(2);
  }
  if (lat === null || lon === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const clean = (value: string | undefined) => {
    if (!value) return undefined;
    try {
      return decodeURIComponent(value.replace(/\+/g, " ")).trim() || undefined;
    } catch {
      return value.replace(/\+/g, " ").trim() || undefined;
    }
  };
  return {
    lat,
    lon,
    name: (clean(rest[0]) ?? "Shared Spati").slice(0, 200),
    id: clean(rest[1])?.slice(0, 100),
  };
}

export interface ShareParams {
  target: SharedTarget | null;
  meet: string | null;
}

/**
 * Read share intent from a query string, tolerating the aliases and
 * shapes people hand-edit: ?t=, ?target=, ?spati=, ?meet=, ?meetup=,
 * or plain ?lat=&lon=&name= with comma decimals.
 */
export function readShareParams(params: URLSearchParams): ShareParams {
  const meet = params.get("meet") ?? params.get("meetup");
  if (meet) return { target: null, meet: meet.trim() };
  const raw =
    params.get("t") ?? params.get("target") ?? params.get("spati");
  const target = decodeTargetParam(raw);
  if (target) return { target, meet: null };
  const lat = parseLooseNumber(params.get("lat") ?? params.get("latitude"));
  const lon = parseLooseNumber(
    params.get("lon") ?? params.get("lng") ?? params.get("longitude"),
  );
  if (
    lat !== null &&
    lon !== null &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  ) {
    const name = (params.get("name") ?? "").trim();
    return {
      target: { lat, lon, name: name || "Shared Spati" },
      meet: null,
    };
  }
  return { target: null, meet: null };
}

export function buildTargetUrl(base: string, target: SharedTarget): string {
  const url = new URL(base);
  url.searchParams.set("t", encodeTargetParam(target));
  url.searchParams.delete("meet");
  return url.toString();
}

export interface MeetState {
  /** Where the sender was when they made the link. A snapshot. */
  sender: LatLon;
  target?: SharedTarget;
  /** Epoch milliseconds after which the link is stale. */
  expiresAt: number;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function fromBase64Url(raw: string): string | null {
  try {
    const padded = raw.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export const MEET_TTL_MS = 2 * 60 * 60 * 1000;

export function encodeMeetParam(state: MeetState): string {
  return toBase64Url(
    JSON.stringify({
      s: [round6(state.sender.lat), round6(state.sender.lon)],
      t: state.target
        ? [
            round6(state.target.lat),
            round6(state.target.lon),
            state.target.name,
            state.target.id ?? null,
          ]
        : null,
      e: state.expiresAt,
    }),
  );
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export type MeetDecode =
  | { kind: "ok"; state: MeetState }
  | { kind: "expired"; state: MeetState }
  | { kind: "invalid" };

export function decodeMeetParam(
  raw: string | null,
  now: number = Date.now(),
): MeetDecode {
  if (!raw) return { kind: "invalid" };
  const text = fromBase64Url(raw.replace(/\s+/g, ""));
  if (!text) return { kind: "invalid" };
  try {
    const parsed = JSON.parse(text) as {
      s?: unknown;
      t?: unknown;
      e?: unknown;
    };
    if (
      !Array.isArray(parsed.s) ||
      typeof parsed.e !== "number" ||
      !Number.isFinite(parsed.e)
    ) {
      return { kind: "invalid" };
    }
    const [lat, lon] = parsed.s as number[];
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return { kind: "invalid" };
    }
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return { kind: "invalid" };
    let target: SharedTarget | undefined;
    if (Array.isArray(parsed.t)) {
      const [tLat, tLon, tName, tId] = parsed.t as [
        number,
        number,
        string,
        string | null,
      ];
      if (
        Number.isFinite(tLat) &&
        Number.isFinite(tLon) &&
        Math.abs(tLat) <= 90 &&
        Math.abs(tLon) <= 180
      ) {
        target = {
          lat: tLat,
          lon: tLon,
          name:
            typeof tName === "string" && tName.trim()
              ? tName.trim().slice(0, 200)
              : "Spati",
          id:
            typeof tId === "string" && tId.trim()
              ? tId.trim().slice(0, 100)
              : undefined,
        };
      }
    }
    const state: MeetState = {
      sender: { lat, lon },
      target,
      expiresAt: parsed.e,
    };
    return now > parsed.e
      ? { kind: "expired", state }
      : { kind: "ok", state };
  } catch {
    return { kind: "invalid" };
  }
}

export function buildMeetUrl(base: string, state: MeetState): string {
  const url = new URL(base);
  url.searchParams.set("meet", encodeMeetParam(state));
  url.searchParams.delete("t");
  return url.toString();
}
