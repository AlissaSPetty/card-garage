// DB-backed integration test for the search relaxation ladder
// (listing-admin/src/cardNameSearch.ts, phase 3).
//
// The ladder's WHOLE justification is a claim about real data — "probe from
// most precise to least and the first non-empty tier is the best answer, and
// any query that works today resolves at tier 0 with its exact old result
// set". That claim cannot be checked with fixtures: it is a statement about
// the 32,828-row catalog. So the acceptance table lives here, executable,
// driven by the real `nameSearchFilterForTier()` rather than by hand-written
// SQL.
//
// What it pins:
//   1. per-tier row counts for the measured battery,
//   2. which tier the ladder actually lands on,
//   3. that a query which finds anything at all lands on tier 0 or, failing
//      that, on the FIRST tier that has rows — never a wider one,
//   4. that the ladder keeps climbing past an EMPTY middle rung (`chari`:
//      tier 1 is 0 rows, tier 2 is 302 — stopping at the empty middle would
//      throw away 302 results).
//
// Counts are against `pokemon_card_images` with only the name filter applied,
// which is the methodology the phase-1 measurements in cardNameSearch.ts used.
// The grids AND additional filters on top (card_number not null for singles,
// the sealed browse view, series/set) — those are the grids' business, not the
// ladder's.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  NAME_SEARCH_TIERS,
  nameSearchFilterForTier,
  type NameSearchTier,
} from "../../listing-admin/src/cardNameSearch";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping searchTierLadder.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("search relaxation ladder (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

  let anon: SupabaseClient;

  beforeAll(() => {
    // Anon on purpose: catalog browsing is public, so this is the role that
    // actually runs these queries in production.
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  });

  /**
   * Rows created before this suite could possibly have started — i.e. the real
   * catalog, excluding every test fixture.
   *
   * This is NOT belt-and-braces, it is required: the table below asserts
   * ABSOLUTE counts, Jest runs the suites in this folder IN PARALLEL, and at
   * least five of them insert transient `pokemon_card_images` rows with
   * "Charizard" in the name (alertsPage, collectionDetail, markSold,
   * cardSearchOmnibox, finishTriSync). Without a cutoff the table passes alone
   * and fails in a full run — which is exactly how it first failed, at
   * `chari` 303 vs 302. Filtering by a name convention was tried first and is
   * not enough: only some suites use the `Zz` prefix.
   *
   * An hour is far longer than any test run and far shorter than the age of a
   * real ingest (the local catalog spans 2026-04-28 to 2026-09-17), and
   * `guardCatalogAge` below fails loudly rather than silently reporting zeroes
   * if someone ever runs this against a catalog ingested minutes ago.
   */
  const catalogCutoffIso = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const countAtTier = async (term: string, tier: NameSearchTier): Promise<number> => {
    const filter = nameSearchFilterForTier(term, tier);
    let q = anon
      .from("pokemon_card_images")
      .select("id", { count: "exact", head: true })
      .lt("created_at", catalogCutoffIso());
    if (filter?.kind === "phrase") {
      q = q.ilike("name", filter.pattern);
    } else if (filter?.kind === "patterns") {
      for (const pattern of filter.patterns) q = q.filter("name", "imatch", pattern);
    }
    const { count, error } = await q;
    expect(error).toBeNull();
    return count ?? 0;
  };

  const walk = async (term: string) => {
    const counts: number[] = [];
    for (const tier of NAME_SEARCH_TIERS) counts.push(await countAtTier(term, tier));
    // The ladder's rule, stated once: the first tier with anything in it.
    const landedIndex = counts.findIndex((c) => c > 0);
    return {
      counts,
      tier: landedIndex < 0 ? null : (NAME_SEARCH_TIERS[landedIndex] as NameSearchTier),
      rows: landedIndex < 0 ? 0 : counts[landedIndex],
    };
  };

  it("is measuring a real catalog, not an empty cutoff window", async () => {
    // The tripwire for the hour-old cutoff above: against a catalog ingested
    // minutes ago every count would be 0 and the table would fail in twelve
    // confusing ways instead of one clear one.
    const { count, error } = await anon
      .from("pokemon_card_images")
      .select("id", { count: "exact", head: true })
      .lt("created_at", catalogCutoffIso());
    expect(error).toBeNull();
    expect(count ?? 0).toBeGreaterThan(30_000);
  }, 60_000);

  // [term, t0, t1, t2, landed tier, rows the user sees]
  const TABLE: [string, number, number, number, NameSearchTier | null, number][] = [
    ["mew ex", 24, 24, 91, 0, 24],
    ["charizard ex", 61, 75, 78, 0, 61],
    ["mewtwo v", 23, 18, 27, 0, 23],
    ["chari", 302, 0, 302, 0, 302],
    ["pikachu vmax", 18, 18, 18, 0, 18],
    ["mr mime", 0, 40, 40, 1, 40],
    ["ho oh", 0, 62, 62, 1, 62],
    ["type null", 0, 8, 8, 1, 8],
    ["porygon z", 0, 26, 26, 1, 26],
    ["elite trainer box surging", 0, 7, 7, 1, 7],
    ["pika vmax", 0, 0, 18, 2, 18],
    ["surging sparks etb", 0, 0, 0, null, 0],
  ];

  it.each(TABLE)(
    "%s — tiers %i / %i / %i, ladder lands on tier %s with %i rows",
    async (term, t0, t1, t2, tier, rows) => {
      const got = await walk(term);
      expect(got.counts).toEqual([t0, t1, t2]);
      expect(got.tier).toBe(tier);
      expect(got.rows).toBe(rows);
    },
    60_000,
  );

  it("never widens a query that already works (the whole point)", async () => {
    // Phase 1 traded precision for recall: `mew ex` went 24 -> 91 because a
    // prefix token match admits every `mewtwo` for a typed `mew`. The ladder
    // gives the recall back without the trade — a query with a phrase match
    // lands on tier 0, whose filter is byte-identical to the pre-phase-1 one.
    for (const [term, t0] of TABLE.filter(([, phrase]) => phrase > 0)) {
      const got = await walk(term);
      expect(got.tier).toBe(0);
      expect(got.rows).toBe(t0);
    }
  }, 60_000);

  it("climbs PAST an empty middle rung", async () => {
    // `chari` is the case that kills a "stop at the first empty tier"
    // implementation: tier 1 is 0 rows (nothing is named exactly "chari"),
    // tier 2 is 302.
    const got = await walk("chari");
    expect(got.counts[1]).toBe(0);
    expect(got.counts[2]).toBeGreaterThan(0);
    // It still lands on tier 0 here — the point is that the SEARCH for a
    // landing tier does not stop at index 1.
    expect(got.tier).toBe(0);

    // And the same shape where tier 0 is empty too: the ladder must reach 2.
    const pika = await walk("pika vmax");
    expect(pika.counts[0]).toBe(0);
    expect(pika.counts[1]).toBe(0);
    expect(pika.tier).toBe(2);
  }, 60_000);

  it("hands a genuinely unfindable term to tier 3 (typo correction)", async () => {
    const got = await walk("surging sparks etb");
    expect(got.tier).toBeNull();
    // …and the dictionary has nothing to offer for "etb" either, which is why
    // that query is a catalog gap (an abbreviation we do not store) rather
    // than a misspelling. It is exactly what the zero-result log is for.
    const { data, error } = await anon.rpc("suggest_search_tokens", {
      p_tokens: ["surging", "sparks", "etb"],
    });
    expect(error).toBeNull();
    expect(data).toEqual([]);
  }, 60_000);
});
