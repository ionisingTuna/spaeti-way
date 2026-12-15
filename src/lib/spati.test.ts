import {
  buildOverpassQuery,
  filterOpenNow,
  fetchSpatis,
  loadCache,
  parseOverpass,
  rankSpatis,
  saveCache,
  type Spati,
} from "./spati";

const ALEX = { lat: 52.5219, lon: 13.4132 };
const tueNoon = new Date(2026, 11, 15, 12, 0);

const sample: Spati[] = [
  { id: "node/1", name: "Far Spati", lat: 52.5319, lon: 13.4132 },
  {
    id: "node/2",
    name: "Near Open",
    lat: 52.5229,
    lon: 13.4132,
    openingHours: "24/7",
  },
  {
    id: "node/3",
    name: "Near Closed",
    lat: 52.5224,
    lon: 13.4132,
    openingHours: "Mo-Su 18:00-23:00",
  },
];

describe("rankSpatis", () => {
  it("sorts nearest first with bearing and open state", () => {
    const ranked = rankSpatis(sample, ALEX, tueNoon);
    expect(ranked.map((s) => s.name)).toEqual([
      "Near Closed",
      "Near Open",
      "Far Spati",
    ]);
    expect(ranked[0].bearingDeg).toBeCloseTo(0, 0);
    expect(ranked[1].open).toBe(true);
    expect(ranked[0].open).toBe(false);
    expect(ranked[2].open).toBeNull();
  });
  it("open-now filter drops known closed, keeps unknown", () => {
    const ranked = rankSpatis(sample, ALEX, tueNoon);
    expect(filterOpenNow(ranked, true).map((s) => s.name)).toEqual([
      "Near Open",
      "Far Spati",
    ]);
    expect(filterOpenNow(ranked, false)).toHaveLength(3);
  });
});

describe("Overpass", () => {
  it("query asks for convenience and kiosk around the centre", () => {
    const query = buildOverpassQuery(ALEX, 2000);
    expect(query).toContain("convenience|kiosk");
    expect(query).toContain("around:2000,52.5219,13.4132");
  });
  it("parses nodes and way centres, skips broken entries", () => {
    const parsed = parseOverpass({
      elements: [
        {
          type: "node",
          id: 1,
          lat: 52.52,
          lon: 13.41,
          tags: {
            name: "Spati Eins",
            opening_hours: "24/7",
            "addr:street": "Torstrasse",
            "addr:housenumber": "1",
          },
        },
        {
          type: "way",
          id: 2,
          center: { lat: 52.53, lon: 13.42 },
          tags: {},
        },
        { type: "node", id: 3, tags: { name: "No coords" } },
        { type: "node", id: 1, lat: 52.52, lon: 13.41, tags: {} },
      ],
    });
    expect(parsed).toHaveLength(2);
    expect(parsed[0].name).toBe("Spati Eins");
    expect(parsed[0].street).toBe("Torstrasse 1");
    expect(parsed[1].name).toBe("Spati");
    expect(parseOverpass(null)).toEqual([]);
    expect(parseOverpass({})).toEqual([]);
  });
});

describe("cache", () => {
  it("round-trips through storage", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    saveCache(ALEX, 2000, sample, storage);
    const loaded = loadCache(storage);
    expect(loaded?.spatis).toHaveLength(3);
    expect(loaded?.radiusM).toBe(2000);
  });
  it("corrupt cache reads as empty", () => {
    const storage = { getItem: () => "not json" };
    expect(loadCache(storage)).toBeNull();
  });
});


describe("live shop data", () => {
  it("tries a Berlin service first and skips an XHTML error even with status 200", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("<?xml version='1.0'?><error>Temporary outage</error>", { status: 200 }))
      .mockResolvedValueOnce(Response.json({ elements: [{ type: "node", id: 1, lat: 52.52, lon: 13.42 }] }));
    const shops = await fetchSpatis(ALEX, 2000, fetcher);
    expect(shops).toHaveLength(1);
    expect(fetcher.mock.calls[0][0]).toContain("bbbike.org");
    expect(fetcher.mock.calls[1][0]).toContain("private.coffee");
  });
  it("gives a readable service error and never treats an error payload as no shops", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ remark: "query timed out", elements: [] }))
      .mockResolvedValueOnce(new Response("<html>502</html>", { status: 502 }));
    await expect(fetchSpatis(ALEX, 2000, fetcher)).rejects.toThrow("Live shop data is temporarily unavailable.");
  });
});
