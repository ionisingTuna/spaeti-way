import { describe, expect, it, vi } from "vitest";
import { formatDistance, smoothHeading, walkingMinutes } from "./geo";
import { isOpenNow } from "./openingHours";
import { loadLastLocation, loadPersonal } from "./personal";
import { fetchPlaces, loadPlaceCache, parsePlaces, rankPlaces } from "./places";
import { decodeMeetParam, encodeMeetParam } from "./share";
import { fetchWithTimeout } from "./validate";
import { fetchWeather, loadWeatherCache, parseWeather } from "./weather";

const store = (entries: Record<string, string>) => ({
  getItem: (key: string) => entries[key] ?? null,
  setItem: vi.fn(),
});

describe("corrupt localStorage cannot crash the app", () => {
  it("drops malformed personal entries and keeps valid ones", () => {
    const state = loadPersonal(
      store({
        "spaeti-way.personal.v1": JSON.stringify({
          hidden: [
            { id: "node/1", name: "Good", lat: 52.52, lon: 13.4, note: "", at: 1 },
            { id: "node/2", name: "Bad lat", lat: "x", lon: 13.4 },
            null,
            { id: "node/3", name: "Off planet", lat: 999, lon: 13.4 },
          ],
          favouriteId: 42,
          notes: { "node/1": "nice", "node/2": 7, __proto__: "polluted" },
          visits: [
            { id: "node/1", name: "Good", neighbourhood: "Mitte", day: "2026-12-15" },
            { id: "node/2", name: "Bad day", neighbourhood: "", day: "yesterday" },
          ],
          settings: { vibrate: "yes", lateNight: "sometimes", sound: true },
        }),
      }),
    );
    expect(state.hidden.map((r) => r.id)).toEqual(["node/1"]);
    expect(state.favouriteId).toBeNull();
    expect(state.notes).toEqual({ "node/1": "nice" });
    expect(state.visits).toHaveLength(1);
    expect(state.settings.vibrate).toBe(true);
    expect(state.settings.sound).toBe(true);
    expect(state.settings.lateNight).toBe("auto");
  });

  it("rejects out of range last locations", () => {
    expect(
      loadLastLocation(
        store({
          "spaeti-way.last-location.v1": JSON.stringify({
            lat: 999,
            lon: 13.4,
            at: 1,
          }),
        }),
      ),
    ).toBeNull();
  });

  it("filters corrupt cached places and weather", () => {
    const places = loadPlaceCache(
      "park",
      { lat: 52.52, lon: 13.4 },
      store({
        "spaeti-way.places.park.52.520,13.400": JSON.stringify({
          places: [
            { id: "way/1", name: "Park", lat: 52.52, lon: 13.4 },
            { id: "way/2", name: "Broken", lat: null, lon: 13.4 },
          ],
        }),
      }),
    );
    expect(places?.map((p) => p.id)).toEqual(["way/1"]);

    expect(
      loadWeatherCache(
        store({
          "spaeti-way.weather.v1": JSON.stringify({
            tempC: "warm",
            code: 0,
            fetchedAt: 1,
          }),
        }),
      ),
    ).toBeNull();
  });
});

describe("untrusted network and link data", () => {
  it("parsePlaces skips NaN, out of range and non-string tags", () => {
    const places = parsePlaces(
      {
        elements: [
          { type: "node", id: 1, lat: Number.NaN, lon: 13.4, tags: {} },
          { type: "node", id: 2, lat: 52.52, lon: 999, tags: {} },
          { type: "node", id: 3, lat: 52.52, lon: 13.4, tags: { name: 5 } },
          null,
        ],
      },
      "atm",
    );
    expect(places).toHaveLength(1);
    expect(places[0].name).toBe("Cash machine");
  });

  it("rankPlaces returns empty for an invalid origin", () => {
    expect(
      rankPlaces(
        [{ id: "node/1", kind: "park", name: "P", lat: 52.52, lon: 13.4 }],
        { lat: Number.NaN, lon: 13.4 },
      ),
    ).toEqual([]);
  });

  it("parseWeather rejects NaN and impossible rain chances", () => {
    expect(
      parseWeather({
        current: { temperature_2m: Number.NaN, weather_code: 0 },
      }),
    ).toBeNull();
    const strip = parseWeather({
      current: { temperature_2m: 4, weather_code: 61, is_day: 1, time: "2026-12-16T10:00" },
      hourly: {
        time: ["2026-12-16T10:00"],
        precipitation_probability: [250],
      },
      daily: { sunset: ["2026-12-16T99:99"] },
    });
    expect(strip?.rainChancePct).toBeNull();
    expect(strip?.sunset).toBeNull();
  });

  it("meet links with an out of range target drop the target", () => {
    const raw = encodeMeetParam({
      sender: { lat: 52.52, lon: 13.4 },
      target: { lat: 999, lon: 13.4, name: "Nowhere" },
      expiresAt: Date.now() + 1000,
    });
    const decoded = decodeMeetParam(raw);
    expect(decoded.kind).toBe("ok");
    if (decoded.kind === "ok") expect(decoded.state.target).toBeUndefined();
  });

  it("impossible opening hours are unknown, not open", () => {
    expect(isOpenNow("Mo-Su 25:99-26:00", new Date("2026-12-16T12:00:00"))).toBeNull();
    expect(isOpenNow("Mo-Su 08:00-24:00", new Date("2026-12-16T23:00:00"))).toBe(true);
  });
});

describe("fetch deadlines", () => {
  it("fetchWithTimeout aborts a hung request", async () => {
    const hung = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );
    await expect(
      fetchWithTimeout(hung as typeof fetch, "https://example.invalid", {}, 10),
    ).rejects.toThrow("aborted");
  });

  it("fetchWeather gives up instead of hanging", async () => {
    const hung = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );
    vi.useFakeTimers();
    const pending = fetchWeather(
      { lat: 52.52, lon: 13.4 },
      hung as typeof fetch,
      store({}),
    );
    await vi.advanceTimersByTimeAsync(8001);
    await expect(pending).resolves.toBeNull();
    vi.useRealTimers();
  });

  it("fetchPlaces tries the second endpoint after a failure", async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          elements: [
            { type: "node", id: 1, lat: 52.52, lon: 13.4, tags: { name: "Park" } },
          ],
        }),
      });
    const places = await fetchPlaces(
      "park",
      { lat: 52.52, lon: 13.4 },
      1000,
      fetchFn as typeof fetch,
      store({}),
    );
    expect(places.map((p) => p.name)).toEqual(["Park"]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

describe("numeric guards", () => {
  it("handles NaN and negative inputs", () => {
    expect(formatDistance(-5)).toBe("unknown distance");
    expect(walkingMinutes(Number.NaN)).toBe(1);
    expect(smoothHeading(Number.NaN, 90)).toBe(90);
    expect(smoothHeading(0, 90, 5)).toBe(90);
  });
});
