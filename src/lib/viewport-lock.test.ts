import { describe, expect, it } from "vitest";
import indexHtml from "../../index.html?raw";

describe("mobile viewport lock", () => {
  it("locks the page shell so the body cannot scroll or pan", () => {
    expect(indexHtml).toContain("position: fixed");
    expect(indexHtml).toContain("overflow: hidden");
    expect(indexHtml).toContain("overscroll-behavior: none");
    expect(indexHtml).toContain("height: 100dvh");
  });

  it("scrolls only the inner content column, vertically", () => {
    expect(indexHtml).toContain("overflow-y: auto");
    expect(indexHtml).toContain("overflow-x: hidden");
    expect(indexHtml).toContain("overscroll-behavior: contain");
    expect(indexHtml).toContain("touch-action: pan-y pinch-zoom");
  });

  it("keeps pinch zoom available instead of disabling it", () => {
    expect(indexHtml).not.toContain("user-scalable=no");
    expect(indexHtml).not.toContain("maximum-scale");
  });

  it("warms up data endpoints and removes tap delay", () => {
    expect(indexHtml).toContain('rel="preconnect" href="https://overpass-api.de"');
    expect(indexHtml).toContain('rel="preconnect" href="https://api.open-meteo.com"');
    expect(indexHtml).toContain("touch-action: manipulation");
    expect(indexHtml).toContain("-webkit-tap-highlight-color: transparent");
  });
});
