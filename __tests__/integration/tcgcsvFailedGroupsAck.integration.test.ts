// DB-backed integration test for the failed-catalog-group acknowledgement path
// (migration 20261027000000).
//
// What this exists to protect
// ---------------------------
// tcgcsv_ingest_failed_groups rows clear ONLY when the group next ingests
// successfully, and the daily digest WARNs whenever the table has any rows —
// so a group failing for a standing benign reason produced a permanent WARN
// that masked the next real catalog failure. The fix is an operator ack that
// is PINNED to the error it judged and expires by itself when that error
// changes (the 20260721000000 outlier-review mechanism).
//
// Three things only a real Postgres + a real PostgREST client can answer, and
// all three are load-bearing:
//
//   1. The operator gate. Both RPCs are SECURITY DEFINER with an internal
//      profiles.is_operator check and NO role fallback — a definer function's
//      current_user is the OWNER, so an is_operator() role fallback would wave
//      through any caller. anon must not even hold EXECUTE; a signed-in
//      non-operator must hold EXECUTE and still be refused by the body.
//   2. The pin. Acking stores last_error as acknowledged_error; if the group
//      later fails a DIFFERENT way, the stored pin no longer matches and the
//      row is unacknowledged again. This is the property that makes ack safe:
//      an ack is a judgement about one specific failure, never a mute.
//   3. That the nightly ingest PRESERVES the ack. recordFailedGroup() in
//      pokemon-card-images-ingest upserts with onConflict:group_id and a fixed
//      column list that does not include the ack columns — the whole "no
//      ingest change is needed" claim rests on supabase-js's upsert touching
//      only the columns in the payload. This test drives the identical call,
//      so a supabase-js behaviour change here fails loudly instead of silently
//      un-acking every group on the next nightly run.
//
// NOT covered here, deliberately — and how it was verified instead
// ----------------------------------------------------------------
// The digest half (catalog_failed_groups counting UNACKNOWLEDGED rows only,
// the catalog_failed_groups_acknowledged metric, the reworded WARN, the sample
// ordering) is NOT reachable from this test: run_data_health_digest(boolean)
// is EXECUTE-revoked from public/anon/authenticated and was never granted to
// service_role (invariant #9 — it is cron-only), and granting it to make a
// test convenient would be a real weakening of that posture. Measured on the
// local stack: `set local role service_role; select run_data_health_digest(false)`
// → "permission denied for function run_data_health_digest".
// That half was verified instead by running the migration + a full ack /
// pin-expiry / re-ack / un-ack sequence through psql as postgres inside a
// transaction that was ROLLED BACK; the script lives beside this file at
// __tests__/integration/tcgcsvFailedGroupsAck.digest.sql and is re-runnable
// with:
//   docker exec -i supabase_db_<project> psql -U postgres -d postgres \
//     < __tests__/integration/tcgcsvFailedGroupsAck.digest.sql
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  failedGroupEffectivelyAcked,
  type FailedGroupAckFields,
} from "../../listing-admin/src/failedGroupAck";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping tcgcsvFailedGroupsAck.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("failed catalog group acknowledgement (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Negative ids: the real tcgcsv group ids are positive, so these can never
  // collide with live data, and they are fixed rather than random so a crashed
  // run is still cleaned up by the next beforeAll.
  const GROUP_ID = -999001;
  const OTHER_GROUP_ID = -999002;
  const ALL_IDS = [GROUP_ID, OTHER_GROUP_ID];
  const STAMP = Date.now();
  const PASSWORD = "test-password-1234";

  let admin: SupabaseClient;      // service_role — bypasses RLS
  let anon: SupabaseClient;       // logged out
  let plain: SupabaseClient;      // signed in, NOT an operator
  let operator: SupabaseClient;   // signed in, is_operator = true
  let plainId: string | null = null;
  let operatorId: string | null = null;

  const signUp = async (email: string): Promise<{ id: string; client: SupabaseClient }> => {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;
    const id = data.user?.id;
    if (!id) throw new Error(`createUser returned no id for ${email}`);
    const client = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: signInErr } = await client.auth.signInWithPassword({ email, password: PASSWORD });
    if (signInErr) throw signInErr;
    return { id, client };
  };

  const seedGroup = async (groupId: number, lastError: string) => {
    const { error } = await admin.from("tcgcsv_ingest_failed_groups").upsert(
      {
        group_id: groupId,
        name: `ack-test-${STAMP}`,
        ingest_run_date: new Date().toISOString().slice(0, 10),
        attempts: 1,
        max_attempts: 3,
        last_attempt_at: new Date().toISOString(),
        last_error: lastError,
      },
      { onConflict: "group_id" },
    );
    expect(error).toBeNull();
    // A fresh seed must start unacknowledged even if a previous run left ack
    // columns behind (upsert preserves them — that is the point of test #3).
    const { error: clearErr } = await admin
      .from("tcgcsv_ingest_failed_groups")
      .update({
        acknowledged_at: null,
        acknowledged_by: null,
        acknowledged_note: null,
        acknowledged_error: null,
      })
      .eq("group_id", groupId);
    expect(clearErr).toBeNull();
  };

  const rowFor = async (groupId: number) => {
    const { data, error } = await admin
      .from("tcgcsv_ingest_failed_groups")
      .select(
        "group_id, name, attempts, max_attempts, last_attempt_at, last_error, acknowledged_at, acknowledged_by, acknowledged_note, acknowledged_error",
      )
      .eq("group_id", groupId)
      .maybeSingle();
    expect(error).toBeNull();
    return data as Record<string, unknown> | null;
  };

  // The exact predicate the digest and the admin panel both use — imported
  // from the shared helper (listing-admin/src/failedGroupAck.ts) so this
  // opt-in test exercises the SAME code the always-on Vitest unit test does.
  const effectivelyAcked = (row: Record<string, unknown> | null): boolean =>
    row != null && failedGroupEffectivelyAcked(row as unknown as FailedGroupAckFields);

  beforeAll(async () => {
    if (!SERVICE_ROLE_KEY) {
      throw new Error("SUPABASE_SERVICE_ROLE_KEY is required (see this file's header).");
    }
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    await admin.from("tcgcsv_ingest_failed_groups").delete().in("group_id", ALL_IDS);

    const plainUser = await signUp(`ackplain${STAMP}@example.com`);
    plainId = plainUser.id;
    plain = plainUser.client;

    const opUser = await signUp(`ackop${STAMP}@example.com`);
    operatorId = opUser.id;
    operator = opUser.client;

    // service_role writes pass the profiles_guard_is_operator trigger
    // (20260805000000); an ordinary user promoting themselves does not.
    const { error: promoteErr } = await admin
      .from("profiles")
      .update({ is_operator: true })
      .eq("id", operatorId);
    expect(promoteErr).toBeNull();
    const { data: promoted } = await admin
      .from("profiles")
      .select("is_operator")
      .eq("id", operatorId)
      .maybeSingle();
    expect(promoted?.is_operator).toBe(true);
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    await admin.from("tcgcsv_ingest_failed_groups").delete().in("group_id", ALL_IDS);
    if (plainId) await admin.auth.admin.deleteUser(plainId);
    if (operatorId) await admin.auth.admin.deleteUser(operatorId);
  }, 60_000);

  beforeEach(async () => {
    await seedGroup(GROUP_ID, "plausibility: refused (group looks all-unpriced)");
  });

  describe("the operator gate", () => {
    it("refuses an anonymous caller outright (no EXECUTE at all)", async () => {
      const { error } = await anon.rpc("acknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
      });
      expect(error).not.toBeNull();
      expect(effectivelyAcked(await rowFor(GROUP_ID))).toBe(false);

      const { error: unackErr } = await anon.rpc("unacknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
      });
      expect(unackErr).not.toBeNull();
    });

    it("refuses a signed-in non-operator inside the function body", async () => {
      const { error } = await plain.rpc("acknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
      });
      expect(error).not.toBeNull();
      // The body's own raise, not a permission error — the non-operator DOES
      // hold EXECUTE (invariant #9 client-surface exception).
      expect(String(error?.message)).toContain("operator only");
      expect(effectivelyAcked(await rowFor(GROUP_ID))).toBe(false);

      const { error: unackErr } = await plain.rpc("unacknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
      });
      expect(unackErr).not.toBeNull();
      expect(String(unackErr?.message)).toContain("operator only");
    });

    it("keeps the table itself operator-only to read", async () => {
      const { data: anonRows } = await anon
        .from("tcgcsv_ingest_failed_groups")
        .select("group_id, acknowledged_at")
        .eq("group_id", GROUP_ID);
      expect(anonRows ?? []).toHaveLength(0);

      const { data: plainRows } = await plain
        .from("tcgcsv_ingest_failed_groups")
        .select("group_id, acknowledged_at")
        .eq("group_id", GROUP_ID);
      expect(plainRows ?? []).toHaveLength(0);
    });

    it("raises on a group that is not in the table", async () => {
      const { error } = await operator.rpc("acknowledge_failed_catalog_group", {
        p_group_id: -12345678,
      });
      expect(error).not.toBeNull();
      expect(String(error?.message)).toContain("no failed group");

      const { error: unackErr } = await operator.rpc("unacknowledge_failed_catalog_group", {
        p_group_id: -12345678,
      });
      expect(unackErr).not.toBeNull();
      expect(String(unackErr?.message)).toContain("no failed group");
    });
  });

  describe("the ack and its pin", () => {
    it("pins the CURRENT last_error and stamps the operator", async () => {
      const before = await rowFor(GROUP_ID);
      const { error } = await operator.rpc("acknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
        p_note: "known benign: tcgcsv dropped this set",
      });
      expect(error).toBeNull();

      const row = await rowFor(GROUP_ID);
      expect(row?.acknowledged_at).not.toBeNull();
      expect(row?.acknowledged_by).toBe(operatorId);
      expect(row?.acknowledged_note).toBe("known benign: tcgcsv dropped this set");
      // The pin is the error that was judged — not a copy made later.
      expect(row?.acknowledged_error).toBe(before?.last_error);
      expect(effectivelyAcked(row)).toBe(true);
    });

    it("acks with no note (the admin panel's note-less button)", async () => {
      const { error } = await operator.rpc("acknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
      });
      expect(error).toBeNull();
      const row = await rowFor(GROUP_ID);
      expect(row?.acknowledged_note).toBeNull();
      expect(effectivelyAcked(row)).toBe(true);
    });

    it("expires the ack when the group starts failing a DIFFERENT way", async () => {
      await operator.rpc("acknowledge_failed_catalog_group", { p_group_id: GROUP_ID });
      expect(effectivelyAcked(await rowFor(GROUP_ID))).toBe(true);

      // A later nightly run records a different failure.
      const { error: mutErr } = await admin
        .from("tcgcsv_ingest_failed_groups")
        .update({ last_error: `group_${GROUP_ID}_prices_fetch: 502 Bad Gateway` })
        .eq("group_id", GROUP_ID);
      expect(mutErr).toBeNull();

      const row = await rowFor(GROUP_ID);
      // The ack columns are untouched — nothing "unacks" the row. It is the
      // PIN no longer matching that makes it count again.
      expect(row?.acknowledged_at).not.toBeNull();
      expect(row?.acknowledged_error).not.toBe(row?.last_error);
      expect(effectivelyAcked(row)).toBe(false);

      // Re-acking judges the new error and pins that instead.
      const { error: reackErr } = await operator.rpc("acknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
      });
      expect(reackErr).toBeNull();
      const reacked = await rowFor(GROUP_ID);
      expect(reacked?.acknowledged_error).toBe(reacked?.last_error);
      expect(effectivelyAcked(reacked)).toBe(true);
    });

    it("un-acks by clearing all four columns", async () => {
      await operator.rpc("acknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
        p_note: "temporary",
      });
      expect(effectivelyAcked(await rowFor(GROUP_ID))).toBe(true);

      const { error } = await operator.rpc("unacknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
      });
      expect(error).toBeNull();

      const row = await rowFor(GROUP_ID);
      expect(row?.acknowledged_at).toBeNull();
      expect(row?.acknowledged_by).toBeNull();
      expect(row?.acknowledged_note).toBeNull();
      expect(row?.acknowledged_error).toBeNull();
      expect(effectivelyAcked(row)).toBe(false);
    });
  });

  describe("durability against the nightly ingest", () => {
    it("survives recordFailedGroup()'s upsert when the failure repeats", async () => {
      await operator.rpc("acknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
        p_note: "must survive",
      });
      const acked = await rowFor(GROUP_ID);
      expect(effectivelyAcked(acked)).toBe(true);

      // Byte-for-byte the call pokemon-card-images-ingest makes: onConflict on
      // group_id with a FIXED column set that excludes the ack columns. If
      // supabase-js ever widened an upsert to null out unlisted columns, this
      // is where it would show up — and the symptom in prod would be every
      // acknowledged group silently re-alarming after the nightly run.
      const { error } = await admin.from("tcgcsv_ingest_failed_groups").upsert(
        {
          group_id: GROUP_ID,
          name: `ack-test-${STAMP}`,
          ingest_run_date: new Date().toISOString().slice(0, 10),
          attempts: 1,
          max_attempts: 3,
          last_attempt_at: new Date().toISOString(),
          last_error: acked?.last_error as string,
        },
        { onConflict: "group_id" },
      );
      expect(error).toBeNull();

      const after = await rowFor(GROUP_ID);
      expect(after?.acknowledged_note).toBe("must survive");
      expect(after?.acknowledged_by).toBe(operatorId);
      expect(effectivelyAcked(after)).toBe(true);
    });

    it("drops the ack with the row when the group finally ingests cleanly", async () => {
      await operator.rpc("acknowledge_failed_catalog_group", { p_group_id: GROUP_ID });
      expect(effectivelyAcked(await rowFor(GROUP_ID))).toBe(true);

      // Success path: the ingest DELETEs the row. A group that recovers and
      // later fails again must come back as a fresh, unacknowledged WARN.
      const { error } = await admin
        .from("tcgcsv_ingest_failed_groups")
        .delete()
        .eq("group_id", GROUP_ID);
      expect(error).toBeNull();
      expect(await rowFor(GROUP_ID)).toBeNull();

      await seedGroup(GROUP_ID, "shape_mismatch: products payload failed validation");
      expect(effectivelyAcked(await rowFor(GROUP_ID))).toBe(false);
    });
  });

  describe("the admin panel's read", () => {
    it("lets an operator read every ack column back through PostgREST", async () => {
      await operator.rpc("acknowledge_failed_catalog_group", {
        p_group_id: GROUP_ID,
        p_note: "visible to the panel",
      });
      // The exact select list AdminPage's admin-failed-groups query uses —
      // the table grant is table-wide, so a missing column here would mean the
      // migration never landed rather than a grant problem.
      const { data, error } = await operator
        .from("tcgcsv_ingest_failed_groups")
        .select(
          "group_id, name, attempts, max_attempts, last_attempt_at, last_error, acknowledged_at, acknowledged_by, acknowledged_note, acknowledged_error",
        )
        .eq("group_id", GROUP_ID)
        .maybeSingle();
      expect(error).toBeNull();
      expect(data?.group_id).toBe(GROUP_ID);
      expect(data?.acknowledged_note).toBe("visible to the panel");
      expect(effectivelyAcked(data as Record<string, unknown>)).toBe(true);
    });
  });
});
