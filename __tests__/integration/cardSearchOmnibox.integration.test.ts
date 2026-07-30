// DB-backed integration test for the catalog search omnibox (2026-07-30) —
// the "look up the card I just pulled" path in listing-admin/src/cardSearchQuery.ts
// + pokemonDashboardGridFetch.ts.
//
// The parsing half is pure and Vitest-covered (cardSearchQuery.test.ts,
// pokemonDashboardGridSearch.test.ts asserts the emitted PostgREST calls).
// What only a real Postgres can answer is whether the columns those calls
// target behave the way the design assumes:
//
//   1. card_number_sort_primary/_secondary are derived either side of the "/"
//      with letters stripped (the view definition in 20260730000000), so an
//      EXACT match on them is format-agnostic — "4" has to find a set that
//      prints "4" AND one that prints "004/102", and must NOT find 14 or 142.
//      This is the single assumption the whole exact-match approach rests on;
//      if it is wrong, the omnibox silently returns the wrong card.
//   2. A letter-prefixed number really does collapse onto its digits there
//      (TG12 → 12), which is WHY those fall back to an ilike on card_number.
//   3. set_release_date is selectable, filterable and orderable through
//      PostgREST on the view — the grid now selects and orders by it, so if the
//      view ever loses the column the entire catalog grid 400s, not one module.
//   4. Ordering by it descending NULLS LAST puts the newest printing first,
//      which is the entire point of ranking search results by set recency.
//   5. Anon can do all of the above (public browsing, 20260810000000).
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";

import { parseCardSearchQuery } from "../../listing-admin/src/cardSearchQuery";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping cardSearchOmnibox.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

type GridRow = {
  name: string;
  card_number: string | null;
  card_set: string | null;
  set_release_date: string | null;
  card_number_sort_primary: number | null;
  card_number_sort_secondary: number | null;
};

const GRID_SELECT =
  "name, card_number, card_set, set_release_date, card_number_sort_primary, card_number_sort_secondary";

describeIfEnabled("card search omnibox (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Unique per run so a leftover row from a failed run can't satisfy a match.
  const STAMP = Date.now();
  // A name nothing else in the catalog can collide with — every assertion below
  // scopes to it, so the test is valid against a seeded or empty database.
  const MARK = `ZzOmni${STAMP}`;
  const SETS = {
    modern: `ZZ Omni Modern ${STAMP}`,
    vintage: `ZZ Omni Vintage ${STAMP}`,
    undated: `ZZ Omni Undated ${STAMP}`,
  };

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const insertedProductIds: number[] = [];

  /**
   * The fixture deliberately mixes every card_number shape the real catalog
   * prints — that variety IS the test.
   */
  const FIXTURE = [
    // The headline case: name + full collector number.
    { key: "modernChar", name: `${MARK} Charizard ex`, card_number: "199/165", set: "modern" },
    // Same Pokémon, 1999 printing — the recency ordering has to rank the
    // modern one first, and the bare-number test needs a plain "4".
    { key: "vintageChar", name: `${MARK} Charizard`, card_number: "4", set: "vintage" },
    // Zero-padded and slashed: must ALSO answer to a bare "4".
    { key: "paddedChar", name: `${MARK} Charizard VMAX`, card_number: "004/102", set: "modern" },
    // Decoys: a substring match on card_number would wrongly return these
    // for "4". An exact match on the derived column must not.
    { key: "decoy14", name: `${MARK} Blastoise`, card_number: "14/102", set: "modern" },
    { key: "decoy142", name: `${MARK} Venusaur`, card_number: "142/165", set: "modern" },
    // Letter-prefixed forms: the derived columns strip the letters, which is
    // why these match by substring on the printed number instead.
    { key: "tg", name: `${MARK} Rayquaza`, card_number: "TG12/TG30", set: "modern" },
    { key: "swsh", name: `${MARK} Zacian`, card_number: "SWSH284", set: "modern" },
    // No release date — must sort LAST under the recency ranking, not first.
    { key: "undated", name: `${MARK} Mew`, card_number: "25/25", set: "undated" },
  ] as const;

  const RELEASE_DATES: Record<string, string | null> = {
    modern: "2023-08-11",
    vintage: "1999-01-09",
    undated: null,
  };

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error("SUPABASE_SERVICE_ROLE_KEY is required (see this file's header).");
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // tcgplayer_product_id is the catalog's natural key; keep the fixture ids
    // far out of the way of any real/seeded row.
    const base = 980_000_000 + (STAMP % 1_000_000);
    const rows = FIXTURE.map((f, i) => ({
      tcgplayer_product_id: base + i,
      name: f.name,
      card_number: f.card_number,
      card_set: SETS[f.set],
      series: `ZZOMNI${STAMP}`,
      set_release_date: RELEASE_DATES[f.set],
    }));

    const { data, error } = await admin
      .from("pokemon_card_images")
      .insert(rows)
      .select("tcgplayer_product_id");
    if (error) throw error;
    for (const r of data ?? []) insertedProductIds.push(r.tcgplayer_product_id as number);
  }, 60_000);

  afterAll(async () => {
    if (!admin || insertedProductIds.length === 0) return;
    await admin
      .from("pokemon_card_images")
      .delete()
      .in("tcgplayer_product_id", insertedProductIds);
  }, 60_000);

  /**
   * Runs a search string the way fetchPokemonDashboardGrid does — parse, then
   * apply each term as the same PostgREST filter — scoped to this run's rows.
   * Keeping the parser in the loop is the point: this asserts the real query
   * the real parse produces, not a hand-written approximation of it.
   */
  async function search(
    client: SupabaseClient,
    query: string,
    opts: { recencyOrder?: boolean } = {},
  ): Promise<GridRow[]> {
    const parsed = parseCardSearchQuery(query);
    let q = client
      .from("pokemon_card_images_with_market_activity")
      .select(GRID_SELECT)
      .not("card_number", "is", null)
      .neq("card_number", "")
      // Scope to this run. The omnibox's own name term is applied on top.
      .ilike("name", `%${MARK}%`);
    if (parsed.name) q = q.ilike("name", `%${parsed.name.replace(/[%_\\]/g, "")}%`);
    if (parsed.number != null) q = q.eq("card_number_sort_primary", parsed.number);
    if (parsed.setTotal != null) q = q.eq("card_number_sort_secondary", parsed.setTotal);
    if (parsed.numberText != null) q = q.ilike("card_number", `%${parsed.numberText}%`);

    let ordered = opts.recencyOrder
      ? q
          .order("set_release_date", { ascending: false, nullsFirst: false })
          .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
          .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
          .order("name", { ascending: true })
      : q.order("name", { ascending: true });

    const { data, error } = await ordered;
    expect(error).toBeNull();
    return (data ?? []) as GridRow[];
  }

  const numbersOf = (rows: GridRow[]) => rows.map((r) => r.card_number).sort();

  describe("the derived sort columns the exact match depends on", () => {
    it("splits card_number either side of the slash and strips letters", async () => {
      const { data, error } = await admin
        .from("pokemon_card_images_with_market_activity")
        .select(GRID_SELECT)
        .ilike("name", `%${MARK}%`);
      expect(error).toBeNull();

      const byNumber = new Map(
        ((data ?? []) as GridRow[]).map((r) => [r.card_number, r] as const),
      );
      const pair = (n: string) => [
        byNumber.get(n)?.card_number_sort_primary,
        byNumber.get(n)?.card_number_sort_secondary,
      ];

      expect(pair("199/165")).toEqual([199, 165]);
      // Zero-padding is normalized away by the ::bigint cast — this is what
      // makes an exact match work across sets that print the number differently.
      expect(pair("004/102")).toEqual([4, 102]);
      // No slash at all: the denominator is null rather than 0.
      expect(pair("4")).toEqual([4, null]);
      // Letters stripped: TG12 collapses onto 12, which is exactly why a
      // letter-prefixed query must NOT use these columns.
      expect(pair("TG12/TG30")).toEqual([12, 30]);
      expect(pair("SWSH284")).toEqual([284, null]);
    });
  });

  describe("number matching", () => {
    it("finds the exact card for 'Charizard 199/165'", async () => {
      const rows = await search(admin, `${MARK} Charizard 199/165`);
      expect(rows).toHaveLength(1);
      expect(rows[0].card_number).toBe("199/165");
    });

    it("matches a bare '4' across printing formats but not 14 or 142", async () => {
      const rows = await search(admin, `${MARK} Charizard 4`);
      // Both the plain "4" and the zero-padded "004/102" — same card number,
      // two sets, which is precisely the ambiguity the user is resolving.
      expect(numbersOf(rows)).toEqual(["004/102", "4"]);
      // The decoys share the digits as a SUBSTRING and must be absent.
      expect(numbersOf(rows)).not.toContain("14/102");
      expect(numbersOf(rows)).not.toContain("142/165");
    });

    it("keeps a letter-prefixed number distinct from its digits", async () => {
      const tg = await search(admin, `${MARK} Rayquaza TG12/TG30`);
      expect(numbersOf(tg)).toEqual(["TG12/TG30"]);

      // The complement: a bare 12 goes through the derived column, where TG12
      // lives as 12 — so it DOES come back. Documented, not a defect: the user
      // typed a plain number, and TG12 is card 12 of its subset.
      const twelve = await search(admin, `${MARK} 12`);
      expect(numbersOf(twelve)).toEqual(["TG12/TG30"]);
    });

    it("finds a promo by its printed number", async () => {
      const rows = await search(admin, `${MARK} SWSH284`);
      expect(numbersOf(rows)).toEqual(["SWSH284"]);
    });

    it("returns the number match with no name typed at all", async () => {
      const rows = await search(admin, "199/165");
      expect(rows).toHaveLength(1);
      expect(rows[0].card_number).toBe("199/165");
    });
  });

  describe("recency ordering", () => {
    it("ranks the newest printing of a name first", async () => {
      const rows = await search(admin, `${MARK} Charizard`, { recencyOrder: true });
      // 2023 printings before the 1999 one.
      expect(rows.map((r) => r.set_release_date)).toEqual([
        "2023-08-11",
        "2023-08-11",
        "1999-01-09",
      ]);
    });

    it("sorts an unknown release date last, not first", async () => {
      const rows = await search(admin, MARK, { recencyOrder: true });
      expect(rows[rows.length - 1].set_release_date).toBeNull();
      expect(rows[0].set_release_date).toBe("2023-08-11");
    });
  });

  describe("anon (public browsing)", () => {
    it("can run the same search, ordering included", async () => {
      const rows = await search(anon, `${MARK} Charizard 199/165`, { recencyOrder: true });
      expect(rows).toHaveLength(1);
      expect(rows[0].card_number).toBe("199/165");
      // set_release_date is readable, not just orderable — the grid selects it.
      expect(rows[0].set_release_date).toBe("2023-08-11");
    });
  });
});
