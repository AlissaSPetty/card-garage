import {
  extractPptGradedSold,
  fetchPptGradedByTcgplayerId,
  firstCardFromPptResponse,
  parseGradeKey,
  PPT_MISS_TTL_DAYS,
  PPT_MISS_TTL_DAYS_NEWEST_SET,
  pptLookupCacheFresh,
  pptMissCacheFresh,
} from "../../supabase/functions/_shared/listing/pokemon_price_tracker";

/**
 * Fixture mirroring the live paid-tier probe shape (2026-07-09, Charizard EX
 * XY29): salesByGrade carries graded keys incl. a CGC half grade and
 * smartMarketPrice, plus the `ungraded` block PPT served until 2026-10-14
 * (kept here to prove the graded extractor ignores it); priceHistory carries
 * graded keys only — exactly what the probe returned.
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

  it("works with no ungraded data anywhere (PPT's graded-only shape since 2026-10-14)", () => {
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

  it("extracts nothing when no graded keys exist (classification: see the next describe)", () => {
    expect(extractPptGradedSold({ ebay: { salesByGrade: { ungraded: { averagePrice: 20, count: 5 } } } }))
      .toEqual({ kind: "empty" });
    expect(extractPptGradedSold({ ebay: { ungraded: { averagePrice: 20, count: 5 } } }).kind)
      .toBe("unrecognized"); // no grade host
    expect(extractPptGradedSold({ name: "no ebay section" }).kind).toBe("unrecognized");
    expect(extractPptGradedSold(null).kind).toBe("unrecognized");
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
    // Nothing is extracted (same as before). Since 2026-11-30 the result also
    // says why: a sold grade (count 3) with no usable average is not "no
    // graded sales", so it is unrecognized — never cached.
    const result = extractPptGradedSold({
      ebay: { salesByGrade: { psa10: { averagePrice: -1, count: 3 } } },
    });
    expect(result.kind).toBe("unrecognized");
  });

  it("reads grade keys sitting directly on the ebay object (no salesByGrade host)", () => {
    // Formerly the "graded-only card" case of the removed ungraded extractor.
    const result = extractPptGradedSold({
      ebay: { psa10: { avg: 450, count: 4 }, psa9: { avg: 200, count: 2 } },
    });
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.grades.map((g) => `${g.company} ${g.grade}`).sort())
        .toEqual(["PSA 10", "PSA 9"]);
    }
  });
});

/**
 * The cache-relevant classification (2026-11-30, host rule tightened in
 * review). "empty" — a grade host present with no graded sales — is the ONLY
 * known-card outcome that may be cached. Everything else is "unrecognized":
 * a missing ebay section, a missing/renamed grade host, or unparseable grade
 * keys must keep surfacing instead of hiding behind a 7-day TTL.
 */
describe("extractPptGradedSold — empty vs unrecognized", () => {
  const reasonOf = (payload: unknown) => {
    const r = extractPptGradedSold(payload);
    return r.kind === "unrecognized" ? r.reason : r.kind;
  };

  it("is empty (cacheable) only when a grade host is present with zero grade-looking keys", () => {
    expect(extractPptGradedSold({ ebay: { salesByGrade: {} } })).toEqual({ kind: "empty" });
    expect(extractPptGradedSold({ ebay: { salesByGrade: { totalSales: 0, updatedAt: "x" } } }))
      .toEqual({ kind: "empty" });
    // The older/other host names count as hosts too.
    expect(extractPptGradedSold({ ebay: { prices: {} } })).toEqual({ kind: "empty" });
    expect(extractPptGradedSold({ ebay: { grades: { raw: 1 } } })).toEqual({ kind: "empty" });
  });

  it("ignores a leftover ungraded block inside the host (PPT's pre-2026-10-14 shape) — still empty", () => {
    expect(extractPptGradedSold({
      ebay: { salesByGrade: { ungraded: { averagePrice: 20, count: 5 } } },
    })).toEqual({ kind: "empty" });
  });

  it("is empty when every grade block in the host is an explicit zero-count 'tracked, no sales' block", () => {
    expect(extractPptGradedSold({
      ebay: { salesByGrade: { bgs9: { count: 0, averagePrice: 0 }, psa10: { count: 0 } } },
    })).toEqual({ kind: "empty" });
  });

  it("is ppt_no_ebay_section (NOT cacheable) when the card has no ebay section", () => {
    expect(reasonOf({ name: "Pikachu", tcgPlayerId: 1 })).toBe("ppt_no_ebay_section");
    expect(reasonOf({ name: "Pikachu", ebay: null })).toBe("ppt_no_ebay_section");
    expect(reasonOf({ name: "Pikachu", ebay: [1, 2] })).toBe("ppt_no_ebay_section");
    const r = extractPptGradedSold({ name: "Pikachu", tcgPlayerId: 1 });
    if (r.kind === "unrecognized") {
      expect(r.ebayKeys).toBeNull();
      expect(r.sample).toContain("tcgPlayerId"); // the card's own keys
    }
  });

  it("is ppt_no_grade_host (NOT cacheable) when ebay has no salesByGrade/prices/grades and nothing parses on it", () => {
    expect(reasonOf({ ebay: {} })).toBe("ppt_no_grade_host");
    // The exact shape that used to come back as ppt_unrecognized_ebay_shape —
    // if this is what the ~290/day lookups are, they stay uncached (accepted).
    expect(reasonOf({ ebay: { somethingNew: [1, 2, 3] } })).toBe("ppt_no_grade_host");
    expect(reasonOf({ ebay: { updatedAt: "2026-11-01T00:00:00Z", totalSales: 0, priceHistory: {} } }))
      .toBe("ppt_no_grade_host");
    // A renamed host whose grades moved somewhere we do not read.
    expect(reasonOf({ ebay: { gradeSales: { psa10: { count: 3, averagePrice: 9 } } } }))
      .toBe("ppt_no_grade_host");
    // Zero-count blocks on a host-less ebay cannot prove "no graded sales".
    expect(reasonOf({ ebay: { psa10: { count: 0 } } })).toBe("ppt_no_grade_host");
    // salesByGrade present but not an object is no host either.
    expect(reasonOf({ ebay: { salesByGrade: null } })).toBe("ppt_no_grade_host");
  });

  it("still reads grade keys sitting directly on a host-less ebay (legacy fallback) as data", () => {
    expect(reasonOf({ ebay: { psa10: { count: 3, averagePrice: 9 } } })).toBe("data");
  });

  it("logs the sorted, capped key lists of ebay and the host", () => {
    const manyKeys = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${String(i).padStart(2, "0")}`, 1]));
    const r = extractPptGradedSold({ ebay: { zeta: 1, alpha: 2, ...manyKeys } });
    expect(r.kind).toBe("unrecognized");
    if (r.kind === "unrecognized") {
      expect(r.ebayKeys).toHaveLength(30);
      expect(r.ebayKeys?.[0]).toBe("alpha");
      expect([...(r.ebayKeys ?? [])]).toEqual([...(r.ebayKeys ?? [])].sort());
      expect(r.hostKeys).toBeNull();
    }
    const h = extractPptGradedSold({ ebay: { salesByGrade: { "PSA 10": { count: 1 }, b: 1 }, updatedAt: "x" } });
    if (h.kind === "unrecognized") {
      expect(h.ebayKeys).toEqual(["salesByGrade", "updatedAt"]);
      expect(h.hostKeys).toEqual(["PSA 10", "b"]);
    } else {
      throw new Error("expected unrecognized");
    }
  });

  it("is ppt_graded_unrecognized_shape when a grade block's count is not a real number (null is not zero)", () => {
    // pickCount() alone would read Number(null) as 0 and call this "no sales".
    expect(reasonOf({ ebay: { salesByGrade: { psa10: { count: null, averagePrice: 500 } } } }))
      .toBe("ppt_graded_unrecognized_shape");
    expect(reasonOf({ ebay: { salesByGrade: { psa10: { count: "0", averagePrice: 500 } } } }))
      .toBe("ppt_graded_unrecognized_shape");
  });

  it("is ppt_graded_unrecognized_shape when grade-looking keys do not parse (renamed key format)", () => {
    const r = extractPptGradedSold({
      ebay: { salesByGrade: { "PSA 10": { count: 4, averagePrice: 500 }, "psa-9": { count: 2, averagePrice: 200 } } },
    });
    expect(r.kind).toBe("unrecognized");
    if (r.kind === "unrecognized") {
      expect(r.reason).toBe("ppt_graded_unrecognized_shape");
      expect(r.sample).toContain("PSA 10");
    }
    // ... also on a host-less ebay: grade-looking keys win over "no host".
    expect(reasonOf({ ebay: { "PSA 10": { count: 4, averagePrice: 500 } } }))
      .toBe("ppt_graded_unrecognized_shape");
  });

  it("is ppt_graded_unrecognized_shape when grade blocks are not objects or lack a count/average", () => {
    expect(reasonOf({ ebay: { salesByGrade: { psa10: 450 } } })).toBe("ppt_graded_unrecognized_shape");
    expect(reasonOf({ ebay: { salesByGrade: { psa10: { averagePrice: 450 } } } }))
      .toBe("ppt_graded_unrecognized_shape");
    expect(reasonOf({ ebay: { salesByGrade: { psa10: { count: 4, mystery: 1 } } } }))
      .toBe("ppt_graded_unrecognized_shape");
  });

  it("is ppt_graded_unrecognized_shape when zero-count blocks are mixed with an unparseable one", () => {
    expect(reasonOf({ ebay: { salesByGrade: { bgs9: { count: 0 }, psa10: { count: 3, mystery: 1 } } } }))
      .toBe("ppt_graded_unrecognized_shape");
  });

  it("is ppt_card_not_object for a card payload that is not an object", () => {
    expect(reasonOf("a string")).toBe("ppt_card_not_object");
    expect(reasonOf([1, 2])).toBe("ppt_card_not_object");
    expect(reasonOf(null)).toBe("ppt_card_not_object");
  });

  it("is data whenever at least one grade parses, even beside unparseable keys", () => {
    expect(reasonOf({
      ebay: { salesByGrade: { psa10: { count: 2, averagePrice: 500 }, "PSA 9": { count: 1, averagePrice: 1 } } },
    })).toBe("data");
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

describe("fetchPptGradedByTcgplayerId — outcome classification", () => {
  const originalFetch = globalThis.fetch;
  let log: jest.SpyInstance;

  function mockFetch(impl: () => Promise<unknown>) {
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockImplementation(impl);
  }
  const ok = (body: unknown) => async () => ({
    ok: true,
    status: 200,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  });
  const logged = (tag: string) => log.mock.calls.some((c) => c[0] === tag);

  beforeEach(() => {
    log = jest.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    (globalThis as { fetch: unknown }).fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it("returns data for a card with parseable grades, using the 2-credit card URL", async () => {
    mockFetch(ok({ data: [PROBE_SHAPE_CARD] }));
    const r = await fetchPptGradedByTcgplayerId("k", 96392);
    expect(r.kind).toBe("data");
    if (r.kind === "data") {
      expect(r.grades.map((g) => `${g.company} ${g.grade}`).sort())
        .toEqual(["CGC 8.5", "PSA 10", "PSA 9"]);
    }
    const [url, init] = (globalThis.fetch as unknown as jest.Mock).mock.calls[0];
    expect(url).toBe(
      "https://www.pokemonpricetracker.com/api/v2/cards?tcgPlayerId=96392&includeEbay=true&days=90",
    );
    expect(init.headers).toEqual({ Authorization: "Bearer k" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("returns empty — and logs nothing — for a known card whose grade host has no grade keys", async () => {
    mockFetch(ok({ data: [{ name: "Pikachu", tcgPlayerId: 1, ebay: { salesByGrade: {} } }] }));
    await expect(fetchPptGradedByTcgplayerId("k", 1)).resolves.toEqual({ kind: "empty" });
    expect(logged("[ppt_unrecognized_shape]")).toBe(false);
    expect(logged("[ppt_graded_unrecognized_shape]")).toBe(false);
  });

  it.each([
    ["no ebay section", { name: "Pikachu", tcgPlayerId: 1 }, "ppt_no_ebay_section"],
    ["no grade host", { name: "Pikachu", tcgPlayerId: 1, ebay: { somethingNew: [1] } }, "ppt_no_grade_host"],
  ])("returns unavailable and logs the keys for %s (never cached)", async (_label, card, reason) => {
    mockFetch(ok({ data: [card] }));
    await expect(fetchPptGradedByTcgplayerId("k", 1)).resolves.toEqual({ kind: "unavailable", reason });
    const call = log.mock.calls.find((c) => c[0] === "[ppt_graded_unrecognized_shape]");
    expect(call).toBeDefined();
    const payload = JSON.parse(call![1] as string);
    expect(payload.reason).toBe(reason);
    expect(payload).toHaveProperty("ebay_keys");
    expect(payload).toHaveProperty("host_keys");
    if (reason === "ppt_no_grade_host") expect(payload.ebay_keys).toEqual(["somethingNew"]);
  });

  it("returns unavailable and logs the shape when grade keys do not parse", async () => {
    mockFetch(ok({ data: [{ name: "X", ebay: { salesByGrade: { "PSA 10": { count: 3, averagePrice: 9 } } } }] }));
    await expect(fetchPptGradedByTcgplayerId("k", 7)).resolves.toEqual({
      kind: "unavailable",
      reason: "ppt_graded_unrecognized_shape",
    });
    expect(logged("[ppt_graded_unrecognized_shape]")).toBe(true);
  });

  it("returns not_found when the envelope carries no card", async () => {
    mockFetch(ok({ data: [] }));
    await expect(fetchPptGradedByTcgplayerId("k", 1)).resolves.toEqual({ kind: "not_found" });
    mockFetch(ok({ foo: "bar" }));
    await expect(fetchPptGradedByTcgplayerId("k", 1)).resolves.toEqual({ kind: "not_found" });
  });

  it("returns unavailable for HTTP errors, 429s, non-JSON and fetch failures", async () => {
    mockFetch(async () => ({ ok: false, status: 429, text: async () => "rate limited" }));
    const r429 = await fetchPptGradedByTcgplayerId("k", 1);
    expect(r429.kind).toBe("unavailable");
    if (r429.kind === "unavailable") expect(r429.reason).toMatch(/^ppt_http_429:/);

    mockFetch(async () => ({ ok: false, status: 503, text: async () => "" }));
    expect((await fetchPptGradedByTcgplayerId("k", 1)).kind).toBe("unavailable");

    mockFetch(ok("<html>not json</html>"));
    const nonJson = await fetchPptGradedByTcgplayerId("k", 1);
    expect(nonJson.kind).toBe("unavailable");
    if (nonJson.kind === "unavailable") expect(nonJson.reason).toMatch(/^ppt_non_json:/);

    mockFetch(async () => {
      throw new Error("socket hang up");
    });
    const err = await fetchPptGradedByTcgplayerId("k", 1);
    expect(err.kind).toBe("unavailable");
    if (err.kind === "unavailable") expect(err.reason).toBe("ppt_fetch_error:socket hang up");
  });

  describe("timeout and body-read failures (never throw, never cached)", () => {
    const named = (name: string, message = name) => Object.assign(new Error(message), { name });
    /** Replace AbortSignal.timeout with a signal that fires after `ms` real ms. */
    function fastTimeout(ms = 5) {
      const requested: number[] = [];
      jest.spyOn(AbortSignal, "timeout").mockImplementation((t: number) => {
        requested.push(t);
        const c = new AbortController();
        setTimeout(() => c.abort(named("TimeoutError", "signal timed out")), ms);
        return c.signal;
      });
      return requested;
    }
    const rejectOnAbort = (signal: AbortSignal) =>
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

    it("bounds the request with a 10 s AbortSignal.timeout and maps expiry to ppt_timeout", async () => {
      const requested = fastTimeout();
      mockFetch(async (_url?: unknown, init?: unknown) => rejectOnAbort((init as RequestInit).signal!));
      await expect(fetchPptGradedByTcgplayerId("k", 1))
        .resolves.toEqual({ kind: "unavailable", reason: "ppt_timeout" });
      expect(requested).toEqual([10_000]);
    });

    it("maps a timeout while reading the body to ppt_timeout (the signal covers the body)", async () => {
      fastTimeout();
      mockFetch(async (_url?: unknown, init?: unknown) => ({
        ok: true,
        status: 200,
        text: () => rejectOnAbort((init as RequestInit).signal!),
      }));
      await expect(fetchPptGradedByTcgplayerId("k", 1))
        .resolves.toEqual({ kind: "unavailable", reason: "ppt_timeout" });
    });

    it("maps a body-read error to ppt_body_read_error and an abort to ppt_aborted", async () => {
      mockFetch(async () => ({
        ok: true,
        status: 200,
        text: async () => {
          throw new Error("connection reset");
        },
      }));
      await expect(fetchPptGradedByTcgplayerId("k", 1))
        .resolves.toEqual({ kind: "unavailable", reason: "ppt_body_read_error:connection reset" });

      mockFetch(async () => {
        throw named("AbortError");
      });
      await expect(fetchPptGradedByTcgplayerId("k", 1))
        .resolves.toEqual({ kind: "unavailable", reason: "ppt_aborted" });
    });
  });
});
