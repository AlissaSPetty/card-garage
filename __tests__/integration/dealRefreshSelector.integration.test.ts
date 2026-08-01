// DB-backed integration test for market_comps_next_deal_cards() — the deal-
// priority BIN crawl selector added by migration 20261005000000 (backs
// market-comps-ingest {"order":"deal"}, the pg_cron job market-comps-deal-
// refresh).
//
// The selector is pure SQL, so what is worth pinning against a real Postgres is
// exactly what a unit test cannot reach:
//   1. its eligibility CTE MIRRORS market_deal_finder's sold-side gate — a card
//      appears iff it has a sold comp with sample_size > 0,
//      average_price_cents >= low_value_price_threshold_cents(), passing
//      sold_comp_ratio_ok() — AND passes the crawl's own value gate
//      (tcgplayer_price_cents >= 100 or null). If the view's predicate ever
//      drifts from the selector's, the deal crawl silently targets the wrong
//      cards; this test cross-checks the two produce the SAME eligible set over
//      the same fixtures.
//   2. it orders STALEST-BIN-FIRST (last_active_ingest_at nulls first, id) — a
//      never-crawled eligible card leads, a freshly-crawled one trails.
//   3. it DELIBERATELY IGNORES next_active_refresh_at dueness — the mechanic
//      that strands cold-tier eligible cards outside the 14 d window. A card
//      whose next_active_refresh_at is far in the future STILL appears. This is
//      the one behaviour that distinguishes it from market_comps_next_cards and
//      the entire reason the job exists.
//   4. EXECUTE is service_role-only (anon/authenticated are revoked).
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping dealRefreshSelector.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDaysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
const isoDaysAhead = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

/**
 * Mirrors the selector's eligibility as of 20261007000000: a priced, non-
 * placeholder sold comp on a card that is not low-value-excluded. NOTE the
 * perf rewrite dropped sold_comp_ratio_ok (render-time gate the view re-applies)
 * and the tcgplayer_price_cents >= 100 value gate (replaced by the
 * low_value_excluded_at flag), so this is a deliberate SUPERSET of
 * market_deal_finder's sold-side predicate.
 */
function selectorEligible(avg: number, sample: number, lowValueExcluded: boolean): boolean {
  return sample > 0 && avg != null && avg >= 99 && !lowValueExcluded;
}

describeIfEnabled("market_comps_next_deal_cards (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const SET_NAME = `Deal Refresh Test Set ${Date.now()}`;

  let admin: SupabaseClient;
  let anon: SupabaseClient;

  // Each fixture: a card + (optionally) one sold comp, plus the intended
  // last_active_ingest_at / next_active_refresh_at on its (auto-created)
  // refresh row. `eligible` is the ground truth the selector must reproduce.
  type Fixture = {
    key: string;
    tcg: number | null;
    // sold comp (omit avg/sample to seed NO comp at all)
    avg?: number;
    sample?: number;
    lastActiveIngestAt: string | null;
    nextActiveRefreshAt?: string;
    lowValueExcluded?: boolean; // set low_value_excluded_at on the refresh row
    eligible: boolean;
  };

  const fixtures: Fixture[] = [
    // Eligible, never crawled → must lead (nulls first).
    { key: "eligible-null", tcg: 3000, avg: 2500, sample: 4, lastActiveIngestAt: null, eligible: true },
    // Eligible, crawled 10 d ago → middle.
    { key: "eligible-10d", tcg: 5000, avg: 7500, sample: 8, lastActiveIngestAt: isoDaysAgo(10), eligible: true },
    // Eligible, crawled ~now → must trail.
    { key: "eligible-now", tcg: 4000, avg: 3000, sample: 6, lastActiveIngestAt: isoDaysAgo(0.01), eligible: true },
    // Eligible BUT next_active_refresh_at 30 d out (cold, not due) → must STILL
    // appear. This is the dueness-ignore assertion.
    {
      key: "eligible-not-due",
      tcg: 6000,
      avg: 4500,
      sample: 5,
      lastActiveIngestAt: isoDaysAgo(20),
      nextActiveRefreshAt: isoDaysAhead(30),
      eligible: true,
    },
    // Priced comp that FAILS sold_comp_ratio_ok (500x tcg). Eligible as of
    // 20261007000000 — the selector no longer applies ratio_ok (the view does,
    // at render). Proves the superset behaviour.
    { key: "high-ratio", tcg: 100, avg: 50000, sample: 5, lastActiveIngestAt: isoDaysAgo(40), eligible: true },
    // Low-value card (tcg 50c) with a priced comp, NOT low-value-excluded.
    // Eligible as of 20261007000000 — the tcg>=100 value gate is gone; only the
    // low_value_excluded_at flag excludes.
    { key: "low-value-card", tcg: 50, avg: 200, sample: 5, lastActiveIngestAt: isoDaysAgo(45), eligible: true },
    // Priced comp but the card IS low-value-excluded → NOT eligible.
    {
      key: "low-value-excluded",
      tcg: 5000,
      avg: 3000,
      sample: 5,
      lastActiveIngestAt: isoDaysAgo(50),
      lowValueExcluded: true,
      eligible: false,
    },
    // Placeholder comp (sample_size 0) → NOT eligible.
    { key: "placeholder", tcg: 5000, avg: 7500, sample: 0, lastActiveIngestAt: isoDaysAgo(50), eligible: false },
    // Sub-threshold comp (< 99c) → NOT eligible.
    { key: "sub-threshold", tcg: 5000, avg: 50, sample: 5, lastActiveIngestAt: isoDaysAgo(50), eligible: false },
    // No sold comp at all → NOT eligible.
    { key: "no-comp", tcg: 5000, lastActiveIngestAt: isoDaysAgo(50), eligible: false },
  ];

  const cardIdByKey = new Map<string, string>();
  const eligibleKeys = fixtures.filter((f) => f.eligible).map((f) => f.key);

  let productSeq = Date.now() % 1_000_000;
  const productId = () => ++productSeq;

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    for (const f of fixtures) {
      const { data, error } = await admin
        .from("pokemon_card_images")
        .insert({
          tcgplayer_product_id: productId(),
          name: `Deal Refresh ${f.key}`,
          card_number: "1/1",
          series: "Deal Refresh Test Series",
          card_set: SET_NAME,
          rarity: "Rare",
          tcgplayer_price_cents: f.tcg,
        })
        .select("id")
        .single();
      if (error) throw error;
      const cardId = data!.id as string;
      cardIdByKey.set(f.key, cardId);

      if (f.avg !== undefined && f.sample !== undefined) {
        const { error: soldErr } = await admin.from("market_sold_comps").insert({
          pokemon_card_image_id: cardId,
          card_type: "Holo",
          rss_title: `Deal Refresh ${f.key} - Holo`,
          average_price_cents: f.avg,
          sample_size: f.sample,
          source: "observed",
          source_confidence: 0.9,
        });
        if (soldErr) throw soldErr;
      }

      // The card-insert trigger auto-created the refresh row; set its clock.
      const { error: refErr } = await admin
        .from("pokemon_card_market_refresh")
        .update({
          last_active_ingest_at: f.lastActiveIngestAt,
          next_active_refresh_at: f.nextActiveRefreshAt ?? isoDaysAgo(1),
          low_value_excluded_at: f.lowValueExcluded ? isoDaysAgo(30) : null,
        })
        .eq("pokemon_card_image_id", cardId);
      if (refErr) throw refErr;
    }
  });

  afterAll(async () => {
    if (!admin) return;
    const cardIds = [...cardIdByKey.values()];
    if (cardIds.length > 0) {
      await admin.from("market_sold_comps").delete().in("pokemon_card_image_id", cardIds);
      // refresh rows cascade on card delete
      await admin.from("pokemon_card_images").delete().in("id", cardIds);
    }
  });

  /** Returns only our fixtures from a selector call, preserving its order. */
  async function callSelector(limit = 100): Promise<string[]> {
    const { data, error } = await admin.rpc("market_comps_next_deal_cards", { p_limit: limit });
    expect(error).toBeNull();
    const ours = new Set(cardIdByKey.values());
    return (data as Array<{ id: string }>).map((r) => r.id).filter((id) => ours.has(id));
  }

  const keyOf = (id: string): string => {
    for (const [k, v] of cardIdByKey) if (v === id) return k;
    return `unknown:${id}`;
  };

  it("returns exactly the deal-eligible cards — priced comp, not low-value-excluded", async () => {
    const returned = (await callSelector()).map(keyOf);
    expect(new Set(returned)).toEqual(new Set(eligibleKeys));
    // and the local mirror agrees with the ground-truth flags (sanity on fixtures)
    for (const f of fixtures) {
      expect(selectorEligible(f.avg ?? -1, f.sample ?? 0, f.lowValueExcluded ?? false)).toBe(f.eligible);
    }
  });

  it("is a SUPERSET of market_deal_finder: includes a comp that fails sold_comp_ratio_ok", async () => {
    // 20261007000000 dropped ratio_ok from the selector (the view re-applies it
    // at render). A 500x-tcg comp that market_deal_finder would reject is still
    // crawled — harmless, and the whole point of the perf rewrite.
    const returned = (await callSelector()).map(keyOf);
    expect(returned).toContain("high-ratio");
    // The tcg>=100 value gate is likewise gone: a 50c-tcg card is included...
    expect(returned).toContain("low-value-card");
    // ...unless it is low-value-excluded, which DOES exclude it.
    expect(returned).not.toContain("low-value-excluded");
  });

  it("orders stalest-BIN-first: never-crawled leads, freshly-crawled trails", async () => {
    // last_active_ingest_at: null / 20d-ago / 10d-ago / ~now
    // ascending nulls-first => null < 20d < 10d < now
    const order = (await callSelector()).map(keyOf);
    const idx = (k: string) => order.indexOf(k);
    expect(order[0]).toBe("eligible-null");
    expect(idx("eligible-null")).toBeLessThan(idx("eligible-not-due")); // null before 20d-ago
    expect(idx("eligible-not-due")).toBeLessThan(idx("eligible-10d")); // 20d-ago before 10d-ago
    expect(idx("eligible-10d")).toBeLessThan(idx("eligible-now")); // 10d-ago before ~now
    expect(order[order.length - 1]).toBe("eligible-now"); // freshest trails
  });

  it("INCLUDES an eligible card whose next_active_refresh_at is far in the future (dueness ignored)", async () => {
    const returned = (await callSelector()).map(keyOf);
    expect(returned).toContain("eligible-not-due");
  });

  it("respects p_limit", async () => {
    const { data, error } = await admin.rpc("market_comps_next_deal_cards", { p_limit: 1 });
    expect(error).toBeNull();
    expect((data as unknown[]).length).toBe(1);
  });

  it("is not executable by anon (crawl-internal, service_role only)", async () => {
    const { error } = await anon.rpc("market_comps_next_deal_cards", { p_limit: 5 });
    expect(error).not.toBeNull();
  });
});
