import type { LateNightSetting } from "./confidence";
import type { ReduceMotionSetting } from "./motion";
import {
  cleanString,
  isFiniteNumber,
  isLatitude,
  isLongitude,
  isRecord,
} from "./validate";

/**
 * Everything personal lives on the device only: hidden reports,
 * favourite, notes, visit history and settings. No account, no sync.
 * Old cache keys are untouched, so saved Spatis still load.
 */

export interface Report {
  id: string;
  name: string;
  lat: number;
  lon: number;
  note: string;
  at: number;
}

export interface Visit {
  id: string;
  name: string;
  neighbourhood: string;
  /** Local calendar day, YYYY-MM-DD. One visit per place per day. */
  day: string;
}

export interface Settings {
  vibrate: boolean;
  sound: boolean;
  lateNight: LateNightSetting;
  cardOnly: boolean;
  /** Animation amount: auto follows the device, on always calms. */
  reduceMotion: ReduceMotionSetting;
}

export interface PersonalState {
  hidden: Report[];
  favouriteId: string | null;
  notes: Record<string, string>;
  visits: Visit[];
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  vibrate: true,
  sound: false,
  lateNight: "auto",
  cardOnly: false,
  reduceMotion: "auto",
};

export const EMPTY_PERSONAL: PersonalState = {
  hidden: [],
  favouriteId: null,
  notes: {},
  visits: [],
  settings: DEFAULT_SETTINGS,
};

const KEY = "spaeti-way.personal.v1";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

// Caps keep a corrupt or bloated store from slowing every load.
const MAX_REPORTS = 500;
const MAX_VISITS = 5000;
const MAX_NOTES = 500;

function cleanReport(value: unknown): Report | null {
  if (!isRecord(value)) return null;
  const id = cleanString(value.id, 100);
  const name = cleanString(value.name, 200);
  if (!id || !name || !isLatitude(value.lat) || !isLongitude(value.lon)) {
    return null;
  }
  return {
    id,
    name,
    lat: value.lat,
    lon: value.lon,
    note: typeof value.note === "string" ? value.note.slice(0, 1000) : "",
    at: isFiniteNumber(value.at) ? value.at : 0,
  };
}

function cleanVisit(value: unknown): Visit | null {
  if (!isRecord(value)) return null;
  const id = cleanString(value.id, 100);
  const name = cleanString(value.name, 200);
  const day =
    typeof value.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.day)
      ? value.day
      : null;
  if (!id || !name || !day) return null;
  return {
    id,
    name,
    neighbourhood: cleanString(value.neighbourhood, 100) ?? "",
    day,
  };
}

function cleanNotes(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const notes: Record<string, string> = {};
  for (const [key, note] of Object.entries(value).slice(0, MAX_NOTES)) {
    if (key === "__proto__" || key === "constructor") continue;
    if (typeof note === "string" && note.trim()) {
      notes[key.slice(0, 100)] = note.slice(0, 2000);
    }
  }
  return notes;
}

function cleanSettings(value: unknown): Settings {
  if (!isRecord(value)) return DEFAULT_SETTINGS;
  const triState = (v: unknown) => (v === "on" || v === "off" ? v : "auto");
  return {
    vibrate:
      typeof value.vibrate === "boolean"
        ? value.vibrate
        : DEFAULT_SETTINGS.vibrate,
    sound:
      typeof value.sound === "boolean" ? value.sound : DEFAULT_SETTINGS.sound,
    lateNight: triState(value.lateNight) as LateNightSetting,
    cardOnly:
      typeof value.cardOnly === "boolean"
        ? value.cardOnly
        : DEFAULT_SETTINGS.cardOnly,
    reduceMotion: triState(value.reduceMotion) as ReduceMotionSetting,
  };
}

export function loadPersonal(
  storage: Pick<Storage, "getItem"> = localStorage,
): PersonalState {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return EMPTY_PERSONAL;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return EMPTY_PERSONAL;
    return {
      hidden: Array.isArray(parsed.hidden)
        ? parsed.hidden
            .slice(0, MAX_REPORTS)
            .map(cleanReport)
            .filter((r): r is Report => r !== null)
        : [],
      favouriteId: cleanString(parsed.favouriteId, 100),
      notes: cleanNotes(parsed.notes),
      visits: Array.isArray(parsed.visits)
        ? parsed.visits
            .slice(-MAX_VISITS)
            .map(cleanVisit)
            .filter((v): v is Visit => v !== null)
        : [],
      settings: cleanSettings(parsed.settings),
    };
  } catch {
    return EMPTY_PERSONAL;
  }
}

export function savePersonal(
  state: PersonalState,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  try {
    storage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Personal data is a bonus, never a blocker.
  }
}

export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Adds a visit unless this place was already counted today. */
export function addVisit(visits: Visit[], visit: Visit): Visit[] {
  if (visits.some((v) => v.id === visit.id && v.day === visit.day)) {
    return visits;
  }
  return [...visits, visit];
}

/**
 * Current streak in days: consecutive days with at least one visit,
 * ending today, or yesterday if today has none yet (streak still
 * alive until midnight).
 */
export function visitStreak(visits: Visit[], today: Date = new Date()): number {
  const days = new Set(visits.map((v) => v.day));
  const cursor = new Date(today);
  if (!days.has(dayKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!days.has(dayKey(cursor))) return 0;
  }
  let streak = 0;
  while (days.has(dayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function neighbourhoodsCovered(visits: Visit[]): string[] {
  return [...new Set(visits.map((v) => v.neighbourhood).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b),
  );
}

/** Plain-text correction notes, ready to paste into an OSM note. */
export function exportReports(reports: Report[]): string {
  if (reports.length === 0) return "No reports saved.";
  const lines = reports.map((report) => {
    const when = new Date(report.at);
    const date = Number.isNaN(when.getTime())
      ? "unknown date"
      : when.toISOString().slice(0, 10);
    const note = report.note.trim() ? ` Note: ${report.note.trim()}` : "";
    return `- ${report.name} (${report.id}) at ${report.lat.toFixed(6)}, ${report.lon.toFixed(6)}, reported ${date}: not a Spati.${note}`;
  });
  return ["Spaeti Way correction notes", ...lines].join("\n");
}

const LAST_LOCATION_KEY = "spaeti-way.last-location.v1";

export interface LastLocation {
  lat: number;
  lon: number;
  at: number;
}

export function saveLastLocation(
  location: LastLocation,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  try {
    storage.setItem(LAST_LOCATION_KEY, JSON.stringify(location));
  } catch {
    // Ignore, see above.
  }
}

export function loadLastLocation(
  storage: Pick<Storage, "getItem"> = localStorage,
): LastLocation | null {
  try {
    const raw = storage.getItem(LAST_LOCATION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      !isLatitude(parsed.lat) ||
      !isLongitude(parsed.lon) ||
      !isFiniteNumber(parsed.at)
    ) {
      return null;
    }
    return { lat: parsed.lat, lon: parsed.lon, at: parsed.at };
  } catch {
    return null;
  }
}

export function ageLabel(at: number, now: number = Date.now()): string {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return "unknown age";
  const minutes = Math.max(0, Math.round((now - at) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export type { StorageLike };
