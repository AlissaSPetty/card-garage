import { parseBrowseItemQty } from "../../supabase/functions/_shared/listing/browse_item_qty";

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
