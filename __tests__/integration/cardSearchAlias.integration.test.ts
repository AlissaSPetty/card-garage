// DB-backed integration test for the search alias table and the ladder's
// rescue stage (migration 20261067000000, fuzzy search phase 4).
//
// `surging sparks etb` is the query the first three phases cannot reach: the
// relaxation ladder tries the phrase, then each token as a whole word, then as
// a prefix, and all three are empty because no product is NAMED "etb"; typo
// correction then correctly refuses it, because `etb` IS a real catalog token
// (2 product names contain it literally). It is an ABBREVIATION, and the only
// thing that knows it means "elite trainer box" is a person.
//
// What only a real Postgres can answer:
//   1. the RLS posture, which is deliberately the OPPOSITE of the token
//      dictionary's — this is public product vocabulary the BROWSER reads
//      directly, so anon SELECT must SUCCEED (while anon writes must not),
//   2. that every seeded expansion actually REACHES catalog rows — as a name
//      search, or (phase 5) by routing to the rarity column, which is how the
//      rarity abbreviations `sir`/`sar`/`acespec` earn their keep. An alias
//      that reaches nothing is worse than no alias: it rewrites the user's
//      query and still shows them an empty grid,
//   3. the end-to-end rescue, driven by the real pure helpers rather than by
//      hand-written SQL.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  NAME_SEARCH_TIERS,
  applyNameTokenRewrites,
  buildAliasIndex,
  expandAliases,
  buildRarityIndex,
  nameSearchFilterForTier,
  nameSearchTokenSpans,
  routeRarityTokens,
  unitsFromSpans,
  type NameSearchTier,
  type SearchAlias,
} from "../../listing-admin/src/cardNameSearch";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping cardSearchAlias.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("card search aliases (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let aliasRows: SearchAlias[] = [];

  // Same cutoff as searchTierLadder.integration.test.ts, and for the same
  // reason: Jest runs these suites in PARALLEL and several insert transient
  // catalog rows, so a count taken without it is not reproducible.
  const catalogCutoffIso = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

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
    const { data } = await anon.from("card_search_alias").select("alias, expansion");
    aliasRows = (data ?? []) as SearchAlias[];
  }, 60_000);

  /** Catalog rows matching `term` at one rung — the real filter, applied the real way. */
  const countAtTier = async (term: string, tier: NameSearchTier): Promise<number> => {
    const filter = nameSearchFilterForTier(term, tier);
    let q = anon
      .from("pokemon_card_images")
      .select("id", { count: "exact", head: true })
      .lt("created_at", catalogCutoffIso());
    if (filter?.kind === "phrase") q = q.ilike("name", filter.pattern);
    else if (filter?.kind === "patterns") {
      for (const pattern of filter.patterns) q = q.filter("name", "imatch", pattern);
    }
    const { count, error } = await q;
    expect(error).toBeNull();
    return count ?? 0;
  };

  const walkLadder = async (term: string) => {
    for (const tier of NAME_SEARCH_TIERS) {
      const rows = await countAtTier(term, tier);
      if (rows > 0) return { tier, rows };
    }
    return { tier: null as NameSearchTier | null, rows: 0 };
  };

  describe("the access posture", () => {
    it("is PUBLIC — anon can read the vocabulary", async () => {
      // Deliberately the opposite of pokemon_card_name_tokens (deny-all,
      // definer-RPC only): the browser reads this table directly to rewrite a
      // failed search, and every row is words that are already public in
      // product names.
      const { data, error } = await anon.from("card_search_alias").select("alias, expansion");
      expect(error).toBeNull();
      expect((data ?? []).length).toBeGreaterThan(0);
    });

    it("refuses an anon write", async () => {
      const { error } = await anon
        .from("card_search_alias")
        .insert({ alias: "zzhack", expansion: "zz hack" });
      expect(error).not.toBeNull();
    });

    it("refuses an anon delete", async () => {
      const before = await admin
        .from("card_search_alias")
        .select("*", { count: "exact", head: true });
      await anon.from("card_search_alias").delete().eq("alias", "etb");
      const after = await admin
        .from("card_search_alias")
        .select("*", { count: "exact", head: true });
      expect(after.count).toBe(before.count);
    });
  });

  describe("the seeded vocabulary", () => {
    it("carries the abbreviations sealed collectors actually type", async () => {
      const byAlias = new Map(aliasRows.map((r) => [r.alias, r.expansion]));
      expect(byAlias.get("etb")).toBe("elite trainer box");
      expect(byAlias.get("bb")).toBe("booster box");
      expect(byAlias.get("pc")).toBe("pokemon center");
      expect(byAlias.get("bnb")).toBe("build battle");
      expect(byAlias.get("build and battle")).toBe("build battle");
      expect(byAlias.get("upc")).toBe("ultra premium collection");
      expect(byAlias.get("ptcg")).toBe("pokemon");
      // Deliberately absent: "tcg" -> "pokemon" is too generic.
      expect(byAlias.has("tcg")).toBe(false);
    });

    it("every expansion REACHES real catalog rows, by name or by rarity", async () => {
      // The one way this table can actively hurt: an alias that rewrites the
      // query and still lands on an empty grid. Checked for EVERY row, so a
      // future INSERT is covered too.
      //
      // TWO ways to reach rows, and a rarity abbreviation only ever has the
      // second (phase 5): `sir` -> `special illustration rare` matches ZERO
      // NAMES by design — those words live in the `rarity` COLUMN, and the
      // rescue routes them there. Requiring a name hit would have failed
      // exactly the aliases that work.
      const { data: rarityRows } = await anon.rpc("list_pokemon_card_rarities");
      const rarityIndex = buildRarityIndex(
        ((rarityRows ?? []) as { rarity: string }[]).map((r) => r.rarity),
      );
      for (const row of aliasRows) {
        const routed = routeRarityTokens(
          unitsFromSpans(nameSearchTokenSpans(row.expansion)),
          rarityIndex,
        );
        let rows: number;
        if (routed.rarityValues.length > 0) {
          const { count, error } = await anon
            .from("pokemon_card_images")
            .select("id", { count: "exact", head: true })
            .lt("created_at", catalogCutoffIso())
            .in("rarity", routed.rarityValues);
          expect(error).toBeNull();
          rows = count ?? 0;
        } else {
          const walked = await walkLadder(row.expansion);
          expect(walked.tier).not.toBeNull();
          rows = walked.rows;
        }
        expect({ alias: row.alias, rows: rows > 0 }).toEqual({ alias: row.alias, rows: true });
      }
    }, 120_000);

    it("stores only tokenizer-shaped values, so no rewrite can carry a metacharacter", async () => {
      // The CHECK constraints in SQL; asserted here against what is actually
      // stored, because this is what keeps the phase-1 no-escaping invariant
      // true by construction.
      for (const row of aliasRows) {
        expect(row.alias).toMatch(/^[a-z0-9]+( [a-z0-9]+)*$/);
        expect(row.expansion).toMatch(/^[a-z0-9]+( [a-z0-9]+)*$/);
        expect(row.alias).not.toBe(row.expansion);
      }
    });

    it("refuses a badly shaped row", async () => {
      for (const bad of [
        { alias: "Bad Caps", expansion: "booster box" },
        { alias: "bad%", expansion: "booster box" },
        { alias: "double  space", expansion: "booster box" },
        { alias: "ok", expansion: "UPPER" },
        { alias: "same", expansion: "same" },
      ]) {
        const { error } = await admin.from("card_search_alias").insert(bad);
        expect(error).not.toBeNull();
      }
    });
  });

  describe("the end-to-end rescue", () => {
    /** The real rescue: alias expansion, then correction of what survives. */
    const rescue = async (term: string) => {
      const index = buildAliasIndex(aliasRows);
      const spans = nameSearchTokenSpans(term);
      const expansion = expandAliases(spans, index);
      const askable = expansion.survivors
        .map((s) => s.token)
        .filter((t) => t.length >= 4 && !/[0-9]/.test(t));
      const { data, error } = await anon.rpc("suggest_search_tokens", { p_tokens: askable });
      expect(error).toBeNull();
      const corrections = new Map(
        ((data ?? []) as { original: string; suggestion: string }[]).map((r) => [
          r.original,
          r.suggestion,
        ]),
      );
      const rewrites = [
        ...expansion.rewrites,
        ...expansion.survivors
          .filter((s) => corrections.has(s.token))
          .map((s) => ({ start: s.start, end: s.end, text: corrections.get(s.token)! })),
      ];
      return applyNameTokenRewrites(term, rewrites);
    };

    it("rescues `surging sparks etb`, which every earlier phase leaves at zero", async () => {
      // 1. the ladder is exhausted…
      const before = await walkLadder("surging sparks etb");
      expect(before.tier).toBeNull();
      expect(before.rows).toBe(0);

      // 2. …the dictionary has nothing to offer (every word is real)…
      const { data: suggestions, error } = await anon.rpc("suggest_search_tokens", {
        p_tokens: ["surging", "sparks", "etb"],
      });
      expect(error).toBeNull();
      expect(suggestions).toEqual([]);

      // 3. …and the alias table is what gets there.
      const rewritten = await rescue("surging sparks etb");
      expect(rewritten).toBe("surging sparks elite trainer box");

      const after = await walkLadder(rewritten);
      expect(after.tier).toBe(0);
      expect(after.rows).toBeGreaterThan(0);
    }, 60_000);

    it("expands and corrects in one pass", async () => {
      // A misspelled set name AND an abbreviation in the same query.
      const rewritten = await rescue("surgng sparks etb");
      expect(rewritten).toBe("surging sparks elite trainer box");
      expect((await walkLadder(rewritten)).rows).toBeGreaterThan(0);
    }, 60_000);

    it("leaves a query alone when neither mechanism has anything to say", async () => {
      expect(await rescue("charizard ex")).toBe("charizard ex");
    }, 60_000);
  });
});
