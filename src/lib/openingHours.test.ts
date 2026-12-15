import { isOpenNow, openLabel } from "./openingHours";

// 2026-12-15 is a Tuesday. 2026-12-20 is a Sunday.
const tue = (h: number, m = 0) => new Date(2026, 11, 15, h, m);
const sun = (h: number, m = 0) => new Date(2026, 11, 20, h, m);

describe("isOpenNow", () => {
  it("24/7 is always open", () => {
    expect(isOpenNow("24/7", tue(3))).toBe(true);
    expect(openLabel("24/7", tue(3))).toBe("Open 24/7");
  });
  it("unknown hours stay unknown", () => {
    expect(isOpenNow(undefined, tue(12))).toBeNull();
    expect(isOpenNow("Mo-Fr sunrise-sunset", tue(12))).toBeNull();
    expect(openLabel(undefined, tue(12))).toBe("Hours unknown");
  });
  it("simple daily range", () => {
    expect(isOpenNow("Mo-Su 08:00-22:00", tue(12))).toBe(true);
    expect(isOpenNow("Mo-Su 08:00-22:00", tue(23))).toBe(false);
    expect(isOpenNow("Mo-Su 08:00-22:00", tue(7, 59))).toBe(false);
  });
  it("weekday and weekend rules", () => {
    const hours = "Mo-Fr 07:00-23:00; Sa 08:00-23:00; Su 09:00-22:00";
    expect(isOpenNow(hours, tue(7, 30))).toBe(true);
    expect(isOpenNow(hours, sun(8, 30))).toBe(false);
    expect(isOpenNow(hours, sun(10))).toBe(true);
  });
  it("overnight ranges spill past midnight", () => {
    expect(isOpenNow("Mo-Su 18:00-02:00", tue(23))).toBe(true);
    expect(isOpenNow("Mo-Su 18:00-02:00", tue(1))).toBe(true);
    expect(isOpenNow("Mo-Su 18:00-02:00", tue(3))).toBe(false);
  });
  it("split hours and off days", () => {
    expect(isOpenNow("Mo-Sa 06:00-12:00,14:00-22:00", tue(13))).toBe(false);
    expect(isOpenNow("Mo-Sa 06:00-12:00,14:00-22:00", tue(15))).toBe(true);
    expect(isOpenNow("Mo-Sa 08:00-22:00; Su off", sun(12))).toBe(false);
  });
});
