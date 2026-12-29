import { describe, expect, it } from "vitest";
import {
  stripSetCodePrefix,
  formatCardNumberDisplay,
  stripTrailingCardNumber,
  ordinal,
  fmtCents,
  compKey,
  tcgcsvPricesForFinish,
  tcgPrimaryCents,
  parseTcgFinishPrices,
  soldRangeLabel,
  isThinSoldSample,
} from "./catalogTile";

describe("catalogTile formatters", () => {
  it("stripSetCodePrefix drops a leading set code", () => {
    expect(stripSetCodePrefix("ME05: Phantasmal Flames")).toBe("Phantasmal Flames");
    expect(stripSetCodePrefix("Base Set")).toBe("Base Set");
  });

  it("formatCardNumberDisplay normalizes slashes", () => {
    expect(formatCardNumberDisplay("025 / 165")).toBe("025/165");
    expect(formatCardNumberDisplay("TG12")).toBe("TG12");
    expect(formatCardNumberDisplay(null)).toBe("—");
    expect(formatCardNumberDisplay("  ")).toBe("—");
  });

  it("stripTrailingCardNumber removes the trailing number, else no-op", () => {
    expect(stripTrailingCardNumber("Charizard - 025/165", "025/165")).toBe("Charizard");
    expect(stripTrailingCardNumber("Charizard", "025/165")).toBe("Charizard");
    expect(stripTrailingCardNumber("Charizard", null)).toBe("Charizard");
  });

  it("ordinal handles the teen exceptions", () => {
    expect(ordinal(1)).toBe("1st");
    expect(ordinal(2)).toBe("2nd");
    expect(ordinal(3)).toBe("3rd");
    expect(ordinal(11)).toBe("11th");
    expect(ordinal(12)).toBe("12th");
    expect(ordinal(21)).toBe("21st");
  });

  it("fmtCents and compKey", () => {
    expect(fmtCents(1050)).toBe("$10.50");
    expect(fmtCents(null)).toBe("—");
    expect(compKey("abc", "Normal")).toBe("abc::Normal");
  });

  it("tcgcsvPricesForFinish resolves finish aliases and tcgPrimaryCents falls back", () => {
    const raw = {
      Holofoil: { market_cents: 500, low_cents: 400, high_cents: null, direct_cents: null },
    };
    const d = tcgcsvPricesForFinish(raw, "Holo");
    expect(d?.market_cents).toBe(500);
    expect(tcgcsvPricesForFinish(raw, "Normal")).toBeNull();
    expect(tcgPrimaryCents(d)).toBe(500);
    expect(tcgPrimaryCents({ market_cents: null, low_cents: 400, high_cents: null, direct_cents: null })).toBe(400);
    expect(tcgPrimaryCents(null)).toBeNull();
  });

  it("parseTcgFinishPrices tolerates junk", () => {
    expect(parseTcgFinishPrices(null)).toBeNull();
    expect(parseTcgFinishPrices("x")).toBeNull();
    expect(parseTcgFinishPrices({ market_cents: 1, low_cents: "no", high_cents: 3, direct_cents: null })).toEqual({
      market_cents: 1,
      low_cents: null,
      high_cents: 3,
      direct_cents: null,
    });
  });

  describe("soldRangeLabel", () => {
    it("returns null when either bound is missing", () => {
      expect(soldRangeLabel(null, 1000, 5)).toBeNull();
      expect(soldRangeLabel(500, null, 5)).toBeNull();
      expect(soldRangeLabel(null, null, 5)).toBeNull();
    });

    it("returns null when min === max", () => {
      expect(soldRangeLabel(500, 500, 5)).toBeNull();
    });

    it("returns null for a single sale (sampleSize 1)", () => {
      expect(soldRangeLabel(200, 800, 1)).toBeNull();
    });

    it("returns null for a verified-empty placeholder (sampleSize 0)", () => {
      expect(soldRangeLabel(200, 800, 0)).toBeNull();
    });

    it("returns a range string for sampleSize >= 2", () => {
      expect(soldRangeLabel(200, 800, 2)).toBe("$2.00–$8.00");
      expect(soldRangeLabel(1050, 2500, 10)).toBe("$10.50–$25.00");
    });

    it("returns a range string when sampleSize is null (source publishes no count)", () => {
      expect(soldRangeLabel(200, 800, null)).toBe("$2.00–$8.00");
    });
  });

  describe("isThinSoldSample", () => {
    it("returns false for null (no count published)", () => {
      expect(isThinSoldSample(null)).toBe(false);
    });

    it("returns false for 0 (verified-empty)", () => {
      expect(isThinSoldSample(0)).toBe(false);
    });

    it("returns true for small positive counts below threshold", () => {
      expect(isThinSoldSample(1)).toBe(true);
      expect(isThinSoldSample(5)).toBe(true);
      expect(isThinSoldSample(29)).toBe(true);
    });

    it("returns false at the threshold and above", () => {
      expect(isThinSoldSample(30)).toBe(false);
      expect(isThinSoldSample(100)).toBe(false);
    });
  });
});
