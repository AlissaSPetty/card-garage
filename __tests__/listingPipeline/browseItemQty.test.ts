import { parseBrowseItemQty, qtyDeltaSaleAttribution } from "../../supabase/functions/_shared/listing/browse_item_qty";

describe("parseBrowseItemQty", () => {
  it("extracts sold/available quantities and price from a getItem response", () => {
    const result = parseBrowseItemQty({
      itemId: "v1|123456789|0",
      price: { value: "4.99", currency: "USD" },
      estimatedAvailabilities: [{
        estimatedSoldQuantity: 37,
        estimatedAvailableQuantity: 12,
        availabilityThresholdType: "MORE_THAN",
      }],
    });
    expect(result).toEqual({ soldQuantity: 37, availableQuantity: 12, priceCents: 499 });
  });

  it("returns nulls when estimatedAvailabilities is absent", () => {
    const result = parseBrowseItemQty({ itemId: "v1|1|0", price: { value: "10.00" } });
    expect(result).toEqual({ soldQuantity: null, availableQuantity: null, priceCents: 1000 });
  });

  it("returns all nulls for malformed bodies", () => {
    expect(parseBrowseItemQty(null)).toEqual({
      soldQuantity: null,
      availableQuantity: null,
      priceCents: null,
    });
    expect(parseBrowseItemQty("<html>")).toEqual({
      soldQuantity: null,
      availableQuantity: null,
      priceCents: null,
    });
  });

  it("rejects negative or non-numeric quantities and out-of-range prices", () => {
    const result = parseBrowseItemQty({
      price: { value: "-5" },
      estimatedAvailabilities: [{ estimatedSoldQuantity: -1, estimatedAvailableQuantity: "abc" }],
    });
    expect(result).toEqual({ soldQuantity: null, availableQuantity: null, priceCents: null });
  });

  it("accepts zero sold quantity (new listing baseline)", () => {
    const result = parseBrowseItemQty({
      estimatedAvailabilities: [{ estimatedSoldQuantity: 0 }],
    });
    expect(result.soldQuantity).toBe(0);
  });
});

describe("qtyDeltaSaleAttribution", () => {
  it("attributes at current price with confidence 1.0 when price is unchanged", () => {
    expect(qtyDeltaSaleAttribution(8999, 8999)).toEqual({
      priceCents: 8999,
      confidence: 1.0,
    });
  });

  it("keeps legacy behavior (current price, confidence 1.0) when no previous price exists", () => {
    expect(qtyDeltaSaleAttribution(null, 8999)).toEqual({
      priceCents: 8999,
      confidence: 1.0,
    });
  });

  it("attributes at the midpoint with confidence 0.85 for small drift (<= 10%)", () => {
    // 9000 -> 9500: drift 500/9500 ≈ 5.3%
    expect(qtyDeltaSaleAttribution(9000, 9500)).toEqual({
      priceCents: 9250,
      confidence: 0.85,
    });
  });

  it("attributes at the midpoint with confidence 0.70 for large drift (> 10%)", () => {
    // 10000 -> 7000: drift 3000/10000 = 30% — launch-week repricing
    expect(qtyDeltaSaleAttribution(10000, 7000)).toEqual({
      priceCents: 8500,
      confidence: 0.70,
    });
  });

  it("treats upward and downward drift symmetrically", () => {
    const down = qtyDeltaSaleAttribution(10000, 7000);
    const up = qtyDeltaSaleAttribution(7000, 10000);
    expect(down.priceCents).toBe(up.priceCents);
    expect(down.confidence).toBe(up.confidence);
  });

  it("rounds the midpoint to whole cents", () => {
    // 101 -> 102 midpoint 101.5 → 102
    expect(qtyDeltaSaleAttribution(101, 102).priceCents).toBe(102);
  });
});
