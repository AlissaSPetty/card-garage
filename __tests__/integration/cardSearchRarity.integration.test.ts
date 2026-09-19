// DB-backed integration test for rarity routing (fuzzy search phase 5).
//
// Like searchTierLadder.integration.test.ts, the claim being made here is a
// claim ABOUT THE REAL CATALOG, not about a fixture:
//
//   "`charizard illustration rare` finds nothing at any rung because rarity is
//    a COLUMN, and routing those words to that column finds the 4 cards the
//    user meant — while `rare candy`, whose name really does contain a rarity
//    word, is untouched because the ladder serves it at tier 0."
//
// Both halves are measured against the 32,828-row catalog, driven by the REAL
// matcher (cardNameSearch.ts) rather than by hand-written SQL, so the test
// fails if the semantics drift.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  NAME_SEARCH_TIERS,
  buildAliasIndex,
  buildRarityIndex,
  expandAliases,
  matchRarityValues,
  nameSearchFilterForTier,
  nameSearchTokenSpans,
  routeRarityTokens,
  type NameSearchTier,
} from "../../listing-admin/src/cardNameSearch";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping cardSearchRarity.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("rarity routing (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

  let anon: SupabaseClient;
  let vocabulary: string[] = [];

  /** See searchTierLadder.integration.test.ts — the suites run in parallel and
   *  several insert transient "…Charizard…" catalog rows, so absolute counts
   *  are only stable against rows older than this. */
  const catalogCutoffIso = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

  beforeAll(async () => {
    // Anon on purpose: catalog search is public, so this is the role that runs
    // these queries in production.
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await anon.rpc("list_pokemon_card_rarities");
    expect(error).toBeNull();
    vocabulary = ((data ?? []) as { rarity: string }[]).map((r) => r.rarity);
  });

  // ── The RPC ───────────────────────────────────────────────────────────────

  it("is anon-callable — catalog search is public, so its vocabulary must be", () => {
    // The whole point of SECURITY INVOKER here: anon can already select this
    // column, so the function needs no elevation and carries no revoke.
    expect(vocabulary.length).toBeGreaterThan(20);
  });

  it("returns SINGLES rarities only — sealed-only values must not be offered", async () => {
    // Measured 2026-09-18: the full table carries 30 distinct values, two of
    // which (`Code Card` 1,263 and `None` 111) exist ONLY on the sealed side.
    // Offering them would put two options in the dropdown that match zero
    // singles, and two values routing could never usefully reach.
    expect(vocabulary).not.toContain("Code Card");
    expect(vocabulary).not.toContain("None");
    expect(vocabulary).toContain("Illustration Rare");
    expect(vocabulary).toContain("Special Illustration Rare");
  });

  it("is ordered most-common-first, with a total order", async () => {
    const { data, error } = await anon.rpc("list_pokemon_card_rarities");
    expect(error).toBeNull();
    const rows = (data ?? []) as { rarity: string; card_count: number }[];
    for (let i = 1; i < rows.length; i += 1) {
      expect(rows[i - 1].card_count).toBeGreaterThanOrEqual(rows[i].card_count);
    }
    expect(rows[0].rarity).toBe("Common");
  });

  // ── The matcher, against the REAL vocabulary ──────────────────────────────

  it("THE OPERATOR'S REQUIREMENT: `illustration rare` also matches Special Illustration Rare", () => {
    const index = buildRarityIndex(vocabulary);
    expect(matchRarityValues(["illustration", "rare"], index)).toEqual([
      "Illustration Rare",
      "Special Illustration Rare",
    ]);
    // …and a narrower phrase narrows.
    expect(matchRarityValues(["special", "illustration", "rare"], index)).toEqual([
      "Special Illustration Rare",
    ]);
  });

  it("the single-token guard is doing real work on the real vocabulary", () => {
    const index = buildRarityIndex(vocabulary);
    // Measured: a bare `rare` is all-words-present in 23 of the 28 values —
    // which is why one token must equal a COMPLETE value instead.
    const looseMatches = vocabulary.filter((v) =>
      v.toLowerCase().split(/[^a-z0-9]+/).includes("rare"),
    );
    expect(looseMatches.length).toBeGreaterThan(20);
    expect(matchRarityValues(["rare"], index)).toEqual(["Rare"]);
  });

  // ── End to end, against real rows ─────────────────────────────────────────

  /** Rows matching the name filter for one rung, optionally rarity-scoped. */
  const countAt = async (
    term: string,
    tier: NameSearchTier,
    rarityValues: string[] = [],
  ): Promise<number> => {
    let q = anon
      .from("pokemon_card_images")
      .select("id", { count: "exact", head: true })
      .lt("created_at", catalogCutoffIso());
    const filter = nameSearchFilterForTier(term, tier);
    if (filter?.kind === "phrase") q = q.ilike("name", filter.pattern);
    else if (filter?.kind === "patterns") {
      for (const pattern of filter.patterns) q = q.filter("name", "imatch", pattern);
    }
    if (rarityValues.length > 0) q = q.in("rarity", rarityValues);
    const { count, error } = await q;
    expect(error).toBeNull();
    return count ?? 0;
  };

  /** Every rung for a term as typed — the ladder's view before any rescue. */
  const walk = async (term: string) => {
    const counts: number[] = [];
    for (const tier of NAME_SEARCH_TIERS) counts.push(await countAt(term, tier));
    return counts;
  };

  /** The rescue's rarity half, run for real over the live vocabulary. */
  const route = (term: string, aliases: { alias: string; expansion: string }[] = []) => {
    const spans = nameSearchTokenSpans(term);
    const expansion = expandAliases(spans, buildAliasIndex(aliases));
    return routeRarityTokens(expansion.units, buildRarityIndex(vocabulary));
  };

  it("THE ACCEPTANCE CASE: `charizard illustration rare` 0 at every rung -> 4 routed", async () => {
    expect(await walk("charizard illustration rare")).toEqual([0, 0, 0]);

    const routed = route("charizard illustration rare");
    expect(routed.rarityValues).toEqual(["Illustration Rare", "Special Illustration Rare"]);
    expect(routed.remainingTokens).toEqual(["charizard"]);

    // The rewritten term re-enters the ladder at tier 0, now with the filter.
    expect(await countAt("charizard", 0, routed.rarityValues)).toBe(4);
  });

  it("⚠️ THE REGRESSION THAT MATTERS: `rare candy` is unchanged at 58, nothing routed", async () => {
    // 58 cards are NAMED "Rare Candy" and their rarity is Uncommon/None, so a
    // rarity filter there returns ZERO. The ladder is the guard: tier 0 has
    // rows, so the rescue — and therefore routing — never runs at all.
    const counts = await walk("rare candy");
    expect(counts[0]).toBe(58);

    // Proof that the guard is the LADDER and not the matcher: were routing
    // ever reached for this term, it WOULD fire (a bare `rare` is a complete
    // rarity value) and it WOULD return nothing. That is exactly why routing
    // must stay at tier 3 and never become a pre-pass.
    const routed = route("rare candy");
    expect(routed.rarityValues).toEqual(["Rare"]);
    expect(await countAt("candy", 0, routed.rarityValues)).toBe(0);
  });

  it("a rarity-only query is a real answer, not a refusal", async () => {
    expect(await walk("illustration rare")).toEqual([0, 0, 0]);
    const routed = route("illustration rare");
    expect(routed.remainingTokens).toEqual([]);
    // Every IR + SIR card, with no name filter at all.
    expect(await countAt("", 0, routed.rarityValues)).toBe(745);
  });

  it("matches the rest of the measured battery against real rows", async () => {
    const cases: [string, number][] = [
      ["charizard secret rare", 11],
      ["charizard special illustration rare", 4],
      ["pikachu illustration rare", 6],
    ];
    for (const [term, expected] of cases) {
      expect(await walk(term)).toEqual([0, 0, 0]);
      const routed = route(term);
      expect(routed.rarityValues.length).toBeGreaterThan(0);
      expect(await countAt(routed.remainingTokens.join(" "), 0, routed.rarityValues)).toBe(expected);
    }
  });

  it("composes with the seeded rarity aliases, which must all be live", async () => {
    const { data, error } = await anon
      .from("card_search_alias")
      .select("alias, expansion")
      .in("alias", ["sir", "sar", "acespec"]);
    expect(error).toBeNull();
    const rows = (data ?? []) as { alias: string; expansion: string }[];
    expect(rows).toHaveLength(3);

    // `charizard sir` finds nothing as a NAME at any rung; the alias expands
    // it and routing then consumes what the alias produced.
    expect(await walk("charizard sir")).toEqual([0, 0, 0]);
    const routed = route("charizard sir", rows);
    expect(routed.rarityValues).toEqual(["Special Illustration Rare"]);
    expect(await countAt("charizard", 0, routed.rarityValues)).toBe(4);

    // Every seeded expansion must reach real rows — an alias that expands to
    // nothing is worse than no alias (it rewrites the query AND shows an
    // empty grid). Same rule the phase-4 suite enforces.
    for (const row of rows) {
      const r = route(row.expansion);
      expect(r.rarityValues.length).toBeGreaterThan(0);
      expect(await countAt("", 0, r.rarityValues)).toBeGreaterThan(0);
    }
  });

  it("⚠️ `alt art` is NOT an alias, and the measurement says it must not become one", async () => {
    // "Alternate Art" / "Alternate Full Art" are real TCGplayer NAME
    // qualifiers, so `alt art` lands at TIER 2 with real rows — rescue is
    // never reached and an `alt art` -> `illustration rare` row would be dead
    // weight that also overrode 82 correct matches if it ever did fire.
    const counts = await walk("alt art");
    expect(counts[2]).toBeGreaterThan(50);
    const { data } = await anon
      .from("card_search_alias")
      .select("alias")
      .eq("alias", "alt art");
    expect(data ?? []).toHaveLength(0);
  });
});
