// DB-backed integration test for 20261103000000_alerts_launch_week_pause.sql
// (price-discovery PR 4, plan B.5).
//
// What this protects
// ------------------
//   due_sold_threshold_alerts() and due_graded_sold_alerts() return NO row for a
//   card in presale or launch week (release day 0-7), and behave exactly as
//   before otherwise:
//     * launch-week card  -> no row
//     * presale card      -> no row
//     * day-8 card        -> row (first day after launch week)
//     * NULL release date -> row (regression: the NULL-safe predicate must not
//                                 suppress undated cards)
//     * deferred          -> an alert created in launch week with its condition
//                            true, not fired then, fires once the card is past
//                            day 8 (simulated by moving set_release_date back).
//                            "Paused, not dropped" (operator decision 4.2).
//   Sold also covers a sealed (blank card_number) launch-week product.
//
// Every case is built so it WOULD fire without the launch-week predicate (the
// comp / graded price is corroborated, over threshold, and newer than the
// alert), so a regression that drops the predicate fails the "no row" cases.
//
// Day N is computed from the JS clock's UTC date; SQL uses current_date (UTC
// on Supabase). A run straddling UTC midnight could shift one day — the
// boundary cases (day 8) are the only ones sensitive to that.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   supabase start   (all migrations applied)
//   RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> \
//     npx jest -c jest.integration.config.js alertsLaunchWeek
// SUPABASE_URL defaults to http://127.0.0.1:54321.

import { randomUUID } from "node:crypto";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping alertsLaunchWeek.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** UTC calendar date `n` days from today, as YYYY-MM-DD (negative = past). */
const utcDate = (n: number) => new Date(Date.now() + n * DAY_MS).toISOString().slice(0, 10);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

type PhaseCase = {
  key: string;
  label: string;
  /** Days relative to today (release = today + offset); null = no release date. */
  releaseOffset: number | null;
  sealed?: boolean;
  expectFires: boolean;
};

const SOLD_CASES: PhaseCase[] = [
  { key: "launch", label: "launch-week card (day 3) -> no row", releaseOffset: -3, expectFires: false },
  { key: "day0", label: "release day (day 0) -> no row", releaseOffset: 0, expectFires: false },
  { key: "day7", label: "last launch-week day (day 7) -> no row", releaseOffset: -7, expectFires: false },
  { key: "presale", label: "presale card (release in 5 days) -> no row", releaseOffset: 5, expectFires: false },
  {
    key: "sealedLaunch",
    label: "sealed product in launch week (blank card_number) -> no row",
    releaseOffset: -2,
    sealed: true,
    expectFires: false,
  },
  { key: "day8", label: "day-8 card -> row", releaseOffset: -8, expectFires: true },
  { key: "settled", label: "settled card (day 400) -> row", releaseOffset: -400, expectFires: true },
  { key: "nullDate", label: "NULL release date -> row (regression)", releaseOffset: null, expectFires: true },
];

const GRADED_CASES: PhaseCase[] = [
  { key: "launch", label: "launch-week card (day 3) -> no row", releaseOffset: -3, expectFires: false },
  { key: "presale", label: "presale card (release in 5 days) -> no row", releaseOffset: 5, expectFires: false },
  { key: "day8", label: "day-8 card -> row", releaseOffset: -8, expectFires: true },
  { key: "nullDate", label: "NULL release date -> row (regression)", releaseOffset: null, expectFires: true },
];

describeIfEnabled("alerts launch-week pause (20261103000000, integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const STAMP = Date.now();
  // Unique per run: no set_release_date_override row can match, so the
  // override trigger leaves our set_release_date alone.
  const CARD_SET = `ALW Launch Week Test Set ${STAMP}`;

  let admin: SupabaseClient;
  let testUserId: string | null = null;
  const cardIds: string[] = [];
  let seq = 0;

  const must = <T,>(res: { data: T; error: unknown }): T => {
    if (res.error) throw res.error;
    return res.data;
  };

  const insertCard = async (releaseOffset: number | null, sealed = false): Promise<string> => {
    const id = randomUUID();
    const i = seq++;
    must(
      await admin.from("pokemon_card_images").insert({
        id,
        name: `ALW Card ${i}`,
        card_number: sealed ? null : `${i}/999`,
        series: "ALW Test Series",
        card_set: CARD_SET,
        rarity: sealed ? null : "Rare",
        tcgplayer_product_id: 994_000_000 + (STAMP % 100_000) * 10 + i,
        tcgplayer_price_cents: 1000,
        // Comp of $12 vs $10 market = corroborated, so the 20261086000000
        // gate never explains a missing row.
        tcgplayer_prices_by_finish: { Normal: { market_cents: 1000 } },
        set_release_date: releaseOffset == null ? null : utcDate(releaseOffset),
      }),
    );
    cardIds.push(id);
    return id;
  };

  const setRelease = async (cardId: string, releaseOffset: number) => {
    const row = must(
      await admin
        .from("pokemon_card_images")
        .update({ set_release_date: utcDate(releaseOffset) })
        .eq("id", cardId)
        .select("set_release_date")
        .single(),
    ) as { set_release_date: string };
    expect(row.set_release_date).toBe(utcDate(releaseOffset));
  };

  /** sold_above $10 alert, then a $12 pricecharting comp + snapshot written
   *  AFTER it (so the snapshot re-fire gate is satisfied). */
  const setUpSold = async (cardId: string): Promise<string> => {
    const alert = must(
      await admin
        .from("alert_subscriptions")
        .insert({
          user_id: testUserId,
          pokemon_card_image_id: cardId,
          card_type: "Normal",
          alert_kind: "sold_above",
          threshold_cents: 1000,
        })
        .select("id")
        .single(),
    ) as { id: string };
    const comp = must(
      await admin
        .from("market_sold_comps")
        .insert({
          pokemon_card_image_id: cardId,
          card_type: "Normal",
          rss_title: "ALW pricecharting",
          average_price_cents: 1200,
          sample_size: null,
          source: "pricecharting",
        })
        .select("id")
        .single(),
    ) as { id: string };
    must(
      await admin.from("market_sold_comp_snapshots").insert({
        pokemon_card_image_id: cardId,
        card_type: "Normal",
        market_sold_comp_id: comp.id,
        average_price_cents: 1200,
        sample_size: null,
        source: "pricecharting",
      }),
    );
    return alert.id;
  };

  /** PSA 10 summary (smart $640, price changed 1h ago) + graded_sold_above
   *  $600 alert backdated `createdHoursAgo`, so price_changed_at > created_at. */
  const setUpGraded = async (cardId: string, createdHoursAgo = 72): Promise<string> => {
    must(
      await admin.from("graded_card_sold_summaries").insert({
        pokemon_card_image_id: cardId,
        grading_company: "PSA",
        grade: "10",
        sale_count: 12,
        average_price_cents: 62000,
        median_price_cents: 61000,
        smart_price_cents: 64000,
        price_changed_at: hoursAgo(1),
      }),
    );
    const alert = must(
      await admin
        .from("alert_subscriptions")
        .insert({
          user_id: testUserId,
          pokemon_card_image_id: cardId,
          card_type: "Normal",
          alert_kind: "graded_sold_above",
          threshold_cents: 60000,
          grading_company: "PSA",
          grade: "10",
        })
        .select("id")
        .single(),
    ) as { id: string };
    must(
      await admin.from("alert_subscriptions").update({ created_at: hoursAgo(createdHoursAgo) }).eq("id", alert.id),
    );
    return alert.id;
  };

  const dueIds = async (fn: "due_sold_threshold_alerts" | "due_graded_sold_alerts") => {
    const { data, error } = await admin.rpc(fn);
    expect(error).toBeNull();
    return new Set((data as Array<{ alert_id: string }>).map((r) => r.alert_id));
  };

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required (see this file's header).");
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userData, error: userErr } = await admin.auth.admin.createUser({
      email: `alw-${STAMP}@example.com`,
      password: "test-password-not-used",
      email_confirm: true,
    });
    if (userErr) throw userErr;
    testUserId = userData.user!.id;
    // Alert creation is paid-only (20260807000000: free cap 0; seller_pro cap 25).
    must(await admin.from("billing_subscriptions").update({ tier: "seller_pro" }).eq("user_id", testUserId));
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    if (testUserId) await admin.from("alert_subscriptions").delete().eq("user_id", testUserId);
    if (cardIds.length > 0) {
      await admin.from("graded_card_sold_summaries").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("market_sold_comp_snapshots").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("market_sold_comps").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("pokemon_card_images").delete().in("id", cardIds);
    }
    if (testUserId) await admin.auth.admin.deleteUser(testUserId);
  }, 60_000);

  describe("due_sold_threshold_alerts()", () => {
    const alertByKey = new Map<string, string>();

    beforeAll(async () => {
      for (const c of SOLD_CASES) {
        const cardId = await insertCard(c.releaseOffset, c.sealed);
        alertByKey.set(c.key, await setUpSold(cardId));
      }
    }, 60_000);

    it.each(SOLD_CASES.map((c) => [c.label, c] as const))("%s", async (_label, c) => {
      const due = await dueIds("due_sold_threshold_alerts");
      expect(due.has(alertByKey.get(c.key)!)).toBe(c.expectFires);
    });

    it("deferred: an alert created in launch week fires once the card is past day 8", async () => {
      const cardId = await insertCard(-2);
      const alertId = await setUpSold(cardId);
      expect((await dueIds("due_sold_threshold_alerts")).has(alertId)).toBe(false);

      // Paused, not dropped: the row is untouched while paused.
      const row = must(
        await admin.from("alert_subscriptions").select("id, last_triggered_at").eq("id", alertId).single(),
      ) as { id: string; last_triggered_at: string | null };
      expect(row.last_triggered_at).toBeNull();

      // Time passes: the card is now on day 8. The launch-week snapshot
      // (newer than created_at) still satisfies the re-fire gate.
      await setRelease(cardId, -8);
      expect((await dueIds("due_sold_threshold_alerts")).has(alertId)).toBe(true);
    });
  });

  describe("due_graded_sold_alerts()", () => {
    const alertByKey = new Map<string, string>();

    beforeAll(async () => {
      for (const c of GRADED_CASES) {
        const cardId = await insertCard(c.releaseOffset, c.sealed);
        alertByKey.set(c.key, await setUpGraded(cardId));
      }
    }, 60_000);

    it.each(GRADED_CASES.map((c) => [c.label, c] as const))("%s", async (_label, c) => {
      const due = await dueIds("due_graded_sold_alerts");
      expect(due.has(alertByKey.get(c.key)!)).toBe(c.expectFires);
    });

    it("deferred: a graded alert created in launch week fires once the card is past day 8", async () => {
      // Created ~day 1 of launch week; its price changed after that.
      const cardId = await insertCard(-2);
      const alertId = await setUpGraded(cardId, 24);
      expect((await dueIds("due_graded_sold_alerts")).has(alertId)).toBe(false);

      await setRelease(cardId, -8);
      expect((await dueIds("due_graded_sold_alerts")).has(alertId)).toBe(true);
    });
  });
});
