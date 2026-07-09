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
  it("extracts the real salesByGrade shape (confirmed live 2026-06-10)", () => {
    const result = extractPptUngradedSold({
      name: "Mew Star (Delta Species)",
      tcgPlayerId: "87408",
      ebay: {
        updatedAt: "2026-06-10T07:47:55.100Z",
        salesByGrade: {
          psa9: { count: 36, averagePrice: 7774.03, medianPrice: 7700 },
          ungraded: {
            count: 21,
            averagePrice: 2194.07,
            medianPrice: 1802.5,
            minPrice: 750,
            maxPrice: 4999.99,
            marketTrend: "down",
          },
        },
        priceHistory: {
          psa9: {},
          ungraded: { "2026-06-08": { average: 2100, count: 2 } },
        },
        totalSales: 275,
      },
    });
    expect(result).toEqual({
      kind: "data",
      averageCents: 219407,
      sampleSize: 21,
      minCents: 75000,
      maxCents: 499999,
      mostRecentSoldCents: 210000,
      mostRecentSoldEndAt: "2026-06-08T00:00:00.000Z",
      priceHistory: [
        { dateIso: "2026-06-08T00:00:00.000Z", averageCents: 210000, sampleSize: 2 },
      ],
    });
  });

  it("extracts an ungraded block with avg and count (legacy plausible shape)", () => {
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
      minCents: null,
      maxCents: null,
      mostRecentSoldCents: 4500,
      mostRecentSoldEndAt: "2026-06-09T12:00:00.000Z",
      priceHistory: [],
    });
  });

  it("extracts a raw key with direct numeric value", () => {
    const result = extractPptUngradedSold({ ebay: { raw: 12.5, psa10: { avg: 99 } } });
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.averageCents).toBe(1250);
      expect(result.sampleSize).toBe(1);
      expect(result.priceHistory).toEqual([]);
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

  it("extracts a multi-day priceHistory in date-ascending order", () => {
    const result = extractPptUngradedSold({
      ebay: {
        ungraded: { averagePrice: 20, count: 5 },
        priceHistory: {
          ungraded: {
            "2026-06-10": { average: 22, count: 2 },
            "2026-06-08": { average: 18, count: 1 },
            "2026-06-09": { average: 20, count: 3 },
          },
        },
      },
    });
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.priceHistory).toEqual([
        { dateIso: "2026-06-08T00:00:00.000Z", averageCents: 1800, sampleSize: 1 },
        { dateIso: "2026-06-09T00:00:00.000Z", averageCents: 2000, sampleSize: 3 },
        { dateIso: "2026-06-10T00:00:00.000Z", averageCents: 2200, sampleSize: 2 },
      ]);
    }
  });

  it("skips a malformed priceHistory day without discarding the others", () => {
    const result = extractPptUngradedSold({
      ebay: {
        ungraded: { averagePrice: 20, count: 5 },
        priceHistory: {
          ungraded: {
            "2026-06-08": { average: 18, count: 1 },
            "2026-06-09": { mystery: 999 }, // no recognized avg key — skipped
            "2026-06-10": { average: 22, count: 2 },
          },
        },
      },
    });
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.priceHistory).toEqual([
        { dateIso: "2026-06-08T00:00:00.000Z", averageCents: 1800, sampleSize: 1 },
        { dateIso: "2026-06-10T00:00:00.000Z", averageCents: 2200, sampleSize: 2 },
      ]);
    }
  });

  it("returns an empty priceHistory when no priceHistory section exists", () => {
    const result = extractPptUngradedSold({ ebay: { ungraded: { averagePrice: 20, count: 5 } } });
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.priceHistory).toEqual([]);
    }
  });
});
