/**
 * The PokemonPriceTracker GRADED refresh (refreshPptGradedData) and where
 * processSoldFinish() runs it — 2026-11-30, when PPT went graded-only.
 *
 * Replaces pptSourceBlock.test.ts: every subject of that file (the
 * sold_comp_source_blocks check, tryPptSoldFallback's ungraded value) was
 * removed along with the ungraded leg. What this file pins instead:
 *   1. the population that spends PPT credits is unchanged (key, product id,
 *      primary finish, ppt_lookup_misses, consume_ppt_call(2, bucket));
 *   2. the cache contract — not_found and empty are cached, data and every
 *      unavailable (incl. a graded shape break) are not;
 *   3. PPT never produces a sold comp: the chain is observed → PriceCharting
 *      → Browse, and the refresh only runs when observed came back empty.
 *
 * Module mocks follow priceChartingFallback.test.ts: supabase_admin.ts and
 * ebay_env.ts are Deno-only; the PPT HTTP client is replaced so no network
 * runs (its classification is covered in pokemonPriceTracker.test.ts).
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

const fetchPptMock = jest.fn();
jest.mock("../../supabase/functions/_shared/listing/pokemon_price_tracker.ts", () => ({
  ...jest.requireActual("../../supabase/functions/_shared/listing/pokemon_price_tracker.ts"),
  fetchPptGradedByTcgplayerId: (...args: unknown[]) => fetchPptMock(...args),
}));

import {
  processSoldFinish,
  refreshPptGradedData,
} from "../../supabase/functions/_shared/listing/market_sold_comps_ingest_card";
import type { PokemonCardCompSource } from "../../supabase/functions/_shared/listing/market_comps";

type EnvHost = { Deno?: { env: { get: (k: string) => string | undefined } } };

/** Holo-only card → primary finish is Holo. */
const CARD: PokemonCardCompSource = {
  id: "card-1",
  name: "Eevee - 173/165",
  card_set: "SV: Scarlet & Violet 151",
  card_number: "173/165",
  tcgplayer_product_id: 12345,
  tcgplayer_price_cents: 1300,
  tcgplayer_prices_by_finish: { Holofoil: { market_cents: 1300 } },
} as PokemonCardCompSource;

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

type Write = { table: string; op: "upsert" | "insert" | "update" | "delete"; row: unknown };
type Opts = {
  /** ppt_lookup_misses row returned to the cache check. */
  missRow?: Record<string, unknown> | null;
  /** market_observed_sold_summary row (null = observed leg has nothing). */
  observed?: Record<string, unknown> | null;
  /** consume_ppt_call result. */
  budget?: boolean;
};

/**
 * Chainable PostgREST stub. Every builder method returns the builder; the
 * builder is thenable (so `await admin.from(t).upsert(row)` resolves) and
 * maybeSingle()/single() resolve per table.
 */
function makeAdmin(opts: Opts = {}) {
  const writes: Write[] = [];
  const reads: string[] = [];
  const rpcCalls: { fn: string; args: unknown }[] = [];
  const resultFor = (table: string) => {
    if (table === "ppt_lookup_misses") return { data: opts.missRow ?? null, error: null };
    if (table === "market_observed_sold_summary") return { data: opts.observed ?? null, error: null };
    return { data: null, error: null };
  };
  const from = jest.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    const chain = () => builder;
    for (const m of ["select", "eq", "in", "not", "order", "limit"]) builder[m] = chain;
    for (const op of ["upsert", "insert", "update", "delete"] as const) {
      builder[op] = (row?: unknown) => {
        writes.push({ table, op, row });
        return builder;
      };
    }
    builder.maybeSingle = async () => {
      reads.push(table);
      return resultFor(table);
    };
    builder.single = async () => ({ data: { id: "comp-1" }, error: null });
    builder.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null });
    return builder;
  });
  const rpc = jest.fn(async (fn: string, args: unknown) => {
    rpcCalls.push({ fn, args });
    if (fn === "newest_release_card_sets") return { data: [], error: null };
    if (fn === "consume_ppt_call") return { data: opts.budget ?? true, error: null };
    return { data: [], error: null };
  });
  // deno-lint-ignore no-explicit-any -- only the stubbed calls are reached
  return { admin: { from, rpc } as any, writes, reads, rpcCalls };
}

const writesTo = (w: Write[], table: string) => w.filter((x) => x.table === table);

let env: Record<string, string | undefined>;

beforeEach(() => {
  env = { POKEMONPRICETRACKER_API_KEY: "ppt-key" };
  (globalThis as EnvHost).Deno = { env: { get: (k: string) => env[k] } };
  fetchPptMock.mockReset();
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as EnvHost).Deno;
  jest.restoreAllMocks();
});

describe("refreshPptGradedData — who spends PPT credits (unchanged)", () => {
  it("spends exactly 2 credits in the caller's bucket, then fetches by TCGplayer product id", async () => {
    fetchPptMock.mockResolvedValue(GRADED_DATA);
    const { admin, rpcCalls } = makeAdmin();
    await refreshPptGradedData(admin, CARD, "Holo", false, "hot_mover");
    expect(rpcCalls.filter((c) => c.fn === "consume_ppt_call")).toEqual([
      { fn: "consume_ppt_call", args: { p_n: 2, p_bucket: "hot_mover" } },
    ]);
    expect(fetchPptMock).toHaveBeenCalledWith("ppt-key", 12345);
  });

  it("defaults to the sweep bucket", async () => {
    fetchPptMock.mockResolvedValue({ kind: "empty" });
    const { admin, rpcCalls } = makeAdmin();
    await refreshPptGradedData(admin, CARD, "Holo", false);
    expect(rpcCalls.find((c) => c.fn === "consume_ppt_call")?.args)
      .toEqual({ p_n: 2, p_bucket: "sweep" });
  });

  it("skips a non-primary finish before any DB read or credit spend", async () => {
    const { admin, rpcCalls } = makeAdmin();
    await expect(refreshPptGradedData(admin, CARD, "Normal", false)).resolves.toBe("skipped");
    expect(admin.from).not.toHaveBeenCalled();
    expect(rpcCalls).toHaveLength(0);
    expect(fetchPptMock).not.toHaveBeenCalled();
  });

  it("uses Normal as the primary finish for sealed", async () => {
    fetchPptMock.mockResolvedValue({ kind: "not_found" });
    const { admin } = makeAdmin();
    const sealed = { ...CARD, card_number: "", tcgplayer_prices_by_finish: null } as PokemonCardCompSource;
    await expect(refreshPptGradedData(admin, sealed, "Holo", true)).resolves.toBe("skipped");
    await expect(refreshPptGradedData(admin, sealed, "Normal", true)).resolves.toBe("not_found");
  });

  it("is inert without an API key or a product id", async () => {
    const { admin, rpcCalls } = makeAdmin();
    env = {};
    await expect(refreshPptGradedData(admin, CARD, "Holo", false)).resolves.toBe("skipped");
    env = { POKEMONPRICETRACKER_API_KEY: "ppt-key" };
    await expect(
      refreshPptGradedData(admin, { ...CARD, tcgplayer_product_id: null } as PokemonCardCompSource, "Holo", false),
    ).resolves.toBe("skipped");
    expect(rpcCalls).toHaveLength(0);
    expect(fetchPptMock).not.toHaveBeenCalled();
  });

  it("honours a fresh miss OR empty in ppt_lookup_misses without spending credits", async () => {
    for (const missRow of [
      { last_miss_at: new Date().toISOString(), last_empty_at: null },
      { last_miss_at: null, last_empty_at: new Date().toISOString() },
    ]) {
      const { admin, rpcCalls } = makeAdmin({ missRow });
      await expect(refreshPptGradedData(admin, CARD, "Holo", false)).resolves.toBe("skipped");
      expect(rpcCalls.some((c) => c.fn === "consume_ppt_call")).toBe(false);
    }
    expect(fetchPptMock).not.toHaveBeenCalled();
  });

  it("does not fetch when the daily budget refuses", async () => {
    const { admin } = makeAdmin({ budget: false });
    await expect(refreshPptGradedData(admin, CARD, "Holo", false)).resolves.toBe("skipped");
    expect(fetchPptMock).not.toHaveBeenCalled();
  });
});

describe("refreshPptGradedData — cache contract", () => {
  it("data: persists graded data and does NOT cache (the lookup is the refresh)", async () => {
    fetchPptMock.mockResolvedValue(GRADED_DATA);
    const { admin, writes } = makeAdmin();
    await expect(refreshPptGradedData(admin, CARD, "Holo", false)).resolves.toBe("data");
    expect(writesTo(writes, "graded_card_sold_summaries")).toHaveLength(1);
    expect(writesTo(writes, "ppt_lookup_misses")).toHaveLength(0);
  });

  it("empty (known card, no graded sales): caches last_empty_at/empties, never a miss", async () => {
    fetchPptMock.mockResolvedValue({ kind: "empty" });
    const { admin, writes } = makeAdmin({ missRow: { last_miss_at: null, last_empty_at: null, empties: 2 } });
    await expect(refreshPptGradedData(admin, CARD, "Holo", false)).resolves.toBe("empty");
    const cache = writesTo(writes, "ppt_lookup_misses");
    expect(cache).toHaveLength(1);
    expect(cache[0].row).toMatchObject({ pokemon_card_image_id: "card-1", empties: 3 });
    expect((cache[0].row as Record<string, unknown>).last_empty_at).toEqual(expect.any(String));
    expect(cache[0].row).not.toHaveProperty("last_miss_at");
    expect(writesTo(writes, "graded_card_sold_summaries")).toHaveLength(0);
  });

  it("not_found: caches last_miss_at/misses", async () => {
    fetchPptMock.mockResolvedValue({ kind: "not_found" });
    const { admin, writes } = makeAdmin();
    await expect(refreshPptGradedData(admin, CARD, "Holo", false)).resolves.toBe("not_found");
    const cache = writesTo(writes, "ppt_lookup_misses");
    expect(cache).toHaveLength(1);
    expect(cache[0].row).toMatchObject({ pokemon_card_image_id: "card-1", misses: 1 });
    expect(cache[0].row).not.toHaveProperty("last_empty_at");
  });

  it.each([
    "ppt_graded_unrecognized_shape",
    "ppt_http_429:rate limited",
    "ppt_non_json:<html>",
    "ppt_fetch_error:socket hang up",
  ])("unavailable (%s): writes nothing at all", async (reason) => {
    fetchPptMock.mockResolvedValue({ kind: "unavailable", reason });
    const { admin, writes } = makeAdmin();
    await expect(refreshPptGradedData(admin, CARD, "Holo", false)).resolves.toBe("unavailable");
    expect(writes).toHaveLength(0);
  });

  it("never touches the retired ungraded surfaces", async () => {
    fetchPptMock.mockResolvedValue(GRADED_DATA);
    const { admin, reads, writes } = makeAdmin();
    await refreshPptGradedData(admin, CARD, "Holo", false);
    expect(reads).not.toContain("sold_comp_source_blocks");
    expect(writesTo(writes, "sold_comp_guard_rejections")).toHaveLength(0);
    expect(writesTo(writes, "market_sold_comps")).toHaveLength(0);
  });
});

describe("processSoldFinish — PPT is a side step, never a sold comp", () => {
  const OPTS = { recordSnapshots: true, refreshTier: "normal", pptBucket: "hot_mover" };

  it("with PriceCharting and Browse inert, PPT graded data alone yields NO comp", async () => {
    // Only the PPT key is set: PriceCharting (no token) and Browse (no cert)
    // both return null, so a graded hit must not be mistaken for a sold value.
    fetchPptMock.mockResolvedValue(GRADED_DATA);
    const { admin, writes } = makeAdmin({ observed: null });
    const r = await processSoldFinish(admin, "app-id", CARD, "Holo", OPTS);
    expect(r.upserted).toBe(false);
    expect(r.errors).toEqual(["card-1 Holo: no_sold_data_source_available"]);
    expect(fetchPptMock).toHaveBeenCalledTimes(1);
    expect(writesTo(writes, "graded_card_sold_summaries")).toHaveLength(1);
    expect(writesTo(writes, "market_sold_comps")).toHaveLength(0);
    expect(writesTo(writes, "market_sold_comp_snapshots")).toHaveLength(0);
  });

  it("a THROWING graded refresh is logged and never fails the item — the chain carries on", async () => {
    fetchPptMock.mockRejectedValue(new Error("ppt exploded"));
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const { admin, writes } = makeAdmin({ observed: null });
    const r = await processSoldFinish(admin, "app-id", CARD, "Holo", OPTS);
    // Reached the end of the chain (PriceCharting/Browse inert here), same
    // outcome as a refresh that returned normally — not an exception.
    expect(r.errors).toEqual(["card-1 Holo: no_sold_data_source_available"]);
    const logged = errorSpy.mock.calls.find((c) => c[0] === "[ppt_graded_refresh_error]");
    expect(logged).toBeDefined();
    expect(JSON.parse(logged![1] as string)).toEqual({
      card: "card-1",
      cardType: "Holo",
      message: "ppt exploded",
    });
    expect(writesTo(writes, "market_sold_comps")).toHaveLength(0);
  });

  it("a throwing DB call inside the refresh is isolated the same way", async () => {
    const { admin } = makeAdmin({ observed: null });
    const realRpc = admin.rpc;
    admin.rpc = jest.fn(async (fn: string, args: unknown) => {
      if (fn === "consume_ppt_call") throw new Error("rpc transport down");
      return realRpc(fn, args);
    });
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    await expect(processSoldFinish(admin, "app-id", CARD, "Holo", OPTS)).resolves.toMatchObject({
      upserted: false,
      errors: ["card-1 Holo: no_sold_data_source_available"],
    });
    expect(errorSpy.mock.calls.some((c) => c[0] === "[ppt_graded_refresh_error]")).toBe(true);
  });

  it("runs the graded refresh only when the observed leg came back empty", async () => {
    const { admin, writes } = makeAdmin({
      observed: {
        sample_size: 5,
        average_price_cents: 1300,
        min_price_cents: 1000,
        max_price_cents: 1500,
        most_recent_price_cents: 1300,
        most_recent_observed_at: new Date().toISOString(),
        confidence_avg: 1,
        user_confirmed_count: 0,
      },
    });
    const r = await processSoldFinish(admin, "app-id", CARD, "Holo", OPTS);
    expect(r.upserted).toBe(true);
    expect(fetchPptMock).not.toHaveBeenCalled();
    const comp = writesTo(writes, "market_sold_comps").find((w) => w.op === "upsert");
    expect(comp?.row).toMatchObject({ source: "observed", average_price_cents: 1300 });
  });
});
