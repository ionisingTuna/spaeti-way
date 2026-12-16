/**
 * Minimal OpenStreetMap opening_hours parser.
 * Returns true (open), false (closed) or null (unknown / too complex).
 * Handles the shapes Spatis actually use in Berlin:
 *   24/7
 *   Mo-Su 08:00-22:00
 *   Mo-Fr 07:00-23:00; Sa 08:00-23:00; Su 09:00-22:00
 *   Mo-Su 18:00-02:00        (overnight)
 *   Mo-Sa 06:00-12:00,14:00-22:00
 *   Su off
 */

const DAY_INDEX: Record<string, number> = {
  Su: 0,
  Mo: 1,
  Tu: 2,
  We: 3,
  Th: 4,
  Fr: 5,
  Sa: 6,
};
// Monday-first order for ranges like Mo-Fr and Fr-Mo.
const DAY_ORDER = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function parseDays(spec: string): Set<number> | null {
  const days = new Set<number>();
  for (const part of spec.split(",")) {
    const trimmed = part.trim();
    const range = trimmed.match(/^([A-Z][a-z])-([A-Z][a-z])$/);
    if (range) {
      const start = DAY_ORDER.indexOf(range[1]);
      const end = DAY_ORDER.indexOf(range[2]);
      if (start < 0 || end < 0) return null;
      let i = start;
      for (;;) {
        days.add(DAY_INDEX[DAY_ORDER[i]]);
        if (i === end) break;
        i = (i + 1) % 7;
      }
    } else if (trimmed in DAY_INDEX) {
      days.add(DAY_INDEX[trimmed]);
    } else {
      return null;
    }
  }
  return days;
}

interface Rule {
  days: Set<number> | null; // null means every day
  ranges: Array<[number, number]>; // minutes from midnight, end may exceed 1440
  off: boolean;
}

function parseRule(raw: string): Rule | null {
  const text = raw.trim();
  if (!text) return null;
  if (text === "24/7") {
    return { days: null, ranges: [[0, 1440]], off: false };
  }
  // Split optional day spec from the time spec.
  const match = text.match(
    /^(?:((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:,(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)\s+)?(.+)$/,
  );
  if (!match) return null;
  const days = match[1] ? parseDays(match[1]) : null;
  if (match[1] && days === null) return null;
  const rest = match[2].trim();
  if (rest === "off" || rest === "closed") {
    return { days, ranges: [], off: true };
  }
  if (rest === "24/7") {
    return { days, ranges: [[0, 1440]], off: false };
  }
  const ranges: Array<[number, number]> = [];
  for (const part of rest.split(",")) {
    const time = part.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    if (!time) return null;
    const startHour = Number(time[1]);
    const startMinute = Number(time[2]);
    const endHour = Number(time[3]);
    const endMinute = Number(time[4]);
    // Reject impossible clocks like 25:99 instead of treating them
    // as open. 24:00 is allowed only as a closing time.
    if (
      startHour > 23 ||
      startMinute > 59 ||
      endHour > 24 ||
      endMinute > 59 ||
      (endHour === 24 && endMinute !== 0)
    ) {
      return null;
    }
    const start = startHour * 60 + startMinute;
    let end = endHour * 60 + endMinute;
    if (end <= start) end += 1440; // overnight, e.g. 18:00-02:00
    ranges.push([start, end]);
  }
  return { days, ranges, off: false };
}

export function isOpenNow(
  openingHours: string | undefined | null,
  now: Date = new Date(),
): boolean | null {
  if (!openingHours) return null;
  const rules: Rule[] = [];
  for (const raw of openingHours.split(";")) {
    const rule = parseRule(raw);
    if (rule === null) return null; // too complex, say unknown
    rules.push(rule);
  }
  if (rules.length === 0) return null;

  const day = now.getDay();
  const minutes = now.getHours() * 60 + now.getMinutes();
  // Check today, plus yesterday for overnight ranges spilling past midnight.
  for (const [checkDay, minuteOffset] of [
    [day, 0],
    [(day + 6) % 7, 1440],
  ] as const) {
    let sawApplicableRule = false;
    for (const rule of rules) {
      if (rule.days !== null && !rule.days.has(checkDay)) continue;
      sawApplicableRule = true;
      if (rule.off) continue;
      for (const [start, end] of rule.ranges) {
        const m = minutes + minuteOffset;
        if (m >= start && m < end) return true;
      }
    }
    // An "off" rule for today with no matching open range means closed.
    if (minuteOffset === 0 && sawApplicableRule) {
      const offToday = rules.some(
        (r) => r.off && (r.days === null || r.days.has(day)),
      );
      if (offToday) return false;
    }
  }
  return false;
}

export function openLabel(
  openingHours: string | undefined | null,
  now: Date = new Date(),
): string {
  const open = isOpenNow(openingHours, now);
  if (open === true) {
    return openingHours?.trim() === "24/7" ? "Open 24/7" : "Open now";
  }
  if (open === false) return "Closed now";
  return "Hours unknown";
}

/** True when the hours string means open around the clock. */
export function is24h(openingHours: string | undefined | null): boolean {
  return openingHours?.trim() === "24/7";
}

/**
 * Latest closing time in minutes from midnight across all rules, where
 * overnight closes count past 1440 (02:00 close is 1560). Null when the
 * hours are missing or too complex to parse. 24/7 returns 1440.
 */
export function latestCloseMinutes(
  openingHours: string | undefined | null,
): number | null {
  if (!openingHours) return null;
  let latest: number | null = null;
  for (const raw of openingHours.split(";")) {
    const rule = parseRule(raw);
    if (rule === null) return null;
    for (const [, end] of rule.ranges) {
      latest = latest === null ? end : Math.max(latest, end);
    }
  }
  return latest;
}

/** Open late: 24/7, or closes at 23:00 or later (overnight counts). */
export function opensLate(openingHours: string | undefined | null): boolean {
  if (is24h(openingHours)) return true;
  const latest = latestCloseMinutes(openingHours);
  return latest !== null && latest >= 23 * 60;
}
