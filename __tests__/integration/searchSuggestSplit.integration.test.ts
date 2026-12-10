// DB-backed integration test for the split, case-merged header-search
// suggestions (migration 20261113000000).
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
//   1. `supabase start` (+ apply 20261113000000)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npx jest -c jest.integration.config.js searchSuggestSplit
//
// Fixture rows (per-run letter-only markers) for everything except the
// "real catalog" block ('booster bundle', 'charzard') and the alias case,
// which reads the seeded card_search_alias "etb" row (20261067000000) — those
// need a local database holding the real catalog.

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
  match_kind: "phrase" | "prefix" | "fuzzy" | "alias";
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
  // Phrase-tier marker: its own letters, used only as a trailing word.
  const V = `Vx${L}`;
  const v = V.toLowerCase();

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  const insertedProductIds: number[] = [];

  // [name, card_number, set_release_date?] — card_number '' / null are SEALED.
  const FIXTURE: Array<[string, string | null, string?]> = [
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
    // Phrase tier: "booster bundle <V>" is a contiguous phrase in three names;
    // the Art Bundle is NEWER but only word-AND matches, so it must not
    // crowd them out — and must lead once the words are reordered.
    [`Alpha Booster Bundle ${V}`, "", "2025-06-01"],
    [`Beta Booster Bundle ${V}`, "", "2024-06-01"],
    [`Gamma Booster Bundle ${V}`, ""],
    [`Booster Pack Art Bundle ${V}`, "", "2026-01-01"],
    // Phrase normalisation: "<v>foo _" must be the phrase "<v>foo " (the
    // trailing space survives the % _ \ deletion, as in the client's
    // pattern), which only the first of these contains.
    [`${V}foo Bar`, "010/100"],
    [`${V}foobaz`, "011/100"],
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
    const rows = FIXTURE.map(([name, card_number, set_release_date], i) => ({
      tcgplayer_product_id: base + i,
      name,
      card_number,
      set_release_date: set_release_date ?? null,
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
      // The bare marker is a contiguous substring of every fixture name: the
      // phrase tier answers both kinds.
      expect(cards.every((r) => r.kind_total === 7 && r.match_kind === "phrase")).toBe(true);
      expect(sealed.every((r) => r.kind_total === 6 && r.match_kind === "phrase")).toBe(true);
      // Cards strictly before sealed.
      const firstSealed = rows.findIndex((r) => r.kind === "sealed");
      expect(rows.slice(firstSealed).every((r) => r.kind === "sealed")).toBe(true);
      // Highest-count card first: the merged ex group.
      expect(cards[0]).toMatchObject({ display_name: `${M}mon ex`, card_count: 3 });
    });

    it("hides nothing when a kind has <= p_per_kind matches, and clamps p_per_kind to 1..20", async () => {
      const ex = await suggest(anon, `${m}mon ex`);
      expect(ofKind(ex, "card")).toEqual([
        { kind: "card", display_name: `${M}mon ex`, card_count: 3, match_kind: "phrase", kind_total: 1 },
      ]);
      expect(ofKind(await suggest(anon, m, 0), "card")).toHaveLength(1);
      expect(ofKind(await suggest(anon, m, 500), "card")).toHaveLength(7);
      expect(ofKind(await suggest(anon, m, 2), "sealed")).toHaveLength(2);
    });

    it("phrase tier first: only names containing the typed phrase, sealed newest-first, kind_total = phrase count", async () => {
      const rows = await suggest(anon, `booster bundle ${v}`);
      expect(rows).toEqual([
        { kind: "sealed", display_name: `Alpha Booster Bundle ${V}`, card_count: 1, match_kind: "phrase", kind_total: 3 },
        { kind: "sealed", display_name: `Beta Booster Bundle ${V}`, card_count: 1, match_kind: "phrase", kind_total: 3 },
        { kind: "sealed", display_name: `Gamma Booster Bundle ${V}`, card_count: 1, match_kind: "phrase", kind_total: 3 },
      ]);
    });

    it("falls back to word-AND prefix when the words are not a contiguous phrase", async () => {
      const rows = await suggest(anon, `bundle booster ${v}`);
      expect(rows.every((r) => r.kind === "sealed" && r.match_kind === "prefix" && r.kind_total === 4)).toBe(true);
      // Now the newer Art Bundle leads, as /search's tier 1 would include it.
      expect(rows.map((r) => r.display_name)).toEqual([
        `Booster Pack Art Bundle ${V}`,
        `Alpha Booster Bundle ${V}`,
        `Beta Booster Bundle ${V}`,
        `Gamma Booster Bundle ${V}`,
      ]);
    });

    it("no fuzzy Cards section when Sealed matched literally", async () => {
      // Sealed has the literal name; no card matches it literally, and the
      // shared marker would make the fixture cards fuzzy-similar — they are
      // suppressed because Sealed answered.
      const rows = await suggest(anon, `${m}crate`);
      const sealed = ofKind(rows, "sealed");
      expect(sealed.map((r) => r.display_name)).toEqual([`${M}crate`]);
      expect(sealed[0].match_kind).toBe("phrase");
      expect(ofKind(rows, "card")).toEqual([]);
      // The cards WOULD fuzzy-match on their own (control): asked for a
      // near-miss of a card name, both kinds go fuzzy.
      const typo = await suggest(anon, `${m}alphq`);
      expect(ofKind(typo, "card").some((r) => r.match_kind === "fuzzy")).toBe(true);
    });

    it("no fuzzy Sealed section when Cards matched literally", async () => {
      const rows = await suggest(anon, `${m}alpha`);
      expect(ofKind(rows, "card")).toEqual([
        { kind: "card", display_name: `${M}alpha`, card_count: 1, match_kind: "phrase", kind_total: 1 },
      ]);
      expect(ofKind(rows, "sealed")).toEqual([]);
      // Control: a near-miss with no literal match anywhere -> sealed fuzzy too.
      const typo = await suggest(anon, `${m}alphq`);
      expect(ofKind(typo, "sealed").some((r) => r.match_kind === "fuzzy")).toBe(true);
    });

    it("deletes % _ \\ WITHOUT re-trimming, exactly like /search tier 0 ('<v>foo _' is the phrase '<v>foo ')", async () => {
      const rows = await suggest(anon, `${v}foo _`);
      // A re-trimmed "<v>foo" would also match "<v>foobaz" (kind_total 2).
      expect(rows).toEqual([
        { kind: "card", display_name: `${V}foo Bar`, card_count: 1, match_kind: "phrase", kind_total: 1 },
      ]);
      // The pattern the client builds for the same input: '%<v>foo %'.
      const { count } = await anon
        .from("pokemon_card_images_with_market_activity")
        .select("id", { count: "exact", head: true })
        .not("card_number", "is", null)
        .neq("card_number", "")
        .ilike("name", `%${v}foo %`);
      expect(count).toBe(1);
      // Without the stray character the phrase is "<v>foo": both names.
      expect(ofKind(await suggest(anon, `${v}foo`), "card").map((r) => r.display_name).sort()).toEqual(
        [`${V}foo Bar`, `${V}foobaz`].sort(),
      );
    });

    describe("real catalog", () => {
      it("'booster bundle': only real Booster Bundles, newest first, kind_total = phrase count = /search tier-0 rows", async () => {
        const rows = await suggest(anon, "booster bundle");
        expect(ofKind(rows, "card")).toEqual([]);
        const sealed = ofKind(rows, "sealed");
        expect(sealed).toHaveLength(5);
        expect(sealed.every((r) => r.match_kind === "phrase")).toBe(true);
        expect(sealed.some((r) => /art bundle/i.test(r.display_name))).toBe(false);

        // The exact expected top 5, computed independently: every sealed
        // vocabulary name containing the phrase, newest release first.
        const { data: vocab, error } = await anon
          .from("pokemon_search_name_suggestions")
          .select("display_name, card_count, latest_release")
          .eq("kind", "sealed")
          .ilike("name_lc", "%booster bundle%")
          .order("latest_release", { ascending: false, nullsFirst: false })
          .order("card_count", { ascending: false })
          .order("display_name", { ascending: true });
        expect(error).toBeNull();
        expect(sealed.map((r) => r.display_name)).toEqual(vocab!.slice(0, 5).map((r) => r.display_name));
        expect(sealed[0].kind_total).toBe(vocab!.length);

        // Rows behind those names = what the Sealed tab's tier 0 returns.
        const { count } = await anon
          .from("pokemon_sealed_products_browse")
          .select("id", { count: "exact", head: true })
          .ilike("name", "%booster bundle%");
        expect(vocab!.reduce((n, r) => n + (r.card_count as number), 0)).toBe(count);
      });

      it("'charzard' (nothing literal anywhere) still offers 'Did you mean' in both sections", async () => {
        const rows = await suggest(anon, "charzard");
        expect(ofKind(rows, "card")[0]).toMatchObject({ display_name: "Charizard", match_kind: "fuzzy" });
        expect(ofKind(rows, "sealed").length).toBeGreaterThan(0);
        expect(rows.every((r) => r.match_kind === "fuzzy")).toBe(true);
      });
    });

    it("returns only sealed rows for a sealed-only term", async () => {
      const rows = await suggest(anon, w);
      expect(ofKind(rows, "card")).toEqual([]);
      expect(rows).toEqual([
        { kind: "sealed", display_name: expect.stringMatching(new RegExp(`^${W} elite trainer box$`, "i")), card_count: 2, match_kind: "phrase", kind_total: 1 },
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
