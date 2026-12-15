import type { LatLon } from "./geo";

/**
 * Sun and weather strip from Open-Meteo: free, no key, no account.
 * Only a rounded position is sent (2 decimal places, about 1 km),
 * which is plenty for weather. Last result is cached on device so
 * the strip still shows something offline, labelled as saved.
 */

export interface WeatherStrip {
  tempC: number;
  /** WMO weather code from Open-Meteo. */
  code: number;
  isDay: boolean;
  sunset: string | null; // local HH:MM
  rainChancePct: number | null;
  fetchedAt: number;
}

export function weatherUrl(at: LatLon): string {
  const lat = at.lat.toFixed(2);
  const lon = at.lon.toFixed(2);
  return (
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    "&current=temperature_2m,weather_code,is_day" +
    "&hourly=precipitation_probability" +
    "&daily=sunset&forecast_days=1&timezone=auto"
  );
}

export function parseWeather(
  payload: unknown,
  now: Date = new Date(),
): WeatherStrip | null {
  const data = payload as {
    current?: {
      temperature_2m?: number;
      weather_code?: number;
      is_day?: number;
      time?: string;
    };
    hourly?: { time?: string[]; precipitation_probability?: number[] };
    daily?: { sunset?: string[] };
  };
  const current = data?.current;
  if (
    !current ||
    typeof current.temperature_2m !== "number" ||
    typeof current.weather_code !== "number"
  ) {
    return null;
  }
  const sunsetRaw = data.daily?.sunset?.[0];
  const sunset =
    typeof sunsetRaw === "string" && sunsetRaw.includes("T")
      ? sunsetRaw.slice(11, 16)
      : null;
  let rainChancePct: number | null = null;
  const times = data.hourly?.time ?? [];
  const probs = data.hourly?.precipitation_probability ?? [];
  // Rain chance over the next 3 hours from the current hour.
  const currentHour = (current.time ?? "").slice(0, 13);
  const start = Math.max(0, times.findIndex((t) => t.slice(0, 13) >= currentHour));
  const window = probs.slice(start, start + 3).filter((p) => typeof p === "number");
  if (window.length > 0) rainChancePct = Math.max(...window);
  return {
    tempC: Math.round(current.temperature_2m),
    code: current.weather_code,
    isDay: current.is_day !== 0,
    sunset,
    rainChancePct,
    fetchedAt: now.getTime(),
  };
}

export function weatherWords(code: number): string {
  if (code === 0) return "Clear";
  if (code <= 2) return "Mostly clear";
  if (code === 3) return "Overcast";
  if (code === 45 || code === 48) return "Foggy";
  if (code >= 51 && code <= 57) return "Drizzle";
  if (code >= 61 && code <= 67) return "Rain";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return "Showers";
  if (code >= 95) return "Thunderstorm";
  return "Weather";
}

export function isWet(code: number): boolean {
  return (
    (code >= 51 && code <= 67) ||
    (code >= 71 && code <= 77) ||
    (code >= 80 && code <= 82) ||
    code >= 95
  );
}

/** One plain suggestion, rain-aware. Null when nothing useful to say. */
export function weatherSuggestion(strip: WeatherStrip): string | null {
  if (isWet(strip.code)) return "Wet out there. The closer Spati wins.";
  if (strip.rainChancePct !== null && strip.rainChancePct >= 60) {
    return `Rain likely soon (${strip.rainChancePct}%). Do not walk far.`;
  }
  if (!strip.isDay) return "Dark out. Late-night places are sorted first after 22:00.";
  return null;
}

const CACHE_KEY = "spaeti-way.weather.v1";

export function loadWeatherCache(
  storage: Pick<Storage, "getItem"> = localStorage,
): WeatherStrip | null {
  try {
    const raw = storage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WeatherStrip;
    return typeof parsed.tempC === "number" ? parsed : null;
  } catch {
    return null;
  }
}

export async function fetchWeather(
  at: LatLon,
  fetchFn: typeof fetch = fetch,
  storage: Pick<Storage, "setItem"> = localStorage,
): Promise<WeatherStrip | null> {
  try {
    const response = await fetchFn(weatherUrl(at));
    if (!response.ok) return null;
    const strip = parseWeather(await response.json());
    if (strip) {
      try {
        storage.setItem(CACHE_KEY, JSON.stringify(strip));
      } catch {
        // Cache is a bonus.
      }
    }
    return strip;
  } catch {
    return null;
  }
}
