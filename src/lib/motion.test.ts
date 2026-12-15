import {
  anticipationDeg,
  arcLift,
  bumpUsage,
  chunk,
  derivePose,
  DOHERTY_MS,
  easeFollowThrough,
  easeSlowInOut,
  frequencyFactor,
  loadUsage,
  MIN_HIT_AREA_PX,
  planMotion,
  resolveReducedMotion,
  saveUsage,
  SNAPPY_MAX_MS,
  squashAt,
} from "./motion";
import {
  matchesSearch,
  normalizeSearchText,
  parseCoordinatePair,
  parseLooseNumber,
} from "./input";
import { decodeMeetParam, decodeTargetParam, readShareParams } from "./share";

describe("pose to pose (principle 4)", () => {
  it("has three readable key poses", () => {
    expect(derivePose({ hasTarget: false, distanceM: null })).toBe("searching");
    expect(derivePose({ hasTarget: true, distanceM: 320 })).toBe("locked");
    expect(derivePose({ hasTarget: true, distanceM: 50 })).toBe("arrived");
    expect(derivePose({ hasTarget: true, distanceM: 12 })).toBe("arrived");
  });
});

describe("snappy timing and frequency of use (principles 9 and 20)", () => {
  it("never animates a frequent action over the snappy cap", () => {
    for (const action of [
      "target-switch",
      "mode-switch",
      "filter",
      "toggle",
      "panel",
      "refresh",
      "find",
    ] as const) {
      const plan = planMotion({
        action,
        useCount: 0,
        reducedMotion: false,
        turnDeg: 170,
      });
      expect(plan.durationMs).toBeLessThanOrEqual(SNAPPY_MAX_MS);
      expect(plan.durationMs).toBeLessThan(DOHERTY_MS);
    }
  });

  it("animates less the more an action is used, then not at all", () => {
    const durations = [0, 3, 8, 20].map(
      (useCount) =>
        planMotion({ action: "filter", useCount, reducedMotion: false })
          .durationMs,
    );
    expect(durations[0]).toBeGreaterThan(durations[1]);
    expect(durations[1]).toBeGreaterThan(durations[2]);
    expect(durations[3]).toBe(0);
    expect(
      planMotion({ action: "filter", useCount: 50, reducedMotion: false })
        .animate,
    ).toBe(false);
    expect(frequencyFactor(0)).toBe(1);
    expect(frequencyFactor(100)).toBe(0);
  });

  it("target switches keep a short swing even when well used", () => {
    const plan = planMotion({
      action: "target-switch",
      useCount: 12,
      reducedMotion: false,
      turnDeg: 90,
    });
    expect(plan.animate).toBe(true);
    expect(plan.durationMs).toBeLessThan(150);
    expect(plan.anticipationMs).toBe(0);
  });
});

describe("reduced motion", () => {
  it("explicit setting wins, auto follows the device", () => {
    expect(resolveReducedMotion(true, "auto")).toBe(true);
    expect(resolveReducedMotion(false, "auto")).toBe(false);
    expect(resolveReducedMotion(false, "on")).toBe(true);
    expect(resolveReducedMotion(true, "off")).toBe(false);
  });

  it("reduced motion means instant state changes", () => {
    const plan = planMotion({
      action: "target-switch",
      useCount: 0,
      reducedMotion: true,
      turnDeg: 120,
    });
    expect(plan).toEqual({
      animate: false,
      durationMs: 0,
      anticipationMs: 0,
      overshootDeg: 0,
      squash: 0,
      arcPx: 0,
    });
  });
});

describe("anticipation, follow through, arcs, squash (principles 1, 2, 5, 7)", () => {
  it("winds up opposite the coming swing, only for a real turn", () => {
    const plan = planMotion({
      action: "target-switch",
      useCount: 0,
      reducedMotion: false,
      turnDeg: 90,
    });
    expect(plan.anticipationMs).toBeGreaterThan(0);
    expect(anticipationDeg(90, plan)).toBeLessThan(0);
    expect(anticipationDeg(-90, plan)).toBeGreaterThan(0);
    const small = planMotion({
      action: "target-switch",
      useCount: 0,
      reducedMotion: false,
      turnDeg: 5,
    });
    expect(small.anticipationMs).toBe(0);
    expect(anticipationDeg(5, small)).toBe(0);
  });

  it("overshoot grows with the turn and is capped", () => {
    const big = planMotion({
      action: "target-switch",
      useCount: 0,
      reducedMotion: false,
      turnDeg: 180,
    });
    expect(big.overshootDeg).toBeGreaterThan(0);
    expect(big.overshootDeg).toBeLessThanOrEqual(10);
    expect(big.arcPx).toBeGreaterThan(0);
    expect(big.arcPx).toBeLessThanOrEqual(14);
  });

  it("slow in and slow out is gentle at both ends", () => {
    expect(easeSlowInOut(0)).toBe(0);
    expect(easeSlowInOut(1)).toBe(1);
    expect(easeSlowInOut(0.5)).toBeCloseTo(0.5);
    expect(easeSlowInOut(0.1)).toBeLessThan(0.1);
    expect(easeSlowInOut(0.9)).toBeGreaterThan(0.9);
  });

  it("follow through overshoots, then settles exactly on target", () => {
    expect(easeFollowThrough(0)).toBeCloseTo(0);
    expect(easeFollowThrough(1)).toBe(1);
    const samples = [0.5, 0.7, 0.85, 0.95].map((t) => easeFollowThrough(t));
    expect(Math.max(...samples)).toBeGreaterThan(1);
  });

  it("arc lift peaks mid-swing and is zero at the ends", () => {
    expect(arcLift(0, 10)).toBe(0);
    expect(arcLift(1, 10)).toBeCloseTo(0);
    expect(arcLift(0.5, 10)).toBe(10);
  });

  it("squash stretches mid-swing and ends undistorted", () => {
    const mid = squashAt(0.5, 0.06);
    expect(mid.scaleY).toBeGreaterThan(1);
    expect(mid.scaleX).toBeLessThan(1);
    expect(squashAt(0, 0.06)).toEqual({ scaleX: 1, scaleY: 1 });
    expect(squashAt(1, 0.06)).toEqual({ scaleX: 1, scaleY: 1 });
  });
});

describe("Miller chunking and hit areas (principles 14 and 16)", () => {
  it("chunks into groups of five by default, never over seven", () => {
    expect(chunk([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toEqual([
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10],
    ]);
    expect(chunk([1, 2, 3], 99)).toEqual([[1, 2, 3]]);
    expect(MIN_HIT_AREA_PX).toBeGreaterThanOrEqual(48);
  });
});

describe("usage counter (principle 20 bookkeeping)", () => {
  it("bumps, caps, saves and reloads", () => {
    let counts = bumpUsage({}, "filter");
    counts = bumpUsage(counts, "filter");
    counts = bumpUsage(counts, "find");
    expect(counts).toEqual({ filter: 2, find: 1 });
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    saveUsage(counts, storage);
    expect(loadUsage(storage)).toEqual(counts);
    store.set("spaeti-way.usage.v1", "{not json");
    expect(loadUsage(storage)).toEqual({});
    store.set(
      "spaeti-way.usage.v1",
      JSON.stringify({ filter: 5000, find: "lots", panel: -2 }),
    );
    expect(loadUsage(storage)).toEqual({ filter: 999 });
  });
});

describe("Postel coordinate parsing (principle 18)", () => {
  it("parses loose numbers with comma decimals", () => {
    expect(parseLooseNumber("52,52")).toBeCloseTo(52.52);
    expect(parseLooseNumber(" 13.4050 ")).toBeCloseTo(13.405);
    expect(parseLooseNumber("+52.52°")).toBeCloseTo(52.52);
    expect(parseLooseNumber("-13,4")).toBeCloseTo(-13.4);
    expect(parseLooseNumber("banana")).toBeNull();
    expect(parseLooseNumber("")).toBeNull();
    expect(parseLooseNumber(null)).toBeNull();
  });

  it("accepts pasted pairs in the shapes people actually paste", () => {
    const berlin = { lat: 52.52, lon: 13.405 };
    for (const text of [
      "52.5200, 13.4050",
      "52,5200 13,4050",
      "52.52;13.405",
      "(52.52, 13.405)",
      "52.52 13.405",
      "52.52°N, 13.405°E",
      "13.405°E, 52.52°N",
      "lat=52.52 lon=13.405",
      "Latitude: 52,52, Longitude: 13,405",
      "  52.52 ,  13.405  ",
    ]) {
      const parsed = parseCoordinatePair(text);
      expect(parsed, text).not.toBeNull();
      expect(parsed?.lat, text).toBeCloseTo(berlin.lat, 2);
      expect(parsed?.lon, text).toBeCloseTo(berlin.lon, 2);
    }
  });

  it("swaps an impossible latitude instead of scolding", () => {
    expect(parseCoordinatePair("113.405, 52.52")).toEqual({
      lat: 52.52,
      lon: 113.405,
    });
    expect(parseCoordinatePair("999, 999")).toBeNull();
    expect(parseCoordinatePair("somewhere nice")).toBeNull();
    expect(parseCoordinatePair("")).toBeNull();
  });

  it("search ignores case, spaces and umlauts", () => {
    expect(matchesSearch("  neukolln ", "Neukölln")).toBe(true);
    expect(matchesSearch("schoeneberg", "Schöneberg")).toBe(true);
    expect(matchesSearch("KOEPENICK", "Köpenick")).toBe(true);
    expect(matchesSearch("mitte", "Wedding")).toBe(false);
    expect(matchesSearch("", "Mitte")).toBe(true);
    expect(normalizeSearchText("  Straße  ")).toBe("strasse");
  });
});

describe("Postel share params (principle 18)", () => {
  it("decodes messy target params", () => {
    expect(decodeTargetParam(" 52.5200 , 13.4050 , My+Spati ")?.name).toBe(
      "My Spati",
    );
    expect(decodeTargetParam("52.5200;13.4050;Semi Spati")?.lat).toBeCloseTo(
      52.52,
    );
    const commaDecimal = decodeTargetParam("52,5200,13,4050,Comma Spati");
    expect(commaDecimal?.lat).toBeCloseTo(52.52);
    expect(commaDecimal?.lon).toBeCloseTo(13.405);
    expect(commaDecimal?.name).toBe("Comma Spati");
    expect(decodeTargetParam("52.5200,13.4050")?.name).toBe("Shared Spati");
    expect(decodeTargetParam("not,coords")).toBeNull();
  });

  it("reads alias params and direct lat/lon", () => {
    const alias = readShareParams(
      new URLSearchParams("target=52.52,13.405,Alias%20Spati"),
    );
    expect(alias.target?.name).toBe("Alias Spati");
    const direct = readShareParams(
      new URLSearchParams("lat=52,52&lon=13,405&name=Direct+Spati"),
    );
    expect(direct.target?.lat).toBeCloseTo(52.52);
    expect(direct.target?.name).toBe("Direct Spati");
    const meet = readShareParams(new URLSearchParams("meetup=abc"));
    expect(meet.meet).toBe("abc");
    expect(readShareParams(new URLSearchParams("")).target).toBeNull();
  });

  it("meet params tolerate stray spaces", () => {
    expect(decodeMeetParam("  not base64!!  ").kind).toBe("invalid");
  });
});
