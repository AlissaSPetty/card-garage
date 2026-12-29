import { expect, it, vi } from "vitest";

const page = ["a", "b", "c"].map((id) => ({ id, name: id }));
vi.mock("./retailPriceSource", () => ({ fetchRetailPriceSources: async () => new Map() }));
vi.mock("./supabaseClient", () => {
  const q: unknown = new Proxy({}, {
    get: (_, key) =>
      key === "range" ? async () => ({ data: page, error: null, count: 90 }) : key === "abortSignal" ? undefined : () => q,
  });
  return { supabase: { from: () => q } };
});

const { EMPTY_POKEMON_CARD_FILTERS, fetchPokemonDashboardGrid, fetchSealedDashboardGrid } = await import(
  "./pokemonDashboardGridFetch"
);
const mine = ["a", "b", ...Array.from({ length: 200 }, (_, i) => `other-${i}`)];

it("reports the rows read as well as the rows left, for cards and boxes", async () => {
  const cards = await fetchPokemonDashboardGrid({
    page: 1,
    filters: { ...EMPTY_POKEMON_CARD_FILTERS, owned: "not_owned" },
    hotIds: [],
    ownedCardIds: mine,
  });
  const boxes = await fetchSealedDashboardGrid({
    page: 1,
    filters: { name: "", category: "all", series: "", card_set: "", sort: "release_new" },
    owned: "not_owned",
    ownedCardIds: mine,
  });
  for (const r of [cards, boxes]) {
    expect(r.rows.map((x) => x.id)).toEqual(["c"]);
    expect(r).toMatchObject({ fetched: 3, total: 90 });
  }
});
