import type { LatLon } from "./geo";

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

export function decodeTargetParam(raw: string | null): SharedTarget | null {
  if (!raw) return null;
  const [latRaw, lonRaw, nameRaw, idRaw] = raw.split(",");
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  let name = "Shared Spati";
  let id: string | undefined;
  try {
    if (nameRaw) name = decodeURIComponent(nameRaw) || name;
    if (idRaw) id = decodeURIComponent(idRaw);
  } catch {
    return null;
  }
  return { lat, lon, name, id };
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
  const text = fromBase64Url(raw);
  if (!text) return { kind: "invalid" };
  try {
    const parsed = JSON.parse(text) as {
      s?: unknown;
      t?: unknown;
      e?: unknown;
    };
    if (!Array.isArray(parsed.s) || typeof parsed.e !== "number") {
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
      if (Number.isFinite(tLat) && Number.isFinite(tLon)) {
        target = {
          lat: tLat,
          lon: tLon,
          name: typeof tName === "string" && tName ? tName : "Spati",
          id: typeof tId === "string" ? tId : undefined,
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
