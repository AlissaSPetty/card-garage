// DB-backed integration test for graded writes in shared binders (migration
// 20261115000000, docs/GRADED_BINDER_WRITES_PLAN.md PR 1): the
// binder_graded_adjust_quantity RPC — a collaborator's add lands in the binder
// with user_id = binder OWNER and added_by_user_id = the acting member,
// increment / decrement-to-zero-deletes, and the ZB040 (non-member) / ZB041
// (archived) / ZB042 (personal collection) refusals, plus the invariant #9
// grant posture (anon cannot execute).
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (and `supabase db reset` to be sure migrations are current)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local service_role key from `supabase status`> \
//      npm run test:integration -- binderGradedAdjust

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping binderGradedAdjust.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("binder_graded_adjust_quantity (integration)", () => {
  const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ANON_KEY = process.env.SUPABASE_ANON_KEY ??
    // Fixed local demo anon key (supabase start default) — not a secret.
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let owner: SupabaseClient;
  let member: SupabaseClient;
  let outsider: SupabaseClient;
  let ownerId: string;
  let memberId: string;
  let outsiderId: string;
  let binderId: string;
  let archivedBinderId: string;
  let memberPersonalId: string;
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

  const mkBinder = async (
    name: string,
    ownerUid: string,
    collaboratorUid: string,
    visibility: "private" | "public",
  ) => {
    const { data, error } = await admin
      .from("user_collections")
      .insert({ user_id: ownerUid, name, is_default: false, visibility })
      .select("id")
      .single();
    if (error) throw error;
    // The owner's collection_members row is seeded by
    // trg_seed_collection_owner_member; the collaborator is added directly
    // (invite redemption is out of this test's scope).
    const { error: memErr } = await admin
      .from("collection_members")
      .insert({ collection_id: data!.id, user_id: collaboratorUid, role: "collaborator" });
    if (memErr) throw memErr;
    return data!.id as string;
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
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const mkUser = async (tag: string) => {
      const email = `binder-graded-${tag}-${Date.now()}@example.com`;
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: "test-password-not-used",
        email_confirm: true,
      });
      if (error) throw error;
      return { id: data.user!.id, email };
    };
    const o = await mkUser("owner");
    const m = await mkUser("member");
    const x = await mkUser("outsider");
    ownerId = o.id;
    memberId = m.id;
    outsiderId = x.id;
    owner = await signedInClient(o.email);
    member = await signedInClient(m.email);
    outsider = await signedInClient(x.email);

    const { data: cardRow, error: cardErr } = await admin
      .from("pokemon_card_images")
      .insert({
        name: "Binder Graded Test Card",
        card_number: "BGT-001",
        series: "Integration Test Series",
        card_set: "Integration Test Set",
        tcgplayer_product_id: 940000000 + Math.floor(Math.random() * 1000000),
        tcgplayer_price_cents: 2000,
      })
      .select("id")
      .single();
    if (cardErr) throw cardErr;
    testCardId = cardRow!.id;

    // The free tier caps PRIVATE binders at 1, so the second one is public.
    binderId = await mkBinder("Shared graded binder", ownerId, memberId, "private");
    archivedBinderId = await mkBinder("Archived graded binder", ownerId, memberId, "public");
    const { error: archErr } = await owner.rpc("archive_binder", {
      p_collection_id: archivedBinderId,
    });
    if (archErr) throw archErr;

    // Member's personal collection, via the personal RPC's get-or-create path.
    const { error: persErr } = await member.rpc("graded_collection_adjust_quantity", {
      p_card_id: testCardId,
      p_company: "PSA",
      p_grade: "8",
      p_delta: 1,
    });
    if (persErr) throw persErr;
    const { data: pers, error: persSelErr } = await admin
      .from("user_collections")
      .select("id")
      .eq("user_id", memberId)
      .eq("is_default", true)
      .single();
    if (persSelErr) throw persSelErr;
    memberPersonalId = pers!.id;
  });

  afterAll(async () => {
    if (!admin) return;
    await owner?.auth.signOut();
    await member?.auth.signOut();
    await outsider?.auth.signOut();
    for (const uid of [ownerId, memberId, outsiderId]) {
      if (!uid) continue;
      await admin.from("user_graded_cards").delete().eq("user_id", uid);
      await admin.from("collection_members").delete().eq("user_id", uid);
      await admin.from("user_collections").delete().eq("user_id", uid);
      const { error } = await admin.auth.admin.deleteUser(uid);
      if (error) throw error;
    }
    if (testCardId) await admin.from("pokemon_card_images").delete().eq("id", testCardId);
  });

  const adjust = (
    client: SupabaseClient,
    collectionId: string,
    company: string,
    grade: string,
    delta: number,
  ) =>
    client.rpc("binder_graded_adjust_quantity", {
      p_collection_id: collectionId,
      p_card_id: testCardId,
      p_company: company,
      p_grade: grade,
      p_delta: delta,
    });

  const binderRow = async (company: string, grade: string) => {
    const { data, error } = await admin
      .from("user_graded_cards")
      .select("user_id, added_by_user_id, quantity")
      .eq("collection_id", binderId)
      .eq("pokemon_card_image_id", testCardId)
      .eq("grading_company", company)
      .eq("grade", grade)
      .maybeSingle();
    if (error) throw error;
    return data as { user_id: string; added_by_user_id: string | null; quantity: number } | null;
  };

  it("a collaborator's add lands in the binder owned by the OWNER, attributed to the collaborator", async () => {
    const { data, error } = await adjust(member, binderId, "PSA", "10", 1);
    expect(error).toBeNull();
    expect(data).toBe(1);
    const row = await binderRow("PSA", "10");
    expect(row).toEqual({ user_id: ownerId, added_by_user_id: memberId, quantity: 1 });

    // Nothing leaked into the member's personal collection for this holding.
    const { data: leaked } = await admin
      .from("user_graded_cards")
      .select("id")
      .eq("collection_id", memberPersonalId)
      .eq("grading_company", "PSA")
      .eq("grade", "10");
    expect(leaked).toEqual([]);

    // The collaborator can read it back through member-scoped RLS.
    const { data: visible } = await member
      .from("user_graded_cards")
      .select("quantity")
      .eq("collection_id", binderId)
      .eq("grading_company", "PSA")
      .eq("grade", "10");
    expect(visible).toEqual([{ quantity: 1 }]);
  });

  it("increments atomically and keeps the original adder's attribution", async () => {
    const { data, error } = await adjust(owner, binderId, "PSA", "10", 2);
    expect(error).toBeNull();
    expect(data).toBe(3);
    const row = await binderRow("PSA", "10");
    expect(row).toEqual({ user_id: ownerId, added_by_user_id: memberId, quantity: 3 });

    // A different (company, grade) is a separate holding.
    const { data: other } = await adjust(member, binderId, "CGC", "9.5", 1);
    expect(other).toBe(1);
  });

  it("decrements, and a decrement to zero deletes the row", async () => {
    const { data: down } = await adjust(member, binderId, "PSA", "10", -1);
    expect(down).toBe(2);
    expect((await binderRow("PSA", "10"))?.quantity).toBe(2);

    const { data: zero, error } = await adjust(member, binderId, "PSA", "10", -2);
    expect(error).toBeNull();
    expect(zero).toBe(0);
    expect(await binderRow("PSA", "10")).toBeNull();

    // Decrement on nothing owned is a no-op returning 0.
    const { data: again, error: againErr } = await adjust(member, binderId, "PSA", "10", -1);
    expect(againErr).toBeNull();
    expect(again).toBe(0);
  });

  it("rejects a zero delta and a blank company/grade", async () => {
    const { error: zeroErr } = await adjust(member, binderId, "PSA", "10", 0);
    expect(zeroErr).not.toBeNull();
    const { error: blankCompany } = await adjust(member, binderId, " ", "10", 1);
    expect(blankCompany).not.toBeNull();
    const { error: blankGrade } = await adjust(member, binderId, "PSA", "", 1);
    expect(blankGrade).not.toBeNull();
  });

  it("refuses a non-member with ZB040", async () => {
    const { data, error } = await adjust(outsider, binderId, "PSA", "9", 1);
    expect(data).toBeNull();
    expect(error?.code).toBe("ZB040");
    expect(await binderRow("PSA", "9")).toBeNull();
  });

  it("refuses an archived binder with ZB041", async () => {
    const { error } = await adjust(member, archivedBinderId, "PSA", "9", 1);
    expect(error?.code).toBe("ZB041");
    const { data: rows } = await admin
      .from("user_graded_cards")
      .select("id")
      .eq("collection_id", archivedBinderId);
    expect(rows).toEqual([]);
  });

  it("refuses the caller's personal collection with ZB042", async () => {
    const { error } = await adjust(member, memberPersonalId, "PSA", "8", 1);
    expect(error?.code).toBe("ZB042");
    const { data: pers } = await admin
      .from("user_graded_cards")
      .select("quantity")
      .eq("collection_id", memberPersonalId)
      .eq("grading_company", "PSA")
      .eq("grade", "8")
      .single();
    expect(pers!.quantity).toBe(1); // unchanged
  });

  it("is not executable by anon (invariant #9)", async () => {
    const { data, error } = await adjust(anon, binderId, "PSA", "9", 1);
    expect(data).toBeNull();
    expect(error).not.toBeNull();
    // Permission denied at the EXECUTE grant, not the in-body ZB021 check.
    expect(error?.code).toBe("42501");
    expect(await binderRow("PSA", "9")).toBeNull();
  });
});
