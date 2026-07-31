// DB-backed integration test for atomic lot writes (production-readiness
// remediation Phase 6, migration 20260801000000): collection_add_lot() and
// collection_delete_lot() do the user_collection_card_lots write + the
// raw/graded quantity adjust in ONE transaction. Exercises both the raw and
// graded branches, the both-or-neither grading_company/grade validation, and
// that a caller cannot delete another user's lot.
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
    "Skipping atomicLotWrites.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("atomic lot writes (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ANON_KEY = process.env.SUPABASE_ANON_KEY ??
    // Fixed local demo anon key (supabase start default) — not a secret.
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

  let admin: SupabaseClient;
  let userA: SupabaseClient;
  let userB: SupabaseClient;
  let userAId: string;
  let userBId: string;
  let testCardId: string;

  const signedInClient = async (email: string) => {
    const client = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password: "test-password-not-used",
    });
    if (error) throw error;
    if (!data.session) throw new Error("no session");
    return client;
  };

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error(
        "Set SUPABASE_SERVICE_ROLE_KEY (local demo value from `supabase status`) to run integration tests.",
      );
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const mkUser = async (tag: string) => {
      const email = `atomic-lots-${tag}-${Date.now()}@example.com`;
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: "test-password-not-used",
        email_confirm: true,
      });
      if (error) throw error;
      return { id: data.user!.id, email };
    };
    const a = await mkUser("a");
    const b = await mkUser("b");
    userAId = a.id;
    userBId = b.id;
    userA = await signedInClient(a.email);
    userB = await signedInClient(b.email);

    const { data: cardRow, error: cardErr } = await admin
      .from("pokemon_card_images")
      .insert({
        name: "Atomic Lot Writes Test Card",
        card_number: "ALW-001",
        series: "Integration Test Series",
        card_set: "Integration Test Set",
        tcgplayer_product_id: 940000000 + Math.floor(Math.random() * 1000000),
        tcgplayer_price_cents: 2000,
      })
      .select("id")
      .single();
    if (cardErr) throw cardErr;
    testCardId = cardRow!.id;
  });

  afterAll(async () => {
    if (!admin) return;
    await userA?.auth.signOut();
    await userB?.auth.signOut();
    for (const uid of [userAId, userBId]) {
      if (!uid) continue;
      await admin.from("user_collection_card_lots").delete().eq("user_id", uid);
      await admin.from("user_collection_cards").delete().eq("user_id", uid);
      await admin.from("user_graded_cards").delete().eq("user_id", uid);
      await admin.from("user_collections").delete().eq("user_id", uid);
      const { error } = await admin.auth.admin.deleteUser(uid);
      if (error) throw error;
    }
    if (testCardId) await admin.from("pokemon_card_images").delete().eq("id", testCardId);
  });

  describe("collection_add_lot RPC", () => {
    it("inserts the lot and bumps the raw holding atomically", async () => {
      const { data: lotId, error } = await userA.rpc("collection_add_lot", {
        p_card_id: testCardId,
        p_card_type: "Normal",
        p_quantity: 2,
        p_price_cents: 500,
        p_acquired_at: "2026-07-01",
      });
      expect(error).toBeNull();
      expect(lotId).toEqual(expect.any(String));

      const { data: lot } = await userA
        .from("user_collection_card_lots")
        .select("id, quantity, price_cents, card_type")
        .eq("id", lotId)
        .single();
      expect(lot).toMatchObject({ quantity: 2, price_cents: 500, card_type: "Normal" });

      const { data: holding } = await userA
        .from("user_collection_cards")
        .select("quantity")
        .eq("pokemon_card_image_id", testCardId)
        .eq("card_type", "Normal")
        .single();
      expect(holding?.quantity).toBe(2);
    });

    it("captures the market value at add on a PRICED lot too (20261003010000)", async () => {
      // The capture used to be conditional on price_cents being null, when it
      // stood in as an estimated cost basis. It is now a since-added figure,
      // which a copy with a known purchase price has just as much as one
      // without — and price_cents must stay untouched either way.
      const { data: lotId, error } = await userA.rpc("collection_add_lot", {
        p_card_id: testCardId,
        p_card_type: "Normal",
        p_quantity: 1,
        p_price_cents: 500,
        p_acquired_at: new Date().toISOString().slice(0, 10),
      });
      expect(error).toBeNull();

      const { data: lot } = await userA
        .from("user_collection_card_lots")
        .select(
          "price_cents, acquired_at, market_value_at_add_cents, market_value_at_add_source, market_value_at_add_captured_at",
        )
        .eq("id", lotId)
        .single();
      expect(lot?.price_cents).toBe(500);
      expect(lot?.market_value_at_add_cents).toBeGreaterThan(0);
      expect(lot?.market_value_at_add_source).toBe("blend");
      // Captured at acquisition, which is what makes it usable as a baseline:
      // a value stamped later describes when it was recorded, not the hold.
      expect(lot?.market_value_at_add_captured_at?.slice(0, 10)).toBe(lot?.acquired_at);
    });

    it("inserts a graded lot and bumps the graded holding instead of the raw one", async () => {
      const { data: lotId, error } = await userA.rpc("collection_add_lot", {
        p_card_id: testCardId,
        p_card_type: "Normal",
        p_quantity: 1,
        p_price_cents: 50000,
        p_acquired_at: "2026-07-02",
        p_grading_company: "PSA",
        p_grade: "10",
      });
      expect(error).toBeNull();
      expect(lotId).toEqual(expect.any(String));

      const { data: gradedHolding } = await userA
        .from("user_graded_cards")
        .select("quantity")
        .eq("pokemon_card_image_id", testCardId)
        .eq("grading_company", "PSA")
        .eq("grade", "10")
        .single();
      expect(gradedHolding?.quantity).toBe(1);
    });

    it("rejects a half-set grading_company/grade pair without writing anything", async () => {
      const { error } = await userA.rpc("collection_add_lot", {
        p_card_id: testCardId,
        p_card_type: "Normal",
        p_quantity: 1,
        p_price_cents: 100,
        p_acquired_at: "2026-07-03",
        p_grading_company: "PSA",
        // p_grade omitted
      });
      expect(error).not.toBeNull();
    });

    it("rejects a non-positive quantity", async () => {
      const { error } = await userA.rpc("collection_add_lot", {
        p_card_id: testCardId,
        p_card_type: "Normal",
        p_quantity: 0,
        p_price_cents: 100,
        p_acquired_at: "2026-07-03",
      });
      expect(error).not.toBeNull();
    });
  });

  describe("collection_delete_lot RPC", () => {
    it("deletes the lot and decrements the matching raw holding in one call", async () => {
      const { data: lotId } = await userA.rpc("collection_add_lot", {
        p_card_id: testCardId,
        p_card_type: "Holo",
        p_quantity: 3,
        p_price_cents: 1000,
        p_acquired_at: "2026-07-04",
      });

      const { error: delErr } = await userA.rpc("collection_delete_lot", { p_lot_id: lotId });
      expect(delErr).toBeNull();

      const { data: lotRow } = await userA
        .from("user_collection_card_lots")
        .select("id")
        .eq("id", lotId)
        .maybeSingle();
      expect(lotRow).toBeNull();

      const { data: holding } = await userA
        .from("user_collection_cards")
        .select("quantity")
        .eq("pokemon_card_image_id", testCardId)
        .eq("card_type", "Holo")
        .maybeSingle();
      expect(holding).toBeNull(); // decremented to 0 → delete-at-zero
    });

    it("deletes a graded lot and decrements the graded holding", async () => {
      const { data: lotId } = await userA.rpc("collection_add_lot", {
        p_card_id: testCardId,
        p_card_type: "Normal",
        p_quantity: 1,
        p_price_cents: 75000,
        p_acquired_at: "2026-07-05",
        p_grading_company: "CGC",
        p_grade: "9.5",
      });

      const { error: delErr } = await userA.rpc("collection_delete_lot", { p_lot_id: lotId });
      expect(delErr).toBeNull();

      const { data: gradedHolding } = await userA
        .from("user_graded_cards")
        .select("quantity")
        .eq("pokemon_card_image_id", testCardId)
        .eq("grading_company", "CGC")
        .eq("grade", "9.5")
        .maybeSingle();
      expect(gradedHolding).toBeNull();
    });

    it("cannot delete another user's lot", async () => {
      const { data: lotId } = await userA.rpc("collection_add_lot", {
        p_card_id: testCardId,
        p_card_type: "Reverse Holo",
        p_quantity: 1,
        p_price_cents: 200,
        p_acquired_at: "2026-07-06",
      });

      const { error } = await userB.rpc("collection_delete_lot", { p_lot_id: lotId });
      expect(error).not.toBeNull();

      // The lot and its holding must be untouched by the failed attempt.
      const { data: lotRow } = await userA
        .from("user_collection_card_lots")
        .select("id")
        .eq("id", lotId)
        .maybeSingle();
      expect(lotRow).not.toBeNull();
    });

    it("errors on a nonexistent lot id", async () => {
      const { error } = await userA.rpc("collection_delete_lot", {
        p_lot_id: "00000000-0000-0000-0000-000000000000",
      });
      expect(error).not.toBeNull();
    });
  });
});
