/**
 * sealed-unit-identity G2 (plan v3): a set_of_n sealed product ("[Set of N]",
 * "[Bundle of N]", "(Set of 2)") is never Browse-estimated. After the observed
 * and PriceCharting legs miss, tryBrowseSoldFallback() returns a VERIFIED
 * EMPTY (sampleSize 0, raw.reason "browse_set_of_n_unservable") with no eBay
 * call, so processSoldFinish():
 *   * increments the empty streak and parks the product dormant at 3;
 *   * does NOT count launch-week passes (soldEmptyDormancy) — same as any
 *     verified empty;
 *   * keeps a last-known-good comp (verified-empty branch), never deletes it.
 */
jest.mock("../../supabase/functions/_shared/listing/supabase_admin.ts", () => ({
  serviceClient: () => {
    throw new Error("serviceClient must not be called");
  },
}));
jest.mock("../../supabase/functions/_shared/listing/ebay_env.ts", () => ({
  ebayApiOrigin: () => "https://api.ebay.com",
  ebayOAuthTokenUrl: () => "https://api.ebay.com/identity/v1/oauth2/token",
  ebayUseSandbox: () => false,
}));

const searchStub = jest.fn();
const tokenStub = jest.fn(async () => "test-token");
jest.mock("../../supabase/functions/_shared/listing/ebay_market.ts", () => {
  const actual = jest.requireActual("../../supabase/functions/_shared/listing/ebay_market.ts");
  return {
    ...actual,
    ebayClientCredentialsToken: (...a: unknown[]) => (tokenStub as (...x: unknown[]) => unknown)(...a),
    searchBrowseBinListings: (...args: unknown[]) => searchStub(...args),
  };
});

import {
  BROWSE_SET_OF_N_UNSERVABLE_REASON,
  processSoldFinish,
  tryBrowseSoldFallback,
} from "../../supabase/functions/_shared/listing/market_sold_comps_ingest_card";
import type { PokemonCardCompSource } from "../../supabase/functions/_shared/listing/market_comps";

type EnvHost = { Deno?: { env: { get: (k: string) => string | undefined } } };
type Write = { table: string; op: string; row: unknown };

const SET_OF_3: PokemonCardCompSource = {
  id: "set-of-3",
  name: "Paldean Fates Tins [Set of 3]",
  card_set: "SV: Paldean Fates",
  card_number: "",
  rarity: null,
  tcgplayer_price_cents: 6474,
  set_release_date: "2024-01-26",
};

function makeAdmin(opts: { priorStreak: number | null; existingComp?: Record<string, unknown> | null }) {
  const writes: Write[] = [];
  const resultFor = (table: string) => {
    if (table === "pokemon_card_market_refresh") {
      return { data: opts.priorStreak == null ? null : { consecutive_empty_sold_count: opts.priorStreak }, error: null };
    }
    if (table === "market_sold_comps") return { data: opts.existingComp ?? null, error: null };
    return { data: null, error: null };
  };
  const from = jest.fn((table: string) => {
    const b: Record<string, unknown> = {};
    const chain = () => b;
    for (const m of ["select", "eq", "in", "not", "order", "limit", "gte", "lte"]) b[m] = chain;
    for (const op of ["upsert", "insert", "update", "delete"]) {
      b[op] = (row?: unknown) => {
        writes.push({ table, op, row });
        return b;
      };
    }
    b.maybeSingle = async () => resultFor(table);
    b.single = async () => ({ data: { id: "comp-1" }, error: null });
    b.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null });
    return b;
  });
  const rpc = jest.fn(async () => ({ data: [], error: null }));
  // deno-lint-ignore no-explicit-any
  return { admin: { from, rpc } as any, writes };
}

const OPTS = { recordSnapshots: true, refreshTier: "cold" } as const;
const refreshUpsert = (w: Write[]) =>
  w.find((x) => x.table === "pokemon_card_market_refresh" && x.op === "upsert")!.row as Record<string, unknown>;

beforeEach(() => {
  // Browse creds present: proves the early return is not a "no creds" null.
  const env: Record<string, string> = { EBAY_CERT_ID: "cert", EBAY_APP_ID: "app" };
  (globalThis as EnvHost).Deno = { env: { get: (k: string) => env[k] } };
  searchStub.mockReset();
  tokenStub.mockClear();
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.useFakeTimers({ now: new Date("2026-12-09T12:00:00Z"), doNotFake: ["nextTick", "setImmediate"] });
});
afterEach(() => {
  delete (globalThis as EnvHost).Deno;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("tryBrowseSoldFallback for set_of_n", () => {
  it.each([
    "Paldean Fates Tins [Set of 3]",
    "Rebel Clash Booster Pack Art Bundle [Set of 4]",
    "Mega Mewtwo Collection (Set of 2)",
  ])("%s → verified empty, no eBay call", async (name) => {
    const { admin, writes } = makeAdmin({ priorStreak: 0 });
    const r = await tryBrowseSoldFallback(admin, "app", { ...SET_OF_3, name }, "Normal", true);
    expect(r).toEqual({
      averageCents: null,
      sampleSize: 0,
      source: "browse_estimate",
      raw: { reason: BROWSE_SET_OF_N_UNSERVABLE_REASON },
    });
    expect(searchStub).not.toHaveBeenCalled();
    expect(tokenStub).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("a numberless SINGLE named '... (Set of 2)' (rarity set) still goes to Browse", async () => {
    searchStub.mockResolvedValue({ items: [], error: null, status: 200 });
    const { admin } = makeAdmin({ priorStreak: 0 });
    const r = await tryBrowseSoldFallback(admin, "app", { ...SET_OF_3, rarity: "Promo" }, "Normal", true);
    expect(searchStub).toHaveBeenCalledTimes(1);
    expect(r?.raw).toEqual({ reason: "browse_no_items" });
  });

  it("a non-set_of_n sealed product still goes to Browse", async () => {
    searchStub.mockResolvedValue({ items: [], error: null, status: 200 });
    const { admin } = makeAdmin({ priorStreak: 0 });
    await tryBrowseSoldFallback(admin, "app", { ...SET_OF_3, name: "Paldean Fates Tin [Iron Treads]" }, "Normal", true);
    expect(searchStub).toHaveBeenCalledTimes(1);
  });
});

describe("processSoldFinish: set_of_n reaches dormancy", () => {
  it("streak 2 → 3 and parks dormant (sealed is not high-value exempt)", async () => {
    const { admin, writes } = makeAdmin({ priorStreak: 2 });
    const r = await processSoldFinish(admin, "app", SET_OF_3, "Normal", OPTS);
    expect(r.skippedReason).toBeUndefined();
    expect(r.errors).toEqual([]);
    const ref = refreshUpsert(writes);
    expect(ref.consecutive_empty_sold_count).toBe(3);
    // dormant tier → ~365 days out.
    const days = (Date.parse(String(ref.next_sold_refresh_at)) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(300);
    expect(searchStub).not.toHaveBeenCalled();
  });

  it("first pass: streak 0 → 1, not dormant; no row → sample_size 0 placeholder with no source", async () => {
    const { admin, writes } = makeAdmin({ priorStreak: 0 });
    await processSoldFinish(admin, "app", SET_OF_3, "Normal", OPTS);
    expect(refreshUpsert(writes).consecutive_empty_sold_count).toBe(1);
    const comp = writes.find((w) => w.table === "market_sold_comps" && w.op === "upsert")!.row as Record<string, unknown>;
    expect(comp).toMatchObject({ sample_size: 0, average_price_cents: null, source: null });
    expect(writes.some((w) => w.table === "market_sold_comp_snapshots")).toBe(false);
  });

  it("an existing comp keeps its last-known-good value (verified-empty update only)", async () => {
    const { admin, writes } = makeAdmin({
      priorStreak: 1,
      existingComp: { id: "comp-9", average_price_cents: 2999, sample_size: 12 },
    });
    await processSoldFinish(admin, "app", SET_OF_3, "Normal", OPTS);
    const compWrites = writes.filter((w) => w.table === "market_sold_comps");
    expect(compWrites).toHaveLength(1);
    expect(compWrites[0].op).toBe("update");
    expect(Object.keys(compWrites[0].row as object).sort()).toEqual(
      ["last_checked_at", "last_verified_empty_at", "source_confidence"],
    );
    expect(refreshUpsert(writes).consecutive_empty_sold_count).toBe(2);
  });

  it("launch week: the empty does not count (streak unchanged, never dormant)", async () => {
    const { admin, writes } = makeAdmin({ priorStreak: 2 });
    await processSoldFinish(admin, "app", { ...SET_OF_3, set_release_date: "2026-12-06" }, "Normal", OPTS);
    const ref = refreshUpsert(writes);
    expect(ref.consecutive_empty_sold_count).toBe(2);
    const days = (Date.parse(String(ref.next_sold_refresh_at)) - Date.now()) / 86_400_000;
    expect(days).toBeLessThan(300);
  });
});
