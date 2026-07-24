import {
  LOW_VALUE_PRICE_THRESHOLD_CENTS,
  isLowValuePriceExcluded,
} from "../../supabase/functions/_shared/listing/low_value_guard";

describe("isLowValuePriceExcluded", () => {
  it("excludes prices strictly below the $0.99 threshold", () => {
    expect(isLowValuePriceExcluded(98)).toBe(true);
    expect(isLowValuePriceExcluded(1)).toBe(true);
    expect(isLowValuePriceExcluded(0)).toBe(true);
  });

  it("does not exclude at or above the threshold (recovery boundary)", () => {
    expect(isLowValuePriceExcluded(LOW_VALUE_PRICE_THRESHOLD_CENTS)).toBe(false);
    expect(isLowValuePriceExcluded(99)).toBe(false);
    expect(isLowValuePriceExcluded(100)).toBe(false);
    expect(isLowValuePriceExcluded(500000)).toBe(false);
  });

  it("never excludes a missing or non-finite price — nothing to judge", () => {
    expect(isLowValuePriceExcluded(null)).toBe(false);
    expect(isLowValuePriceExcluded(undefined)).toBe(false);
    expect(isLowValuePriceExcluded(Number.NaN)).toBe(false);
  });

  it("rejects negative prices too (defensive — should never occur upstream)", () => {
    expect(isLowValuePriceExcluded(-1)).toBe(true);
  });
});
