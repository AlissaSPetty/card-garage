// DB-backed integration test for 20261074000000 — a cheap-inflated
// PokemonPriceTracker comp (per-finish TCG baseline > 0 and < $50, comp more
// than 2x it) must never fire a sold_above / sold_below alert, while every
// neighbouring case (exactly 2x, expensive card, non-PPT source, no baseline)
// still fires. Also pins the SQL copy of the predicate against the same edges
// the TS copies are tested on (listing-admin/src/soldCompSource.test.ts,
// __tests__/listingPipeline/pptCheapInflatedParity.test.ts).
//
// Opt-in only (never runs under plain `npm test` / CI):
//   RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//     npm run test:integration -- pptCheapInflatedAlerts

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping pptCheapInflatedAlerts.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

type Case = {
  label: string;
  /** Per-finish Normal market price; null = no by-finish JSON at all. */
  normalMarketCents: number | null;
  /** Card-level legacy scalar. */
  legacyCents: number | null;
  finish: "Normal" | "Holo";
  source: string;
  compCents: number;
  alertKind: "sold_above" | "sold_below";
  threshold: number;
  expectFires: boolean;
};

const CASES: Case[] = [
  {
    label: "cheap PPT comp over 2x does NOT fire sold_above",
    normalMarketCents: 1000, legacyCents: 1000, finish: "Normal",
    source: "pokemonpricetracker", compCents: 2500,
    alertKind: "sold_above", threshold: 2000, expectFires: false,
  },
  {
    label: "cheap PPT comp over 2x does NOT fire sold_below either",
    normalMarketCents: 1000, legacyCents: 1000, finish: "Normal",
    source: "pokemonpricetracker", compCents: 2500,
    alertKind: "sold_below", threshold: 3000, expectFires: false,
  },
  {
    label: "cheap PPT comp at exactly 2.0x still fires (strict >)",
    normalMarketCents: 1000, legacyCents: 1000, finish: "Normal",
    source: "pokemonpricetracker", compCents: 2000,
    alertKind: "sold_above", threshold: 1500, expectFires: true,
  },
  {
    label: "PPT comp over 2x on a $50 card still fires (strict < $50)",
    normalMarketCents: 5000, legacyCents: 5000, finish: "Normal",
    source: "pokemonpricetracker", compCents: 12000,
    alertKind: "sold_above", threshold: 10000, expectFires: true,
  },
  {
    label: "observed comp over 2x on a cheap card still fires (PPT only)",
    normalMarketCents: 1000, legacyCents: 1000, finish: "Normal",
    source: "observed", compCents: 2500,
    alertKind: "sold_above", threshold: 2000, expectFires: true,
  },
  {
    label: "PPT comp on a finish TCGplayer does not price still fires (no baseline)",
    // Holo has no by-finish detail and the legacy scalar only backs Normal,
    // so tcgplayer_primary_price_cents(..., 'Holo') is NULL -> no judgment.
    normalMarketCents: 1000, legacyCents: 1000, finish: "Holo",
    source: "pokemonpricetracker", compCents: 2500,
    alertKind: "sold_above", threshold: 2000, expectFires: true,
  },
];

describeIfEnabled("cheap-inflated PPT comps and sold-threshold alerts (integration)", () => {
  const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let admin: SupabaseClient;
  let testUserId: string;
  const cardIds: string[] = [];
  const alertIdByLabel = new Map<string, string>();

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error(
        "Set SUPABASE_SERVICE_ROLE_KEY (local demo value from `supabase status`) to run integration tests.",
      );
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userErr } = await admin.auth.admin.createUser({
      email: `ppt-cheap-test-${Date.now()}@example.com`,
      password: "test-password-not-used",
      email_confirm: true,
    });
    if (userErr) throw userErr;
    testUserId = userData.user!.id;

    // Alert creation is paid-only (20260807000000: free cap 0).
    const { error: tierErr } = await admin
      .from("billing_subscriptions")
      .update({ tier: "seller_pro" })
      .eq("user_id", testUserId);
    if (tierErr) throw tierErr;

    for (const [i, c] of CASES.entries()) {
      const { data: card, error: cardErr } = await admin
        .from("pokemon_card_images")
        .insert({
          name: `PPT Cheap Test Card ${i}`,
          card_number: `PPT-${i}`,
          series: "Integration Test Series",
          card_set: "Integration Test Set",
          tcgplayer_product_id: 910000000 + Math.floor(Math.random() * 1000000),
          tcgplayer_price_cents: c.legacyCents,
          tcgplayer_prices_by_finish:
            c.normalMarketCents == null
              ? null
              : { Normal: { market_cents: c.normalMarketCents, low_cents: null, high_cents: null, direct_cents: null } },
        })
        .select("id")
        .single();
      if (cardErr) throw cardErr;
      cardIds.push(card!.id);

      const { data: alert, error: alertErr } = await admin
        .from("alert_subscriptions")
        .insert({
          user_id: testUserId,
          pokemon_card_image_id: card!.id,
          card_type: c.finish,
          alert_kind: c.alertKind,
          threshold_cents: c.threshold,
        })
        .select("id")
        .single();
      if (alertErr) throw alertErr;
      alertIdByLabel.set(c.label, alert!.id);

      const { data: comp, error: compErr } = await admin
        .from("market_sold_comps")
        .insert({
          pokemon_card_image_id: card!.id,
          card_type: c.finish,
          rss_title: `PPT Cheap Test Card ${i}`,
          average_price_cents: c.compCents,
          sample_size: 40, // well-sampled: the n>=30 carve-out must not matter here
          source: c.source,
        })
        .select("id")
        .single();
      if (compErr) throw compErr;

      // A snapshot newer than the alert's created_at — the evaluator's
      // "fresh data since last trigger" requirement.
      const { error: snapErr } = await admin.from("market_sold_comp_snapshots").insert({
        pokemon_card_image_id: card!.id,
        card_type: c.finish,
        market_sold_comp_id: comp!.id,
        average_price_cents: c.compCents,
        sample_size: 40,
        source: c.source,
      });
      if (snapErr) throw snapErr;
    }
  });

  afterAll(async () => {
    if (!admin) return;
    if (testUserId) await admin.from("alert_subscriptions").delete().eq("user_id", testUserId);
    if (cardIds.length > 0) {
      await admin.from("market_sold_comp_snapshots").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("market_sold_comps").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("pokemon_card_images").delete().in("id", cardIds);
    }
    if (testUserId) {
      const { error } = await admin.auth.admin.deleteUser(testUserId);
      if (error) throw error;
    }
  });

  it.each(CASES.map((c) => [c.label, c] as const))("%s", async (_label, c) => {
    const { data, error } = await admin.rpc("due_sold_threshold_alerts");
    expect(error).toBeNull();
    const alertId = alertIdByLabel.get(c.label);
    const fired = (data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId);
    expect(fired).toBe(c.expectFires);
  });

  it.each([
    ["pokemonpricetracker", 2001, 1000, true],
    ["pokemonpricetracker", 2000, 1000, false], // exactly 2.0x
    ["pokemonpricetracker", 20000, 5000, false], // exactly $50 baseline
    ["pokemonpricetracker", 20000, 4999, true],
    ["pokemonpricetracker_history", 5000, 1000, true],
    ["pricecharting", 5000, 1000, false],
    ["browse_estimate", 5000, 1000, false],
    ["pokemonpricetracker", 5000, null, false], // no baseline
    ["pokemonpricetracker", 5000, 0, false],
    [null, 5000, 1000, false],
  ] as const)("ppt_cheap_inflated(%s, %s, %s) = %s", async (source, comp, baseline, expected) => {
    const { data, error } = await admin.rpc("ppt_cheap_inflated", {
      p_source: source,
      p_comp_cents: comp,
      p_baseline_cents: baseline,
    });
    expect(error).toBeNull();
    expect(data).toBe(expected);
  });
});
