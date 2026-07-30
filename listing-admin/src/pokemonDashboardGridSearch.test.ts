import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * How the omnibox reaches the grid query (2026-07-30): the search box's raw
 * text is split into a name term and a collector-number term, and a specific
 * search reorders the grid by set recency instead of price movement.
 *
 * Harness mirrors pokemonDashboardGridSeriesFilter.test.ts.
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
  supabase: {
    from: (table: string) => {
      calls.push({ method: "from", args: [table] });
      return chain();
    },
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

const {
  EMPTY_POKEMON_CARD_FILTERS,
  fetchPokemonDashboardGrid,
  gridRowComparator,
  usesSearchRelevanceOrder,
} = await import("./pokemonDashboardGridFetch");

const filtersWith = (over: Record<string, unknown>) => ({
  ...EMPTY_POKEMON_CARD_FILTERS,
  ...over,
});

const callsFor = (method: string) => calls.filter((c) => c.method === method);
const orderColumns = () => callsFor("order").map((c) => c.args[0]);

const run = (over: Record<string, unknown>) =>
  fetchPokemonDashboardGrid({ page: 1, filters: filtersWith(over), hotIds: [] });

beforeEach(() => {
  calls.length = 0;
});

describe("omnibox → query terms", () => {
  it("splits 'Charizard 199/165' into a name ilike and exact number matches", async () => {
    await run({ name: "Charizard 199/165" });

    expect(callsFor("ilike")).toEqual([{ method: "ilike", args: ["name", "%Charizard%"] }]);
    expect(callsFor("eq")).toEqual([
      { method: "eq", args: ["card_number_sort_primary", 199] },
      { method: "eq", args: ["card_number_sort_secondary", 165] },
    ]);
  });

  it("matches a bare number exactly, so '4' is card 4 and not 4/14/142", async () => {
    await run({ name: "charizard 4" });

    expect(callsFor("eq")).toEqual([{ method: "eq", args: ["card_number_sort_primary", 4] }]);
    // No substring match on the printed number — that is what would let 142 in.
    expect(callsFor("ilike")).toEqual([{ method: "ilike", args: ["name", "%charizard%"] }]);
  });

  it("falls back to a substring on card_number for letter-prefixed numbers", async () => {
    await run({ name: "Rayquaza TG12/TG30" });

    expect(callsFor("eq")).toEqual([]);
    expect(callsFor("ilike")).toEqual([
      { method: "ilike", args: ["name", "%Rayquaza%"] },
      { method: "ilike", args: ["card_number", "%TG12/TG30%"] },
    ]);
  });

  it("passes a plain name through unchanged", async () => {
    await run({ name: "Charizard ex" });

    expect(callsFor("ilike")).toEqual([{ method: "ilike", args: ["name", "%Charizard ex%"] }]);
    expect(callsFor("eq")).toEqual([]);
  });

  it("ANDs the dedicated Card # field on top of the omnibox", async () => {
    await run({ name: "Pikachu", card_number: "58" });

    expect(callsFor("ilike")).toEqual([
      { method: "ilike", args: ["name", "%Pikachu%"] },
      { method: "ilike", args: ["card_number", "%58%"] },
    ]);
  });
});

describe("search relevance ordering", () => {
  // `relevance` is the sort the dashboard switches to when a search is entered.
  // These cases MUST set it explicitly: the app lands on price_high, so a test
  // that leaned on EMPTY_POKEMON_CARD_FILTERS.sort would pass while the running
  // app never took this path at all — which is exactly what happened, and what
  // the browser pass caught.
  const searching = (over: Record<string, unknown>) => run({ sort: "relevance", ...over });

  it("orders a name search by set release date, newest first", async () => {
    await searching({ name: "Charizard" });

    expect(orderColumns()).toEqual([
      "set_release_date",
      "card_number_sort_primary",
      "card_number_sort_secondary",
      "name",
    ]);
    expect(callsFor("order")[0].args[1]).toMatchObject({ ascending: false, nullsFirst: false });
  });

  it("keeps price-movement order for an unfiltered grid", async () => {
    await run({});

    expect(orderColumns()).toEqual(["tcgplayer_card_max_abs_price_delta_cents", "name"]);
  });

  it("keeps price-movement order for a query too short to be selective", async () => {
    // Under three characters pg_trgm cannot serve the ilike anyway, so this is
    // the broad-scan case — reordering it would cost a sort over the catalog.
    await searching({ name: "ch" });

    expect(orderColumns()).toEqual(["tcgplayer_card_max_abs_price_delta_cents", "name"]);
  });

  it("still ranks a short query when it carries a collector number", async () => {
    await searching({ name: "199/165" });

    expect(orderColumns()[0]).toBe("set_release_date");
  });

  it("keeps card-number order inside a picked set", async () => {
    await searching({ name: "Charizard", card_set: "SV - Obsidian Flames" });

    expect(orderColumns()).toEqual([
      "card_number_sort_primary",
      "card_number_sort_secondary",
      "name",
    ]);
  });

  it("lets an explicit sort win over relevance", async () => {
    await run({ name: "Charizard", sort: "price_high" });
    expect(orderColumns()[0]).toBe("tcgplayer_price_cents");

    calls.length = 0;
    await run({ name: "Charizard", sort: "name_desc" });
    expect(orderColumns()[0]).toBe("name");
  });

  it("usesSearchRelevanceOrder agrees with the emitted order", () => {
    const rel = (over: Record<string, unknown>) => filtersWith({ sort: "relevance", ...over });
    expect(usesSearchRelevanceOrder(rel({ name: "Charizard" }))).toBe(true);
    expect(usesSearchRelevanceOrder(rel({ card_number: "58" }))).toBe(true);
    expect(usesSearchRelevanceOrder(rel({ name: "ch" }))).toBe(false);
    expect(usesSearchRelevanceOrder(rel({ name: "Charizard", card_set: "SV - 151" }))).toBe(false);
  });

  it("never ranks by relevance under the sorts the dashboard actually lands on", () => {
    // The regression the browser pass caught: the grid lands on price_high and
    // keeps it while the user types, so relevance has to be selected
    // deliberately — never inferred from "this looks like the default".
    for (const sort of ["price_high", "price_low", "name_asc", "name_desc", "card_number"]) {
      expect(usesSearchRelevanceOrder(filtersWith({ name: "Charizard", sort }))).toBe(false);
    }
  });
});

describe("gridRowComparator mirrors the relevance order", () => {
  // The chunked "owned" path sorts in the client; if this drifts from the
  // .order() chain above, the owned filter pages in a different order.
  const row = (over: Record<string, unknown>) =>
    ({
      set_release_date: null,
      card_number_sort_primary: null,
      card_number_sort_secondary: null,
      name: "",
      ...over,
    }) as never;

  it("sorts newer sets first", () => {
    const cmp = gridRowComparator("card_number", "", true);
    const older = row({ set_release_date: "2016-02-03", name: "A" });
    const newer = row({ set_release_date: "2024-09-13", name: "B" });
    expect([older, newer].sort(cmp)).toEqual([newer, older]);
  });

  it("puts unknown release dates last, not first", () => {
    const cmp = gridRowComparator("card_number", "", true);
    const dated = row({ set_release_date: "2016-02-03" });
    const undated = row({ set_release_date: null });
    expect([undated, dated].sort(cmp)).toEqual([dated, undated]);
  });

  it("falls back to card number within one set", () => {
    const cmp = gridRowComparator("card_number", "", true);
    const a = row({ set_release_date: "2024-09-13", card_number_sort_primary: 4 });
    const b = row({ set_release_date: "2024-09-13", card_number_sort_primary: 199 });
    expect([b, a].sort(cmp)).toEqual([a, b]);
  });
});
