import { describe, expect, it } from "vitest";
import { signedTurn } from "./geo";
import { lerpAngle, smoothingAlpha, stepSmoothedHeading } from "./compass";

describe("lerpAngle", () => {
  it("interpolates along the shortest arc", () => {
    expect(lerpAngle(10, 50, 0.5)).toBeCloseTo(30);
    expect(lerpAngle(50, 10, 0.5)).toBeCloseTo(30);
  });

  it("crosses north the short way, 359 to 1 via 0", () => {
    expect(Math.abs(signedTurn(lerpAngle(359, 1, 0.5), 0))).toBeLessThan(0.001);
    expect(Math.abs(signedTurn(lerpAngle(350, 10, 0.25), 355))).toBeLessThan(0.001);
  });

  it("clamps t and survives nonsense", () => {
    expect(lerpAngle(10, 50, 2)).toBeCloseTo(50);
    expect(lerpAngle(10, 50, -1)).toBeCloseTo(10);
    expect(lerpAngle(10, 50, Number.NaN)).toBeCloseTo(10);
  });
});

describe("smoothingAlpha", () => {
  it("is frame-rate independent: two half steps equal one full step", () => {
    const full = smoothingAlpha(32, 120);
    const half = smoothingAlpha(16, 120);
    expect(1 - (1 - half) * (1 - half)).toBeCloseTo(full, 10);
  });

  it("handles zero and invalid deltas", () => {
    expect(smoothingAlpha(0, 120)).toBe(0);
    expect(smoothingAlpha(-5, 120)).toBe(0);
    expect(smoothingAlpha(Number.NaN, 120)).toBe(0);
    expect(smoothingAlpha(16, 0)).toBe(1);
  });
});

describe("stepSmoothedHeading", () => {
  it("eases towards the target without overshooting", () => {
    let heading = 0;
    let previousGap = 90;
    for (let frame = 0; frame < 120; frame += 1) {
      const step = stepSmoothedHeading(heading, 90, 16);
      heading = step.heading;
      const gap = Math.abs(signedTurn(heading, 90));
      expect(gap).toBeLessThanOrEqual(previousGap);
      previousGap = gap;
      if (step.settled) break;
    }
    expect(heading).toBeCloseTo(90);
  });

  it("crosses the 359 to 0 wrap the short way", () => {
    const step = stepSmoothedHeading(359, 2, 16);
    // Moves forwards through north, never backwards through south.
    expect(signedTurn(359, step.heading)).toBeGreaterThan(0);
    expect(signedTurn(359, step.heading)).toBeLessThan(3);
  });

  it("settles and snaps inside the deadband", () => {
    const step = stepSmoothedHeading(45.02, 45, 16);
    expect(step.settled).toBe(true);
    expect(step.heading).toBe(45);
  });

  it("big turns catch up faster than small jitter", () => {
    const big = stepSmoothedHeading(0, 120, 16);
    const small = stepSmoothedHeading(0, 4, 16);
    const bigFraction = Math.abs(signedTurn(0, big.heading)) / 120;
    const smallFraction = Math.abs(signedTurn(0, small.heading)) / 4;
    expect(bigFraction).toBeGreaterThan(smallFraction);
  });

  it("a jumpy sensor still produces a calm display heading", () => {
    // Sensor alternating plus/minus 6 degrees around north at 10 Hz,
    // display stepping at 60 fps: display should stay near north.
    let display = 0;
    for (let frame = 0; frame < 180; frame += 1) {
      const sensor = Math.floor(frame / 6) % 2 === 0 ? 354 : 6;
      display = stepSmoothedHeading(display, sensor, 16).heading;
      expect(Math.abs(signedTurn(display, 0))).toBeLessThan(4);
    }
  });

  it("invalid current heading snaps to the target", () => {
    const step = stepSmoothedHeading(Number.NaN, 200, 16);
    expect(step).toEqual({ heading: 200, settled: true });
  });
});
