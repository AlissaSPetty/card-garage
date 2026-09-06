// DB-backed integration test for graded collection tracking (graded-cards
// plan Phase 4, migration 20260726000000): the graded_collection_adjust_quantity
// RPC's atomic upsert/decrement/delete-at-zero semantics, owner-only RLS on
// user_graded_cards, the composite owner-consistency FK, and the lots table's
// grade-pair CHECK.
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
    "Skipping gradedCollection.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("graded collection (integration)", () => {
  const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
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
      const email = `graded-coll-${tag}-${Date.now()}@example.com`;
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
        name: "Graded Collection Test Card",
        card_number: "GCT-001",
        series: "Integration Test Series",
        card_set: "Integration Test Set",
        tcgplayer_product_id: 930000000 + Math.floor(Math.random() * 1000000),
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
      await admin.from("user_graded_cards").delete().eq("user_id", uid);
      await admin.from("user_collections").delete().eq("user_id", uid);
      const { error } = await admin.auth.admin.deleteUser(uid);
      if (error) throw error;
    }
    if (testCardId) await admin.from("pokemon_card_images").delete().eq("id", testCardId);
  });

  const adjust = (client: SupabaseClient, company: string, grade: string, delta: number) =>
    client.rpc("graded_collection_adjust_quantity", {
      p_card_id: testCardId,
      p_company: company,
      p_grade: grade,
      p_delta: delta,
    });

  describe("graded_collection_adjust_quantity RPC", () => {
    it("creates the default collection and the holding on first increment", async () => {
      const { data, error } = await adjust(userA, "PSA", "10", 1);
      expect(error).toBeNull();
      expect(data).toBe(1);
    });

    it("accumulates increments atomically per (company, grade)", async () => {
      await adjust(userA, "PSA", "10", 1);
      const { data } = await adjust(userA, "PSA", "10", 1);
      expect(data).toBe(3);
      const { data: other } = await adjust(userA, "CGC", "8.5", 1);
      expect(other).toBe(1); // separate holding
    });

    it("decrements and deletes at zero", async () => {
      const { data: down } = await adjust(userA, "CGC", "8.5", -1);
      expect(down).toBe(0);
      const { data: rows } = await userA
        .from("user_graded_cards")
        .select("grading_company, grade")
        .eq("pokemon_card_image_id", testCardId);
      expect(rows!.some((r) => r.grading_company === "CGC")).toBe(false);
      // Decrement on nothing owned is a no-op returning 0.
      const { data: again } = await adjust(userA, "CGC", "8.5", -1);
      expect(again).toBe(0);
    });

    it("rejects zero delta and blank company/grade", async () => {
      const { error: zeroErr } = await adjust(userA, "PSA", "10", 0);
      expect(zeroErr).not.toBeNull();
      const { error: blankErr } = await adjust(userA, "", "10", 1);
      expect(blankErr).not.toBeNull();
    });
  });

  describe("RLS", () => {
    it("users cannot read another user's graded holdings", async () => {
      const { data } = await userB
        .from("user_graded_cards")
        .select("id")
        .eq("user_id", userAId);
      expect(data).toEqual([]);
    });

    it("users cannot insert into another user's collection (composite FK + RLS)", async () => {
      const { data: aCollection } = await admin
        .from("user_collections")
        .select("id")
        .eq("user_id", userAId)
        .eq("is_default", true)
        .single();
      const { error } = await userB.from("user_graded_cards").insert({
        collection_id: aCollection!.id,
        user_id: userBId, // own user_id but someone else's collection → FK pair fails
        pokemon_card_image_id: testCardId,
        grading_company: "PSA",
        grade: "9",
        quantity: 1,
      });
      expect(error).not.toBeNull();
    });
  });

  describe("graded lots (user_collection_card_lots grade columns)", () => {
    it("accepts a graded lot with both columns and rejects a half-set pair", async () => {
      // Resolve userA's personal collection_id (required NOT NULL since 20261035000000).
      const { data: aCol } = await admin
        .from("user_collections")
        .select("id")
        .eq("user_id", userAId)
        .eq("is_default", true)
        .single();

      const { error: okErr } = await userA.from("user_collection_card_lots").insert({
        collection_id: aCol!.id,
        user_id: userAId,
        pokemon_card_image_id: testCardId,
        card_type: "Normal", // placeholder on graded lots
        quantity: 1,
        price_cents: 50000,
        acquired_at: "2026-07-01",
        grading_company: "PSA",
        grade: "10",
      });
      expect(okErr).toBeNull();

      const { error: pairErr } = await userA.from("user_collection_card_lots").insert({
        collection_id: aCol!.id,
        user_id: userAId,
        pokemon_card_image_id: testCardId,
        card_type: "Normal",
        quantity: 1,
        price_cents: 50000,
        acquired_at: "2026-07-01",
        grading_company: "PSA",
        grade: null, // violates grade-pair CHECK
      });
      expect(pairErr).not.toBeNull();
      expect(pairErr!.message).toMatch(/grade_pair_check/);
    });
  });
});
