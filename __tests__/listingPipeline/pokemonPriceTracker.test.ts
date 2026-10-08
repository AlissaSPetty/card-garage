import {
  extractPptGradedSold,
  extractPptUngradedSold,
  firstCardFromPptResponse,
  parseGradeKey,
  PPT_MISS_TTL_DAYS,
  PPT_MISS_TTL_DAYS_NEWEST_SET,
  pptEmptyIsCacheable,
  pptLookupCacheFresh,
  pptMissCacheFresh,
} from "../../supabase/functions/_shared/listing/pokemon_price_tracker";

/**
 * Fixture mirroring the live paid-tier probe shape (2026-07-09, Charizard EX
 * XY29): salesByGrade carries `ungraded` + graded keys incl. a CGC half grade
 * and smartMarketPrice; priceHistory carries graded keys but deliberately NO
 * `ungraded` key — exactly what the probe returned, and the reason the graded
 * extractor must be independent of the ungraded one.
 */
const PROBE_SHAPE_CARD = {
  name: "Charizard EX - XY29",
  tcgPlayerId: 96392,
  ebay: {
    updatedAt: "2026-07-02T18:55:04.037Z",
    gradesTracked: ["psa10", "psa9", "cgc8_5", "bgs9", "ungraded"],
    salesByGrade: {
      psa10: {
        count: 32,
        totalValue: 15069.9,
        averagePrice: 470.934375,
        medianPrice: 468.4,
        minPrice: 238.99,
        maxPrice: 1000,
        marketTrend: "up",
        smartMarketPrice: {
          price: 640,
          confidence: "high",
          method: "30day_filtered_weighted",
          daysUsed: 30,
        },
      },
      psa9: {
        count: 12,
        averagePrice: 250.5,
        medianPrice: 245,
        smartMarketPrice: { price: 255, confidence: "low", method: "90day", daysUsed: 90 },
      },
      cgc8_5: { count: 3, averagePrice: 120, medianPrice: 118, marketTrend: "down" },
      bgs9: { count: 0, averagePrice: 0 }, // tracked but no sales — no signal
      ungraded: { count: 13, averagePrice: 15.584, medianPrice: 18, minPrice: 8, maxPrice: 20 },
    },
    priceHistory: {
      psa10: {
        "2026-06-16": { average: 650, count: 1 },
        "2026-06-10": { average: 621.495, count: 2 },
      },
      psa9: {},
      cgc8_5: { "2026-06-22": { average: 118, count: 1 } },
      // NO ungraded key — as observed live.
    },
    totalSales: 118,
  },
};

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

  it("returns empty when only graded blocks exist (no raw sales) — but the graded extractor still reads them", () => {
    const gradedOnly = { ebay: { psa10: { avg: 450, count: 4 }, psa9: { avg: 200, count: 2 } } };
    expect(extractPptUngradedSold(gradedOnly)).toEqual({ kind: "empty" });
    // The same payload is NOT discarded anymore: graded data survives.
    const graded = extractPptGradedSold(gradedOnly);
    expect(graded.kind).toBe("data");
    if (graded.kind === "data") {
      expect(graded.grades.map((g) => `${g.company} ${g.grade}`).sort())
        .toEqual(["PSA 10", "PSA 9"]);
    }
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

  it("still extracts ungraded aggregates when priceHistory lacks an ungraded key (live probe shape)", () => {
    const result = extractPptUngradedSold(PROBE_SHAPE_CARD);
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.averageCents).toBe(1558); // 15.584 → rounded cents
      expect(result.sampleSize).toBe(13);
      expect(result.priceHistory).toEqual([]); // no ungraded history served
    }
  });
});

describe("parseGradeKey", () => {
  it("maps psa10 → PSA 10", () => {
    expect(parseGradeKey("psa10")).toEqual({ company: "PSA", grade: "10" });
  });

  it("maps cgc8_5 → CGC 8.5 (underscore half grade)", () => {
    expect(parseGradeKey("cgc8_5")).toEqual({ company: "CGC", grade: "8.5" });
  });

  it("maps bgs9 → BGS 9 and sgc9_5 → SGC 9.5", () => {
    expect(parseGradeKey("bgs9")).toEqual({ company: "BGS", grade: "9" });
    expect(parseGradeKey("sgc9_5")).toEqual({ company: "SGC", grade: "9.5" });
  });

  it("returns null for ungraded/raw/junk keys", () => {
    expect(parseGradeKey("ungraded")).toBeNull();
    expect(parseGradeKey("raw")).toBeNull();
    expect(parseGradeKey("psa")).toBeNull();
    expect(parseGradeKey("psa10extra")).toBeNull();
    expect(parseGradeKey("totalSales")).toBeNull();
  });

  it("rejects out-of-range grades", () => {
    expect(parseGradeKey("psa11")).toBeNull();
    expect(parseGradeKey("psa0")).toBeNull();
    expect(parseGradeKey("cgc99")).toBeNull();
  });
});

describe("extractPptGradedSold", () => {
  it("extracts per-grade aggregates from the live probe shape (2026-07-09)", () => {
    const result = extractPptGradedSold(PROBE_SHAPE_CARD);
    expect(result.kind).toBe("data");
    if (result.kind !== "data") return;

    const psa10 = result.grades.find((g) => g.company === "PSA" && g.grade === "10");
    expect(psa10).toEqual({
      company: "PSA",
      grade: "10",
      count: 32,
      averageCents: 47093, // 470.934375 → rounded
      medianCents: 46840,
      minCents: 23899,
      maxCents: 100000,
      smartPriceCents: 64000,
      smartConfidence: "high",
      marketTrend: "up",
      history: [
        { dateIso: "2026-06-10T00:00:00.000Z", averageCents: 62150, sampleSize: 2 },
        { dateIso: "2026-06-16T00:00:00.000Z", averageCents: 65000, sampleSize: 1 },
      ],
    });

    // CGC half grade parsed, history attached; ungraded key excluded;
    // zero-count bgs9 block carries no signal and is skipped.
    const labels = result.grades.map((g) => `${g.company} ${g.grade}`).sort();
    expect(labels).toEqual(["CGC 8.5", "PSA 10", "PSA 9"]);
    const cgc = result.grades.find((g) => g.company === "CGC");
    expect(cgc?.history).toEqual([
      { dateIso: "2026-06-22T00:00:00.000Z", averageCents: 11800, sampleSize: 1 },
    ]);
    // psa9: tracked history key is an empty object → empty history, not an error.
    const psa9 = result.grades.find((g) => g.grade === "9" && g.company === "PSA");
    expect(psa9?.history).toEqual([]);
    expect(psa9?.smartConfidence).toBe("low");
  });

  it("is independent of the ungraded extractor (works with no ungraded data anywhere)", () => {
    const result = extractPptGradedSold({
      ebay: {
        salesByGrade: { psa10: { averagePrice: 500, count: 2 } },
        priceHistory: { psa10: { "2026-06-01": { average: 480, count: 1 } } },
      },
    });
    expect(result).toEqual({
      kind: "data",
      grades: [{
        company: "PSA",
        grade: "10",
        count: 2,
        averageCents: 50000,
        medianCents: null,
        minCents: null,
        maxCents: null,
        smartPriceCents: null,
        smartConfidence: null,
        marketTrend: null,
        history: [{ dateIso: "2026-06-01T00:00:00.000Z", averageCents: 48000, sampleSize: 1 }],
      }],
    });
  });

  it("skips a malformed grade block without discarding the others", () => {
    const result = extractPptGradedSold({
      ebay: {
        salesByGrade: {
          psa10: { averagePrice: 500, count: 2 },
          psa9: "not-an-object",
          psa8: { mystery: 42 }, // no recognizable average
          psa7: { averagePrice: 100 }, // no count — no signal
        },
      },
    });
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.grades).toHaveLength(1);
      expect(result.grades[0].grade).toBe("10");
    }
  });

  it("returns empty when no graded keys exist", () => {
    expect(extractPptGradedSold({ ebay: { ungraded: { averagePrice: 20, count: 5 } } }))
      .toEqual({ kind: "empty" });
    expect(extractPptGradedSold({ name: "no ebay section" })).toEqual({ kind: "empty" });
    expect(extractPptGradedSold(null)).toEqual({ kind: "empty" });
  });

  it("applies dollarsToCents bounds to every price field", () => {
    const result = extractPptGradedSold({
      ebay: {
        salesByGrade: {
          psa10: {
            averagePrice: 500,
            count: 2,
            medianPrice: -5, // out of bounds → null
            minPrice: 2_000_000, // > $1M → null
            smartMarketPrice: { price: 0, confidence: "high" }, // 0 → null
          },
        },
      },
    });
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      const g = result.grades[0];
      expect(g.averageCents).toBe(50000);
      expect(g.medianCents).toBeNull();
      expect(g.minCents).toBeNull();
      expect(g.smartPriceCents).toBeNull();
      expect(g.smartConfidence).toBe("high");
    }
  });

  it("rejects a grade whose average is out of bounds entirely", () => {
    expect(extractPptGradedSold({
      ebay: { salesByGrade: { psa10: { averagePrice: -1, count: 3 } } },
    })).toEqual({ kind: "empty" });
  });
});

describe("pptMissCacheFresh", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const now = Date.parse("2026-07-17T12:00:00Z");
  const daysAgo = (d: number) => new Date(now - d * DAY_MS).toISOString();

  it("holds a regular card's miss for the full 7-day TTL", () => {
    expect(pptMissCacheFresh(daysAgo(PPT_MISS_TTL_DAYS - 1), false, now)).toBe(true);
    expect(pptMissCacheFresh(daysAgo(PPT_MISS_TTL_DAYS + 1), false, now)).toBe(false);
  });

  it("expires a newest-release-set card's miss after 2 days", () => {
    expect(pptMissCacheFresh(daysAgo(PPT_MISS_TTL_DAYS_NEWEST_SET - 1), true, now)).toBe(true);
    // 3 days old: still fresh for a regular card, expired for a newest-set card.
    expect(pptMissCacheFresh(daysAgo(3), true, now)).toBe(false);
    expect(pptMissCacheFresh(daysAgo(3), false, now)).toBe(true);
  });

  it("treats a missing or unparseable last miss as not fresh", () => {
    expect(pptMissCacheFresh(null, false, now)).toBe(false);
    expect(pptMissCacheFresh("not-a-date", true, now)).toBe(false);
  });
});

describe("pptLookupCacheFresh (miss OR empty, data-audit PR 6)", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const now = Date.parse("2026-10-08T12:00:00Z");
  const daysAgo = (d: number) => new Date(now - d * DAY_MS).toISOString();

  it("is cold with no row, or a row with neither timestamp", () => {
    expect(pptLookupCacheFresh(null, false, now)).toBe(false);
    expect(pptLookupCacheFresh({ last_miss_at: null, last_empty_at: null }, false, now)).toBe(false);
  });

  it("honours a fresh miss alone (pre-PR-6 rows have no last_empty_at)", () => {
    expect(pptLookupCacheFresh({ last_miss_at: daysAgo(1) }, false, now)).toBe(true);
  });

  it("honours a fresh empty alone, with the same 7 d / 2 d TTL as a miss", () => {
    expect(pptLookupCacheFresh({ last_miss_at: null, last_empty_at: daysAgo(PPT_MISS_TTL_DAYS - 1) }, false, now)).toBe(true);
    expect(pptLookupCacheFresh({ last_miss_at: null, last_empty_at: daysAgo(PPT_MISS_TTL_DAYS + 1) }, false, now)).toBe(false);
    expect(pptLookupCacheFresh({ last_empty_at: daysAgo(PPT_MISS_TTL_DAYS_NEWEST_SET - 1) }, true, now)).toBe(true);
    expect(pptLookupCacheFresh({ last_empty_at: daysAgo(3) }, true, now)).toBe(false);
  });

  it("is fresh when either is fresh, and cold only when both expired", () => {
    expect(pptLookupCacheFresh({ last_miss_at: daysAgo(30), last_empty_at: daysAgo(1) }, false, now)).toBe(true);
    expect(pptLookupCacheFresh({ last_miss_at: daysAgo(1), last_empty_at: daysAgo(30) }, false, now)).toBe(true);
    expect(pptLookupCacheFresh({ last_miss_at: daysAgo(30), last_empty_at: daysAgo(30) }, false, now)).toBe(false);
  });
});

describe("pptEmptyIsCacheable", () => {
  const ungradedEmpty = { kind: "empty" } as const;
  const gradedData = extractPptGradedSold(PROBE_SHAPE_CARD);

  it("caches an ungraded empty when graded is empty or absent", () => {
    expect(pptEmptyIsCacheable(ungradedEmpty, { kind: "empty" })).toBe(true);
    expect(pptEmptyIsCacheable(ungradedEmpty, null)).toBe(true);
    expect(pptEmptyIsCacheable(ungradedEmpty, undefined)).toBe(true);
  });

  it("never caches a graded-only card (its lookup refreshes graded prices)", () => {
    expect(gradedData.kind).toBe("data");
    expect(pptEmptyIsCacheable(ungradedEmpty, gradedData)).toBe(false);
  });

  it("never caches data or an unavailable result", () => {
    const data = extractPptUngradedSold(PROBE_SHAPE_CARD);
    expect(data.kind).toBe("data");
    expect(pptEmptyIsCacheable(data, { kind: "empty" })).toBe(false);
    expect(pptEmptyIsCacheable({ kind: "unavailable", reason: "ppt_no_card_in_response" }, null)).toBe(false);
  });
});
