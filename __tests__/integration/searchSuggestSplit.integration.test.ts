// DB-backed integration test for the split, case-merged header-search
// suggestions (migration 20261111000000).
//
// What only a real Postgres can answer:
//   1. ex / EX (any casing) merge into ONE card suggestion whose count is the
//      sum, displayed in the most common casing — and that count equals what
//      the /search exact filter (`name_base_lc = lower(name)`) returns.
//   2. Sealed suggestions use the FULL name (no base-name stripping), and
//      their count equals the sealed exact filter (`name_lc`).
//   3. suggest_search_names(): cards before sealed, max p_per_kind per kind
//      with kind_total carrying the full match count, prefix-vs-fuzzy decided
//      independently per kind, sealed-only terms return only sealed rows,
//      alias expansion at the rescue stage only.
//   4. Access posture: anon can call the RPC and read the table, cannot
//      write it.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ apply 20261111000000)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npx jest -c jest.integration.config.js searchSuggestSplit
//
// Fixture rows only (per-run letter-only markers), so it does not depend on
// the real catalog — except the alias case, which reads the seeded
// card_search_alias "etb" row (20261067000000).

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping searchSuggestSplit.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

type Row = {
  kind: "card" | "sealed";
  display_name: string;
  card_count: number;
  match_kind: "prefix" | "fuzzy" | "alias";
  kind_total: number;
};

function toLetters(n: number): string {
  let s = "";
  let v = n;
  do {
    s = String.fromCharCode(97 + (v % 26)) + s;
    v = Math.floor(v / 26);
  } while (v > 0);
  return s;
}

describeIfEnabled("split header-search suggestions (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const STAMP = Date.now();
  const L = toLetters(STAMP);
  // Card + shared marker, e.g. "Zqbcdefghi".
  const M = `Zq${L}`;
  const m = M.toLowerCase();
  // Sealed-only marker: the REVERSED letters, so it shares (almost) no
  // trigrams with M and no card can fuzzy-match it.
  const W = `Wv${L.split("").reverse().join("")}`;
  const w = W.toLowerCase();

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const insertedProductIds: number[] = [];

  // [name, card_number] — card_number '' / null are SEALED.
  const FIXTURE: Array<[string, string | null]> = [
    // ex / EX merge: 2 lowercase + 1 uppercase -> one "…mon ex" (3).
    [`${M}mon ex - 001/100`, "001/100"],
    [`${M}mon ex (Cosmos Holo)`, "002/100"],
    [`${M}mon EX - 12/99`, "003/100"],
    // Six more distinct card base names with the marker as a word prefix ->
    // 7 card suggestions in total for the bare marker.
    [`${M}alpha`, "004/100"],
    [`${M}beta`, "005/100"],
    [`${M}gamma`, "006/100"],
    [`${M}delta`, "007/100"],
    [`${M}eps`, "008/100"],
    [`${M}zeta`, "009/100"],
    // Six sealed names under the marker (blank / null card_number).
    [`${M}mon ex Premium Collection`, ""],
    [`${M} Booster Box`, ""],
    [`${M} Booster Bundle`, null],
    [`${M} Mini Tin [Pikachu]`, ""],
    // Sealed keeps the full name: card_name_base() would strip " - …" and (...).
    [`${M} Tin - Wave 2 (Exclusive)`, ""],
    [`${M}crate`, ""],
    // Duplicate casing of one sealed name -> merged, count 2.
    [`${W} Elite Trainer Box`, ""],
    [`${W} ELITE TRAINER   BOX`, ""],
    // Excluded from sealed membership (a case) — must never be suggested.
    [`${W} Booster Box Case`, ""],
  ];

  const suggest = async (client: SupabaseClient, term: string, perKind?: number) => {
    const { data, error } = await client.rpc(
      "suggest_search_names",
      perKind === undefined ? { p_term: term } : { p_term: term, p_per_kind: perKind },
    );
    expect(error).toBeNull();
    return (data ?? []) as Row[];
  };
  const ofKind = (rows: Row[], kind: Row["kind"]) => rows.filter((r) => r.kind === kind);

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

    const base = 960_000_000 + (STAMP % 1_000_000);
    const rows = FIXTURE.map(([name, card_number], i) => ({
      tcgplayer_product_id: base + i,
      name,
      card_number,
      card_set: `ZZSPLIT${STAMP}`,
      series: `ZZSPLIT${STAMP}`,
    }));
    const { data, error } = await admin.from("pokemon_card_images").insert(rows).select("tcgplayer_product_id");
    if (error) throw error;
    for (const r of data ?? []) insertedProductIds.push(r.tcgplayer_product_id as number);

    const { error: refreshErr } = await admin.rpc("refresh_card_name_suggestions");
    if (refreshErr) throw refreshErr;
  }, 60_000);

  afterAll(async () => {
    if (admin && insertedProductIds.length > 0) {
      await admin.from("pokemon_card_images").delete().in("tcgplayer_product_id", insertedProductIds);
      await admin.rpc("refresh_card_name_suggestions");
    }
  }, 60_000);

  describe("vocabulary + exact filters", () => {
    it("merges ex/EX into one card suggestion with the summed count and majority casing", async () => {
      const { data, error } = await anon
        .from("pokemon_search_name_suggestions")
        .select("kind, name_lc, display_name, card_count")
        .eq("kind", "card")
        .eq("name_lc", `${m}mon ex`);
      expect(error).toBeNull();
      expect(data).toEqual([
        { kind: "card", name_lc: `${m}mon ex`, display_name: `${M}mon ex`, card_count: 3 },
      ]);
    });

    it("the merged count equals the case-insensitive exact card filter (both printings)", async () => {
      const { data, error } = await anon
        .from("pokemon_card_images_with_market_activity")
        .select("name")
        .eq("name_base_lc", `${M}mon EX`.toLowerCase())
        .not("card_number", "is", null)
        .neq("card_number", "");
      expect(error).toBeNull();
      expect((data ?? []).map((r) => r.name).sort()).toEqual(
        [`${M}mon EX - 12/99`, `${M}mon ex (Cosmos Holo)`, `${M}mon ex - 001/100`].sort(),
      );
    });

    it("keeps the full sealed name, merges sealed casing/whitespace, and matches the sealed exact filter", async () => {
      const { data } = await anon
        .from("pokemon_search_name_suggestions")
        .select("name_lc, display_name, card_count")
        .eq("kind", "sealed")
        .in("name_lc", [`${m} tin - wave 2 (exclusive)`, `${w} elite trainer box`, `${w} booster box case`]);
      const byLc = Object.fromEntries((data ?? []).map((r) => [r.name_lc, r]));
      expect(byLc[`${m} tin - wave 2 (exclusive)`]?.display_name).toBe(`${M} Tin - Wave 2 (Exclusive)`);
      expect(byLc[`${w} elite trainer box`]?.card_count).toBe(2);
      // Bulk case SKU is outside pokemon_sealed_products_browse.
      expect(byLc[`${w} booster box case`]).toBeUndefined();

      const { count } = await anon
        .from("pokemon_sealed_products_browse")
        .select("id", { count: "exact", head: true })
        .eq("name_lc", `${w} elite trainer box`);
      expect(count).toBe(2);
    });

    it("never files a sealed row under cards or a single under sealed", async () => {
      const { data } = await anon
        .from("pokemon_search_name_suggestions")
        .select("kind, name_lc")
        .in("name_lc", [`${m} booster box`, `${m}alpha`]);
      expect((data ?? []).map((r) => `${r.kind}:${r.name_lc}`).sort()).toEqual(
        [`card:${m}alpha`, `sealed:${m} booster box`].sort(),
      );
    });
  });

  describe("suggest_search_names()", () => {
    it("caps each kind at 5 by default, cards first, kind_total carrying the full count", async () => {
      const rows = await suggest(anon, m);
      const cards = ofKind(rows, "card");
      const sealed = ofKind(rows, "sealed");
      expect(cards).toHaveLength(5);
      expect(sealed).toHaveLength(5);
      expect(cards.every((r) => r.kind_total === 7 && r.match_kind === "prefix")).toBe(true);
      expect(sealed.every((r) => r.kind_total === 6 && r.match_kind === "prefix")).toBe(true);
      // Cards strictly before sealed.
      const firstSealed = rows.findIndex((r) => r.kind === "sealed");
      expect(rows.slice(firstSealed).every((r) => r.kind === "sealed")).toBe(true);
      // Highest-count card first: the merged ex group.
      expect(cards[0]).toMatchObject({ display_name: `${M}mon ex`, card_count: 3 });
    });

    it("hides nothing when a kind has <= p_per_kind matches, and clamps p_per_kind to 1..20", async () => {
      const ex = await suggest(anon, `${m}mon ex`);
      expect(ofKind(ex, "card")).toEqual([
        { kind: "card", display_name: `${M}mon ex`, card_count: 3, match_kind: "prefix", kind_total: 1 },
      ]);
      expect(ofKind(await suggest(anon, m, 0), "card")).toHaveLength(1);
      expect(ofKind(await suggest(anon, m, 500), "card")).toHaveLength(7);
      expect(ofKind(await suggest(anon, m, 2), "sealed")).toHaveLength(2);
    });

    it("decides fuzzy independently per kind", async () => {
      // Sealed has the literal word; no card prefix-matches it, so cards
      // fall back to fuzzy (the shared marker makes the fixture cards
      // similar) on their own while sealed stays prefix.
      const rows = await suggest(anon, `${m}crate`);
      const sealed = ofKind(rows, "sealed");
      expect(sealed.map((r) => r.display_name)).toEqual([`${M}crate`]);
      expect(sealed[0].match_kind).toBe("prefix");
      const cards = ofKind(rows, "card");
      expect(cards.length).toBeGreaterThan(0);
      expect(cards.every((r) => r.match_kind === "fuzzy")).toBe(true);
    });

    it("returns only sealed rows for a sealed-only term", async () => {
      const rows = await suggest(anon, w);
      expect(ofKind(rows, "card")).toEqual([]);
      expect(rows).toEqual([
        { kind: "sealed", display_name: expect.stringMatching(new RegExp(`^${W} elite trainer box$`, "i")), card_count: 2, match_kind: "prefix", kind_total: 1 },
      ]);
    });

    it("expands a sealed alias only when the typed words found nothing", async () => {
      const rows = ofKind(await suggest(anon, `${w} etb`), "sealed");
      expect(rows).toHaveLength(1);
      expect(rows[0].match_kind).toBe("alias");
      expect(rows[0].display_name.toLowerCase()).toBe(`${w} elite trainer box`);
    });

    it("returns nothing under 3 alphanumeric characters", async () => {
      expect(await suggest(anon, "ab")).toEqual([]);
      expect(await suggest(anon, "!!!")).toEqual([]);
    });

    it("tolerates an oversized term", async () => {
      const { error } = await anon.rpc("suggest_search_names", { p_term: "pikachu ".repeat(200) });
      expect(error).toBeNull();
    });
  });

  describe("no-op UPDATE suppressor (migration §1b, load-bearing)", () => {
    // A stored generated column reads NULL on NEW inside a BEFORE trigger, so
    // every generated column must be excluded from
    // pokemon_card_images_suppress_noop_update()'s comparison — otherwise
    // every nightly upsert reads as a material change (heap rewrite of the
    // whole catalog, updated_at bump, AFTER triggers). A future generated
    // column added without the exclusion fails here.
    const pid = () => insertedProductIds[0];
    const read = async () => {
      const { data, error } = await admin
        .from("pokemon_card_images")
        .select("name, updated_at, name_base_lc, name_lc")
        .eq("tcgplayer_product_id", pid())
        .single();
      expect(error).toBeNull();
      return data as { name: string; updated_at: string; name_base_lc: string; name_lc: string };
    };

    it("an identical upsert is suppressed (updated_at unchanged, no row returned)", async () => {
      const before = await read();
      const { data, error } = await admin
        .from("pokemon_card_images")
        .update({ name: before.name })
        .eq("tcgplayer_product_id", pid())
        .select("updated_at");
      expect(error).toBeNull();
      // The BEFORE trigger returned NULL: the row was skipped entirely.
      expect(data).toEqual([]);
      expect((await read()).updated_at).toBe(before.updated_at);
    });

    it("a real name change is written, bumps updated_at and recomputes both generated columns", async () => {
      const before = await read();
      const renamed = `${M}mon EX   - 001/100`;
      const { error } = await admin.from("pokemon_card_images").update({ name: renamed }).eq("tcgplayer_product_id", pid());
      expect(error).toBeNull();
      const after = await read();
      expect(after.updated_at).not.toBe(before.updated_at);
      expect(after.name_base_lc).toBe(`${m}mon ex`);
      expect(after.name_lc).toBe(`${m}mon ex - 001/100`);
      // Restore (another real change) so the vocabulary cases are unaffected.
      await admin.from("pokemon_card_images").update({ name: before.name }).eq("tcgplayer_product_id", pid());
    });
  });

  describe("access posture", () => {
    it("refuses anon writes to the suggestion table", async () => {
      const ins = await anon
        .from("pokemon_search_name_suggestions")
        .insert({ kind: "card", name_lc: `zz${STAMP}`, display_name: `zz${STAMP}`, card_count: 1 });
      expect(ins.error).not.toBeNull();
    });

    it("keeps the refresh function off the client", async () => {
      expect((await anon.rpc("refresh_card_name_suggestions")).error).not.toBeNull();
    });

    it("keeps the legacy suggest_card_names() working (case-sensitive) until cleanup", async () => {
      const { data, error } = await anon.rpc("suggest_card_names", { p_term: `${m}mon e` });
      expect(error).toBeNull();
      expect((data as Array<{ display_name: string }>).map((r) => r.display_name).sort()).toEqual(
        [`${M}mon EX`, `${M}mon ex`].sort(),
      );
    });
  });
});
