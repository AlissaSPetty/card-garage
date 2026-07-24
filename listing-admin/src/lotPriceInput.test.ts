import { describe, expect, it } from "vitest";
import { MAX_LOT_PRICE_DOLLARS, parseLotPriceInput } from "./lotPriceInput";

describe("parseLotPriceInput", () => {
  it("treats blank input as empty (unpriced quick-add)", () => {
    expect(parseLotPriceInput("")).toEqual({ empty: true });
    expect(parseLotPriceInput("   ")).toEqual({ empty: true });
  });

  it("parses a valid price into cents", () => {
    expect(parseLotPriceInput("12.34")).toEqual({ cents: 1234 });
    expect(parseLotPriceInput("0")).toEqual({ cents: 0 });
    expect(parseLotPriceInput("  5.5  ")).toEqual({ cents: 550 });
  });

  it("rounds fractional cents", () => {
    expect(parseLotPriceInput("1.239")).toEqual({ cents: 124 });
  });

  it("rejects negative input", () => {
    expect(parseLotPriceInput("-5")).toEqual({ error: "Enter a valid price." });
  });

  it("rejects non-numeric input", () => {
    expect(parseLotPriceInput("abc")).toEqual({ error: "Enter a valid price." });
  });

  it("rejects input over the max lot price", () => {
    const result = parseLotPriceInput(String(MAX_LOT_PRICE_DOLLARS + 1));
    expect(result).toEqual({
      error: `Price must be $${MAX_LOT_PRICE_DOLLARS.toLocaleString()} or less.`,
    });
  });

  it("accepts input exactly at the max lot price", () => {
    expect(parseLotPriceInput(String(MAX_LOT_PRICE_DOLLARS))).toEqual({
      cents: MAX_LOT_PRICE_DOLLARS * 100,
    });
  });
});
