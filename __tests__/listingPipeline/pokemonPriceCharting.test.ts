import {
  cardNumberMatchesProductName,
  consoleNameMatchesCardSet,
  extractLoosePriceCents,
  extractPriceChartingCardNumber,
  extractPriceChartingMatch,
  fetchPricechartingLoosePrice,
  priceChartingApiKey,
  searchMatchIsLowConfidence,
  searchPriceCharting,
} from "../../supabase/functions/_shared/listing/pokemon_price_charting";

/**
 * PriceCharting shared-client unit tests.
 *
 * Fixtures mirror the documented + live-probed shapes (2026-09-09):
 *   /api/products -> { status, products: [ { id, "product-name", "console-name" } ] }
 *   /api/product  -> { status, id, "product-name", "loose-price": <integer pennies> }
 * Prices are ALREADY cents, which is the single most load-bearing fact in this
 * module — a dollars parse would inflate every value 100x.
 */

const SEARCH_BODY = {
  status: "success",
  products: [
    // The /api/products endpoint returns loose-price inline — the same field
    // /api/product returns, in the same integer-pennies format.
    { id: "6910", "product-name": "Shining Charizard #107", "console-name": "Pokemon Neo Destiny", "loose-price": 136825 },
    { id: "6911", "product-name": "Dark Tyranitar #29", "console-name": "Pokemon Neo Destiny" },
  ],
};

/** The cross-set collision the low-confidence flag exists for. */
const AMBIGUOUS_SEARCH_BODY = {
  status: "success",
  products: [
    { id: "111", "product-name": "Judge [Professor Program]", "console-name": "Pokemon Promo" },
    { id: "222", "product-name": "Judge [Professor Program]", "console-name": "Pokemon Black Star Promo" },
  ],
};

const PRODUCT_BODY = {
  status: "success",
  id: "6910",
  "product-name": "Shining Charizard #107",
  "console-name": "Pokemon Neo Destiny",
  "loose-price": 136825,
};

type EnvHost = { Deno?: { env: { get: (k: string) => string | undefined } } };

function setEnv(vars: Record<string, string | undefined>) {
  (globalThis as EnvHost).Deno = { env: { get: (k: string) => vars[k] } };
}

function mockFetchOnce(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  const fn = jest.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  });
  (globalThis as { fetch: unknown }).fetch = fn;
  return fn;
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  (globalThis as { fetch: unknown }).fetch = originalFetch;
  delete (globalThis as EnvHost).Deno;
  jest.restoreAllMocks();
});

describe("priceChartingApiKey", () => {
  it("returns the trimmed token when set", () => {
    setEnv({ PRICECHARTING_API_KEY: "  abc123  " });
    expect(priceChartingApiKey()).toBe("abc123");
  });

  it("returns null when unset or blank (fail-soft, mirrors pptApiKey)", () => {
    setEnv({});
    expect(priceChartingApiKey()).toBeNull();
    setEnv({ PRICECHARTING_API_KEY: "   " });
    expect(priceChartingApiKey()).toBeNull();
  });
});

describe("searchMatchIsLowConfidence", () => {
  it("is false for a single result — nothing to be ambiguous with", () => {
    expect(searchMatchIsLowConfidence(["Shining Charizard #107"])).toBe(false);
  });

  it("is false when the top two are clearly different cards", () => {
    expect(searchMatchIsLowConfidence(["Shining Charizard #107", "Dark Tyranitar #29"])).toBe(false);
  });

  it("is true when the top two share a product-name (same card, different sets)", () => {
    expect(
      searchMatchIsLowConfidence(["Judge [Professor Program]", "Judge [Professor Program]"]),
    ).toBe(true);
  });

  it("is true when one name is a prefix of the other, case/space-insensitively", () => {
    expect(searchMatchIsLowConfidence(["Judge", "  JUDGE  [Professor Program]"])).toBe(true);
  });
});

describe("consoleNameMatchesCardSet", () => {
  it("matches after stripping the 'Pokemon ' prefix", () => {
    expect(consoleNameMatchesCardSet("Pokemon Neo Destiny", "Neo Destiny")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Base Set", "Base Set")).toBe(true);
  });

  it("is case- and whitespace-insensitive", () => {
    expect(consoleNameMatchesCardSet("POKEMON NEO DESTINY", "neo destiny")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon  Base  Set", "Base Set")).toBe(true);
  });

  it("returns false when the set names differ — a wrong-printing signal", () => {
    expect(consoleNameMatchesCardSet("Pokemon Neo Destiny", "Base Set")).toBe(false);
    expect(consoleNameMatchesCardSet("Pokemon Base Set", "Neo Destiny")).toBe(false);
  });

  it("returns true (no signal) when either value is absent", () => {
    expect(consoleNameMatchesCardSet(null, "Neo Destiny")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Neo Destiny", null)).toBe(true);
    expect(consoleNameMatchesCardSet(null, null)).toBe(true);
  });

  it("flags known promo naming differences (acceptable — those rows need review anyway)", () => {
    // PriceCharting: "Pokemon Black Star Promo", our catalog: "Black Star Promos"
    expect(consoleNameMatchesCardSet("Pokemon Black Star Promo", "Black Star Promos")).toBe(false);
  });
});

describe("extractPriceChartingMatch", () => {
  it("takes the top hit's id, product-name, console-name, and loose-price", () => {
    expect(extractPriceChartingMatch(SEARCH_BODY)).toEqual({
      id: "6910",
      name: "Shining Charizard #107",
      consoleName: "Pokemon Neo Destiny",
      lowConfidence: false,
      loosePriceCents: 136825,
    });
  });

  it("flags a low-confidence top-1 pick; consoleName is extracted, loosePriceCents null when absent", () => {
    expect(extractPriceChartingMatch(AMBIGUOUS_SEARCH_BODY)).toEqual({
      id: "111",
      name: "Judge [Professor Program]",
      consoleName: "Pokemon Promo",
      lowConfidence: true,
      loosePriceCents: null,
    });
  });

  it("consoleName is null when the hit has no console-name field", () => {
    const m = extractPriceChartingMatch({ products: [{ id: "1", "product-name": "X" }] });
    expect(m?.consoleName).toBeNull();
  });

  it("coerces a numeric id to a string", () => {
    const m = extractPriceChartingMatch({ products: [{ id: 6910, "product-name": "X" }] });
    expect(m?.id).toBe("6910");
  });

  it("sets consoleName to null when the console-name field is absent or blank", () => {
    const m = extractPriceChartingMatch({
      products: [{ id: "1", "product-name": "X", "console-name": "" }],
    });
    expect(m?.consoleName).toBeNull();
    const m2 = extractPriceChartingMatch({ products: [{ id: "2", "product-name": "Y" }] });
    expect(m2?.consoleName).toBeNull();
  });

  it("returns null for an empty product list, an unrecognized shape, or a missing id", () => {
    expect(extractPriceChartingMatch({ products: [] })).toBeNull();
    expect(extractPriceChartingMatch({ status: "error" })).toBeNull();
    expect(extractPriceChartingMatch(null)).toBeNull();
    expect(extractPriceChartingMatch({ products: [{ "product-name": "X" }] })).toBeNull();
  });
});

describe("extractLoosePriceCents", () => {
  it("passes integer pennies through with NO unit conversion", () => {
    expect(extractLoosePriceCents(PRODUCT_BODY)).toBe(136825);
  });

  it("returns null for a missing, zero, or negative loose-price", () => {
    expect(extractLoosePriceCents({ id: "1" })).toBeNull();
    expect(extractLoosePriceCents({ "loose-price": 0 })).toBeNull();
    expect(extractLoosePriceCents({ "loose-price": -500 })).toBeNull();
  });

  it("refuses a non-integer (a dollars value would silently under-read 100x)", () => {
    expect(extractLoosePriceCents({ "loose-price": 1368.25 })).toBeNull();
  });

  it("refuses a value past the shared plausibility ceiling", () => {
    expect(extractLoosePriceCents({ "loose-price": 1_000_000 * 100 + 1 })).toBeNull();
    expect(extractLoosePriceCents({ "loose-price": 1_000_000 * 100 })).toBe(100_000_000);
  });

  it("accepts a numeric string (the API is JSON, but be tolerant of a quoted int)", () => {
    expect(extractLoosePriceCents({ "loose-price": "136825" })).toBe(136825);
  });
});

describe("searchPriceCharting", () => {
  it("returns null and makes NO request when the token is unset", async () => {
    const fetchMock = mockFetchOnce(SEARCH_BODY);
    jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await searchPriceCharting(null, "Shining Charizard", "Neo Destiny")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries name + set and returns the top match (including consoleName)", async () => {
    const fetchMock = mockFetchOnce(SEARCH_BODY);
    const match = await searchPriceCharting("tok", "Shining Charizard", "Neo Destiny");
    expect(match).toEqual({
      id: "6910",
      name: "Shining Charizard #107",
      consoleName: "Pokemon Neo Destiny",
      lowConfidence: false,
      loosePriceCents: 136825,
    });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/api/products");
    expect(url).toContain("t=tok");
    expect(url).toContain(encodeURIComponent("Shining Charizard Neo Destiny"));
  });

  it("omits a missing set from the query rather than sending 'undefined'", async () => {
    const fetchMock = mockFetchOnce(SEARCH_BODY);
    await searchPriceCharting("tok", "Shining Charizard", null);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain(encodeURIComponent("Shining Charizard"));
    expect(url).not.toContain("undefined");
  });

  it("logs low-confidence matches for the verification pass", async () => {
    mockFetchOnce(AMBIGUOUS_SEARCH_BODY);
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    const match = await searchPriceCharting("tok", "Judge", "Professor Program");
    expect(match?.lowConfidence).toBe(true);
    expect(log.mock.calls[0][0]).toBe("[pricecharting_low_confidence_match]");
  });

  it("returns null on a non-2xx, on non-JSON, and on a thrown fetch", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockFetchOnce("rate limited", { ok: false, status: 429 });
    expect(await searchPriceCharting("tok", "X", "Y")).toBeNull();
    mockFetchOnce("<html>nope</html>");
    expect(await searchPriceCharting("tok", "X", "Y")).toBeNull();
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockRejectedValue(new Error("boom"));
    expect(await searchPriceCharting("tok", "X", "Y")).toBeNull();
  });
});

describe("extractPriceChartingCardNumber", () => {
  it("extracts a purely numeric suffix", () => {
    expect(extractPriceChartingCardNumber("Shining Charizard #107")).toBe("107");
  });

  it("extracts a single-digit number", () => {
    expect(extractPriceChartingCardNumber("Charizard #4")).toBe("4");
  });

  it("extracts an alphanumeric suffix (e.g. BW-series promos)", () => {
    expect(extractPriceChartingCardNumber("Judge [Professor Program] #BW100")).toBe("bw100");
  });

  it("lowercases the result so comparison is case-insensitive", () => {
    expect(extractPriceChartingCardNumber("Card #SV042")).toBe("sv042");
  });

  it("returns null when there is no '#N' pattern", () => {
    expect(extractPriceChartingCardNumber("Shining Charizard")).toBeNull();
    expect(extractPriceChartingCardNumber("")).toBeNull();
    expect(extractPriceChartingCardNumber(null)).toBeNull();
  });
});

describe("cardNumberMatchesProductName", () => {
  it("returns true when the numbers match exactly", () => {
    expect(cardNumberMatchesProductName("Shining Charizard #107", "107/105")).toBe(true);
  });

  it("returns true for a leading-zero mismatch ('004/102' matches '#4')", () => {
    expect(cardNumberMatchesProductName("Charizard #4", "004/102")).toBe(true);
  });

  it("returns false when the numbers differ (wrong printing)", () => {
    expect(cardNumberMatchesProductName("Pikachu #25", "4/102")).toBe(false);
  });

  it("returns true when the product-name has no '#N' (absence is not a mismatch)", () => {
    expect(cardNumberMatchesProductName("Charizard", "4/102")).toBe(true);
    expect(cardNumberMatchesProductName(null, "4/102")).toBe(true);
  });

  it("returns true when the catalog card_number is blank or null (absence is not a mismatch)", () => {
    expect(cardNumberMatchesProductName("Charizard #4", "")).toBe(true);
    expect(cardNumberMatchesProductName("Charizard #4", null)).toBe(true);
  });

  it("handles alphanumeric numbers (BW-era promo vs catalog number)", () => {
    expect(cardNumberMatchesProductName("Card #BW100", "BW100")).toBe(true);
    expect(cardNumberMatchesProductName("Card #BW100", "BW099")).toBe(false);
  });

  it("uses only the primary part (before '/') from the catalog card_number", () => {
    expect(cardNumberMatchesProductName("Card #107", "107/165")).toBe(true);
    expect(cardNumberMatchesProductName("Card #165", "107/165")).toBe(false);
  });
});

describe("fetchPricechartingLoosePrice", () => {
  it("returns null and makes NO request when the token is unset", async () => {
    const fetchMock = mockFetchOnce(PRODUCT_BODY);
    jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await fetchPricechartingLoosePrice(null, "6910")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("extracts loose-price in cents from /api/product", async () => {
    const fetchMock = mockFetchOnce(PRODUCT_BODY);
    expect(await fetchPricechartingLoosePrice("tok", "6910")).toBe(136825);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/api/product?");
    expect(url).toContain("id=6910");
  });

  it("returns null when the product carries no usable ungraded value", async () => {
    mockFetchOnce({ status: "success", id: "6910", "loose-price": 0 });
    expect(await fetchPricechartingLoosePrice("tok", "6910")).toBeNull();
  });

  it("returns null on a non-2xx and on a thrown fetch", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockFetchOnce("nope", { ok: false, status: 500 });
    expect(await fetchPricechartingLoosePrice("tok", "6910")).toBeNull();
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockRejectedValue(new Error("boom"));
    expect(await fetchPricechartingLoosePrice("tok", "6910")).toBeNull();
  });
});
