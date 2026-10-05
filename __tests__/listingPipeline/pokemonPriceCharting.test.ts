import {
  cardNumberMatchesProductName,
  cardSetMatchCandidates,
  consoleNameMatchesCardSet,
  extractLoosePriceCents,
  extractPriceChartingCardNumber,
  extractPriceChartingMatch,
  fetchPricechartingLoosePrice,
  nameTokens,
  nameTokensOverlap,
  PRICECHARTING_GAME_CONSOLE_PREFIXES,
  priceChartingApiKey,
  priceChartingGameForConsoleName,
  priceChartingGameMatches,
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

  // --- era-code prefixes (the 82.9%-false-positive fix, 2026-09-16) ---------
  // Our card_set is the tcgcsv group name, which carries an era code
  // PriceCharting has no concept of.
  it("matches through a colon era-code prefix on card_set", () => {
    expect(consoleNameMatchesCardSet("Pokemon Surging Sparks", "SV08: Surging Sparks")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Astral Radiance", "SWSH10: Astral Radiance")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Paldea Evolved", "SV: Paldea Evolved")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Crown Zenith", "SWSH: Crown Zenith")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Mega Evolution", "ME01: Mega Evolution")).toBe(true);
  });

  it("matches a dash era-code prefix with the code KEPT ('XY - Evolutions' = 'Pokemon XY Evolutions')", () => {
    expect(consoleNameMatchesCardSet("Pokemon XY Evolutions", "XY – Evolutions")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon XY Evolutions", "XY - Evolutions")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Burning Shadows", "SM - Burning Shadows")).toBe(true);
  });

  it("still flags a genuinely different set that shares the era code", () => {
    // XY Evolutions is not XY base — this must NOT be rescued by the prefix work.
    expect(consoleNameMatchesCardSet("Pokemon XY", "XY – Evolutions")).toBe(false);
    expect(consoleNameMatchesCardSet("Pokemon Scarlet & Violet", "SV08: Surging Sparks")).toBe(false);
    expect(consoleNameMatchesCardSet("Pokemon Astral Radiance", "SWSH09: Brilliant Stars")).toBe(false);
  });

  it("leaves a prefix-less set name untouched", () => {
    expect(consoleNameMatchesCardSet("Pokemon Base Set", "Base Set")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Fossil", "Fossil")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Jungle", "Jungle")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Neo Genesis", "Neo Genesis")).toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon EX Emerald", "EX Emerald")).toBe(true);
    // A colon that is NOT an era code must not be stripped.
    expect(consoleNameMatchesCardSet("Pokemon Hidden Fates: Shiny Vault", "Hidden Fates: Shiny Vault"))
      .toBe(true);
    expect(consoleNameMatchesCardSet("Pokemon Shiny Vault", "Hidden Fates: Shiny Vault")).toBe(false);
  });

  it("tolerates the accented 'Pokémon' spelling on the console side", () => {
    expect(consoleNameMatchesCardSet("Pokémon Surging Sparks", "SV08: Surging Sparks")).toBe(true);
  });
});

describe("cardSetMatchCandidates", () => {
  it("emits the raw, code-kept and code-dropped spellings for a colon prefix", () => {
    expect(cardSetMatchCandidates("SV08: Surging Sparks").sort()).toEqual(
      ["surging sparks", "sv08 surging sparks", "sv08: surging sparks"].sort(),
    );
  });

  it("emits the same three for a dash prefix", () => {
    expect(cardSetMatchCandidates("XY - Evolutions").sort()).toEqual(
      ["evolutions", "xy - evolutions", "xy evolutions"].sort(),
    );
  });

  it("emits exactly one candidate for a prefix-less set", () => {
    expect(cardSetMatchCandidates("Base Set")).toEqual(["base set"]);
    expect(cardSetMatchCandidates("Hidden Fates: Shiny Vault")).toEqual(["hidden fates: shiny vault"]);
  });

  it("returns an empty list for a blank set", () => {
    expect(cardSetMatchCandidates("   ")).toEqual([]);
  });
});

describe("nameTokens", () => {
  it("drops short tokens and TCG noise words", () => {
    expect(nameTokens("Pokemon Charizard V Holo Rare")).toEqual(["charizard"]);
  });

  it("splits on punctuation but keeps accented letters intact", () => {
    expect(nameTokens("Farfetch'd")).toEqual(["farfetch"]);
    expect(nameTokens("Mr. Mime")).toEqual(["mime"]);
    expect(nameTokens("Flabébé")).toEqual(["flabébé"]);
  });

  it("returns an empty list for null/blank/all-noise input", () => {
    expect(nameTokens(null)).toEqual([]);
    expect(nameTokens("")).toEqual([]);
    expect(nameTokens("Holo Promo")).toEqual([]);
  });
});

describe("nameTokensOverlap", () => {
  it("passes on a single shared identity token", () => {
    expect(nameTokensOverlap("Charizard", "Pokemon Charizard #4")).toBe(true);
    expect(nameTokensOverlap("Pikachu", "Pokemon Pikachu #58")).toBe(true);
    expect(nameTokensOverlap("Base Set Energy", "Pokemon Energy")).toBe(true);
  });

  it("fails when no meaningful token is shared", () => {
    expect(nameTokensOverlap("Charizard", "Pokemon Bulbasaur #1")).toBe(false);
  });

  it("returns true (no signal) when the search name has no meaningful tokens", () => {
    expect(nameTokensOverlap("Ho-Oh", "Pokemon Lugia #9")).toBe(true);
    expect(nameTokensOverlap(null, "Pokemon Lugia #9")).toBe(true);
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

  // --- name-token overlap bar (2026-09-16) ----------------------------------
  it("accepts a top hit that shares an identity token with the searched name", () => {
    const body = { products: [{ id: "1", "product-name": "Charizard #4", "console-name": "Pokemon Base Set" }] };
    expect(extractPriceChartingMatch(body, "Charizard")?.id).toBe("1");
    const pika = { products: [{ id: "2", "product-name": "Pikachu #58", "console-name": "Pokemon Base Set" }] };
    expect(extractPriceChartingMatch(pika, "Pikachu")?.id).toBe("2");
    const energy = { products: [{ id: "3", "product-name": "Energy", "console-name": "Pokemon Base Set" }] };
    expect(extractPriceChartingMatch(energy, "Base Set Energy")?.id).toBe("3");
  });

  it("refuses a top hit with no token overlap rather than caching a wrong id", () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    const body = { products: [{ id: "9", "product-name": "Bulbasaur #1", "console-name": "Pokemon Base Set" }] };
    expect(extractPriceChartingMatch(body, "Charizard")).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_no_token_overlap]");
  });

  it("applies no bar when the searched name is omitted (raw-envelope callers)", () => {
    const body = { products: [{ id: "9", "product-name": "Bulbasaur #1" }] };
    expect(extractPriceChartingMatch(body)?.id).toBe("9");
  });

  it("applies no bar when the searched name carries no meaningful tokens", () => {
    const body = { products: [{ id: "9", "product-name": "Lugia #9" }] };
    expect(extractPriceChartingMatch(body, "Ho-Oh")?.id).toBe("9");
  });
});

describe("priceChartingGameMatches / priceChartingGameForConsoleName", () => {
  // Real console-names observed on prod mappings, 2026-10-05.
  const POKEMON = [
    "Pokemon Neo Destiny",
    "Pokemon Promo",
    "Pokemon Japanese Promo",
    "Pokemon Scarlet & Violet 151",
    "Pokemon Go",
    "Pokémon Base Set",
    "POKEMON BASE SET",
    "pokémon jungle",
    "Pokemon",
  ];
  const NOT_POKEMON = [
    "Comic Books Pokemon Adventures", // contains "Pokemon" — why it is a PREFIX rule
    "Nintendo DS",
    "PAL Nintendo DS",
    "PAL Wii",
    "Marvel 2024 Upper Deck Studios",
    "YuGiOh 2025 Mega Pack Tin",
    "YuGiOh Starter Deck: Joey",
    "Dragon Ball Fusion World Promos",
    "One Piece Romance Dawn",
    "Playstation 2",
    "Funko POP Games",
    "Riftbound Spiritforged",
    "Pokemonster Cards", // no word boundary after the prefix
  ];

  it.each(POKEMON)("accepts %p as pokemon", (c) => {
    expect(priceChartingGameForConsoleName(c)).toBe("pokemon");
    expect(priceChartingGameMatches(c, "pokemon")).toBe(true);
  });

  it.each(NOT_POKEMON)("refuses %p", (c) => {
    expect(priceChartingGameForConsoleName(c)).toBeNull();
    expect(priceChartingGameMatches(c, "pokemon")).toBe(false);
  });

  it("accepts a decomposed (NFD) accent", () => {
    expect(priceChartingGameMatches("Poke\u0301mon Fossil", "pokemon")).toBe(true);
  });

  it("fails CLOSED on a missing or blank console-name (wrong ids are cached forever)", () => {
    expect(priceChartingGameMatches(null, "pokemon")).toBe(false);
    expect(priceChartingGameMatches("", "pokemon")).toBe(false);
    expect(priceChartingGameMatches("   ", "pokemon")).toBe(false);
  });

  it("keeps the console-name -> game mapping in one table keyed by game", () => {
    expect(Object.keys(PRICECHARTING_GAME_CONSOLE_PREFIXES)).toEqual(["pokemon"]);
  });
});

describe("extractPriceChartingMatch game guard", () => {
  it("refuses a non-Pokémon top hit even when the name overlaps", () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    const body = {
      products: [{ id: "5", "product-name": "Pikachu #3", "console-name": "Comic Books Pokemon Adventures" }],
    };
    expect(extractPriceChartingMatch(body, "Pikachu", "pokemon")).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_wrong_game_match]");
    expect(JSON.parse(log.mock.calls[0][1])).toMatchObject({
      expected_game: "pokemon",
      console_name: "Comic Books Pokemon Adventures",
      rejected_id: "5",
    });
  });

  it("refuses a video-game top hit", () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    const body = { products: [{ id: "6", "product-name": "Pokemon Platinum", "console-name": "Nintendo DS" }] };
    expect(extractPriceChartingMatch(body, "Platinum", "pokemon")).toBeNull();
  });

  it("refuses a top hit with no console-name when a game is expected", () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    const body = { products: [{ id: "7", "product-name": "Charizard #4" }] };
    expect(extractPriceChartingMatch(body, "Charizard", "pokemon")).toBeNull();
  });

  it("accepts a Pokémon top hit", () => {
    expect(extractPriceChartingMatch(SEARCH_BODY, "Shining Charizard", "pokemon")?.id).toBe("6910");
  });

  it("only judges the TOP hit — a Pokémon second hit does not rescue a wrong-game first", () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    const body = {
      products: [
        { id: "8", "product-name": "Pikachu", "console-name": "Nintendo DS" },
        { id: "9", "product-name": "Pikachu #58", "console-name": "Pokemon Base Set" },
      ],
    };
    expect(extractPriceChartingMatch(body, "Pikachu", "pokemon")).toBeNull();
  });

  it("applies no game guard when no game is passed (raw-envelope callers)", () => {
    const body = { products: [{ id: "6", "product-name": "Pokemon Platinum", "console-name": "Nintendo DS" }] };
    expect(extractPriceChartingMatch(body)?.id).toBe("6");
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
    expect(await searchPriceCharting(null, "Shining Charizard", "Neo Destiny", "pokemon")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries name + set and returns the top match (including consoleName)", async () => {
    const fetchMock = mockFetchOnce(SEARCH_BODY);
    const match = await searchPriceCharting("tok", "Shining Charizard", "Neo Destiny", "pokemon");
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
    await searchPriceCharting("tok", "Shining Charizard", null, "pokemon");
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain(encodeURIComponent("Shining Charizard"));
    expect(url).not.toContain("undefined");
  });

  it("logs low-confidence matches for the verification pass", async () => {
    mockFetchOnce(AMBIGUOUS_SEARCH_BODY);
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    const match = await searchPriceCharting("tok", "Judge", "Professor Program", "pokemon");
    expect(match?.lowConfidence).toBe(true);
    expect(log.mock.calls[0][0]).toBe("[pricecharting_low_confidence_match]");
  });

  it("refuses a top hit whose name shares nothing with the card we searched for", async () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    mockFetchOnce({
      status: "success",
      products: [{ id: "77", "product-name": "Bulbasaur #1", "console-name": "Pokemon Base Set" }],
    });
    expect(await searchPriceCharting("tok", "Shining Charizard", "Neo Destiny", "pokemon")).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_no_token_overlap]");
  });

  it("refuses a top hit from another game (logged, so the caller negative-caches)", async () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    mockFetchOnce({
      status: "success",
      products: [{ id: "88", "product-name": "Pikachu #1", "console-name": "YuGiOh 2025 Mega Pack Tin" }],
    });
    expect(await searchPriceCharting("tok", "Pikachu", "Base Set", "pokemon")).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_wrong_game_match]");
  });

  it("returns null on a non-2xx, on non-JSON, and on a thrown fetch", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockFetchOnce("rate limited", { ok: false, status: 429 });
    expect(await searchPriceCharting("tok", "X", "Y", "pokemon")).toBeNull();
    mockFetchOnce("<html>nope</html>");
    expect(await searchPriceCharting("tok", "X", "Y", "pokemon")).toBeNull();
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockRejectedValue(new Error("boom"));
    expect(await searchPriceCharting("tok", "X", "Y", "pokemon")).toBeNull();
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
