import { describe, expect, it } from "vitest";
import { budgetTone, formatBudget, sumBudgetRows, utcDay } from "./apiBudgets";

describe("apiBudgets", () => {
  it("sums PPT's buckets (BR-1.6)", () => {
    expect(sumBudgetRows([{ calls_used: 150, daily_cap: 2500 }, { calls_used: 5624, daily_cap: 8000 }])).toEqual({
      calls_used: 5774,
      daily_cap: 10500,
      tokens_available: null,
    });
  });
  it("keeps tokens, including zero", () => {
    expect(sumBudgetRows([{ calls_used: 1, daily_cap: 2, tokens_available: 0 }])?.tokens_available).toBe(0);
  });
  it("is null with no rows, so it can't read as zero", () => {
    expect(sumBudgetRows([])).toBeNull();
  });
  it.each([
    [69, "good"],
    [70, "warn"],
    [89, "warn"],
    [90, "errors"],
    [120, "errors"],
  ])("%i of 100 is %s", (used, tone) => expect(budgetTone(used, 100)).toBe(tone));
  it("formats usage, and has no percentage or tone for a zero cap", () => {
    expect(formatBudget(5774, 10500)).toBe("5,774 / 10,500 (55%)");
    expect(formatBudget(0, 0)).toBe("0 / 0");
    expect(budgetTone(0, 0)).toBeNull();
  });
  it("uses the UTC day (BR-1.7)", () => {
    expect(utcDay(new Date("2026-12-22T23:59:59Z"))).toBe("2026-12-22");
    expect(utcDay(new Date("2026-12-22T19:00:00-05:00"))).toBe("2026-12-23");
  });
});
