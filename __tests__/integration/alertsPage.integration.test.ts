// DB-backed integration test for the REBUILT Price Alerts page (2026-08-01,
// docs/design/price-alerts-handoff/). The page itself is pure React over data
// the app already had; what is worth pinning against a real Postgres is the
// SHAPE and the RLS POSTURE of the five reads `listing-admin/src/alerts/
// useAlertsData.ts` makes and the two writes `useAlerts.ts` makes — none of
// which any Vitest suite covers (there is no Supabase mock).
//
// This is deliberately NOT a duplicate of alertSubscriptions.integration.test.ts:
// that file exercises the DISPATCHER RPCs (due_*, mark_alerts_triggered, the
// threshold/uniqueness constraints). This file exercises the PAGE's read side —
// the joined selects, the 90-day history window, the cost-basis lookup, chunked
// `.in()` headroom, and owner-scoped RLS on every one — plus create/delete via
// the exact table writes the hooks issue.
//
// Specifically it pins:
//   1. the ALERT_SELECT column list resolves and is owner-scoped (another user
//      cannot read, delete, or spoof-insert your alerts),
//   2. the cards / sold-comps / lots column lists in useAlertsData still resolve
//      (a dropped/renamed column fails the WHOLE page, not one module),
//   3. card_price_history is read `series in (ebay_sold, tcgplayer)` inside a
//      90-day window, ordered — and a row older than 90 days is excluded,
//   4. graded_* alert rows carry grading_company/grade for the chip label,
//   5. sealed bucketing input: a sealed alert's card carries a blank card_number
//      (the model buckets singles vs sealed on exactly that),
//   6. the scale guard: a 150-id `.in()` chunk (past the Shop-tier 100-alert
//      cap, and past the single-`.in()` URL ceiling the code chunks to avoid).
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase db reset` to be sure migrations are current)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping alertsPage.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

// --- column lists mirrored from the page's read side -------------------------
// Copied (not imported) because the test project sits outside the Vite build.
// The point is to fail HERE if one of these drifts from a real column, since a
// bad column takes the whole /alerts page down rather than one module.
const ALERT_SELECT =
  "id, pokemon_card_image_id, card_type, alert_kind, threshold_cents, grading_company, grade, last_triggered_at, created_at";
const CARDS_SELECT =
  "id, name, card_number, card_set, image_url, tcgplayer_price_cents, tcgplayer_delta_normal_cents, tcgplayer_delta_holo_cents, tcgplayer_delta_reverse_holo_cents";
const SOLD_SELECT = "id, pokemon_card_image_id, card_type, average_price_cents, sample_size, source";
const HISTORY_SELECT = "card_id, card_type, series, price_cents, observed_at";
const LOTS_SELECT =
  "pokemon_card_image_id, card_type, quantity, price_cents, grading_company, grade";

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDaysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

describeIfEnabled("price alerts page reads (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const SET_NAME = `Alerts Page Test Set ${Date.now()}`;
  const BULK_SET_NAME = `Alerts Page Bulk Set ${Date.now()}`;

  let admin: SupabaseClient;
  let owner: SupabaseClient;
  let ownerId: string;
  let ownerEmail: string;
  const ownerPassword = "test-password-not-used-1";
  let otherId: string;
  let other: SupabaseClient;
  let otherEmail: string;
  const otherPassword = "test-password-not-used-2";

  let singleCardId: string; // numbered single with a delta triple + sold comp + history
  let sealedProductId: string; // no card_number → sealed bucket
  let gradedCardId: string; // target of a graded_sold_above alert

  const productId = () => 940000000 + Math.floor(Math.random() * 1000000);

  const insertCard = async (row: Record<string, unknown>) => {
    const { data, error } = await admin
      .from("pokemon_card_images")
      .insert({ tcgplayer_product_id: productId(), ...row })
      .select("id")
      .single();
    if (error) throw error;
    return data!.id as string;
  };

  async function signInAs(email: string, password: string): Promise<SupabaseClient> {
    const client = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return client;
  }

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error(
        "Set SUPABASE_SERVICE_ROLE_KEY (local demo value from `supabase status`) to run integration tests.",
      );
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    ownerEmail = `alerts-page-owner-${Date.now()}@example.com`;
    const { data: ownerData, error: ownerErr } = await admin.auth.admin.createUser({
      email: ownerEmail,
      password: ownerPassword,
      email_confirm: true,
    });
    if (ownerErr) throw ownerErr;
    ownerId = ownerData.user!.id;

    otherEmail = `alerts-page-other-${Date.now()}@example.com`;
    const { data: otherData, error: otherErr } = await admin.auth.admin.createUser({
      email: otherEmail,
      password: otherPassword,
      email_confirm: true,
    });
    if (otherErr) throw otherErr;
    otherId = otherData.user!.id;

    // Alert creation is paid-only since MVP-03 (alert cap trigger, migration
    // 20260807000000: free tier cap 0). Both accounts go on a paid tier — the
    // free-tier lock is a UI state (LockedPanel) and there is nothing DB-side
    // to assert about it beyond the cap trigger, which is its own concern.
    for (const uid of [ownerId, otherId]) {
      const { error } = await admin
        .from("billing_subscriptions")
        .update({ tier: "seller_pro" })
        .eq("user_id", uid);
      if (error) throw error;
    }

    singleCardId = await insertCard({
      name: "Alerts Page Test Charizard",
      card_number: "4/102",
      series: "Alerts Page Test Series",
      card_set: SET_NAME,
      rarity: "Rare Holo",
      tcgplayer_price_cents: 5000,
      tcgplayer_delta_normal_cents: null,
      tcgplayer_delta_holo_cents: 300,
      tcgplayer_delta_reverse_holo_cents: null,
    });

    sealedProductId = await insertCard({
      name: "Alerts Page Test Booster Box",
      card_number: null, // sealed: blank card_number is the singles/sealed discriminator
      series: "Alerts Page Test Series",
      card_set: SET_NAME,
      tcgplayer_price_cents: 12000,
    });

    gradedCardId = await insertCard({
      name: "Alerts Page Test Graded Target",
      card_number: "9/102",
      series: "Alerts Page Test Series",
      card_set: SET_NAME,
      rarity: "Rare",
      tcgplayer_price_cents: 4000,
    });

    owner = await signInAs(ownerEmail, ownerPassword);
    other = await signInAs(otherEmail, otherPassword);
  });

  afterAll(async () => {
    if (!admin) return;
    const cardIds = [singleCardId, sealedProductId, gradedCardId].filter(Boolean) as string[];
    await admin.from("alert_subscriptions").delete().eq("user_id", ownerId);
    await admin.from("alert_subscriptions").delete().eq("user_id", otherId);
    await admin.from("user_collection_card_lots").delete().eq("user_id", ownerId);
    await admin.from("user_collection_cards").delete().eq("user_id", ownerId);
    await admin.from("user_collections").delete().eq("user_id", ownerId);
    if (cardIds.length > 0) {
      await admin.from("market_sold_comp_snapshots").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("market_sold_comps").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("tcgplayer_price_snapshots").delete().in("pokemon_card_image_id", cardIds);
      await admin.from("pokemon_card_images").delete().in("id", cardIds);
    }
    await admin.from("pokemon_card_images").delete().eq("card_set", BULK_SET_NAME);
    if (ownerId) await admin.auth.admin.deleteUser(ownerId);
    if (otherId) await admin.auth.admin.deleteUser(otherId);
  });

  // -------------------------------------------------------------------------
  // 1. The alert list read (useUserAlerts / fetchUserAlerts) + RLS
  // -------------------------------------------------------------------------
  describe("alert list read + RLS", () => {
    let singleUpId: string;

    it("ALERT_SELECT resolves and returns the owner's own alerts, newest first", async () => {
      // Seed one alert of each shape the page renders: a sold_above single, a
      // sold_below sealed, a hot_mover_enter (null threshold), a graded_sold_above.
      const seed = [
        { pokemon_card_image_id: singleCardId, card_type: "Holo", alert_kind: "sold_above", threshold_cents: 8000 },
        { pokemon_card_image_id: sealedProductId, card_type: "Normal", alert_kind: "sold_below", threshold_cents: 9000 },
        { pokemon_card_image_id: singleCardId, card_type: "Holo", alert_kind: "hot_mover_enter", threshold_cents: null },
        {
          pokemon_card_image_id: gradedCardId,
          card_type: "Normal",
          alert_kind: "graded_sold_above",
          threshold_cents: 30000,
          grading_company: "PSA",
          grade: "10",
        },
      ];
      for (const row of seed) {
        const { error } = await admin.from("alert_subscriptions").insert({ user_id: ownerId, ...row });
        expect(error).toBeNull();
      }

      const { data, error } = await owner
        .from("alert_subscriptions")
        .select(ALERT_SELECT)
        .eq("user_id", ownerId)
        .order("created_at", { ascending: false });
      expect(error).toBeNull();
      expect((data ?? []).length).toBe(4);

      const single = (data ?? []).find(
        (a: Record<string, unknown>) =>
          a.pokemon_card_image_id === singleCardId && a.alert_kind === "sold_above",
      )!;
      expect(single).toBeDefined();
      expect(single.threshold_cents).toBe(8000);
      singleUpId = single.id as string;

      // Graded row carries the columns the chip label reads.
      const graded = (data ?? []).find((a: Record<string, unknown>) => a.alert_kind === "graded_sold_above")!;
      expect(graded.grading_company).toBe("PSA");
      expect(graded.grade).toBe("10");

      // hot_mover_enter carries a null threshold — the chip renders "HOT 24".
      const hot = (data ?? []).find((a: Record<string, unknown>) => a.alert_kind === "hot_mover_enter")!;
      expect(hot.threshold_cents).toBeNull();
    });

    it("another user cannot read the owner's alerts (SELECT RLS is owner-scoped)", async () => {
      const { data, error } = await other
        .from("alert_subscriptions")
        .select("id")
        .eq("user_id", ownerId);
      expect(error).toBeNull(); // RLS filters rather than errors
      expect((data ?? []).length).toBe(0);
    });

    it("another user cannot delete the owner's alert (DELETE RLS is owner-scoped)", async () => {
      const { error } = await other.from("alert_subscriptions").delete().eq("id", singleUpId);
      expect(error).toBeNull(); // no error, but nothing matches the policy
      // Still there, read back as admin.
      const { data } = await admin.from("alert_subscriptions").select("id").eq("id", singleUpId);
      expect((data ?? []).length).toBe(1);
    });

    it("a user cannot insert an alert attributed to another user (INSERT WITH CHECK)", async () => {
      const { error } = await other.from("alert_subscriptions").insert({
        user_id: ownerId, // spoof: not the caller
        pokemon_card_image_id: singleCardId,
        card_type: "Holo",
        alert_kind: "sold_above",
        threshold_cents: 5000,
      });
      expect(error).not.toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // 2. The joined reads useAlertsData makes for each alerted card
  // -------------------------------------------------------------------------
  describe("card / sold / history / lots joins", () => {
    beforeAll(async () => {
      // Sold comp for the single's primary finish (Holo) so the row shows a
      // "price now" and the sample/source glyph.
      const { error: soldErr } = await admin.from("market_sold_comps").insert({
        pokemon_card_image_id: singleCardId,
        card_type: "Holo",
        rss_title: "Alerts Page Test Charizard - Holo",
        average_price_cents: 7200,
        sample_size: 6,
        source: "observed",
        source_confidence: 0.95,
      });
      expect(soldErr).toBeNull();

      // Resolve the owner's personal collection_id (required NOT NULL since 20261035000000).
      // The personal collection is created on-demand by collection_adjust_quantity, which this
      // test flow never calls — so create it here if it doesn't exist yet.
      let { data: ownerCol } = await admin
        .from("user_collections")
        .select("id")
        .eq("user_id", ownerId)
        .eq("is_default", true)
        .maybeSingle();
      if (!ownerCol) {
        await admin.from("user_collections").insert({ user_id: ownerId, name: "My Collection", is_default: true });
        const { data: created } = await admin
          .from("user_collections")
          .select("id")
          .eq("user_id", ownerId)
          .eq("is_default", true)
          .single();
        ownerCol = created;
      }

      // A cost-basis lot for the "what I paid" suggestion.
      const { error: lotErr } = await admin.from("user_collection_card_lots").insert({
        user_id: ownerId,
        collection_id: ownerCol!.id,
        pokemon_card_image_id: singleCardId,
        card_type: "Holo",
        quantity: 1,
        price_cents: 4000,
      });
      expect(lotErr).toBeNull();
    });

    it("CARDS_SELECT resolves and carries the per-finish delta triple", async () => {
      const { data, error } = await owner
        .from("pokemon_card_images")
        .select(CARDS_SELECT)
        .in("id", [singleCardId, sealedProductId])
        .order("id");
      expect(error).toBeNull();

      const single = (data ?? []).find((r: Record<string, unknown>) => r.id === singleCardId)!;
      expect(single.name).toBe("Alerts Page Test Charizard");
      expect(single.card_number).toBe("4/102");
      expect(single.tcgplayer_delta_holo_cents).toBe(300);
      expect(single.tcgplayer_delta_normal_cents).toBeNull();

      // Sealed product carries a null card_number — the model's sealed bucket.
      const sealed = (data ?? []).find((r: Record<string, unknown>) => r.id === sealedProductId)!;
      expect(sealed.card_number).toBeNull();
    });

    it("SOLD_SELECT resolves, keyed by card + card_type", async () => {
      const { data, error } = await owner
        .from("market_sold_comps")
        .select(SOLD_SELECT)
        .in("pokemon_card_image_id", [singleCardId])
        .order("id");
      expect(error).toBeNull();
      const holo = (data ?? []).find((r: Record<string, unknown>) => r.card_type === "Holo")!;
      expect(holo.average_price_cents).toBe(7200);
      expect(holo.sample_size).toBe(6);
      expect(holo.source).toBe("observed");
    });

    it("LOTS_SELECT is owner-scoped and feeds the cost-basis suggestion", async () => {
      const { data, error } = await owner
        .from("user_collection_card_lots")
        .select(LOTS_SELECT)
        .eq("user_id", ownerId);
      expect(error).toBeNull();
      const lot = (data ?? []).find((r: Record<string, unknown>) => r.pokemon_card_image_id === singleCardId)!;
      expect(lot.price_cents).toBe(4000);

      // Another user cannot read the owner's lots.
      const { data: otherRows } = await other
        .from("user_collection_card_lots")
        .select("pokemon_card_image_id")
        .eq("user_id", ownerId);
      expect((otherRows ?? []).length).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // 3. The 90-day sparkline window over card_price_history
  // -------------------------------------------------------------------------
  describe("card_price_history 90-day window", () => {
    beforeAll(async () => {
      // Five in-window tcgplayer points plus one > 90 days old that must be
      // excluded. (card_price_history's tcgplayer series is backed by
      // tcgplayer_price_snapshots; its ebay_sold series by sold-comp snapshots.)
      const points = [
        isoDaysAgo(80),
        isoDaysAgo(60),
        isoDaysAgo(40),
        isoDaysAgo(20),
        isoDaysAgo(2),
        isoDaysAgo(120), // out of window — must not appear
      ];
      for (let i = 0; i < points.length; i++) {
        const { error } = await admin.from("tcgplayer_price_snapshots").insert({
          pokemon_card_image_id: singleCardId,
          tcgplayer_product_id: productId(),
          sub_type_name: "Holofoil",
          market_price_cents: 5000 + i * 100,
          ingested_at: points[i],
        });
        expect(error).toBeNull();
      }
    });

    it("reads series in (ebay_sold, tcgplayer) inside 90 days, ordered, excluding older rows", async () => {
      const { data, error } = await owner
        .from("card_price_history")
        .select(HISTORY_SELECT)
        .in("card_id", [singleCardId])
        .in("series", ["ebay_sold", "tcgplayer"])
        .gte("observed_at", isoDaysAgo(90))
        .order("observed_at")
        .order("card_id")
        .order("card_type")
        .range(0, 999);
      expect(error).toBeNull();

      const rows = data ?? [];
      // The 120-day row is excluded; the five in-window ones remain.
      const tcg = rows.filter((r: Record<string, unknown>) => r.series === "tcgplayer");
      expect(tcg.length).toBe(5);
      // Ascending by observed_at (oldest → newest), as the sparkline needs.
      const times = tcg.map((r: Record<string, unknown>) => r.observed_at as string);
      const sorted = [...times].sort();
      expect(times).toEqual(sorted);
      // No row older than the window slipped through.
      expect(times.every((t: string) => t >= isoDaysAgo(90))).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 4. Create + delete via the exact table writes the hooks issue
  // -------------------------------------------------------------------------
  describe("create + delete (useCreateAlert / useDeleteAlert)", () => {
    it("the owner creates a sold_below alert and reads it back", async () => {
      const { data, error } = await owner
        .from("alert_subscriptions")
        .insert({
          user_id: ownerId,
          pokemon_card_image_id: singleCardId,
          card_type: "Holo",
          alert_kind: "sold_below",
          threshold_cents: 4000,
          grading_company: null,
          grade: null,
        })
        .select(ALERT_SELECT)
        .single();
      expect(error).toBeNull();
      expect(data!.alert_kind).toBe("sold_below");
      expect(data!.threshold_cents).toBe(4000);

      const { error: delErr } = await owner.from("alert_subscriptions").delete().eq("id", data!.id);
      expect(delErr).toBeNull();
      const { data: gone } = await admin.from("alert_subscriptions").select("id").eq("id", data!.id);
      expect((gone ?? []).length).toBe(0);
    });

    it("allows MANY alerts per card+finish+direction (distinct thresholds), refusing only exact dupes", async () => {
      // The UI no longer caps a card at one-up + one-down; the DB never did.
      // uq_alert_subscriptions_sold keys on threshold_cents, so several
      // sold_above rows on the same finish coexist as long as the price differs.
      const created: string[] = [];
      for (const threshold of [8000, 9000, 10000]) {
        const { data, error } = await owner
          .from("alert_subscriptions")
          .insert({
            user_id: ownerId,
            pokemon_card_image_id: gradedCardId,
            card_type: "Holo",
            alert_kind: "sold_above",
            threshold_cents: threshold,
          })
          .select("id")
          .single();
        expect(error).toBeNull();
        created.push(data!.id);
      }
      expect(created.length).toBe(3);

      // An EXACT duplicate (same finish + direction + threshold) is refused.
      const { error: dupeErr } = await owner.from("alert_subscriptions").insert({
        user_id: ownerId,
        pokemon_card_image_id: gradedCardId,
        card_type: "Holo",
        alert_kind: "sold_above",
        threshold_cents: 9000,
      });
      expect(dupeErr).not.toBeNull();
      expect(`${dupeErr!.message} ${dupeErr!.code ?? ""}`.toLowerCase()).toMatch(
        /duplicate|unique|23505/,
      );

      await admin.from("alert_subscriptions").delete().in("id", created);
    });
  });

  // -------------------------------------------------------------------------
  // 5. Chunk headroom — a Shop-tier-sized alert list read in one `.in()` chunk
  // -------------------------------------------------------------------------
  describe("chunked .in() headroom", () => {
    it("a 150-id card read resolves (past the 100-alert cap and the single-.in() URL ceiling)", async () => {
      // useAlertsData chunks at ID_CHUNK (120); 150 exceeds one chunk and the
      // Shop tier's 100-alert cap, so this is the real worst case the page can
      // hand a single chunk. Build a wide set of ids by name.
      const rows = Array.from({ length: 150 }, (_, i) => ({
        name: `Alerts Bulk ${i}`,
        card_number: `${i}/150`,
        series: "Alerts Page Bulk Series",
        card_set: BULK_SET_NAME,
        tcgplayer_product_id: productId(),
        tcgplayer_price_cents: 100 + i,
      }));
      const { data: inserted, error: insErr } = await admin
        .from("pokemon_card_images")
        .insert(rows)
        .select("id");
      expect(insErr).toBeNull();
      const ids = (inserted ?? []).map((r: { id: string }) => r.id);
      expect(ids.length).toBe(150);

      // Chunk at 120 the way idChunks does, then read each chunk.
      const CHUNK = 120;
      let total = 0;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const chunk = ids.slice(i, i + CHUNK);
        const { data, error } = await owner
          .from("pokemon_card_images")
          .select(CARDS_SELECT)
          .in("id", chunk)
          .order("id")
          .range(0, chunk.length - 1);
        expect(error).toBeNull();
        total += (data ?? []).length;
      }
      expect(total).toBe(150);
    });
  });
});
