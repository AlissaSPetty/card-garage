/**
 * The PriceCharting leg of the sold-comp fallback chain
 * (observed -> PriceCharting -> Browse; PPT left the chain 2026-11-30 and is a
 * graded-only side step now — see pptGradedRefresh.test.ts).
 *
 * `supabase_admin.ts` is mocked out because it imports `npm:@supabase/supabase-js`,
 * a Deno specifier Jest cannot resolve; nothing in this file touches it (the
 * leg takes an already-built client).
 *
 * `ppt_sold_guard.ts` (today the observed leg's guard) is mocked with a SPY so
 * the test can assert the leg never routes a PriceCharting value through the
 * TCG-ratio write guard. That is the
 * single most important property here: the guard is anchored on the TCGplayer
 * price, PriceCharting deliberately diverges from it on vintage (Shining
 * Charizard raw $1,368 vs TCG $6,166 = 0.22x), so applying it would silently
 * reject exactly the tail this source exists to serve.
 */
jest.mock("../../supabase/functions/_shared/listing/supabase_admin.ts", () => ({
  serviceClient: () => {
    throw new Error("serviceClient must not be called from this leg");
  },
}));

// ebay_env.ts is the one shared module that dereferences a bare `Deno` global
// (the rest use the `globalThis as { Deno?: ... }` shim), which ts-jest cannot
// type-check. It reaches this test only transitively via ebay_market.ts and is
// never exercised here, so it is factory-mocked — a factory mock is never
// loaded, so it is never compiled either.
jest.mock("../../supabase/functions/_shared/listing/ebay_env.ts", () => ({
  ebayApiOrigin: () => "https://api.ebay.com",
  ebayOAuthTokenUrl: () => "https://api.ebay.com/identity/v1/oauth2/token",
  ebayUseSandbox: () => false,
}));

const pptSoldAcceptableSpy = jest.fn(() => true);
jest.mock("../../supabase/functions/_shared/listing/ppt_sold_guard.ts", () => ({
  pptSoldAcceptable: (...args: unknown[]) => pptSoldAcceptableSpy(...(args as [])),
}));

import {
  priceChartingTargetFinish,
  PRICECHARTING_SOURCE_CONFIDENCE,
  tryPriceChartingSoldFallback,
} from "../../supabase/functions/_shared/listing/market_sold_comps_ingest_card";
import type { PokemonCardCompSource } from "../../supabase/functions/_shared/listing/market_comps";
import type { MarketCardType } from "../../supabase/functions/_shared/listing/rss_market";

type EnvHost = { Deno?: { env: { get: (k: string) => string | undefined } } };

const originalFetch = globalThis.fetch;

/** Card with Normal + Holofoil priced -> target finish is Holo. */
const HOLO_CARD: PokemonCardCompSource = {
  id: "card-holo",
  name: "Charizard - 4/102 (Shadowless) [Staff]",
  card_set: "Base Set",
  card_number: "4/102",
  tcgplayer_price_cents: 616_600,
  tcgplayer_prices_by_finish: {
    Normal: { market_cents: 500_000 },
    Holofoil: { market_cents: 616_600 },
  },
};

/** Normal only -> target finish is Normal. */
const NORMAL_ONLY_CARD: PokemonCardCompSource = {
  ...HOLO_CARD,
  id: "card-normal",
  tcgplayer_prices_by_finish: { Normal: { market_cents: 1200 } },
};

type Stub = {
  admin: {
    from: jest.Mock;
    rpc: jest.Mock;
  };
  upserts: Record<string, unknown>[];
  rpcCalls: { fn: string; args: unknown }[];
};

/**
 * Minimal PostgREST-shaped stub: only the two calls this leg makes —
 * `.from(t).select(c).eq(...).maybeSingle()` and `.from(t).upsert(row, opts)`.
 */
function makeAdmin(opts: {
  mapRow?: { pricecharting_id: string | null } | null;
  mapError?: { message: string };
  budget?: boolean[];
}): Stub {
  const upserts: Record<string, unknown>[] = [];
  const rpcCalls: { fn: string; args: unknown }[] = [];
  const budgetQueue = [...(opts.budget ?? [])];

  const from = jest.fn((table: string) => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({
          data: opts.mapRow ?? null,
          error: opts.mapError ?? null,
        }),
      }),
    }),
    upsert: async (row: Record<string, unknown>) => {
      upserts.push({ table, ...row });
      return { error: null };
    },
  }));

  const rpc = jest.fn(async (fn: string, args: unknown) => {
    rpcCalls.push({ fn, args });
    const next = budgetQueue.length > 0 ? budgetQueue.shift() : true;
    return { data: next, error: null };
  });

  return { admin: { from, rpc }, upserts, rpcCalls };
}

// deno-lint-ignore no-explicit-any -- the leg only touches the two stubbed calls
const asAdmin = (s: Stub) => s.admin as any;

function mockFetchSequence(bodies: unknown[]) {
  const queue = [...bodies];
  const fn = jest.fn().mockImplementation(async () => {
    const body = queue.shift();
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body),
    };
  });
  (globalThis as { fetch: unknown }).fetch = fn;
  return fn;
}

// /api/products returns loose-price and console-name inline.
// HOLO_CARD has card_set "Base Set" -> "Pokemon Base Set" matches -> no mismatch.
// HOLO_CARD is a [Staff] print, so the product must carry the Staff marker too
// (the matcher's printing check, data-audit PR 8).
const SEARCH_HIT = {
  status: "success",
  products: [{ id: "6910", "product-name": "Charizard [Staff] #4", "console-name": "Pokemon Base Set", "loose-price": 136_825 }],
};
const SEARCH_HIT_WRONG_SET = {
  status: "success",
  products: [{ id: "9999", "product-name": "Charizard [Staff] #4", "console-name": "Pokemon Base Set 2", "loose-price": 80_000 }],
};
/** Same set, same name, but PriceCharting embeds a different card number (#25 vs catalog 4/102). */
const SEARCH_HIT_WRONG_NUMBER = {
  status: "success",
  products: [{ id: "9999", "product-name": "Charizard [Staff] #25", "console-name": "Pokemon Base Set" }],
};
/**
 * The in-set printing collision PR 8 fixes: the query omits the number and
 * strips qualifiers, so the regular card ranks first; the Staff print we want
 * is second.
 */
const SEARCH_HIT_PRINTINGS = {
  status: "success",
  products: [
    { id: "1111", "product-name": "Charizard #4", "console-name": "Pokemon Base Set", "loose-price": 30_000 },
    { id: "2222", "product-name": "Charizard [Staff] #4", "console-name": "Pokemon Base Set", "loose-price": 136_825 },
  ],
};
const SEARCH_MISS = { status: "success", products: [] };
const PRODUCT = { status: "success", id: "6910", "loose-price": 136_825 };

beforeEach(() => {
  (globalThis as EnvHost).Deno = { env: { get: () => "pc-token" } };
  pptSoldAcceptableSpy.mockClear();
  jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  (globalThis as { fetch: unknown }).fetch = originalFetch;
  delete (globalThis as EnvHost).Deno;
  jest.restoreAllMocks();
});

describe("priceChartingTargetFinish", () => {
  it("prefers Holo when the card has a holo printing", () => {
    expect(priceChartingTargetFinish(HOLO_CARD)).toBe("Holo");
  });

  it("falls back to Normal when there is no holo finish", () => {
    expect(priceChartingTargetFinish(NORMAL_ONLY_CARD)).toBe("Normal");
  });

  it("falls back to the first active finish when neither Holo nor Normal is active", () => {
    expect(
      priceChartingTargetFinish({
        ...HOLO_CARD,
        tcgplayer_price_cents: null,
        tcgplayer_prices_by_finish: { "Reverse Holofoil": { market_cents: 900 } },
      }),
    ).toBe("Reverse Holo");
  });
});

describe("tryPriceChartingSoldFallback", () => {
  it("(a) skips every finish that is not the target — no DB read, no API call", async () => {
    const stub = makeAdmin({});
    const fetchMock = mockFetchSequence([]);
    for (const finish of ["Normal", "Reverse Holo"] as MarketCardType[]) {
      expect(
        await tryPriceChartingSoldFallback(asAdmin(stub), HOLO_CARD, finish, false),
      ).toBeNull();
    }
    expect(stub.admin.from).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("processes sealed products — no sealed guard, mapping read proceeds", async () => {
    // Sealed = blank card_number. The function no longer skips sealed; it reads
    // the mapping table the same way it does for singles.
    const stub = makeAdmin({ mapRow: { pricecharting_id: "6910" } });
    mockFetchSequence([PRODUCT]);

    const result = await tryPriceChartingSoldFallback(
      asAdmin(stub),
      { ...NORMAL_ONLY_CARD, card_number: "" },
      "Normal",
      true,
    );

    expect(stub.admin.from).toHaveBeenCalled();
    expect(result?.averageCents).toBe(136_825);
  });

  it("is inert when PRICECHARTING_API_KEY is unset", async () => {
    (globalThis as EnvHost).Deno = { env: { get: () => undefined } };
    const stub = makeAdmin({});
    expect(
      await tryPriceChartingSoldFallback(asAdmin(stub), HOLO_CARD, "Holo", false),
    ).toBeNull();
    expect(stub.admin.from).not.toHaveBeenCalled();
  });

  it("(b) resolves and STORES the mapping on the first call, returns price from search — ONE api call total", async () => {
    const stub = makeAdmin({ mapRow: null });
    // Only one fetch: the search. The price is in the search response so the
    // second /api/product call is skipped entirely on first pass.
    mockFetchSequence([SEARCH_HIT]);

    const result = await tryPriceChartingSoldFallback(
      asAdmin(stub),
      HOLO_CARD,
      "Holo",
      false,
    );

    expect(stub.upserts).toHaveLength(1);
    expect(stub.upserts[0]).toMatchObject({
      table: "pokemon_card_pricecharting_id",
      pokemon_card_image_id: "card-holo",
      pricecharting_id: "6910",
      console_name: "Pokemon Base Set",
      low_confidence: false,
      console_name_mismatch: false,
      // "#4" matches catalog "4/102" → no mismatch.
      card_number_mismatch: false,
    });
    // The search query drops TCGplayer's print-run qualifiers, which
    // PriceCharting tags differently.
    expect(stub.upserts[0].search_query).toBe("Charizard - 4/102 Base Set");
    expect(result?.averageCents).toBe(136_825);
    // Only ONE budget unit consumed: the search call. No second /api/product fetch.
    expect(stub.rpcCalls).toHaveLength(1);
    expect(stub.rpcCalls[0]).toEqual({
      fn: "consume_pricecharting_call",
      args: { p_bucket: "sweep", p_cost: 1 },
    });
  });

  it("stores console_name_mismatch=true and logs when console-name doesn't match card_set", async () => {
    const stub = makeAdmin({ mapRow: null });
    mockFetchSequence([SEARCH_HIT_WRONG_SET]);
    const log = jest.spyOn(console, "log").mockImplementation(() => {});

    const result = await tryPriceChartingSoldFallback(
      asAdmin(stub),
      HOLO_CARD,
      "Holo",
      false,
    );

    expect(stub.upserts[0]).toMatchObject({
      pricecharting_id: "9999",
      console_name: "Pokemon Base Set 2",
      console_name_mismatch: true,
    });
    // Still returns the price — mismatch is a flag for review, not a refusal.
    expect(result?.averageCents).toBe(80_000);
    expect(log.mock.calls.some((c) => c[0] === "[pricecharting_console_name_mismatch]")).toBe(true);
  });

  it("REFUSES a top hit whose number differs from the catalog card_number and negative-caches it (PR 8)", async () => {
    const stub = makeAdmin({ mapRow: null });
    // SEARCH_HIT_WRONG_NUMBER: product-name "#25" vs HOLO_CARD.card_number "4/102".
    // Before PR 8 this was stored with card_number_mismatch=true; now the
    // matcher refuses it, so the card is negative-cached and no value written.
    const fetchMock = mockFetchSequence([SEARCH_HIT_WRONG_NUMBER, PRODUCT]);
    const log = jest.spyOn(console, "log").mockImplementation(() => {});

    const result = await tryPriceChartingSoldFallback(
      asAdmin(stub),
      HOLO_CARD,
      "Holo",
      false,
    );

    expect(result).toBeNull();
    expect(stub.upserts).toHaveLength(1);
    expect(stub.upserts[0]).toMatchObject({
      table: "pokemon_card_pricecharting_id",
      pricecharting_id: null,
      matched_name: null,
      card_number_mismatch: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1); // no /api/product fetch
    expect(log.mock.calls.some((c) => c[0] === "[pricecharting_no_number_match]")).toBe(true);
  });

  it("prefers the matching PRINTING over the top hit, and takes that product's inline price (PR 8)", async () => {
    const stub = makeAdmin({ mapRow: null });
    const fetchMock = mockFetchSequence([SEARCH_HIT_PRINTINGS]);

    const result = await tryPriceChartingSoldFallback(
      asAdmin(stub),
      HOLO_CARD,
      "Holo",
      false,
    );

    expect(stub.upserts[0]).toMatchObject({
      pricecharting_id: "2222",
      matched_name: "Charizard [Staff] #4",
      card_number_mismatch: false,
    });
    expect(result?.averageCents).toBe(136_825);
    // Still ONE call on a first pass: the chosen candidate's loose-price is inline.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(stub.rpcCalls).toHaveLength(1);
  });

  it("matches a sealed product by scope: the unit, not the case ranked above it (PR 8)", async () => {
    const stub = makeAdmin({ mapRow: null });
    mockFetchSequence([{
      status: "success",
      products: [
        { id: "case", "product-name": "Base Set Booster Box Case", "console-name": "Pokemon Base Set", "loose-price": 9_000_000 },
        { id: "box", "product-name": "Base Set Booster Box", "console-name": "Pokemon Base Set", "loose-price": 1_500_000 },
      ],
    }]);

    const result = await tryPriceChartingSoldFallback(
      asAdmin(stub),
      { ...NORMAL_ONLY_CARD, name: "Base Set Booster Box", card_number: "", rarity: null },
      "Normal",
      true,
    );

    expect(stub.upserts[0]).toMatchObject({ pricecharting_id: "box" });
    expect(result?.averageCents).toBe(1_500_000);
  });

  it("records a NO-MATCH search as a null id so the card is never re-searched", async () => {
    const stub = makeAdmin({ mapRow: null });
    mockFetchSequence([SEARCH_MISS]);

    expect(
      await tryPriceChartingSoldFallback(asAdmin(stub), HOLO_CARD, "Holo", false),
    ).toBeNull();
    expect(stub.upserts[0]).toMatchObject({ pricecharting_id: null });
    // Only the search budget unit was spent — no product fetch was attempted.
    expect(stub.rpcCalls).toHaveLength(1);
  });

  it("negative-caches a WRONG-GAME top hit (comic / video game) and writes no value", async () => {
    const stub = makeAdmin({ mapRow: null });
    jest.spyOn(console, "log").mockImplementation(() => {});
    mockFetchSequence([{
      status: "success",
      products: [{
        id: "4242",
        "product-name": "Charizard #4",
        "console-name": "Comic Books Pokemon Adventures",
        "loose-price": 2_500,
      }],
    }]);

    expect(
      await tryPriceChartingSoldFallback(asAdmin(stub), HOLO_CARD, "Holo", false),
    ).toBeNull();
    // Same three-state contract as any no-match: row kept, id NULL, never
    // re-searched; the wrong product's id and name are not recorded.
    expect(stub.upserts).toHaveLength(1);
    expect(stub.upserts[0]).toMatchObject({
      pricecharting_id: null,
      matched_name: null,
      console_name: null,
    });
    expect(stub.rpcCalls).toHaveLength(1);
  });

  it("(c) skips a card whose cached mapping is a null id (searched, no match)", async () => {
    const stub = makeAdmin({ mapRow: { pricecharting_id: null } });
    const fetchMock = mockFetchSequence([]);
    expect(
      await tryPriceChartingSoldFallback(asAdmin(stub), HOLO_CARD, "Holo", false),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stub.rpcCalls).toHaveLength(0);
    expect(stub.upserts).toHaveLength(0);
  });

  it("(d) writes source='pricecharting' with sampleSize NULL and no invented recency", async () => {
    const stub = makeAdmin({ mapRow: { pricecharting_id: "6910" } });
    mockFetchSequence([PRODUCT]);

    const result = await tryPriceChartingSoldFallback(
      asAdmin(stub),
      HOLO_CARD,
      "Holo",
      false,
    );

    expect(result).toEqual({
      averageCents: 136_825,
      // NOT 0 (that means verified-empty) and NOT 1 (that fabricates a sale).
      sampleSize: null,
      source: "pricecharting",
      minCents: null,
      maxCents: null,
      mostRecentSoldCents: null,
      mostRecentSoldEndAt: null,
      sourceConfidence: PRICECHARTING_SOURCE_CONFIDENCE,
      raw: { source: "pricecharting", pricecharting_id: "6910" },
    });
    // Cached mapping -> exactly one budget unit (the product fetch).
    expect(stub.rpcCalls).toEqual([
      { fn: "consume_pricecharting_call", args: { p_bucket: "sweep", p_cost: 1 } },
    ]);
  });

  it("(e) NEVER runs the value through the TCG-ratio write guard", async () => {
    const stub = makeAdmin({ mapRow: { pricecharting_id: "6910" } });
    // 0.22x the card's $6,166 TCG price — the exact vintage divergence the
    // guard would reject and the whole reason this source was bought.
    mockFetchSequence([PRODUCT]);

    const result = await tryPriceChartingSoldFallback(
      asAdmin(stub),
      HOLO_CARD,
      "Holo",
      false,
    );

    expect(result?.averageCents).toBe(136_825);
    expect(pptSoldAcceptableSpy).not.toHaveBeenCalled();
  });

  it("returns null when the daily budget is exhausted, without calling the API", async () => {
    const stub = makeAdmin({ mapRow: { pricecharting_id: "6910" }, budget: [false] });
    const fetchMock = mockFetchSequence([PRODUCT]);
    expect(
      await tryPriceChartingSoldFallback(asAdmin(stub), HOLO_CARD, "Holo", false),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns null (never a verified-empty) when PriceCharting has no ungraded value", async () => {
    const stub = makeAdmin({ mapRow: { pricecharting_id: "6910" } });
    mockFetchSequence([{ status: "success", id: "6910", "loose-price": 0 }]);
    // null makes processSoldFinish fall through to Browse; a sampleSize-0 shape
    // would instead park the card dormant on a claim PriceCharting never made.
    expect(
      await tryPriceChartingSoldFallback(asAdmin(stub), HOLO_CARD, "Holo", false),
    ).toBeNull();
  });

  it("returns null when the mapping read errors (no blind re-resolve)", async () => {
    const stub = makeAdmin({ mapError: { message: "boom" } });
    jest.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = mockFetchSequence([]);
    expect(
      await tryPriceChartingSoldFallback(asAdmin(stub), HOLO_CARD, "Holo", false),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stub.upserts).toHaveLength(0);
  });
});
