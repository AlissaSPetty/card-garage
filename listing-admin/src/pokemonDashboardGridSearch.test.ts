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
    filter: record("filter"),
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
  exactNameKey,
  fetchPokemonDashboardGrid,
  fetchSealedDashboardGrid,
  gridRowComparator,
  usesSearchRelevanceOrder,
} = await import("./pokemonDashboardGridFetch");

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
/** The word-boundary name patterns the query ANDed, in order. */
const namePatterns = () =>
  callsFor("filter")
    .filter((c) => c.args[0] === "name" && c.args[1] === "imatch")
    .map((c) => c.args[2]);
const orderColumns = () => callsFor("order").map((c) => c.args[0]);

const run = (over: Record<string, unknown>) =>
  fetchPokemonDashboardGrid({ page: 1, filters: filtersWith(over), hotIds: [] });

beforeEach(() => {
  calls.length = 0;
});

describe("singles membership (20261116000000)", () => {
  it("filters on the view's is_single column, not the card_number not-null/non-empty pair", async () => {
    await run({});
    const membership = calls.filter(isSinglesMembership);
    expect(membership).toHaveLength(1);
    // The old pair hid 595 unnumbered real cards (Victory Medals, Jumbo promos).
    expect(calls.filter((c) => c.method === "not" && c.args[0] === "card_number")).toEqual([]);
    expect(calls.filter((c) => c.method === "neq" && c.args[0] === "card_number")).toEqual([]);
  });

  it("keeps the membership filter on search and set-scoped queries too", async () => {
    await run({ name: "victory medal" });
    expect(calls.filter(isSinglesMembership)).toHaveLength(1);
    calls.length = 0;
    await run({ card_set: "Jumbo Cards" });
    expect(calls.filter(isSinglesMembership)).toHaveLength(1);
  });
});

describe("omnibox → query terms", () => {
  it("splits 'Charizard 199/165' into a name match and exact number matches", async () => {
    await run({ name: "Charizard 199/165" });

    expect(namePatterns()).toEqual(["\\ycharizard"]);
    // The name no longer rides on ilike at all — only card_number does.
    expect(callsFor("ilike")).toEqual([]);
    expect(callsFor("eq")).toEqual([
      { method: "eq", args: ["card_number_sort_primary", 199] },
      { method: "eq", args: ["card_number_sort_secondary", 165] },
    ]);
  });

  it("matches a bare number exactly, so '4' is card 4 and not 4/14/142", async () => {
    await run({ name: "charizard 4" });

    expect(callsFor("eq")).toEqual([{ method: "eq", args: ["card_number_sort_primary", 4] }]);
    // No substring match on the printed number — that is what would let 142 in.
    expect(callsFor("ilike")).toEqual([]);
    expect(namePatterns()).toEqual(["\\ycharizard"]);
  });

  it("falls back to a substring on card_number for letter-prefixed numbers", async () => {
    await run({ name: "Rayquaza TG12/TG30" });

    expect(callsFor("eq")).toEqual([]);
    expect(namePatterns()).toEqual(["\\yrayquaza"]);
    // card_number keeps the contains match: a printed collector number IS a
    // contiguous string, so tokenizing it would buy nothing.
    expect(callsFor("ilike")).toEqual([
      { method: "ilike", args: ["card_number", "%TG12/TG30%"] },
    ]);
  });

  it("matches each name word independently, so word order stops mattering", async () => {
    await run({ name: "Charizard ex" });

    expect(namePatterns()).toEqual(["\\ycharizard", "\\yex"]);
    expect(callsFor("eq")).toEqual([]);
  });

  it("matches across the catalog's punctuation (the 'mr mime' / 'ho oh' case)", async () => {
    await run({ name: "mr mime" });
    // Earlier short token is bounded, the last one stays a prefix — the user
    // may still be typing it.
    expect(namePatterns()).toEqual(["\\ymr\\y", "\\ymime"]);

    calls.length = 0;
    await run({ name: "ho oh" });
    expect(namePatterns()).toEqual(["\\yho\\y", "\\yoh"]);
  });

  it("applies no name filter at all when the query has no searchable token", async () => {
    await run({ name: "!!!" });

    expect(namePatterns()).toEqual([]);
    expect(callsFor("ilike")).toEqual([]);
  });

  it("ANDs the dedicated Card # field on top of the omnibox", async () => {
    await run({ name: "Pikachu", card_number: "58" });

    expect(namePatterns()).toEqual(["\\ypikachu"]);
    expect(callsFor("ilike")).toEqual([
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

describe("exactName (header autocomplete pick)", () => {
  it("matches the case-folded name_base_lc exactly instead of the tokenized/ladder filter", async () => {
    await fetchPokemonDashboardGrid({
      page: 1,
      filters: filtersWith({ name: "pika" }), // omnibox text is ignored in this mode
      hotIds: [],
      exactName: "Pikachu ex",
    });

    // Lowercased, so "Pikachu ex" also returns the "Pikachu EX" printings.
    expect(callsFor("eq")).toEqual([{ method: "eq", args: ["name_base_lc", "pikachu ex"] }]);
    // Neither the word-boundary patterns nor the phrase ilike fire — the
    // omnibox parse is skipped entirely when exactName is set.
    expect(namePatterns()).toEqual([]);
    expect(callsFor("ilike")).toEqual([]);
  });

  it("still ANDs the dedicated Card # field and every other filter on top", async () => {
    await fetchPokemonDashboardGrid({
      page: 1,
      filters: filtersWith({ card_number: "58", card_set: "Jungle" }),
      hotIds: [],
      exactName: "Pikachu",
    });

    expect(callsFor("eq")).toEqual(
      expect.arrayContaining([
        { method: "eq", args: ["name_base_lc", "pikachu"] },
        { method: "eq", args: ["card_set", "Jungle"] },
      ]),
    );
    expect(callsFor("ilike")).toEqual([{ method: "ilike", args: ["card_number", "%58%"] }]);
  });
});

describe("exactNameKey", () => {
  it("trims, collapses whitespace and lowercases — the client half of name_base_lc / name_lc", () => {
    expect(exactNameKey("  Charizard   EX ")).toBe("charizard ex");
    expect(exactNameKey("Surging Sparks Elite Trainer Box")).toBe("surging sparks elite trainer box");
  });
});

describe("sealed exactName (header Sealed pick)", () => {
  it("filters name_lc exactly and skips the ladder filter", async () => {
    await fetchSealedDashboardGrid({
      page: 1,
      nameTier: 0,
      exactName: "Surging Sparks  Elite Trainer Box",
      filters: { name: "surging", category: "all", series: "", card_set: "", sort: "release_new" },
    });
    expect(callsFor("from")).toEqual([{ method: "from", args: ["pokemon_sealed_products_browse"] }]);
    expect(callsFor("eq")).toEqual([{ method: "eq", args: ["name_lc", "surging sparks elite trainer box"] }]);
    expect(callsFor("ilike")).toEqual([]);
    expect(namePatterns()).toEqual([]);
  });

  it("without exactName keeps the ladder filter", async () => {
    await fetchSealedDashboardGrid({
      page: 1,
      nameTier: 0,
      filters: { name: "surging", category: "all", series: "", card_set: "", sort: "release_new" },
    });
    expect(callsFor("eq")).toEqual([]);
    expect(callsFor("ilike")).toHaveLength(1);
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
