import { describe, expect, it } from "vitest";
import { fmtCents } from "./priceFormat";
import { fmtCents as tileFmtCents } from "./catalogTile";

describe("fmtCents", () => {
  it("always shows cents, with commas from 1,000", () => {
    expect(fmtCents(0)).toBe("$0.00");
    expect(fmtCents(99999)).toBe("$999.99");
    expect(fmtCents(334488)).toBe("$3,344.88");
    expect(fmtCents(140000)).toBe("$1,400.00");
    expect(fmtCents(123456789)).toBe("$1,234,567.89");
  });

  it("has a dash for no price", () => {
    expect(fmtCents(null)).toBe("—");
  });

  it("is the same function the tiles use", () => {
    expect(tileFmtCents).toBe(fmtCents);
  });
});
