import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The whole-set fetches behind set rank / set completion (CardDetailPage,
 * CatalogGrid's rank badge, SetCompletionPage): singles via the view's
 * is_single column, narrowed to the set's checklist (setChecklistRows —
 * numbered-only unless the set has no numbered card).
 */

const calls: Array<{ method: string; args: unknown[] }> = [];
const state = vi.hoisted(() => ({ rows: [] as unknown[] }));

function chain() {
  const proxy: Record<string, unknown> = {};
  for (const m of ["select", "not", "neq", "eq", "order"]) {
    proxy[m] = (...args: unknown[]) => {
      calls.push({ method: m, args });
      return proxy;
    };
  }
  proxy.limit = (...args: unknown[]) => {
    calls.push({ method: "limit", args });
    return Promise.resolve({ data: state.rows, error: null });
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

const { fetchCardsForSet, fetchSetValueRankRows } = await import("./pokemonDashboardGridFetch");

const row = (id: string, card_number: string | null, rarity: string | null = "Common", name = `Card ${id}`) => ({
  id, card_number, rarity, name, image_url: null, tcgplayer_price_cents: 100, tcgplayer_prices_by_finish: null,
});

beforeEach(() => {
  calls.length = 0;
  state.rows = [];
});

describe.each([
  ["fetchSetValueRankRows", fetchSetValueRankRows],
  ["fetchCardsForSet", fetchCardsForSet],
] as const)("%s", (_name, fetcher) => {
  it("filters on is_single, not the old card_number pair, and selects the classify columns", async () => {
    await fetcher({ card_set: "Brilliant Stars" });
    expect(calls).toContainEqual({ method: "from", args: ["pokemon_card_images_with_market_activity"] });
    expect(calls).toContainEqual({ method: "eq", args: ["is_single", true] });
    expect(calls).toContainEqual({ method: "eq", args: ["card_set", "Brilliant Stars"] });
    expect(calls.filter((c) => c.method === "not" || c.method === "neq")).toEqual([]);
    const select = String(calls.find((c) => c.method === "select")!.args[0]);
    for (const col of ["card_number", "rarity", "name"]) expect(select).toContain(col);
  });

  it("keeps a numbered set numbered-only (unnumbered energies dropped)", async () => {
    state.rows = [row("n1", "1/172"), row("e1", null, "Common", "Grass Energy"), row("n2", "2/172")];
    const out = await fetcher({ card_set: "Brilliant Stars" });
    expect(out.map((r) => r.id)).toEqual(["n1", "n2"]);
  });

  it("returns every single of an all-unnumbered set", async () => {
    state.rows = [row("m1", null, "Promo"), row("m2", "", "Promo")];
    const out = await fetcher({ card_set: "My First Battle" });
    expect(out.map((r) => r.id)).toEqual(["m1", "m2"]);
  });
});

it("fetchCardsForSet falls back to name order when card-number sort keys are null", async () => {
  await fetchCardsForSet({ card_set: "My First Battle" });
  const orders = calls.filter((c) => c.method === "order").map((c) => c.args[0]);
  expect(orders).toEqual(["card_number_sort_primary", "card_number_sort_secondary", "name"]);
});

it("fetchSetValueRankRows breaks price ties totally (name, then id)", async () => {
  await fetchSetValueRankRows({ card_set: "My First Battle" });
  const orders = calls.filter((c) => c.method === "order").map((c) => c.args[0]);
  expect(orders).toEqual([
    "tcgplayer_price_cents",
    "card_number_sort_primary",
    "card_number_sort_secondary",
    "name",
    "id",
  ]);
});
