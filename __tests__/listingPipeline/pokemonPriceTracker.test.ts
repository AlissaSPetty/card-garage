import {
  extractPptUngradedSold,
  firstCardFromPptResponse,
} from "../../supabase/functions/_shared/listing/pokemon_price_tracker";

describe("firstCardFromPptResponse", () => {
  it("unwraps { data: [...] } envelopes", () => {
    expect(firstCardFromPptResponse({ data: [{ name: "Pikachu" }] })).toEqual({ name: "Pikachu" });
  });

  it("accepts a bare card object", () => {
    expect(firstCardFromPptResponse({ tcgPlayerId: 123, name: "Pikachu" })).toEqual({
      tcgPlayerId: 123,
      name: "Pikachu",
    });
  });

  it("returns null for unrecognized envelopes", () => {
    expect(firstCardFromPptResponse({ foo: "bar" })).toBeNull();
    expect(firstCardFromPptResponse("nope")).toBeNull();
  });
});

describe("extractPptUngradedSold", () => {
  it("extracts an ungraded block with avg and count", () => {
    const result = extractPptUngradedSold({
      name: "Charizard",
      ebay: {
        prices: {
          ungraded: { avg: 42.5, count: 17, lastSoldPrice: 45.0, lastSoldDate: "2026-06-09T12:00:00Z" },
          psa10: { avg: 450 },
        },
      },
    });
    expect(result).toEqual({
      kind: "data",
      averageCents: 4250,
      sampleSize: 17,
      mostRecentSoldCents: 4500,
      mostRecentSoldEndAt: "2026-06-09T12:00:00.000Z",
    });
  });

  it("extracts a raw key with direct numeric value", () => {
    const result = extractPptUngradedSold({ ebay: { raw: 12.5, psa10: { avg: 99 } } });
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.averageCents).toBe(1250);
      expect(result.sampleSize).toBe(1);
    }
  });

  it("returns empty when only graded blocks exist (no raw sales)", () => {
    const result = extractPptUngradedSold({ ebay: { psa10: { avg: 450 }, psa9: { avg: 200 } } });
    expect(result).toEqual({ kind: "empty" });
  });

  it("refuses cards without an ebay section", () => {
    const result = extractPptUngradedSold({ name: "Pikachu", prices: { market: 1.5 } });
    expect(result).toEqual({ kind: "unavailable", reason: "ppt_no_ebay_section" });
  });

  it("refuses unrecognized ebay shapes rather than guessing", () => {
    const result = extractPptUngradedSold({ ebay: { somethingNew: [1, 2, 3] } });
    expect(result.kind).toBe("unavailable");
  });

  it("refuses an ungraded block whose average field is unrecognized", () => {
    const result = extractPptUngradedSold({ ebay: { ungraded: { mystery: 42 } } });
    expect(result).toEqual({
      kind: "unavailable",
      reason: "ppt_ungraded_block_no_avg:ungraded",
    });
  });
});
