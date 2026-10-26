/**
 * The per-card PPT source block (20261082000000) in the PPT leg of the
 * sold-comp fallback chain. A blocked (card, finish) must discard PPT's
 * ungraded value and fall through, while graded data is still persisted.
 *
 * Module mocks follow priceChartingFallback.test.ts: supabase_admin.ts and
 * ebay_env.ts are Deno-only; the PPT client is replaced so no network runs.
 */
jest.mock("../../supabase/functions/_shared/listing/supabase_admin.ts", () => ({
  serviceClient: () => {
    throw new Error("serviceClient must not be called from this leg");
  },
}));

jest.mock("../../supabase/functions/_shared/listing/ebay_env.ts", () => ({
  ebayApiOrigin: () => "https://api.ebay.com",
  ebayOAuthTokenUrl: () => "https://api.ebay.com/identity/v1/oauth2/token",
  ebayUseSandbox: () => false,
}));

jest.mock("../../supabase/functions/_shared/listing/ppt_sold_guard.ts", () => ({
  pptSoldAcceptable: () => true,
}));

const fetchPptMock = jest.fn();
jest.mock("../../supabase/functions/_shared/listing/pokemon_price_tracker.ts", () => ({
  ...jest.requireActual("../../supabase/functions/_shared/listing/pokemon_price_tracker.ts"),
  fetchPptSoldByTcgplayerId: (...args: unknown[]) => fetchPptMock(...args),
}));

import {
  pptSoldSourceBlocked,
  tryPptSoldFallback,
} from "../../supabase/functions/_shared/listing/market_sold_comps_ingest_card";
import type { PokemonCardCompSource } from "../../supabase/functions/_shared/listing/market_comps";

type EnvHost = { Deno?: { env: { get: (k: string) => string | undefined } } };

const CARD: PokemonCardCompSource = {
  id: "card-1",
  name: "Eevee - 173/165",
  card_set: "SV: Scarlet & Violet 151",
  card_number: "173/165",
  tcgplayer_product_id: 12345,
  tcgplayer_price_cents: 1300,
  tcgplayer_prices_by_finish: { Holofoil: { market_cents: 1300 } },
} as PokemonCardCompSource;

const SOLD_DATA = {
  kind: "data" as const,
  averageCents: 5900,
  sampleSize: 204,
  minCents: 4000,
  maxCents: 9000,
  mostRecentSoldCents: 5800,
  mostRecentSoldEndAt: null,
  priceHistory: [],
};

const GRADED_DATA = {
  kind: "data" as const,
  grades: [{
    company: "PSA",
    grade: "10",
    count: 12,
    averageCents: 40000,
    medianCents: 39000,
    minCents: 30000,
    maxCents: 50000,
    smartPriceCents: null,
    smartConfidence: null,
    marketTrend: null,
    history: [],
  }],
};

type Opts = { blockRow?: object | null; blockError?: { message: string } };

/** Chainable PostgREST stub: every `.eq()` returns the builder; reads resolve per table. */
function makeAdmin(opts: Opts) {
  const upserts: string[] = [];
  const reads: { table: string; eqs: [string, unknown][] }[] = [];
  const from = jest.fn((table: string) => {
    const eqs: [string, unknown][] = [];
    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        eqs.push([col, val]);
        return builder;
      },
      maybeSingle: async () => {
        reads.push({ table, eqs });
        if (table === "sold_comp_source_blocks") {
          return { data: opts.blockRow ?? null, error: opts.blockError ?? null };
        }
        return { data: null, error: null };
      },
      upsert: async () => {
        upserts.push(table);
        return { error: null };
      },
      insert: async () => {
        upserts.push(table);
        return { error: null };
      },
    };
    return builder;
  });
  const rpc = jest.fn(async (fn: string) => {
    if (fn === "newest_release_card_sets") return { data: [], error: null };
    return { data: true, error: null };
  });
  // deno-lint-ignore no-explicit-any -- only the stubbed calls are reached
  return { admin: { from, rpc } as any, upserts, reads };
}

beforeEach(() => {
  (globalThis as EnvHost).Deno = { env: { get: () => "ppt-key" } };
  fetchPptMock.mockReset();
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as EnvHost).Deno;
  jest.restoreAllMocks();
});

describe("pptSoldSourceBlocked", () => {
  it("reads the (card, finish, pokemonpricetracker) row", async () => {
    const { admin, reads } = makeAdmin({ blockRow: { pokemon_card_image_id: "card-1" } });
    await expect(pptSoldSourceBlocked(admin, "card-1", "Holo")).resolves.toBe(true);
    expect(reads[0]).toEqual({
      table: "sold_comp_source_blocks",
      eqs: [["pokemon_card_image_id", "card-1"], ["card_type", "Holo"], ["source", "pokemonpricetracker"]],
    });
  });

  it("is false with no row", async () => {
    const { admin } = makeAdmin({});
    await expect(pptSoldSourceBlocked(admin, "card-1", "Holo")).resolves.toBe(false);
  });

  it("fails open on a read error", async () => {
    const { admin } = makeAdmin({ blockError: { message: "boom" } });
    await expect(pptSoldSourceBlocked(admin, "card-1", "Holo")).resolves.toBe(false);
  });
});

describe("tryPptSoldFallback with a source block", () => {
  it("returns the PPT value when the pair is not blocked", async () => {
    fetchPptMock.mockResolvedValue({ sold: SOLD_DATA, graded: null });
    const { admin } = makeAdmin({});
    const r = await tryPptSoldFallback(admin, CARD, "Holo", false);
    expect(r?.source).toBe("pokemonpricetracker");
    expect(r?.averageCents).toBe(5900);
  });

  it("discards the ungraded value on a blocked pair (falls through)", async () => {
    fetchPptMock.mockResolvedValue({ sold: SOLD_DATA, graded: null });
    const { admin } = makeAdmin({ blockRow: { pokemon_card_image_id: "card-1" } });
    await expect(tryPptSoldFallback(admin, CARD, "Holo", false)).resolves.toBeNull();
  });

  it("still persists graded data on a blocked pair", async () => {
    fetchPptMock.mockResolvedValue({ sold: SOLD_DATA, graded: GRADED_DATA });
    const { admin, upserts } = makeAdmin({ blockRow: { pokemon_card_image_id: "card-1" } });
    await expect(tryPptSoldFallback(admin, CARD, "Holo", false)).resolves.toBeNull();
    expect(upserts).toContain("graded_card_sold_summaries");
  });

  it("does not read the block table for a non-data result", async () => {
    fetchPptMock.mockResolvedValue({ sold: { kind: "unavailable", reason: "x" }, graded: null });
    const { admin, reads } = makeAdmin({ blockRow: { pokemon_card_image_id: "card-1" } });
    await tryPptSoldFallback(admin, CARD, "Holo", false);
    expect(reads.some((r) => r.table === "sold_comp_source_blocks")).toBe(false);
  });
});
