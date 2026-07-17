// DB-backed integration test for the price-alerts subsystem (POST-04
// sold-threshold + POST-05 hot-mover-entry alerts). Exercises real Postgres
// constraints/RPCs against a local Supabase instance — run this whenever
// alert_subscriptions, due_sold_threshold_alerts(), due_hot_mover_alerts(),
// or mark_alerts_triggered() change, to catch regressions across the two
// alert kinds sharing that table/dispatcher.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (and `supabase db reset` to be sure migrations are current)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local service_role key from `supabase status`> \
//      npm run test:integration
//
// SUPABASE_URL defaults to the standard local Supabase URL. SUPABASE_SERVICE_ROLE_KEY
// has no default — copy the local (non-secret, fixed dev) key from `supabase status`.

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping alertSubscriptions.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("price alerts (integration)", () => {
  const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let admin: SupabaseClient;
  let testUserId: string;
  let testCardId: string;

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
      email: `alert-subs-test-${Date.now()}@example.com`,
      password: "test-password-not-used",
      email_confirm: true,
    });
    if (userErr) throw userErr;
    testUserId = userData.user!.id;

    // Alert creation is paid-only since MVP-03 (alert cap trigger, migration
    // 20260807000000: free tier cap 0) — put the test user on a paid tier.
    const { error: tierErr } = await admin
      .from("billing_subscriptions")
      .update({ tier: "seller_pro" })
      .eq("user_id", testUserId);
    if (tierErr) throw tierErr;

    const { data: cardRow, error: cardErr } = await admin
      .from("pokemon_card_images")
      .insert({
        name: "Integration Test Card",
        card_number: "IT-001",
        series: "Integration Test Series",
        card_set: "Integration Test Set",
        tcgplayer_product_id: 900000000 + Math.floor(Math.random() * 1000000),
        tcgplayer_price_cents: 1000,
      })
      .select("id")
      .single();
    if (cardErr) throw cardErr;
    testCardId = cardRow!.id;
  });

  afterAll(async () => {
    if (!admin) return;
    // Explicit teardown rather than relying solely on cascade — keeps a
    // shared local DB clean even if a test fails mid-run.
    await admin.from("alert_subscriptions").delete().eq("user_id", testUserId);
    await admin.from("dashboard_hot_mover_entries").delete().eq("pokemon_card_image_id", testCardId);
    await admin.from("dashboard_hot_movers").delete().eq("pokemon_card_image_id", testCardId);
    await admin.from("market_sold_comp_snapshots").delete().eq("pokemon_card_image_id", testCardId);
    await admin.from("market_sold_comps").delete().eq("pokemon_card_image_id", testCardId);
    if (testCardId) await admin.from("pokemon_card_images").delete().eq("id", testCardId);
    if (testUserId) {
      const { error } = await admin.auth.admin.deleteUser(testUserId);
      if (error) throw error;
    }
  });

  describe("POST-05 hot_mover_enter alerts", () => {
    let alertId: string;

    afterAll(async () => {
      await admin.from("alert_subscriptions").delete().eq("pokemon_card_image_id", testCardId);
    });

    it("rejects a threshold_cents value on a hot_mover_enter alert", async () => {
      const { error } = await admin.from("alert_subscriptions").insert({
        user_id: testUserId,
        pokemon_card_image_id: testCardId,
        card_type: "Normal",
        alert_kind: "hot_mover_enter",
        threshold_cents: 100, // violates alert_subscriptions_threshold_cents_check
      });
      expect(error).not.toBeNull();
    });

    it("creates a hot_mover_enter alert with null threshold and enforces one-per-card uniqueness", async () => {
      const { data, error } = await admin
        .from("alert_subscriptions")
        .insert({
          user_id: testUserId,
          pokemon_card_image_id: testCardId,
          card_type: "Normal",
          alert_kind: "hot_mover_enter",
          threshold_cents: null,
        })
        .select("id")
        .single();
      expect(error).toBeNull();
      alertId = data!.id;

      const { error: dupeError } = await admin.from("alert_subscriptions").insert({
        user_id: testUserId,
        pokemon_card_image_id: testCardId,
        card_type: "Normal",
        alert_kind: "hot_mover_enter",
        threshold_cents: null,
      });
      expect(dupeError).not.toBeNull();
    });

    it("due_hot_mover_alerts() is empty until the card is a current hot mover with a fresh entry", async () => {
      const { data, error } = await admin.rpc("due_hot_mover_alerts");
      expect(error).toBeNull();
      expect((data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId)).toBe(false);
    });

    it("fires once the card is in dashboard_hot_movers with a fresh dashboard_hot_mover_entries row", async () => {
      const { error: upsertErr } = await admin.from("dashboard_hot_movers").upsert(
        {
          pokemon_card_image_id: testCardId,
          rank: 1,
          tcgplayer_card_max_abs_price_delta_cents: 500,
          tcgplayer_card_price_delta_sign: 1,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "rank" },
      );
      expect(upsertErr).toBeNull();
      const { error: entryErr } = await admin
        .from("dashboard_hot_mover_entries")
        .insert({ pokemon_card_image_id: testCardId });
      expect(entryErr).toBeNull();

      const { data, error } = await admin.rpc("due_hot_mover_alerts");
      expect(error).toBeNull();
      const match = (data ?? []).find((row: { alert_id: string }) => row.alert_id === alertId);
      expect(match).toBeDefined();

      const { error: markError } = await admin.rpc("mark_alerts_triggered", { p_alert_ids: [alertId] });
      expect(markError).toBeNull();
    });

    it("does not re-fire without a new entry after last_triggered_at", async () => {
      const { data, error } = await admin.rpc("due_hot_mover_alerts");
      expect(error).toBeNull();
      expect((data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId)).toBe(false);
    });

    it("fires again after a new dashboard_hot_mover_entries row lands", async () => {
      const { error: entryErr } = await admin
        .from("dashboard_hot_mover_entries")
        .insert({ pokemon_card_image_id: testCardId });
      expect(entryErr).toBeNull();

      const { data, error } = await admin.rpc("due_hot_mover_alerts");
      expect(error).toBeNull();
      expect((data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId)).toBe(true);
    });
  });

  describe("POST-04 sold_above/sold_below alerts (regression)", () => {
    let alertId: string;

    afterAll(async () => {
      await admin.from("alert_subscriptions").delete().eq("pokemon_card_image_id", testCardId);
      await admin.from("market_sold_comp_snapshots").delete().eq("pokemon_card_image_id", testCardId);
      await admin.from("market_sold_comps").delete().eq("pokemon_card_image_id", testCardId);
    });

    it("rejects a null threshold_cents on a sold_above alert", async () => {
      const { error } = await admin.from("alert_subscriptions").insert({
        user_id: testUserId,
        pokemon_card_image_id: testCardId,
        card_type: "Normal",
        alert_kind: "sold_above",
        threshold_cents: null, // violates alert_subscriptions_threshold_cents_check
      });
      expect(error).not.toBeNull();
    });

    it("creates a sold_above alert with a positive threshold", async () => {
      const { data, error } = await admin
        .from("alert_subscriptions")
        .insert({
          user_id: testUserId,
          pokemon_card_image_id: testCardId,
          card_type: "Normal",
          alert_kind: "sold_above",
          threshold_cents: 2000,
        })
        .select("id")
        .single();
      expect(error).toBeNull();
      alertId = data!.id;
    });

    it("due_sold_threshold_alerts() is empty with no market_sold_comps row", async () => {
      const { data, error } = await admin.rpc("due_sold_threshold_alerts");
      expect(error).toBeNull();
      expect((data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId)).toBe(false);
    });

    it("fires once a sold comp meets the threshold with a fresh snapshot", async () => {
      const { data: comp, error: compErr } = await admin
        .from("market_sold_comps")
        .insert({
          pokemon_card_image_id: testCardId,
          card_type: "Normal",
          rss_title: "Integration Test Card",
          average_price_cents: 2500,
          sample_size: 5,
          source: "observed",
        })
        .select("id")
        .single();
      expect(compErr).toBeNull();

      const { error: snapErr } = await admin.from("market_sold_comp_snapshots").insert({
        pokemon_card_image_id: testCardId,
        card_type: "Normal",
        market_sold_comp_id: comp!.id,
        average_price_cents: 2500,
        sample_size: 5,
        source: "observed",
      });
      expect(snapErr).toBeNull();

      const { data, error } = await admin.rpc("due_sold_threshold_alerts");
      expect(error).toBeNull();
      const match = (data ?? []).find((row: { alert_id: string }) => row.alert_id === alertId);
      expect(match).toBeDefined();

      const { error: markError } = await admin.rpc("mark_alerts_triggered", { p_alert_ids: [alertId] });
      expect(markError).toBeNull();
    });

    it("does not re-fire without a new snapshot after last_triggered_at", async () => {
      const { data, error } = await admin.rpc("due_sold_threshold_alerts");
      expect(error).toBeNull();
      expect((data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId)).toBe(false);
    });
  });
});
