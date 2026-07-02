import { describe, expect, it } from "vitest";
import {
  soldCompFlagged,
  SOLD_COMP_RATIO_MAX,
  SOLD_COMP_RATIO_MIN,
} from "./soldCompSource";

// Mirrors SQL public.sold_comp_ratio_ok() (migration 20260702130000).
// If these bounds change, the SQL function must change in the same PR.
describe("soldCompFlagged", () => {
  it("is not flagged inside the plausible band", () => {
    expect(soldCompFlagged(1000, 1000)).toBe(false); // ratio 1.0
    expect(soldCompFlagged(250, 1000)).toBe(false); // ratio 0.25 (inclusive)
    expect(soldCompFlagged(4000, 1000)).toBe(false); // ratio 4.0 (inclusive)
  });

  it("flags implausibly low and high comps", () => {
    expect(soldCompFlagged(249, 1000)).toBe(true); // below 0.25
    expect(soldCompFlagged(4001, 1000)).toBe(true); // above 4.0
    expect(soldCompFlagged(99900, 500)).toBe(true); // $999 comp on a $5 card
  });

  it("never flags without a comp or a baseline", () => {
    expect(soldCompFlagged(null, 1000)).toBe(false);
    expect(soldCompFlagged(undefined, 1000)).toBe(false);
    expect(soldCompFlagged(1000, null)).toBe(false);
    expect(soldCompFlagged(1000, undefined)).toBe(false);
    expect(soldCompFlagged(1000, 0)).toBe(false);
  });

  it("keeps bounds in sync with the SQL definition", () => {
    expect(SOLD_COMP_RATIO_MIN).toBe(0.25);
    expect(SOLD_COMP_RATIO_MAX).toBe(4.0);
  });
});
