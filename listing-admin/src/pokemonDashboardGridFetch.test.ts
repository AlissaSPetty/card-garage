import { describe, expect, it } from "vitest";
import { gridRowComparator, type PokemonCardImageRow } from "./pokemonDashboardGridFetch";
import { ID_CHUNK, chunkedIn } from "./idChunks";

/**
 * `gridRowComparator` only runs on the chunked "owned" path, which merges
 * several server responses and can't lean on a single server-side sort. These
 * cases pin it to the `.order()` chains in fetchPokemonDashboardGrid — if the
 * two drift, the owned filter's page order silently differs from every other
 * filter's, which reads as "the grid randomly reshuffles when I filter".
 */

function row(over: Partial<PokemonCardImageRow>): PokemonCardImageRow {
  return {
    id: over.id ?? "id",
    name: "Card",
    tcgplayer_price_cents: null,
    card_number_sort_primary: null,
    card_number_sort_secondary: null,
    tcgplayer_card_max_abs_price_delta_cents: null,
    ...over,
  } as PokemonCardImageRow;
}

const sortNames = (rows: PokemonCardImageRow[], sort: string, setPick = "") =>
  [...rows].sort(gridRowComparator(sort, setPick)).map((r) => r.name);

describe("gridRowComparator", () => {
  it("name_asc / name_desc order by name", () => {
    const rows = [row({ name: "Zapdos" }), row({ name: "Alakazam" }), row({ name: "Mew" })];
    expect(sortNames(rows, "name_asc")).toEqual(["Alakazam", "Mew", "Zapdos"]);
    expect(sortNames(rows, "name_desc")).toEqual(["Zapdos", "Mew", "Alakazam"]);
  });

  it("price_high is descending and price_low ascending", () => {
    const rows = [
      row({ name: "mid", tcgplayer_price_cents: 500 }),
      row({ name: "high", tcgplayer_price_cents: 9000 }),
      row({ name: "low", tcgplayer_price_cents: 100 }),
    ];
    expect(sortNames(rows, "price_high")).toEqual(["high", "mid", "low"]);
    expect(sortNames(rows, "price_low")).toEqual(["low", "mid", "high"]);
  });

  it("puts nulls last in both directions, matching nullsFirst: false", () => {
    const rows = [
      row({ name: "unpriced", tcgplayer_price_cents: null }),
      row({ name: "priced", tcgplayer_price_cents: 100 }),
    ];
    expect(sortNames(rows, "price_high")).toEqual(["priced", "unpriced"]);
    expect(sortNames(rows, "price_low")).toEqual(["priced", "unpriced"]);
  });

  it("with a set picked, orders by card number then name", () => {
    const rows = [
      row({ name: "b", card_number_sort_primary: 10, card_number_sort_secondary: 0 }),
      row({ name: "a", card_number_sort_primary: 2, card_number_sort_secondary: 0 }),
      row({ name: "c", card_number_sort_primary: 10, card_number_sort_secondary: 1 }),
    ];
    expect(sortNames(rows, "card_number", "Base Set")).toEqual(["a", "b", "c"]);
  });

  it("with a set picked, unnumbered cards (null sort keys) sort after every numbered card, by name", () => {
    // 20261116000000: Jumbo Cards / League & Championship Cards grids now list
    // unnumbered cards; nullsFirst: false puts them last.
    const rows = [
      row({ name: "Zorua and Celebi" }),
      row({ name: "b", card_number_sort_primary: 99 }),
      row({ name: "Articuno, Moltres, and Zapdos" }),
      row({ name: "a", card_number_sort_primary: 1 }),
    ];
    expect(sortNames(rows, "card_number", "Jumbo Cards")).toEqual([
      "a",
      "b",
      "Articuno, Moltres, and Zapdos",
      "Zorua and Celebi",
    ]);
    expect(sortNames(rows, "card_number_desc").slice(2)).toEqual([
      "Articuno, Moltres, and Zapdos",
      "Zorua and Celebi",
    ]);
  });

  it("falls back to biggest 24h delta first, then name", () => {
    const rows = [
      row({ name: "small", tcgplayer_card_max_abs_price_delta_cents: 5 }),
      row({ name: "big", tcgplayer_card_max_abs_price_delta_cents: 900 }),
      row({ name: "none", tcgplayer_card_max_abs_price_delta_cents: null }),
    ];
    expect(sortNames(rows, "card_number")).toEqual(["big", "small", "none"]);
  });

  it("ties break on card number, so the order is stable across chunk merges", () => {
    const rows = [
      row({ name: "Pikachu", card_number_sort_primary: 58 }),
      row({ name: "Pikachu", card_number_sort_primary: 25 }),
    ];
    expect(
      [...rows].sort(gridRowComparator("name_asc", "")).map((r) => r.card_number_sort_primary),
    ).toEqual([25, 58]);
  });
});

describe("chunkedIn", () => {
  it("splits ids at ID_CHUNK and concatenates every chunk", async () => {
    const ids = Array.from({ length: 300 }, (_, i) => `id-${i}`);
    const seen: number[] = [];
    const out = await chunkedIn<string>(ids, async (chunk) => {
      seen.push(chunk.length);
      return chunk;
    });
    expect(seen).toEqual([ID_CHUNK, ID_CHUNK, 60]);
    expect(out).toEqual(ids);
  });

  it("pages a chunk until a short page comes back", async () => {
    const ranges: Array<[number, number]> = [];
    const out = await chunkedIn<number>(["a"], async (_chunk, from, to) => {
      ranges.push([from, to]);
      // 1000 then 4 — the second short page ends the loop.
      return from === 0 ? Array.from({ length: 1000 }, (_, i) => i) : [1, 2, 3, 4];
    });
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(out).toHaveLength(1004);
  });

  it("does nothing for an empty id list", async () => {
    let calls = 0;
    const out = await chunkedIn<string>([], async () => {
      calls += 1;
      return [];
    });
    expect(calls).toBe(0);
    expect(out).toEqual([]);
  });
});
