import { describe, expect, it } from "vitest";
import { soldSourceLabel, summarizeFreshness, type SoldSourceStat } from "./soldFreshness";

const stat = (source: string, total: number, fresh: number, stale: number, empty: number, pricedStale: number): SoldSourceStat => ({
  source,
  total,
  fresh_7d: fresh,
  aging_21d: total - fresh - stale,
  stale_21d: stale,
  empty_placeholders: empty,
  priced_stale_21d: pricedStale,
  most_recent_updated_at: null,
});

describe("soldFreshness", () => {
  it("counts priced sources only (BR-1.8; prod on 2026-12-23)", () => {
    const { priced, stalePct } = summarizeFreshness([
      stat("pricecharting", 12781, 8548, 597, 0, 597),
      stat("legacy", 9922, 220, 9558, 9920, 2),
      stat("browse_estimate", 4402, 784, 1100, 0, 1100),
      stat("observed", 94, 89, 0, 0, 0),
    ]);
    expect(priced).toBe(17277);
    expect(stalePct).toBeCloseTo(9.82, 2);
  });
  it("leaves a named source's empty rows out of the total", () => {
    expect(summarizeFreshness([stat("observed", 10, 4, 2, 2, 2)])).toEqual({ priced: 8, stalePct: 25 });
  });
  it("has no percentage with nothing priced", () => {
    expect(summarizeFreshness([]).stalePct).toBeNull();
    expect(summarizeFreshness([stat("legacy", 5, 5, 0, 5, 0)])).toEqual({ priced: 0, stalePct: null });
  });
  it("labels sources", () => {
    expect(soldSourceLabel("pricecharting")).toBe("PriceCharting");
    expect(soldSourceLabel("legacy")).toBe("No sold data found");
    expect(soldSourceLabel("new_vendor")).toBe("new_vendor");
  });
});
