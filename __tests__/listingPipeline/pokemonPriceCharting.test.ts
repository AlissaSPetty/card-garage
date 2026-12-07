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
  cardNumbersEquivalent,
  isSealedForPriceCharting,
  productPrintingMatchesCard,
  sealedScope,
  selectPriceChartingCandidates,
  priceChartingConsoleIsForeignLanguage,
  PRICECHARTING_REQUIRED_MARKERS,
  type PriceChartingMatchTarget,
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

/** A single with no number: the matcher judges printing only (today's top-1 shape). */
const NO_NUMBER: PriceChartingMatchTarget = { cardName: null, cardSet: null, cardNumber: null, sealed: false };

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
    expect(nameTokensOverlap("Ho-Oh ex (Non-Holo)", "Ho-Oh EX [Holo] #17")).toBe(true);
  });

  it("does not accept a shared collector number alone", () => {
    expect(nameTokensOverlap("Aarune - 139/103", "Flannery #139")).toBe(false);
    expect(nameTokensOverlap("Zacian - 015", "Latios #015")).toBe(false);
    expect(nameTokensOverlap("Aarune - 139/103", "Aarune #139")).toBe(true);
    // digits-only search name: any token still counts
    expect(nameTokensOverlap("151", "Pokemon 151 Booster")).toBe(true);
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
    expect(await searchPriceCharting(null, "Shining Charizard", "Neo Destiny", "pokemon", NO_NUMBER)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries name + set and returns the top match (including consoleName)", async () => {
    const fetchMock = mockFetchOnce(SEARCH_BODY);
    const match = await searchPriceCharting("tok", "Shining Charizard", "Neo Destiny", "pokemon", {
      cardName: "Shining Charizard", cardSet: "Neo Destiny", cardNumber: "107/105", sealed: false,
    });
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
    await searchPriceCharting("tok", "Shining Charizard", null, "pokemon", NO_NUMBER);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain(encodeURIComponent("Shining Charizard"));
    expect(url).not.toContain("undefined");
  });

  it("logs low-confidence matches for the verification pass", async () => {
    mockFetchOnce(AMBIGUOUS_SEARCH_BODY);
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    const match = await searchPriceCharting("tok", "Judge", "Professor Program", "pokemon", NO_NUMBER);
    expect(match?.lowConfidence).toBe(true);
    expect(log.mock.calls[0][0]).toBe("[pricecharting_low_confidence_match]");
  });

  it("refuses a top hit whose name shares nothing with the card we searched for", async () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    mockFetchOnce({
      status: "success",
      products: [{ id: "77", "product-name": "Bulbasaur #1", "console-name": "Pokemon Base Set" }],
    });
    expect(await searchPriceCharting("tok", "Shining Charizard", "Neo Destiny", "pokemon", NO_NUMBER)).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_no_token_overlap]");
  });

  it("refuses a top hit from another game (logged, so the caller negative-caches)", async () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    mockFetchOnce({
      status: "success",
      products: [{ id: "88", "product-name": "Pikachu #1", "console-name": "YuGiOh 2025 Mega Pack Tin" }],
    });
    expect(await searchPriceCharting("tok", "Pikachu", "Base Set", "pokemon", NO_NUMBER)).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_wrong_game_match]");
  });

  it("returns null on a non-2xx, on non-JSON, and on a thrown fetch", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockFetchOnce("rate limited", { ok: false, status: 429 });
    expect(await searchPriceCharting("tok", "X", "Y", "pokemon", NO_NUMBER)).toBeNull();
    mockFetchOnce("<html>nope</html>");
    expect(await searchPriceCharting("tok", "X", "Y", "pokemon", NO_NUMBER)).toBeNull();
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockRejectedValue(new Error("boom"));
    expect(await searchPriceCharting("tok", "X", "Y", "pokemon", NO_NUMBER)).toBeNull();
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

  it("returns null for a digit-less '#' token — PriceCharting's 'number not recorded' placeholder (PR 8)", () => {
    expect(extractPriceChartingCardNumber("Crobat BREAK #XY-P")).toBeNull();
    expect(cardNumberMatchesProductName("Crobat BREAK #XY-P", "XY181")).toBe(true);
    expect(selectPriceChartingCandidates(
      ["Crobat BREAK #XY-P"], { cardName: "Crobat BREAK", cardSet: "XY Promos", cardNumber: "XY181", sealed: false },
    )).toEqual({ eligible: [0] });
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

// ---------------------------------------------------------------------------
// Data-audit PR 8 (2026-10-11): number normalization + prefer-then-refuse.
// ---------------------------------------------------------------------------

describe("cardNumbersEquivalent (PR 8 normalization)", () => {
  it("strips leading zeros and keeps the letter suffix as identity", () => {
    expect(cardNumbersEquivalent("039a", "39a")).toBe(true);
    expect(cardNumbersEquivalent("004", "4")).toBe(true);
    expect(cardNumbersEquivalent("39a", "39")).toBe(false);
    expect(cardNumbersEquivalent("39a", "39b")).toBe(false);
  });

  it("strips leading zeros under a shared letter prefix ('H03' == 'H3', 'TG04' == 'TG4')", () => {
    expect(cardNumbersEquivalent("h03", "H3")).toBe(true);
    expect(cardNumbersEquivalent("TG04", "tg4")).toBe(true);
  });

  it("treats the promo prefixes as optional on either side", () => {
    expect(cardNumbersEquivalent("xy39", "39")).toBe(true);
    expect(cardNumbersEquivalent("210", "SM210")).toBe(true);
    expect(cardNumbersEquivalent("swsh020", "20")).toBe(true);
    expect(cardNumbersEquivalent("SWS020", "SWSH20")).toBe(true);
    expect(cardNumbersEquivalent("SVP193", "193")).toBe(true);
    expect(cardNumbersEquivalent("BW100", "100")).toBe(true);
    expect(cardNumbersEquivalent("HGSS01", "1")).toBe(true);
  });

  it("never matches a gallery / sub-set prefix to a bare main-set number", () => {
    expect(cardNumbersEquivalent("TG04", "26")).toBe(false);
    expect(cardNumbersEquivalent("TG04", "4")).toBe(false);
    expect(cardNumbersEquivalent("GG05", "5")).toBe(false);
    expect(cardNumbersEquivalent("RC5", "5")).toBe(false);
    expect(cardNumbersEquivalent("H3", "3")).toBe(false);
    // Bare SV is the Shiny Vault gallery in this catalog, not a promo prefix.
    expect(cardNumbersEquivalent("SV49", "49")).toBe(false);
    expect(cardNumbersEquivalent("SV49", "sv049")).toBe(true);
    // Two different gallery prefixes never match either.
    expect(cardNumbersEquivalent("TG04", "GG04")).toBe(false);
  });

  it("still requires the digits to agree under optional prefixes", () => {
    expect(cardNumbersEquivalent("xy39", "40")).toBe(false);
  });

  it("falls back to exact equality for values outside the letters-digits-letters shape", () => {
    expect(cardNumbersEquivalent("SM-P", "sm-p")).toBe(true);
    expect(cardNumbersEquivalent("ABC-1", "abc1")).toBe(false);
  });
});

describe("cardNumberMatchesProductName (PR 8 normalization)", () => {
  it("matches the formats the old exact compare wrongly flagged", () => {
    expect(cardNumberMatchesProductName("Venusaur #39a", "039a/185")).toBe(true);
    expect(cardNumberMatchesProductName("Mewtwo #H3", "H03/H32")).toBe(true);
    expect(cardNumberMatchesProductName("Pikachu #TG4", "TG04/TG30")).toBe(true);
    expect(cardNumberMatchesProductName("Pikachu #39", "XY39")).toBe(true);
  });

  it("still flags a gallery card matched to a main-set product", () => {
    expect(cardNumberMatchesProductName("Pikachu #26", "TG04/TG30")).toBe(false);
  });
});

describe("isSealedForPriceCharting", () => {
  it("is sealed only for blank number AND blank rarity", () => {
    expect(isSealedForPriceCharting("", "")).toBe(true);
    expect(isSealedForPriceCharting(null, undefined)).toBe(true);
    expect(isSealedForPriceCharting("  ", "Common")).toBe(false); // unnumbered energy
    expect(isSealedForPriceCharting("4/102", "")).toBe(false);
  });
});

describe("productPrintingMatchesCard", () => {
  it("rejects a product with a bracketed variant tag our card lacks (rule C2)", () => {
    expect(productPrintingMatchesCard("Pikachu [Reverse Holo] #25", "Pikachu", "Base Set")).toBe(false);
    expect(productPrintingMatchesCard("Charizard [1st Edition] #4", "Charizard", "Base Set")).toBe(false);
    expect(productPrintingMatchesCard("Pikachu [Cosmos Holo] #1", "Pikachu", "Promos")).toBe(false);
  });

  it("accepts the tag when our card (name or set) carries it", () => {
    expect(productPrintingMatchesCard("Pikachu [Reverse Holo] #25", "Pikachu (Reverse Holofoil)", "Base Set")).toBe(true);
    expect(productPrintingMatchesCard("Charizard [1st Edition] #4", "Charizard", "Base Set (1st Edition)")).toBe(true);
    expect(productPrintingMatchesCard("Pikachu [Worlds 2023] #1", "Pikachu", "World Championships 2023")).toBe(true);
  });

  it("requires the Staff / Master Ball / Poke Ball marker our card carries (rule C1n)", () => {
    expect(productPrintingMatchesCard("Mienshao #53", "Mienshao (Master Ball Pattern)", "SV: White Flare")).toBe(false);
    expect(productPrintingMatchesCard("Mienshao [Master Ball] #53", "Mienshao (Master Ball Pattern)", "SV: White Flare")).toBe(true);
    expect(productPrintingMatchesCard("Hilda #84", "Hilda (Poke Ball Pattern)", "SV: White Flare")).toBe(false);
    expect(productPrintingMatchesCard("Serperior #64", "Serperior - 064 [Staff]", "ME: Mega Evolution Promo")).toBe(false);
    expect(productPrintingMatchesCard("Serperior [Staff] #64", "Serperior - 064 [Staff]", "ME: Mega Evolution Promo")).toBe(true);
  });

  it("requires the code card / Pokemon Center marker our card carries", () => {
    expect(productPrintingMatchesCard("Mythical Collection [Magearna]", "Code Card - Mythical Collection [Volcanion]", "XY - Evolutions")).toBe(false);
    expect(productPrintingMatchesCard("Code Card Mythical Collection", "Code Card - Mythical Collection [Volcanion]", "XY - Evolutions")).toBe(true);
    expect(productPrintingMatchesCard("Charmander #44", "Charmander - 044 (Pokemon Center Exclusive)", "SV: Scarlet & Violet Promo Cards")).toBe(false);
    expect(productPrintingMatchesCard("Charmander [Pokemon Center] #44", "Charmander - 044 (Pokemon Center Exclusive)", "SV: Scarlet & Violet Promo Cards")).toBe(true);
  });

  it("passes a plain product for a plain card", () => {
    expect(productPrintingMatchesCard("Pikachu #25", "Pikachu", "Base Set")).toBe(true);
  });

  // outlier-condition-gap (2026-12-05): markers measured on prod, see the
  // PRICECHARTING_REQUIRED_MARKERS comment.
  const MISC = "Miscellaneous Cards & Products";
  it("requires cosmos when our card is a Cosmos Holo", () => {
    expect(productPrintingMatchesCard("Snorlax #143", "Hop's Snorlax - 143/182 (Cosmos Holo)", MISC)).toBe(false);
    expect(productPrintingMatchesCard("Absol [Holo] #97", "Absol - 097/189 (Cosmos Holo)", MISC)).toBe(false);
    expect(productPrintingMatchesCard("Absol [Cosmos Holo] #97", "Absol - 097/189 (Cosmos Holo)", MISC)).toBe(true);
  });

  it("requires cracked ice, except on HGSS10 / HGSS11 (which only exist as cracked ice)", () => {
    expect(productPrintingMatchesCard("Rayquaza #10", "Rayquaza - 10/20 (Cracked Ice Holo)", MISC)).toBe(false);
    expect(productPrintingMatchesCard("Rayquaza [Cracked Ice] #10", "Rayquaza - 10/20 (Cracked Ice Holo)", MISC)).toBe(true);
    expect(productPrintingMatchesCard("Latios #HGSS11", "Latios - HGSS11 (Cracked Ice Holo)", "HGSS Promos")).toBe(true);
    expect(productPrintingMatchesCard("Latias #HGSS10", "Latias - HGSS10 (Cracked Ice Holo)", "HGSS Promos")).toBe(true);
    // The exemption is the number, not the name: another Latios still needs it.
    expect(productPrintingMatchesCard("Latios #12", "Latios - 12/20 (Cracked Ice Holo)", MISC)).toBe(false);
  });

  it("requires the store exclusive, accepting EB Games for GameStop (one brand)", () => {
    expect(productPrintingMatchesCard("Dragonite [Holo] #131", "Dragonite - 131/195 (Gamestop Exclusive)", MISC)).toBe(false);
    expect(productPrintingMatchesCard("Umbreon [EB Games] #130", "Umbreon - 130/197 (GameStop Exclusive)", MISC)).toBe(true);
    expect(productPrintingMatchesCard("Umbreon [GameStop] #130", "Umbreon - 130/197 (EB Games Exclusive)", MISC)).toBe(true);
    expect(productPrintingMatchesCard("Piplup #32", "Piplup - 32/156 (Toys R Us Exclusive)", MISC)).toBe(false);
    expect(productPrintingMatchesCard("Piplup [ToysRUs] #32", "Piplup - 32/156 (Toys R Us Exclusive)", MISC)).toBe(true);
    expect(productPrintingMatchesCard("Dreepy #128", "Dreepy - 128/167 (Library Exclusive)", MISC)).toBe(false);
    expect(productPrintingMatchesCard("Dreepy [Library] #128", "Dreepy - 128/167 (Library Exclusive)", MISC)).toBe(true);
    expect(productPrintingMatchesCard("Snorlax #80", "Snorlax - 80/106 (Build-a-Bear Workshop Exclusive)", MISC)).toBe(false);
    expect(productPrintingMatchesCard("Snorlax [Build-A-Bear] #80", "Snorlax - 80/106 (Build-a-Bear Workshop Exclusive)", MISC)).toBe(true);
  });

  it("requires league / gym for Great Ball League and (GYM) cards", () => {
    expect(productPrintingMatchesCard("Pikachu #1", "Pikachu (Great Ball League)", "League & Championship Cards")).toBe(false);
    expect(productPrintingMatchesCard("Pikachu [Great Ball League] #1", "Pikachu (Great Ball League)", "League & Championship Cards")).toBe(true);
    expect(productPrintingMatchesCard("Onix #56", "Onix (GYM)", "League & Championship Cards")).toBe(false);
  });

  it("requires prize pack when our SET is Prize Pack Series Cards (set-scoped marker)", () => {
    expect(productPrintingMatchesCard("Dunsparce #207", "Dunsparce - 207/264", "Prize Pack Series Cards")).toBe(false);
    expect(productPrintingMatchesCard("Dunsparce [Prize Pack] #207", "Dunsparce - 207/264", "Prize Pack Series Cards")).toBe(true);
    // A set-scoped marker does not fire on our NAME.
    expect(productPrintingMatchesCard("Prize Pack Binder", "Prize Pack Binder", "Miscellaneous Cards & Products")).toBe(true);
  });

  it("leaves the measured-and-rejected markers alone (stamp, prerelease, non-holo, glossy)", () => {
    expect(productPrintingMatchesCard("Pikachu #19", "Pikachu - 19/68 (#15 Pikachu Stamped)", "Battle Academy")).toBe(true);
    expect(productPrintingMatchesCard("Kyogre #SM129", "Kyogre - SM129 (Prerelease)", "SM Promos")).toBe(true);
    expect(productPrintingMatchesCard("Mew #8", "Mew - 8 (Glossy Finish)", "WoTC Promo")).toBe(true);
    const ourPatterns = PRICECHARTING_REQUIRED_MARKERS.map((m) => m.ours.source).join(" ");
    for (const rejected of ["stamp", "prerelease", "non-holo", "glossy", "championship", "general mills"]) {
      expect(ourPatterns).not.toContain(rejected);
    }
  });
});

describe("priceChartingConsoleIsForeignLanguage", () => {
  it("flags the foreign-language Pokemon lines", () => {
    for (const c of ["Pokemon Japanese Dragon Selection", "Pokemon Chinese CS3bC", "Pokemon Korean Promo",
      "Pokemon Thai Promo", "Pokemon Indonesian Start Deck"]) {
      expect(priceChartingConsoleIsForeignLanguage(c)).toBe(true);
    }
  });
  it("passes English lines and a missing console", () => {
    expect(priceChartingConsoleIsForeignLanguage("Pokemon Diamond & Pearl")).toBe(false);
    expect(priceChartingConsoleIsForeignLanguage("Pokemon Promo")).toBe(false);
    expect(priceChartingConsoleIsForeignLanguage(null)).toBe(false);
  });
});

describe("sealedScope", () => {
  it("classifies multi-unit lots and code cards", () => {
    expect(sealedScope("Surging Sparks Booster Box Case")).toEqual({ multi: true, codeCard: false });
    expect(sealedScope("Surging Sparks Booster Display")).toEqual({ multi: true, codeCard: false });
    expect(sealedScope("Prismatic Evolutions Booster Bundle Set of 2")).toEqual({ multi: true, codeCard: false });
    expect(sealedScope("Booster Pack Bundle of 6")).toEqual({ multi: true, codeCard: false });
    expect(sealedScope("Surging Sparks Booster Box")).toEqual({ multi: false, codeCard: false });
    expect(sealedScope("Code Card - Surging Sparks Booster Pack")).toEqual({ multi: false, codeCard: true });
  });
});

describe("selectPriceChartingCandidates", () => {
  const single = (cardName: string, cardNumber: string | null, cardSet = "Test Set"): PriceChartingMatchTarget => ({
    cardName, cardSet, cardNumber, sealed: false,
  });
  const sealed = (cardName: string): PriceChartingMatchTarget => ({
    cardName, cardSet: "Test Set", cardNumber: null, sealed: true,
  });

  it("singles: picks the in-set Full Art by number over the regular top hit", () => {
    expect(selectPriceChartingCandidates(
      ["Charizard ex #6", "Charizard ex #199"], single("Charizard ex - 199/165", "199/165"),
    )).toEqual({ eligible: [1] });
  });

  it("singles: picks the Trainer Gallery product over the main-set number", () => {
    expect(selectPriceChartingCandidates(
      ["Pikachu #26", "Pikachu #TG4"], single("Pikachu", "TG04/TG30"),
    )).toEqual({ eligible: [1] });
  });

  it("singles: skips a reverse-holo-tagged candidate with the right number", () => {
    expect(selectPriceChartingCandidates(
      ["Pikachu [Reverse Holo] #25", "Pikachu #25"], single("Pikachu", "25/102"),
    )).toEqual({ eligible: [1] });
  });

  it("singles: refuses when no candidate's number matches", () => {
    expect(selectPriceChartingCandidates(
      ["Pikachu #25", "Pikachu #60"], single("Pikachu", "58/102"),
    )).toEqual({ refusal: "no_number_match" });
  });

  it("singles: refuses when the number matches only the wrong printing", () => {
    expect(selectPriceChartingCandidates(
      ["Mienshao #53"], single("Mienshao (Master Ball Pattern)", "053/086"),
    )).toEqual({ refusal: "no_printing_match" });
  });

  it("singles: with no number on our side, keeps top-1 (skipping a wrong printing)", () => {
    expect(selectPriceChartingCandidates(["Pikachu #25", "Pikachu #60"], single("Pikachu", null)))
      .toEqual({ eligible: [0, 1] });
    expect(selectPriceChartingCandidates(["Pikachu [Jumbo] #25", "Pikachu #60"], single("Pikachu", null)))
      .toEqual({ eligible: [1] });
  });

  it("singles: when no candidate carries a number, the number is not judged", () => {
    expect(selectPriceChartingCandidates(
      ["Judge [Professor Program]", "Judge [Professor Program]"], single("Judge", "BW100"),
    )).toEqual({ eligible: [0, 1] });
  });

  it("sealed: case vs unit, both directions", () => {
    expect(selectPriceChartingCandidates(
      ["Base Set Booster Box Case", "Base Set Booster Box"], sealed("Base Set Booster Box"),
    )).toEqual({ eligible: [1] });
    expect(selectPriceChartingCandidates(
      ["Base Set Booster Box", "Base Set Booster Box Case"], sealed("Base Set Booster Box Case"),
    )).toEqual({ eligible: [1] });
    expect(selectPriceChartingCandidates(
      ["Base Set Booster Box Case"], sealed("Base Set Booster Box"),
    )).toEqual({ refusal: "no_scope_match" });
  });

  it("sealed: set-of-N matches set-of-N, not the single unit", () => {
    expect(selectPriceChartingCandidates(
      ["Prismatic Evolutions Booster Bundle", "Prismatic Evolutions Booster Bundle Set of 2"],
      sealed("Prismatic Evolutions Booster Bundle Set of 2"),
    )).toEqual({ eligible: [1] });
  });

  it("sealed: a card candidate (#N) is never eligible", () => {
    expect(selectPriceChartingCandidates(
      ["Elite Trainer Box Pikachu #12", "Surging Sparks Elite Trainer Box"],
      sealed("Surging Sparks Elite Trainer Box"),
    )).toEqual({ eligible: [1] });
    expect(selectPriceChartingCandidates(
      ["Elite Trainer Box Pikachu #12"], sealed("Surging Sparks Elite Trainer Box"),
    )).toEqual({ refusal: "no_scope_match" });
  });

  it("sealed: a code card matches a code card, never the product it unlocks", () => {
    expect(selectPriceChartingCandidates(
      ["Surging Sparks Booster Pack", "Surging Sparks Code Card"],
      sealed("Code Card - Surging Sparks Booster Pack"),
    )).toEqual({ eligible: [1] });
    expect(selectPriceChartingCandidates(
      ["Surging Sparks Code Card", "Surging Sparks Booster Pack"],
      sealed("Surging Sparks Booster Pack"),
    )).toEqual({ eligible: [1] });
  });
});

describe("extractPriceChartingMatch with a target (prefer-then-refuse)", () => {
  const P = (id: string, name: string, console = "Pokemon Test Set", price?: number) => ({
    id, "product-name": name, "console-name": console, ...(price != null ? { "loose-price": price } : {}),
  });
  const body = (...products: unknown[]) => ({ status: "success", products });
  const target = (cardName: string, cardNumber: string | null): PriceChartingMatchTarget => ({
    cardName, cardSet: "Test Set", cardNumber, sealed: false,
  });

  beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it("returns the chosen candidate's id, name, console and inline loose-price", () => {
    expect(extractPriceChartingMatch(
      body(P("1", "Charizard ex #6", "Pokemon Test Set", 500), P("2", "Charizard ex #199", "Pokemon Test Set", 45_000)),
      "Charizard ex", "pokemon", target("Charizard ex", "199/165"),
    )).toEqual({
      id: "2", name: "Charizard ex #199", consoleName: "Pokemon Test Set",
      lowConfidence: false, loosePriceCents: 45_000,
    });
  });

  it("refuses (null) and logs when no candidate's number matches", () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    expect(extractPriceChartingMatch(
      body(P("1", "Pikachu #25"), P("2", "Pikachu #60")), "Pikachu", "pokemon", target("Pikachu", "58/102"),
    )).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_no_number_match]");
  });

  it("the wrong-game refusal of the TOP hit still wins over a matching lower candidate", () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    expect(extractPriceChartingMatch(
      body(P("1", "Pikachu #25", "YuGiOh 2025 Mega Pack Tin"), P("2", "Pikachu #25")),
      "Pikachu", "pokemon", target("Pikachu", "25/102"),
    )).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_wrong_game_match]");
  });

  it("the token-overlap refusal of the TOP hit still wins over a matching lower candidate", () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    expect(extractPriceChartingMatch(
      body(P("1", "Bulbasaur #1"), P("2", "Pikachu #25")),
      "Pikachu", "pokemon", target("Pikachu", "25/102"),
    )).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_no_token_overlap]");
  });

  it("never chooses a lower candidate that fails the game or overlap bar", () => {
    // #25 is the right number but from another game; #24 overlaps but is the wrong number.
    expect(extractPriceChartingMatch(
      body(P("1", "Pikachu #24"), P("2", "Pikachu #25", "Nintendo DS"), P("3", "Bulbasaur #25")),
      "Pikachu", "pokemon", target("Pikachu", "25/102"),
    )).toBeNull();
  });

  it("computes low confidence over the ELIGIBLE candidates, not the raw top two", () => {
    // Raw top two ("Charizard ex" / "Charizard ex #199") are a prefix pair, but
    // only #199 is eligible -> not low confidence.
    expect(extractPriceChartingMatch(
      body(P("1", "Charizard ex"), P("2", "Charizard ex #199")),
      "Charizard ex", "pokemon", target("Charizard ex", "199/165"),
    )?.lowConfidence).toBe(false);
    // Two eligible entries with the same name (two consoles) -> low confidence.
    expect(extractPriceChartingMatch(
      body(P("1", "Charizard ex #6"), P("2", "Charizard ex #199", "Pokemon A"), P("3", "Charizard ex #199", "Pokemon B")),
      "Charizard ex", "pokemon", target("Charizard ex", "199/165"),
    )).toMatchObject({ id: "2", lowConfidence: true });
  });

  it("without a target keeps the old top-1 behaviour", () => {
    expect(extractPriceChartingMatch(
      body(P("1", "Pikachu #24"), P("2", "Pikachu #25")), "Pikachu", "pokemon",
    )?.id).toBe("1");
  });

  // outlier-condition-gap (2026-12-05): foreign-language lines.
  it("prefers an English candidate over a foreign-language top hit", () => {
    expect(extractPriceChartingMatch(
      body(P("1", "Latios #10", "Pokemon Japanese Dragon Selection"), P("2", "Latios #10", "Pokemon Dragon Vault")),
      "Latios", "pokemon", target("Latios", "10/20"),
    )?.id).toBe("2");
  });

  it("refuses (null) and logs when every acceptable candidate is foreign-language", () => {
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    expect(extractPriceChartingMatch(
      body(P("1", "Latios #10", "Pokemon Japanese Dragon Selection"), P("2", "Latios #10", "Pokemon Chinese CSM2aC")),
      "Latios", "pokemon", target("Latios", "10/20"),
    )).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_foreign_language]");
  });

  it("without a target the foreign guard does not apply (old top-1 behaviour)", () => {
    expect(extractPriceChartingMatch(
      body(P("1", "Latios #10", "Pokemon Japanese Dragon Selection")), "Latios", "pokemon",
    )?.id).toBe("1");
  });

  // New required markers through the full prefer-then-refuse path.
  it("prefers the Cosmos product over the regular printing, refuses when only the regular is there", () => {
    const cosmos = target("Hop's Snorlax - 143/182 (Cosmos Holo)", "143/182");
    expect(extractPriceChartingMatch(
      body(P("1", "Hop's Snorlax #143"), P("2", "Hop's Snorlax [Cosmos Holo] #143")),
      "Hop's Snorlax", "pokemon", cosmos,
    )?.id).toBe("2");
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    expect(extractPriceChartingMatch(
      body(P("1", "Hop's Snorlax #143")), "Hop's Snorlax", "pokemon", cosmos,
    )).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[pricecharting_no_printing_match]");
  });

  it("keeps the plain HGSS11 match for the cracked-ice-only Latios", () => {
    expect(extractPriceChartingMatch(
      body(P("1", "Latios #HGSS11", "Pokemon Promo")),
      "Latios", "pokemon", target("Latios - HGSS11 (Cracked Ice Holo)", "HGSS11"),
    )?.id).toBe("1");
  });

  it("set-scoped prize pack: prefers the [Prize Pack] product for a Prize Pack Series card", () => {
    const pp: PriceChartingMatchTarget = {
      cardName: "Dunsparce - 207/264", cardSet: "Prize Pack Series Cards", cardNumber: "207/264", sealed: false,
    };
    expect(extractPriceChartingMatch(
      body(P("1", "Dunsparce #207", "Pokemon Fusion Strike"), P("2", "Dunsparce [Prize Pack] #207", "Pokemon Prize Pack Series")),
      "Dunsparce", "pokemon", pp,
    )?.id).toBe("2");
  });
});
