import { is24h, isOpenNow, opensLate } from "./openingHours";

/**
 * How sure we are a place is open right now, in plain words.
 * Most Berlin Spatis have no hours in OpenStreetMap, so "unknown"
 * splits by time of day: likely open in the daytime and evening,
 * a gamble in the small hours.
 */
export type OpenConfidence = "open" | "likely" | "maybe" | "closed";

export function openConfidence(
  openingHours: string | undefined | null,
  now: Date = new Date(),
): OpenConfidence {
  const open = isOpenNow(openingHours, now);
  if (open === true) return "open";
  if (open === false) return "closed";
  const hour = now.getHours();
  // 07:00 to 22:59 a Berlin Spati with no listed hours is very
  // probably open. After that it is genuinely uncertain.
  return hour >= 7 && hour < 23 ? "likely" : "maybe";
}

export function confidenceLabel(
  openingHours: string | undefined | null,
  now: Date = new Date(),
): string {
  if (is24h(openingHours)) return "Open 24/7";
  switch (openConfidence(openingHours, now)) {
    case "open":
      return "Open now (hours listed)";
    case "likely":
      return "Likely open (hours not listed)";
    case "maybe":
      return "Might be open (hours not listed)";
    case "closed":
      return "Closed now (hours listed)";
  }
}

/**
 * Distance multiplier for sorting. Confirmed open counts at face
 * value; uncertain places are pushed a bit further away on paper so
 * a slightly longer walk to a sure thing wins. In late-night mode,
 * places known to open late or around the clock get a strong pull,
 * and places known to close before 23:00 are pushed back hard.
 */
export function sortFactor(
  openingHours: string | undefined | null,
  now: Date = new Date(),
  lateNight = false,
): number {
  const confidence = openConfidence(openingHours, now);
  if (lateNight) {
    if (is24h(openingHours)) return 0.5;
    if (confidence === "open" && opensLate(openingHours)) return 0.6;
    if (confidence === "open") return 1.6; // open, but closes soon-ish
    if (confidence === "closed") return 3;
    return 1.0; // unknown hours: classic Spati gamble, keep neutral
  }
  switch (confidence) {
    case "open":
      return 1;
    case "likely":
      return 1.15;
    case "maybe":
      return 1.35;
    case "closed":
      return 2;
  }
}

/** Late-night mode window: 22:00 to 04:59 local time. */
export function isLateNight(now: Date = new Date()): boolean {
  const hour = now.getHours();
  return hour >= 22 || hour < 5;
}

export type LateNightSetting = "auto" | "on" | "off";

export function lateNightActive(
  setting: LateNightSetting,
  now: Date = new Date(),
): boolean {
  if (setting === "on") return true;
  if (setting === "off") return false;
  return isLateNight(now);
}
