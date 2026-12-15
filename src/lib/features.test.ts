import {
  confidenceLabel,
  isLateNight,
  lateNightActive,
  openConfidence,
} from "./confidence";
import { latestCloseMinutes, opensLate } from "./openingHours";
import {
  filterCard,
  parseCardPayment,
  rankSpatis,
  sortRanked,
  type Spati,
} from "./spati";
import {
  buildMeetUrl,
  buildTargetUrl,
  decodeMeetParam,
  decodeTargetParam,
  encodeMeetParam,
  MEET_TTL_MS,
} from "./share";
import {
  addVisit,
  exportReports,
  neighbourhoodsCovered,
  visitStreak,
  type Visit,
} from "./personal";
import { facingCue, headingUnreliable, nearCue, tickIntervalMs } from "./cues";
import { ringFraction, ringPoint } from "./rings";
import { parseWeather, weatherSuggestion } from "./weather";
import { buildPlaceQuery, parsePlaces } from "./places";
import { decodePack, inBerlin } from "./pack";

// 2026-12-15 is a Tuesday.
const at = (h: number, m = 0) => new Date(2026, 11, 15, h, m);
const ALEX = { lat: 52.5219, lon: 13.4132 };

describe("open-now confidence", () => {
  it("labels confirmed, likely, maybe and closed", () => {
    expect(openConfidence("24/7", at(3))).toBe("open");
    expect(openConfidence(undefined, at(15))).toBe("likely");
    expect(openConfidence(undefined, at(2))).toBe("maybe");
    expect(openConfidence("Mo-Su 08:00-22:00", at(23))).toBe("closed");
    expect(confidenceLabel(undefined, at(15))).toContain("Likely open");
    expect(confidenceLabel("24/7", at(3))).toBe("Open 24/7");
  });
  it("latest close handles overnight and 24/7", () => {
    expect(latestCloseMinutes("Mo-Su 18:00-02:00")).toBe(1560);
    expect(latestCloseMinutes("24/7")).toBe(1440);
    expect(latestCloseMinutes(undefined)).toBeNull();
    expect(opensLate("Mo-Fr 08:00-23:30")).toBe(true);
    expect(opensLate("Mo-Fr 08:00-22:00")).toBe(false);
  });
});

describe("likely-open and late-night sorting", () => {
  const sample: Spati[] = [
    { id: "node/1", name: "Unknown Near", lat: 52.5228, lon: 13.4132 },
    {
      id: "node/2",
      name: "Confirmed Slightly Further",
      lat: 52.5229,
      lon: 13.4132,
      openingHours: "24/7",
    },
    {
      id: "node/3",
      name: "Closes 22:30",
      lat: 52.52262,
      lon: 13.4132,
      openingHours: "Mo-Su 08:00-22:30",
    },
  ];
  it("confirmed open beats unknown a touch nearer", () => {
    const sorted = sortRanked(rankSpatis(sample, ALEX, at(15)), at(15));
    // Both confirmed-open places outrank the unknown one, even though
    // the unknown one is nearer than the 24/7 place.
    expect(sorted.map((s) => s.name)).toEqual([
      "Closes 22:30",
      "Confirmed Slightly Further",
      "Unknown Near",
    ]);
  });
  it("late night pulls 24/7 first and pushes early closers back", () => {
    const sorted = sortRanked(rankSpatis(sample, ALEX, at(22, 15)), at(22, 15), true);
    expect(sorted[0].name).toBe("Confirmed Slightly Further");
    expect(sorted[sorted.length - 1].name).toBe("Closes 22:30");
  });
  it("late-night window and setting", () => {
    expect(isLateNight(at(22))).toBe(true);
    expect(isLateNight(at(4))).toBe(true);
    expect(isLateNight(at(21, 59))).toBe(false);
    expect(lateNightActive("auto", at(23))).toBe(true);
    expect(lateNightActive("off", at(23))).toBe(false);
    expect(lateNightActive("on", at(12))).toBe(true);
  });
});

describe("card payment parsing", () => {
  it("any yes wins, no needs evidence, else unknown", () => {
    expect(parseCardPayment({ "payment:visa": "yes" })).toBe("yes");
    expect(
      parseCardPayment({
        "payment:credit_cards": "no",
        "payment:debit_cards": "yes",
      }),
    ).toBe("yes");
    expect(
      parseCardPayment({
        "payment:credit_cards": "no",
        "payment:debit_cards": "no",
      }),
    ).toBe("no");
    expect(parseCardPayment({ "payment:cash": "yes" })).toBeUndefined();
    expect(parseCardPayment({})).toBeUndefined();
  });
  it("card filter keeps only listed card places", () => {
    const ranked = rankSpatis(
      [
        { id: "node/1", name: "Card", lat: 52.522, lon: 13.4132, card: "yes" },
        { id: "node/2", name: "Unknown", lat: 52.5221, lon: 13.4132 },
      ],
      ALEX,
      at(15),
    );
    expect(filterCard(ranked, true).map((s) => s.name)).toEqual(["Card"]);
    expect(filterCard(ranked, false)).toHaveLength(2);
  });
});

describe("share and meet links", () => {
  it("target link round-trips, including umlauts", () => {
    const url = buildTargetUrl("https://example.com/app?x=1", {
      lat: 52.52,
      lon: 13.41,
      name: "Späti am Görli",
      id: "node/42",
    });
    const param = new URL(url).searchParams.get("t");
    expect(decodeTargetParam(param)).toEqual({
      lat: 52.52,
      lon: 13.41,
      name: "Späti am Görli",
      id: "node/42",
    });
    expect(decodeTargetParam("junk")).toBeNull();
    expect(decodeTargetParam(null)).toBeNull();
  });
  it("meet link round-trips and expires", () => {
    const now = 1_700_000_000_000;
    const state = {
      sender: { lat: 52.52, lon: 13.41 },
      target: { lat: 52.521, lon: 13.411, name: "Späti", id: "node/7" },
      expiresAt: now + MEET_TTL_MS,
    };
    const url = buildMeetUrl("https://example.com/", state);
    const param = new URL(url).searchParams.get("meet");
    const decoded = decodeMeetParam(param, now);
    expect(decoded.kind).toBe("ok");
    if (decoded.kind === "ok") {
      expect(decoded.state.sender).toEqual(state.sender);
      expect(decoded.state.target?.name).toBe("Späti");
    }
    expect(decodeMeetParam(param, now + MEET_TTL_MS + 1).kind).toBe("expired");
    expect(decodeMeetParam("not-base64!!", now).kind).toBe("invalid");
    expect(decodeMeetParam(encodeMeetParam({ sender: { lat: 999, lon: 0 }, expiresAt: now + 1 }), now).kind).toBe("invalid");
  });
});

describe("history, streaks and reports", () => {
  const visit = (day: string, hood = "Mitte", id = "node/1"): Visit => ({
    id,
    name: "Spati",
    neighbourhood: hood,
    day,
  });
  it("one visit per place per day", () => {
    const visits = addVisit([visit("2026-12-15")], visit("2026-12-15"));
    expect(visits).toHaveLength(1);
    expect(addVisit(visits, visit("2026-12-15", "Mitte", "node/2"))).toHaveLength(2);
  });
  it("streak counts back from today or yesterday", () => {
    const visits = [visit("2026-12-13"), visit("2026-12-14"), visit("2026-12-15")];
    expect(visitStreak(visits, new Date(2026, 11, 15, 20))).toBe(3);
    expect(visitStreak(visits, new Date(2026, 11, 16, 9))).toBe(3);
    expect(visitStreak(visits, new Date(2026, 11, 17, 9))).toBe(0);
    expect(visitStreak([], new Date(2026, 11, 15))).toBe(0);
  });
  it("neighbourhoods covered are unique and sorted", () => {
    const visits = [
      visit("2026-12-15", "Wedding"),
      visit("2026-12-14", "Mitte"),
      visit("2026-12-13", "Wedding"),
    ];
    expect(neighbourhoodsCovered(visits)).toEqual(["Mitte", "Wedding"]);
  });
  it("report export is plain text with coordinates", () => {
    const text = exportReports([
      {
        id: "node/9",
        name: "Old Kiosk",
        lat: 52.52,
        lon: 13.41,
        note: "Now a bakery",
        at: Date.UTC(2026, 11, 15),
      },
    ]);
    expect(text).toContain("Old Kiosk (node/9)");
    expect(text).toContain("52.520000, 13.410000");
    expect(text).toContain("Now a bakery");
    expect(exportReports([])).toBe("No reports saved.");
  });
});

describe("cues and compass health", () => {
  it("facing cue fires once with hysteresis", () => {
    expect(facingCue(false, 10)).toEqual({ facing: true, cue: true });
    expect(facingCue(true, 20)).toEqual({ facing: true, cue: false });
    expect(facingCue(true, 40)).toEqual({ facing: false, cue: false });
    expect(facingCue(false, 40)).toEqual({ facing: false, cue: false });
    expect(facingCue(true, null)).toEqual({ facing: false, cue: false });
  });
  it("near cue fires once per target and re-arms", () => {
    expect(nearCue(null, "node/1", 40)).toEqual({ cuedFor: "node/1", cue: true });
    expect(nearCue("node/1", "node/1", 30).cue).toBe(false);
    expect(nearCue("node/1", "node/1", 200)).toEqual({ cuedFor: null, cue: false });
  });
  it("tick rate follows alignment", () => {
    expect(tickIntervalMs(0)).toBeLessThan(tickIntervalMs(90)!);
    expect(tickIntervalMs(90)).toBeLessThan(tickIntervalMs(180)!);
    expect(tickIntervalMs(null)).toBeNull();
  });
  it("jittery headings are flagged, steady ones are not", () => {
    const steady = [10, 11, 10, 12, 11, 10, 11, 12, 11, 10];
    const jumpy = [10, 80, 20, 140, 30, 200, 40, 90, 10, 160];
    expect(headingUnreliable(steady)).toBe(false);
    expect(headingUnreliable(jumpy)).toBe(true);
    expect(headingUnreliable([1, 2, 3])).toBe(false);
  });
});

describe("distance rings", () => {
  it("fractions are honest scale, clamped at the rim", () => {
    expect(ringFraction(100)).toBeCloseTo(0.2);
    expect(ringFraction(300)).toBeCloseTo(0.6);
    expect(ringFraction(500)).toBe(1);
    expect(ringFraction(2000)).toBe(1);
  });
  it("points land ahead, right and behind", () => {
    const ahead = ringPoint(250, 0);
    expect(ahead.x).toBeCloseTo(0);
    expect(ahead.y).toBeCloseTo(-0.5);
    const right = ringPoint(500, 90);
    expect(right.x).toBeCloseTo(1);
    expect(right.y).toBeCloseTo(0);
    expect(ringPoint(900, 180).clamped).toBe(true);
    expect(ringPoint(900, 180).y).toBeCloseTo(1);
  });
});

describe("weather strip", () => {
  const payload = {
    current: {
      temperature_2m: 4.6,
      weather_code: 61,
      is_day: 0,
      time: "2026-12-15T18:00",
    },
    hourly: {
      time: ["2026-12-15T18:00", "2026-12-15T19:00", "2026-12-15T20:00"],
      precipitation_probability: [20, 80, 40],
    },
    daily: { sunset: ["2026-12-15T15:53"] },
  };
  it("parses temperature, sunset and rain chance", () => {
    const strip = parseWeather(payload, at(18));
    expect(strip?.tempC).toBe(5);
    expect(strip?.sunset).toBe("15:53");
    expect(strip?.rainChancePct).toBe(80);
    expect(strip?.isDay).toBe(false);
    expect(weatherSuggestion(strip!)).toContain("closer Spati");
    expect(parseWeather({})).toBeNull();
    expect(parseWeather(null)).toBeNull();
  });
});

describe("secondary places and offline pack", () => {
  it("place queries target the right OSM tags", () => {
    expect(buildPlaceQuery("park", ALEX, 1000)).toContain("leisure");
    expect(buildPlaceQuery("toilets", ALEX, 1000)).toContain("amenity");
    expect(buildPlaceQuery("atm", ALEX, 1000)).toContain("atm");
  });
  it("parses places with fallback names", () => {
    const places = parsePlaces(
      {
        elements: [
          { type: "node", id: 1, lat: 52.52, lon: 13.41, tags: {} },
          {
            type: "way",
            id: 2,
            center: { lat: 52.53, lon: 13.42 },
            tags: { name: "Volkspark" },
          },
        ],
      },
      "park",
    );
    expect(places.map((p) => p.name)).toEqual(["Park", "Volkspark"]);
  });
  it("decodes pack tuples and knows Berlin bounds", () => {
    const pack = decodePack({
      generatedAt: "2026-12-15",
      spatis: [
        ["node/1", "A", 52.52, 13.41, "24/7", "Torstrasse 1", "Mitte", "yes"],
        ["node/2", "B", 52.53, 13.42],
      ],
    });
    expect(pack.count).toBe(2);
    expect(pack.spatis[0].card).toBe("yes");
    expect(pack.spatis[0].suburb).toBe("Mitte");
    expect(pack.spatis[1].openingHours).toBeUndefined();
    expect(inBerlin(ALEX)).toBe(true);
    expect(inBerlin({ lat: 53.55, lon: 9.99 })).toBe(false);
  });
});
