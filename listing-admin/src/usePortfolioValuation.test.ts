import { describe, expect, it } from "vitest";
import { combineUnitValueCents } from "./usePortfolioValuation";

describe("combineUnitValueCents", () => {
  it("takes the higher of TCG and sold when both present", () => {
    expect(combineUnitValueCents(500, 800)).toBe(800);
    expect(combineUnitValueCents(800, 500)).toBe(800);
  });

  it("falls back to whichever value is present", () => {
    expect(combineUnitValueCents(500, null)).toBe(500);
    expect(combineUnitValueCents(null, 500)).toBe(500);
  });

  it("returns null when both are missing", () => {
    expect(combineUnitValueCents(null, null)).toBeNull();
  });
});
