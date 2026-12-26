import { describe, expect, it, vi } from "vitest";
import { formatDistance, smoothHeading, walkingMinutes } from "./geo";
import { isOpenNow } from "./openingHours";
import { loadLastLocation, loadPersonal, savePersonal } from "./personal";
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

  it("fetchPlaces retries when the first endpoint stalls after the headers", async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi.fn()
        .mockImplementationOnce(async (_url: string, init?: RequestInit) => ({
          ok: true,
          json: () => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
        }))
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ elements: [{ type: "node", id: 1, lat: 52.52, lon: 13.4 }] }),
        });
      const pending = fetchPlaces("toilets", { lat: 52.52, lon: 13.4 }, 1000, fetchFn as typeof fetch, store({}));
      await vi.advanceTimersByTimeAsync(15001);
      expect(fetchFn).toHaveBeenCalledTimes(2);
      await expect(pending).resolves.toEqual([expect.objectContaining({ kind: "toilets", id: "node/1" })]);
    } finally {
      vi.useRealTimers();
    }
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

describe("valid saved personal data is preserved", () => {
  it("keeps long notes, names and ids exactly", () => {
    const longNote = "worth remembering ".repeat(300);
    const longReportNote = "closed early again ".repeat(200);
    const longName = `Spaeti ${"with a very long name ".repeat(30)}`;
    const longId = `node/${"1".repeat(300)}`;
    const state = loadPersonal(
      store({
        "spaeti-way.personal.v1": JSON.stringify({
          hidden: [
            {
              id: longId,
              name: longName,
              lat: 52.52,
              lon: 13.4,
              note: longReportNote,
              at: 1,
            },
          ],
          favouriteId: longId,
          notes: { [longId]: longNote },
          visits: [],
          settings: {},
        }),
      }),
    );
    expect(state.hidden[0].id).toBe(longId);
    expect(state.hidden[0].name).toBe(longName);
    expect(state.hidden[0].note).toBe(longReportNote);
    expect(state.favouriteId).toBe(longId);
    expect(state.notes[longId]).toBe(longNote);
  });

  it("keeps collections larger than the old caps, dropping only corrupt entries", () => {
    const hidden = Array.from({ length: 600 }, (_, i) => ({
      id: `node/${i}`,
      name: `Place ${i}`,
      lat: 52.52,
      lon: 13.4,
      note: "",
      at: i,
    }));
    const notes = Object.fromEntries(
      Array.from({ length: 600 }, (_, i) => [`node/${i}`, `note ${i}`]),
    );
    const visits = Array.from({ length: 5001 }, (_, i) => ({
      id: `node/${i}`,
      name: `Place ${i}`,
      neighbourhood: "Mitte",
      day: "2026-12-15",
    }));
    const state = loadPersonal(
      store({
        "spaeti-way.personal.v1": JSON.stringify({
          hidden: [...hidden, { id: "node/bad", name: "Bad", lat: "x", lon: 1 }],
          favouriteId: null,
          notes: { ...notes, "node/bad": 7 },
          visits: [...visits, { id: "node/bad", name: "Bad", day: "nope" }],
          settings: {},
        }),
      }),
    );
    expect(state.hidden).toHaveLength(600);
    expect(Object.keys(state.notes)).toHaveLength(600);
    expect(state.visits).toHaveLength(5001);
    expect(state.hidden[599].id).toBe("node/599");
    expect(state.visits[5000].id).toBe("node/5000");
  });

  it("a settings save does not lose notes, collections or unknown fields", () => {
    const longNote = "do not lose me ".repeat(300);
    const backing: Record<string, string> = {
      "spaeti-way.personal.v1": JSON.stringify({
        hidden: [
          { id: "node/1", name: "Good", lat: 52.52, lon: 13.4, note: longNote, at: 1 },
        ],
        favouriteId: "node/1",
        notes: { "node/1": longNote },
        visits: [
          { id: "node/1", name: "Good", neighbourhood: "Mitte", day: "2026-12-15" },
        ],
        settings: { vibrate: false, futureSetting: "keep" },
        futureField: { keep: true },
      }),
    };
    const storage = {
      getItem: (key: string) => backing[key] ?? null,
      setItem: (key: string, value: string) => {
        backing[key] = value;
      },
    };
    const loaded = loadPersonal(storage);
    savePersonal(
      { ...loaded, settings: { ...loaded.settings, sound: true } },
      storage,
    );
    const reloaded = loadPersonal(storage);
    expect(reloaded.settings.sound).toBe(true);
    expect(reloaded.settings.vibrate).toBe(false);
    expect(reloaded.notes["node/1"]).toBe(longNote);
    expect(reloaded.hidden[0].note).toBe(longNote);
    expect(reloaded.visits).toHaveLength(1);
    expect(reloaded.favouriteId).toBe("node/1");
    expect(
      (reloaded.settings as unknown as Record<string, unknown>).futureSetting,
    ).toBe("keep");
    expect(
      (reloaded as unknown as Record<string, unknown>).futureField,
    ).toEqual({ keep: true });
  });
});
