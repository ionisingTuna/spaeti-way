import type { LateNightSetting } from "./confidence";
import type { ReduceMotionSetting } from "./motion";
import { isFiniteNumber, isLatitude, isLongitude, isRecord } from "./validate";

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

/**
 * Saved personal data is the user's own, so validation here only
 * drops entries that are actually corrupt (wrong type, impossible
 * coordinates, bad day format). Valid entries are preserved exactly:
 * no length caps on notes or names and no count caps on collections.
 * Truncating on load would become permanent data loss on the next
 * save, for example when a settings toggle rewrites the whole state.
 * localStorage itself bounds the total size.
 */
function savedString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** Unknown fields from older or newer versions ride along untouched. */
function preservedExtras(
  value: Record<string, unknown>,
): Record<string, unknown> {
  const extras: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }
    extras[key] = entry;
  }
  return extras;
}

function cleanReport(value: unknown): Report | null {
  if (!isRecord(value)) return null;
  const id = savedString(value.id);
  const name = savedString(value.name);
  if (!id || !name || !isLatitude(value.lat) || !isLongitude(value.lon)) {
    return null;
  }
  return {
    ...preservedExtras(value),
    id,
    name,
    lat: value.lat,
    lon: value.lon,
    note: typeof value.note === "string" ? value.note : "",
    at: isFiniteNumber(value.at) ? value.at : 0,
  };
}

function cleanVisit(value: unknown): Visit | null {
  if (!isRecord(value)) return null;
  const id = savedString(value.id);
  const name = savedString(value.name);
  const day =
    typeof value.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.day)
      ? value.day
      : null;
  if (!id || !name || !day) return null;
  return {
    ...preservedExtras(value),
    id,
    name,
    neighbourhood:
      typeof value.neighbourhood === "string" ? value.neighbourhood : "",
    day,
  };
}

function cleanNotes(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const notes: Record<string, string> = {};
  for (const [key, note] of Object.entries(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }
    if (typeof note === "string") {
      notes[key] = note;
    }
  }
  return notes;
}

function cleanSettings(value: unknown): Settings {
  if (!isRecord(value)) return DEFAULT_SETTINGS;
  const triState = (v: unknown) => (v === "on" || v === "off" ? v : "auto");
  return {
    ...preservedExtras(value),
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
      ...preservedExtras(parsed),
      hidden: Array.isArray(parsed.hidden)
        ? parsed.hidden
            .map(cleanReport)
            .filter((r): r is Report => r !== null)
        : [],
      favouriteId: savedString(parsed.favouriteId),
      notes: cleanNotes(parsed.notes),
      visits: Array.isArray(parsed.visits)
        ? parsed.visits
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
