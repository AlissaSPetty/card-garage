import { describe, expect, it } from "vitest";
import { asMap, downsample, liquidityFor, ownedCardNumbersBySet } from "./useCollectionInsights";
import type { PortfolioLine } from "../usePortfolioValuation";

/**
 * Regression guard for "binByHolding.get is not a function": a cache entry
 * written by a build whose persister flattened Maps to `{}` must still render.
 */
describe("asMap", () => {
  it("passes a real Map through by identity", () => {
    const m = new Map([["a", 1]]);
    expect(asMap<number>(m)).toBe(m);
  });

  it("recovers entries from a JSON-flattened Map", () => {
    const flattened = JSON.parse(JSON.stringify(Object.fromEntries(new Map([["a::Normal", 7]]))));
    const out = asMap<number>(flattened);
    expect(out).toBeInstanceOf(Map);
    expect(out.get("a::Normal")).toBe(7);
  });

  it("accepts an entries array", () => {
    expect(asMap<number>([["a", 1]]).get("a")).toBe(1);
  });

  it("returns an empty Map for undefined (query not loaded yet)", () => {
    const out = asMap<number>(undefined);
    expect(out).toBeInstanceOf(Map);
    expect(out.size).toBe(0);
  });

  it("returns an empty Map rather than throwing on a primitive", () => {
    expect(asMap<number>("{}").size).toBe(0);
  });
});

describe("existing helpers still behave", () => {
  it("downsamples to the target while keeping the extremes", () => {
    const out = downsample([1, 2, 3, 4, 5, 6, 7, 8], 4);
    expect(out).toHaveLength(4);
    expect(out[0]).toBe(1);
    expect(out.at(-1)).toBe(8);
  });

  it("classifies liquidity", () => {
    expect(liquidityFor(undefined)).toBe("none");
    expect(liquidityFor(0)).toBe("none");
    expect(liquidityFor(2)).toBe("slow");
    expect(liquidityFor(9)).toBe("liquid");
  });
});

describe("ownedCardNumbersBySet", () => {
  const line = (over: Partial<PortfolioLine>): PortfolioLine =>
    ({ cardId: "c", cardSet: "S", cardNumber: null, isSealed: false, ...over }) as PortfolioLine;

  it("keys numbered cards by number and unnumbered singles by id; skips sealed", () => {
    const bySet = ownedCardNumbersBySet([
      line({ cardId: "a", cardNumber: "4/102", cardSet: "Base Set" }),
      line({ cardId: "a2", cardNumber: "4/102", cardSet: "Base Set" }),
      line({ cardId: "e", cardNumber: null, cardSet: "Base Set" }),
      line({ cardId: "m", cardNumber: "", cardSet: "My First Battle" }),
      line({ cardId: "box", cardNumber: null, cardSet: "My First Battle", isSealed: true }),
    ]);
    expect([...bySet.get("Base Set")!]).toEqual(["4/102", "id:e"]);
    expect([...bySet.get("My First Battle")!]).toEqual(["id:m"]);
  });
});
