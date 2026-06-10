import {
  nextActiveRefreshAtIso,
  nextSoldRefreshAtIso,
} from "../../supabase/functions/_shared/listing/market_refresh";

const DAY_MS = 24 * 60 * 60 * 1000;

function approxDaysFromNow(iso: string, days: number): boolean {
  const delta = new Date(iso).getTime() - Date.now();
  const expected = days * DAY_MS;
  // Allow ±500 ms for test execution time
  return Math.abs(delta - expected) < 500;
}

describe("nextActiveRefreshAtIso", () => {
  it("hot tier schedules 1 day ahead", () => {
    expect(approxDaysFromNow(nextActiveRefreshAtIso("hot"), 1)).toBe(true);
  });

  it("normal tier schedules 3 days ahead", () => {
    expect(approxDaysFromNow(nextActiveRefreshAtIso("normal"), 3)).toBe(true);
  });

  it("cold tier schedules 30 days ahead", () => {
    expect(approxDaysFromNow(nextActiveRefreshAtIso("cold"), 30)).toBe(true);
  });

  it("unknown tier falls back to normal (3 days)", () => {
    expect(approxDaysFromNow(nextActiveRefreshAtIso("mythic"), 3)).toBe(true);
  });

  it("null tier falls back to normal (3 days)", () => {
    expect(approxDaysFromNow(nextActiveRefreshAtIso(null), 3)).toBe(true);
  });

  it("undefined tier falls back to normal (3 days)", () => {
    expect(approxDaysFromNow(nextActiveRefreshAtIso(undefined), 3)).toBe(true);
  });

  it("returns a valid ISO string", () => {
    const result = nextActiveRefreshAtIso("hot");
    expect(() => new Date(result).toISOString()).not.toThrow();
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("is case-insensitive for tier names", () => {
    expect(approxDaysFromNow(nextActiveRefreshAtIso("HOT"), 1)).toBe(true);
    expect(approxDaysFromNow(nextActiveRefreshAtIso("Normal"), 3)).toBe(true);
    expect(approxDaysFromNow(nextActiveRefreshAtIso("COLD"), 30)).toBe(true);
  });
});

describe("nextSoldRefreshAtIso", () => {
  it("hot tier schedules 1 day ahead", () => {
    expect(approxDaysFromNow(nextSoldRefreshAtIso("hot"), 1)).toBe(true);
  });

  it("normal tier schedules 3 days ahead", () => {
    expect(approxDaysFromNow(nextSoldRefreshAtIso("normal"), 3)).toBe(true);
  });

  it("cold tier schedules 30 days ahead", () => {
    expect(approxDaysFromNow(nextSoldRefreshAtIso("cold"), 30)).toBe(true);
  });

  it("unknown tier falls back to normal (3 days)", () => {
    expect(approxDaysFromNow(nextSoldRefreshAtIso("vip"), 3)).toBe(true);
  });

  it("null tier falls back to normal (3 days)", () => {
    expect(approxDaysFromNow(nextSoldRefreshAtIso(null), 3)).toBe(true);
  });

  it("returns a date strictly after now", () => {
    const result = nextSoldRefreshAtIso("hot");
    expect(new Date(result).getTime()).toBeGreaterThan(Date.now());
  });
});
