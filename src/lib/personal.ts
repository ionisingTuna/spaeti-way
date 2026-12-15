import type { LateNightSetting } from "./confidence";
import type { ReduceMotionSetting } from "./motion";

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

export function loadPersonal(
  storage: Pick<Storage, "getItem"> = localStorage,
): PersonalState {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return EMPTY_PERSONAL;
    const parsed = JSON.parse(raw) as Partial<PersonalState>;
    return {
      hidden: Array.isArray(parsed.hidden) ? parsed.hidden : [],
      favouriteId:
        typeof parsed.favouriteId === "string" ? parsed.favouriteId : null,
      notes:
        parsed.notes && typeof parsed.notes === "object" ? parsed.notes : {},
      visits: Array.isArray(parsed.visits) ? parsed.visits : [],
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings ?? {}),
        reduceMotion:
          parsed.settings?.reduceMotion === "on" ||
          parsed.settings?.reduceMotion === "off"
            ? parsed.settings.reduceMotion
            : "auto",
      },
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
    const date = new Date(report.at).toISOString().slice(0, 10);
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
    const parsed = JSON.parse(raw) as LastLocation;
    if (!Number.isFinite(parsed.lat) || !Number.isFinite(parsed.lon)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function ageLabel(at: number, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export type { StorageLike };
