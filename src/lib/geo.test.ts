import {
  bearingDegrees,
  cardinalDirection,
  directionHint,
  distanceMeters,
  formatDistance,
  normalizeHeading,
  signedTurn,
  smoothHeading,
  walkingMinutes,
} from "./geo";

const ALEX = { lat: 52.5219, lon: 13.4132 };
const EAST = { lat: 52.5219, lon: 13.4232 };
const NORTH = { lat: 52.5319, lon: 13.4132 };

describe("distanceMeters", () => {
  it("is zero for the same point", () => {
    expect(distanceMeters(ALEX, ALEX)).toBe(0);
  });
  it("measures roughly 680 m for 0.01 degrees east in Berlin", () => {
    expect(distanceMeters(ALEX, EAST)).toBeGreaterThan(640);
    expect(distanceMeters(ALEX, EAST)).toBeLessThan(720);
  });
  it("measures roughly 1110 m for 0.01 degrees north", () => {
    expect(distanceMeters(ALEX, NORTH)).toBeGreaterThan(1080);
    expect(distanceMeters(ALEX, NORTH)).toBeLessThan(1140);
  });
});

describe("bearingDegrees", () => {
  it("points east as 90", () => {
    expect(bearingDegrees(ALEX, EAST)).toBeCloseTo(90, 0);
  });
  it("points north as 0", () => {
    expect(bearingDegrees(ALEX, NORTH)).toBeCloseTo(0, 0);
  });
  it("points south as 180", () => {
    expect(bearingDegrees(NORTH, ALEX)).toBeCloseTo(180, 0);
  });
});

describe("heading normalisation", () => {
  it("wraps into 0 to 360", () => {
    expect(normalizeHeading(370)).toBe(10);
    expect(normalizeHeading(-10)).toBe(350);
    expect(normalizeHeading(720)).toBe(0);
  });
  it("signedTurn takes the short way", () => {
    expect(signedTurn(350, 10)).toBe(20);
    expect(signedTurn(10, 350)).toBe(-20);
    expect(signedTurn(0, 180)).toBe(180);
  });
  it("smoothHeading crosses north without swinging through south", () => {
    const smoothed = smoothHeading(359, 1, 0.5);
    expect(Math.abs(signedTurn(smoothed, 0))).toBeLessThan(2);
  });
});

describe("labels", () => {
  it("cardinal directions", () => {
    expect(cardinalDirection(0)).toBe("north");
    expect(cardinalDirection(90)).toBe("east");
    expect(cardinalDirection(225)).toBe("south-west");
  });
  it("direction hints", () => {
    expect(directionHint(0)).toBe("Straight ahead");
    expect(directionHint(45)).toBe("Ahead to your right");
    expect(directionHint(-90)).toBe("To your left");
    expect(directionHint(180)).toBe("Behind you, turn around");
  });
  it("distance and walking time", () => {
    expect(formatDistance(240)).toBe("240 m");
    expect(formatDistance(1500)).toBe("1.5 km");
    expect(walkingMinutes(500)).toBe(6);
    expect(walkingMinutes(10)).toBe(1);
  });
});
