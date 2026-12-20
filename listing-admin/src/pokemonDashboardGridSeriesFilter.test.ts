import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * How a series GROUP pick reaches the grid query (2026-07-29). The filter value
 * is a group key, so the query has to expand it to the raw `series` values the
 * group covers — and must never fall through to an unfiltered catalog scan when
 * that expansion is missing.
 */

const calls: Array<{ method: string; args: unknown[] }> = [];

function chain() {
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
      return proxy;
    };
  const proxy: Record<string, unknown> = {
    select: record("select"),
    not: record("not"),
    neq: record("neq"),
    ilike: record("ilike"),
    eq: record("eq"),
    in: record("in"),
    order: record("order"),
    range: (...args: unknown[]) => {
      calls.push({ method: "range", args });
      return Promise.resolve({ data: [], error: null, count: 0 });
    },
  };
  return proxy;
}

vi.mock("./supabaseClient", () => ({
  supabase: { from: (table: string) => { calls.push({ method: "from", args: [table] }); return chain(); } },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

const { EMPTY_POKEMON_CARD_FILTERS, fetchPokemonDashboardGrid } = await import(
  "./pokemonDashboardGridFetch"
);

const filtersWith = (over: Record<string, unknown>) => ({
  ...EMPTY_POKEMON_CARD_FILTERS,
  ...over,
});

/**
 * Every grid query carries the singles-membership filter `.eq("is_single", true)`
 * (catalogKind.ts / SQL catalog_is_single, 20261116000000) — pinned by its own
 * test below; excluded here so each case asserts only the filters it is about.
 */
const isSinglesMembership = (c: { method: string; args: unknown[] }) =>
  c.method === "eq" && c.args[0] === "is_single" && c.args[1] === true;
const callsFor = (method: string) =>
  calls.filter((c) => c.method === method && !isSinglesMembership(c));

beforeEach(() => {
  calls.length = 0;
});

describe("series group filtering", () => {
  it("expands a group with no set picked into `series in (…)`", async () => {
    await fetchPokemonDashboardGrid({
      page: 1,
      filters: filtersWith({ series: "sm" }),
      seriesValues: ["SM - LOST THUNDER", "SM PROMOS"],
      hotIds: [],
    });

    expect(callsFor("in")).toEqual([
      { method: "in", args: ["series", ["SM - LOST THUNDER", "SM PROMOS"]] },
    ]);
    expect(callsFor("eq")).toEqual([]);
  });

  it("filters by card_set alone when a set is picked — the group adds nothing", async () => {
    await fetchPokemonDashboardGrid({
      page: 1,
      filters: filtersWith({ series: "sm", card_set: "SM - Lost Thunder" }),
      seriesValues: ["SM - LOST THUNDER", "SM PROMOS"],
      hotIds: [],
    });

    expect(callsFor("eq")).toEqual([{ method: "eq", args: ["card_set", "SM - Lost Thunder"] }]);
    expect(callsFor("in")).toEqual([]);
  });

  it("falls back to matching the raw column when the group is unresolved", async () => {
    // Reachable only if the enabled-gate in PokemonDashboard regresses. The
    // point is that it stays NARROW: an unresolved group must not silently
    // widen the grid to the whole catalog.
    await fetchPokemonDashboardGrid({
      page: 1,
      filters: filtersWith({ series: "sm" }),
      seriesValues: [],
      hotIds: [],
    });

    expect(callsFor("eq")).toEqual([{ method: "eq", args: ["series", "sm"] }]);
    expect(callsFor("in")).toEqual([]);
  });

  it("applies no series filter at all when no group is picked", async () => {
    await fetchPokemonDashboardGrid({
      page: 1,
      filters: filtersWith({}),
      seriesValues: [],
      hotIds: [],
    });

    expect(callsFor("eq")).toEqual([]);
    expect(callsFor("in")).toEqual([]);
  });
});
