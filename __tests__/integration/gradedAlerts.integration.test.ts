// DB-backed integration test for graded price alerts (graded-cards plan
// Phase 3, migration 20260725000000). Exercises the rewritten CHECK
// constraints (NULL-propagation lesson from 20260712000000, asserted both
// ways for the graded branch), the per-kind-family partial unique indexes
// that replaced the original table UNIQUE, and due_graded_sold_alerts()'s
// threshold/debounce/price_changed_at gates.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (and `supabase db reset` to be sure migrations are current)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local service_role key from `supabase status`> \
//      npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping gradedAlerts.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("graded price alerts (integration)", () => {
  const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let admin: SupabaseClient;
  let testUserId: string;
  let testCardId: string;

  const gradedAlert = (overrides: Record<string, unknown> = {}) => ({
    user_id: testUserId,
    pokemon_card_image_id: testCardId,
    card_type: "Normal", // required-but-ignored placeholder, like hot_mover_enter
    alert_kind: "graded_sold_above",
    threshold_cents: 50000,
    grading_company: "PSA",
    grade: "10",
    ...overrides,
  });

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
      email: `graded-alerts-test-${Date.now()}@example.com`,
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
        name: "Graded Alerts Test Card",
        card_number: "GAT-001",
        series: "Integration Test Series",
        card_set: "Integration Test Set",
        tcgplayer_product_id: 920000000 + Math.floor(Math.random() * 1000000),
        tcgplayer_price_cents: 2000,
      })
      .select("id")
      .single();
    if (cardErr) throw cardErr;
    testCardId = cardRow!.id;
  });

  afterAll(async () => {
    if (!admin) return;
    await admin.from("alert_subscriptions").delete().eq("user_id", testUserId);
    await admin.from("graded_card_sold_summaries").delete().eq("pokemon_card_image_id", testCardId);
    if (testCardId) await admin.from("pokemon_card_images").delete().eq("id", testCardId);
    if (testUserId) {
      const { error } = await admin.auth.admin.deleteUser(testUserId);
      if (error) throw error;
    }
  });

  describe("CHECK constraints (NULL-propagation asserted both ways)", () => {
    afterEach(async () => {
      await admin.from("alert_subscriptions").delete().eq("user_id", testUserId);
    });

    it("rejects a graded kind with NULL threshold_cents", async () => {
      const { error } = await admin
        .from("alert_subscriptions")
        .insert(gradedAlert({ threshold_cents: null }));
      expect(error).not.toBeNull();
      expect(error!.message).toMatch(/threshold_cents_check/);
    });

    it("rejects a graded kind with NULL grade columns", async () => {
      const { error } = await admin
        .from("alert_subscriptions")
        .insert(gradedAlert({ grading_company: null, grade: null }));
      expect(error).not.toBeNull();
      expect(error!.message).toMatch(/threshold_cents_check/);
    });

    it("rejects grade columns on a plain sold_above alert", async () => {
      const { error } = await admin.from("alert_subscriptions").insert(
        gradedAlert({ alert_kind: "sold_above" }), // carries grading_company/grade
      );
      expect(error).not.toBeNull();
    });

    it("still rejects sold_above with NULL threshold (20260712000000 regression)", async () => {
      const { error } = await admin.from("alert_subscriptions").insert({
        user_id: testUserId,
        pokemon_card_image_id: testCardId,
        card_type: "Normal",
        alert_kind: "sold_above",
        threshold_cents: null,
      });
      expect(error).not.toBeNull();
    });
  });

  describe("uniqueness (partial indexes replacing the table UNIQUE)", () => {
    afterAll(async () => {
      await admin.from("alert_subscriptions").delete().eq("user_id", testUserId);
    });

    it("allows PSA 10 and PSA 9 alerts at the same threshold", async () => {
      const { error: e1 } = await admin.from("alert_subscriptions").insert(gradedAlert());
      expect(e1).toBeNull();
      const { error: e2 } = await admin
        .from("alert_subscriptions")
        .insert(gradedAlert({ grade: "9" }));
      expect(e2).toBeNull();
    });

    it("rejects an exact duplicate graded alert", async () => {
      const { error } = await admin.from("alert_subscriptions").insert(gradedAlert());
      expect(error).not.toBeNull();
      expect(error!.message).toMatch(/uq_alert_subscriptions_graded|duplicate key/i);
    });

    it("still dedups plain sold_above alerts (regression for the dropped table UNIQUE)", async () => {
      const soldAlert = {
        user_id: testUserId,
        pokemon_card_image_id: testCardId,
        card_type: "Normal",
        alert_kind: "sold_above",
        threshold_cents: 12300,
      };
      const { error: e1 } = await admin.from("alert_subscriptions").insert(soldAlert);
      expect(e1).toBeNull();
      const { error: e2 } = await admin.from("alert_subscriptions").insert(soldAlert);
      expect(e2).not.toBeNull();
      expect(e2!.message).toMatch(/uq_alert_subscriptions_sold|duplicate key/i);
    });
  });

  describe("due_graded_sold_alerts()", () => {
    let alertId: string;
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

    // Deterministic timeline (all backdated via service role — INSERTs take
    // explicit price_changed_at since the trigger only fires on UPDATE):
    //   T-48h  summary's last real price change (price_changed_at)
    //   T-72h  alert created
    //   T-36h  alert last fired (after the price change, debounce elapsed)
    beforeAll(async () => {
      const { error: sumErr } = await admin.from("graded_card_sold_summaries").insert({
        pokemon_card_image_id: testCardId,
        grading_company: "PSA",
        grade: "10",
        sale_count: 32,
        average_price_cents: 47093,
        median_price_cents: 46840,
        smart_price_cents: 64000,
        smart_price_confidence: "high",
        price_changed_at: hoursAgo(48),
      });
      if (sumErr) throw sumErr;

      const { data, error } = await admin
        .from("alert_subscriptions")
        .insert(gradedAlert({ threshold_cents: 60000 }))
        .select("id")
        .single();
      if (error) throw error;
      alertId = data!.id;
      const { error: backdateErr } = await admin
        .from("alert_subscriptions")
        .update({ created_at: hoursAgo(72), last_triggered_at: hoursAgo(36) })
        .eq("id", alertId);
      if (backdateErr) throw backdateErr;
    });

    afterAll(async () => {
      await admin.from("alert_subscriptions").delete().eq("user_id", testUserId);
      await admin.from("graded_card_sold_summaries").delete().eq("pokemon_card_image_id", testCardId);
    });

    const dueForThisCard = async () => {
      const { data, error } = await admin.rpc("due_graded_sold_alerts");
      expect(error).toBeNull();
      return (data as Array<{ alert_id: string; current_price_cents: number }>).filter(
        (r) => r.alert_id === alertId,
      );
    };

    it("does not fire on an updated_at-only bump (no price change since last trigger)", async () => {
      // Same display price re-checked: updated_at bumps, price_changed_at
      // stays at T-48h — which predates last_triggered_at (T-36h) → not due,
      // even though the 24h debounce has elapsed.
      const { error: sameErr } = await admin
        .from("graded_card_sold_summaries")
        .update({ sale_count: 33 })
        .eq("pokemon_card_image_id", testCardId)
        .eq("grading_company", "PSA")
        .eq("grade", "10");
      expect(sameErr).toBeNull();
      expect(await dueForThisCard()).toHaveLength(0);
    });

    it("fires after a real price change, preferring the smart price", async () => {
      const { error: upErr } = await admin
        .from("graded_card_sold_summaries")
        .update({ smart_price_cents: 66000 }) // trigger bumps price_changed_at to now
        .eq("pokemon_card_image_id", testCardId)
        .eq("grading_company", "PSA")
        .eq("grade", "10");
      expect(upErr).toBeNull();
      const due = await dueForThisCard();
      expect(due).toHaveLength(1);
      expect(due[0].current_price_cents).toBe(66000); // smart preferred over median/avg
    });

    it("does not re-fire inside the 24h debounce even across further price changes", async () => {
      const { error: markErr } = await admin.rpc("mark_alerts_triggered", {
        p_alert_ids: [alertId],
      });
      expect(markErr).toBeNull();

      const { error: upErr } = await admin
        .from("graded_card_sold_summaries")
        .update({ smart_price_cents: 67000 })
        .eq("pokemon_card_image_id", testCardId)
        .eq("grading_company", "PSA")
        .eq("grade", "10");
      expect(upErr).toBeNull();
      expect(await dueForThisCard()).toHaveLength(0);
    });

    it("a newly created alert does not fire on a pre-existing price", async () => {
      // PSA 9 summary whose last price change predates the alert's creation.
      const { error: sumErr } = await admin.from("graded_card_sold_summaries").insert({
        pokemon_card_image_id: testCardId,
        grading_company: "PSA",
        grade: "9",
        sale_count: 12,
        average_price_cents: 25050,
        median_price_cents: 24500,
        smart_price_cents: 25500,
        price_changed_at: hoursAgo(1),
      });
      expect(sumErr).toBeNull();
      const { data, error } = await admin
        .from("alert_subscriptions")
        .insert(gradedAlert({ grade: "9", threshold_cents: 20000 }))
        .select("id")
        .single();
      expect(error).toBeNull();

      const { data: due } = await admin.rpc("due_graded_sold_alerts");
      const mine = (due as Array<{ alert_id: string }>).filter((r) => r.alert_id === data!.id);
      expect(mine).toHaveLength(0); // price predates the alert — fires only on the NEXT change
    });
  });
});
