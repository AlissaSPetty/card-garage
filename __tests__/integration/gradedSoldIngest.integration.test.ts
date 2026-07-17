// DB-backed integration test for the graded PPT ingest storage (graded-cards
// plan Phase 1, migration 20260724000000). Exercises the real Postgres
// surfaces the queue worker's persistPptGradedData() relies on: the
// graded_history_high_water() high-water RPC, the partial daily dedup index,
// the graded_card_sold_summaries upsert + price_changed_at trigger, RLS, and
// the card_price_history view's graded branch (grade label + sample_size).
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
    "Skipping gradedSoldIngest.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("graded PPT ingest storage (integration)", () => {
  const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ANON_KEY = process.env.SUPABASE_ANON_KEY ??
    // Fixed local demo anon key (supabase start default) — not a secret.
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

  let admin: SupabaseClient;
  let testUserId: string;
  let testCardId: string;

  const day = (d: string) => `${d}T00:00:00.000Z`;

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
      email: `graded-ingest-test-${Date.now()}@example.com`,
      password: "test-password-not-used",
      email_confirm: true,
    });
    if (userErr) throw userErr;
    testUserId = userData.user!.id;

    // Graded price data is paid-only since migration 20260811000000 — put the
    // test user on a paid tier so the authenticated-read tests below exercise
    // the unlocked path (the RLS test toggles back to free explicitly).
    const { error: tierErr } = await admin
      .from("billing_subscriptions")
      .update({ tier: "seller_pro" })
      .eq("user_id", testUserId);
    if (tierErr) throw tierErr;

    const { data: cardRow, error: cardErr } = await admin
      .from("pokemon_card_images")
      .insert({
        name: "Graded Integration Test Card",
        card_number: "GIT-001",
        series: "Integration Test Series",
        card_set: "Integration Test Set",
        tcgplayer_product_id: 910000000 + Math.floor(Math.random() * 1000000),
        tcgplayer_price_cents: 2000,
      })
      .select("id")
      .single();
    if (cardErr) throw cardErr;
    testCardId = cardRow!.id;
  });

  afterAll(async () => {
    if (!admin) return;
    await admin.from("graded_card_sold_comps").delete().eq("pokemon_card_image_id", testCardId);
    await admin.from("graded_card_sold_summaries").delete().eq("pokemon_card_image_id", testCardId);
    if (testCardId) await admin.from("pokemon_card_images").delete().eq("id", testCardId);
    if (testUserId) {
      const { error } = await admin.auth.admin.deleteUser(testUserId);
      if (error) throw error;
    }
  });

  describe("history high-water + daily dedup", () => {
    const historyRow = (grade: string, soldAt: string, priceCents: number) => ({
      pokemon_card_image_id: testCardId,
      card_type: "Normal",
      grading_company: "PSA",
      grade,
      price_cents: priceCents,
      sample_size: 1,
      sold_at: soldAt,
      source: "pokemonpricetracker_history",
      ebay_item_id: null,
    });

    it("returns per-grade max sold_at from graded_history_high_water()", async () => {
      const { error: insErr } = await admin.from("graded_card_sold_comps").insert([
        historyRow("10", day("2026-06-10"), 62150),
        historyRow("10", day("2026-06-16"), 65000),
        historyRow("9", day("2026-06-12"), 25000),
      ]);
      expect(insErr).toBeNull();

      const { data, error } = await admin.rpc("graded_history_high_water", {
        p_card_id: testCardId,
      });
      expect(error).toBeNull();
      const byGrade = new Map(
        (data as Array<{ grading_company: string; grade: string; max_sold_at: string }>).map(
          (r) => [`${r.grading_company}::${r.grade}`, r.max_sold_at],
        ),
      );
      expect(new Date(byGrade.get("PSA::10")!).toISOString()).toBe(day("2026-06-16"));
      expect(new Date(byGrade.get("PSA::9")!).toISOString()).toBe(day("2026-06-12"));
    });

    it("simulated second pass behind the high-water mark inserts nothing", async () => {
      // Same buckets as the first pass, as the worker would receive them again.
      const incoming = [
        { grade: "10", soldAt: day("2026-06-10"), cents: 62150 },
        { grade: "10", soldAt: day("2026-06-16"), cents: 65000 },
        { grade: "9", soldAt: day("2026-06-12"), cents: 25000 },
      ];
      const { data: hw } = await admin.rpc("graded_history_high_water", {
        p_card_id: testCardId,
      });
      const maxByGrade = new Map(
        (hw as Array<{ grading_company: string; grade: string; max_sold_at: string }>).map(
          (r) => [r.grade, new Date(r.max_sold_at).toISOString()],
        ),
      );
      const newRows = incoming.filter((r) => {
        const since = maxByGrade.get(r.grade);
        return since == null || r.soldAt > since;
      });
      expect(newRows).toHaveLength(0);

      const { count } = await admin
        .from("graded_card_sold_comps")
        .select("id", { count: "exact", head: true })
        .eq("pokemon_card_image_id", testCardId);
      expect(count).toBe(3);
    });

    it("partial unique index rejects a forced duplicate daily bucket", async () => {
      const { error } = await admin.from("graded_card_sold_comps").insert(
        historyRow("10", day("2026-06-16"), 99999),
      );
      expect(error).not.toBeNull();
      expect(error!.message).toMatch(/uq_graded_card_sold_comps_daily|duplicate key/i);
    });

    it("does not block per-sale rows with distinct ebay_item_ids on the same day", async () => {
      const perSale = (itemId: string) => ({
        pokemon_card_image_id: testCardId,
        card_type: "Normal",
        grading_company: "PSA",
        grade: "10",
        price_cents: 61000,
        sold_at: day("2026-06-16"),
        source: "finding_api",
        ebay_item_id: itemId,
      });
      const { error } = await admin
        .from("graded_card_sold_comps")
        .insert([perSale("it-graded-1"), perSale("it-graded-2")]);
      expect(error).toBeNull();
      await admin
        .from("graded_card_sold_comps")
        .delete()
        .in("ebay_item_id", ["it-graded-1", "it-graded-2"]);
    });
  });

  describe("card_price_history graded branch", () => {
    it("exposes grade label and real sample_size", async () => {
      // Authenticated read via a signed-in PAID user (view is security_invoker
      // and graded_card_sold_comps SELECT requires a paid tier or operator
      // since 20260811000000; the test user is seller_pro from beforeAll).
      const userClient = createClient(SUPABASE_URL, ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data: sess, error: sessErr } = await userClient.auth.signInWithPassword({
        email: (await admin.auth.admin.getUserById(testUserId)).data.user!.email!,
        password: "test-password-not-used",
      });
      expect(sessErr).toBeNull();
      expect(sess.session).not.toBeNull();

      const { data, error } = await userClient
        .from("card_price_history")
        .select("series, price_cents, observed_at, sample_size, source, grade")
        .eq("card_id", testCardId)
        .eq("series", "graded_sold")
        .order("observed_at", { ascending: true });
      expect(error).toBeNull();
      expect(data!.length).toBeGreaterThanOrEqual(3);
      const psa10 = data!.filter((r) => r.grade === "PSA 10");
      expect(psa10.length).toBeGreaterThanOrEqual(2);
      expect(psa10[0].sample_size).toBe(1);
      expect(psa10[0].source).toBe("pokemonpricetracker_history");
      await userClient.auth.signOut();
    });
  });

  describe("graded_card_sold_summaries", () => {
    const summary = {
      grading_company: "PSA",
      grade: "10",
      sale_count: 32,
      average_price_cents: 47093,
      median_price_cents: 46840,
      min_price_cents: 23899,
      max_price_cents: 100000,
      smart_price_cents: 64000,
      smart_price_confidence: "high",
      market_trend: "up",
      window_days: 90,
    };

    it("upserts on (card, company, grade) and tracks price_changed_at only on real changes", async () => {
      const { error: ins } = await admin.from("graded_card_sold_summaries").upsert(
        { pokemon_card_image_id: testCardId, ...summary },
        { onConflict: "pokemon_card_image_id,grading_company,grade" },
      );
      expect(ins).toBeNull();

      const read = () =>
        admin
          .from("graded_card_sold_summaries")
          .select("sale_count, smart_price_cents, price_changed_at, updated_at")
          .eq("pokemon_card_image_id", testCardId)
          .eq("grading_company", "PSA")
          .eq("grade", "10")
          .single();

      const first = (await read()).data!;

      // Same display price, different sale_count → updated_at bumps,
      // price_changed_at must NOT move.
      await new Promise((r) => setTimeout(r, 50));
      const { error: up1 } = await admin.from("graded_card_sold_summaries").upsert(
        { pokemon_card_image_id: testCardId, ...summary, sale_count: 33 },
        { onConflict: "pokemon_card_image_id,grading_company,grade" },
      );
      expect(up1).toBeNull();
      const second = (await read()).data!;
      expect(second.sale_count).toBe(33);
      expect(second.price_changed_at).toBe(first.price_changed_at);
      expect(new Date(second.updated_at).getTime()).toBeGreaterThan(
        new Date(first.updated_at).getTime(),
      );

      // Display price moves → price_changed_at bumps.
      const { error: up2 } = await admin.from("graded_card_sold_summaries").upsert(
        { pokemon_card_image_id: testCardId, ...summary, smart_price_cents: 65000 },
        { onConflict: "pokemon_card_image_id,grading_company,grade" },
      );
      expect(up2).toBeNull();
      const third = (await read()).data!;
      expect(third.smart_price_cents).toBe(65000);
      expect(new Date(third.price_changed_at).getTime()).toBeGreaterThan(
        new Date(first.price_changed_at).getTime(),
      );
    });

    it("allows PSA 10 and PSA 9 rows to coexist (uniqueness includes grade)", async () => {
      const { error } = await admin.from("graded_card_sold_summaries").insert({
        pokemon_card_image_id: testCardId,
        ...summary,
        grade: "9",
        smart_price_cents: 25500,
      });
      expect(error).toBeNull();
    });

    it("RLS: paid users can select, free users get zero rows, nobody inserts (20260811000000)", async () => {
      const userClient = createClient(SUPABASE_URL, ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data: userInfo } = await admin.auth.admin.getUserById(testUserId);
      await userClient.auth.signInWithPassword({
        email: userInfo.user!.email!,
        password: "test-password-not-used",
      });

      const select = () =>
        userClient
          .from("graded_card_sold_summaries")
          .select("grading_company, grade")
          .eq("pokemon_card_image_id", testCardId);

      // Paid tier (seller_pro from beforeAll): rows visible.
      const { data: paidRows, error: paidErr } = await select();
      expect(paidErr).toBeNull();
      expect(paidRows!.length).toBeGreaterThanOrEqual(2);

      // Free tier: zero rows, no error — current_user_tier() reads
      // billing_subscriptions live, so no re-auth is needed.
      const { error: downErr } = await admin
        .from("billing_subscriptions")
        .update({ tier: "free" })
        .eq("user_id", testUserId);
      expect(downErr).toBeNull();
      const { data: freeRows, error: freeErr } = await select();
      expect(freeErr).toBeNull();
      expect(freeRows!.length).toBe(0);
      const { error: restoreErr } = await admin
        .from("billing_subscriptions")
        .update({ tier: "seller_pro" })
        .eq("user_id", testUserId);
      expect(restoreErr).toBeNull();

      const { error: insErr } = await userClient.from("graded_card_sold_summaries").insert({
        pokemon_card_image_id: testCardId,
        grading_company: "BGS",
        grade: "9",
        sale_count: 1,
        average_price_cents: 1000,
      });
      expect(insErr).not.toBeNull(); // no authenticated insert policy
      await userClient.auth.signOut();
    });
  });
});
