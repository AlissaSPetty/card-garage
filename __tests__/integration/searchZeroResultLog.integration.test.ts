// DB-backed integration test for the zero-result search log
// (migration 20261002000000).
//
// The client half is pure and Vitest-covered (searchTelemetry.test.ts, with
// supabase mocked). What only a real Postgres can answer is the security
// posture — and this table is unusual for the project, because it is the ONLY
// write path reachable by an anonymous browser. Everything below is about
// keeping that hole exactly the size it was designed to be:
//
//   1. anon CAN call log_zero_result_search() — anonymous browsing is the case
//      most likely to be a first-time user failing to find their card, so a
//      signed-in-only log would miss the population it exists to measure,
//   2. anon and a signed-in non-operator CANNOT read the table or the admin
//      view back, and CANNOT insert into / update / delete the table directly
//      (20260717000000 grants table privileges broadly, so RLS is the only
//      gate — a missing policy here is a public data leak, not a 404),
//   3. repeat reports INCREMENT a counter rather than adding rows, which is
//      the whole reason this is an aggregate table and not an event log,
//   4. over-long input is truncated rather than rejected, and blank input is
//      a no-op,
//   5. the prune function is cron-only (invariant #9) and actually deletes by
//      last_seen_at.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping searchZeroResultLog.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("zero-result search log (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const STAMP = Date.now();
  const Q = (suffix: string) => `zzlog${STAMP} ${suffix}`;

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let user: SupabaseClient;
  let userEmail: string;
  let userId: string | null = null;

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

    // A signed-in NON-operator: the role that must be able to search but must
    // not be able to read what everyone else searched for.
    userEmail = `zzlog${STAMP}@example.com`;
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: userEmail,
      password: "test-password-1234",
      email_confirm: true,
    });
    if (createErr) throw createErr;
    userId = created.user?.id ?? null;

    user = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: signInErr } = await user.auth.signInWithPassword({
      email: userEmail,
      password: "test-password-1234",
    });
    if (signInErr) throw signInErr;
  }, 60_000);

  afterAll(async () => {
    if (!admin) return;
    await admin
      .from("search_zero_result_queries")
      .delete()
      .like("query_normalized", `zzlog${STAMP}%`);
    if (userId) await admin.auth.admin.deleteUser(userId);
  }, 60_000);

  const rowFor = async (normalized: string) => {
    const { data, error } = await admin
      .from("search_zero_result_queries")
      .select("*")
      .eq("query_normalized", normalized)
      .maybeSingle();
    expect(error).toBeNull();
    return data as Record<string, unknown> | null;
  };

  describe("the anon write path", () => {
    it("lets an anonymous visitor report a failed search", async () => {
      const q = Q("charizard 999/165");
      const { error } = await anon.rpc("log_zero_result_search", {
        p_query: q,
        p_parsed_name: `zzlog${STAMP} charizard`,
        p_parsed_number: 999,
        p_parsed_set_total: 165,
      });
      expect(error).toBeNull();

      const row = await rowFor(q);
      expect(row).not.toBeNull();
      expect(row!.hits).toBe(1);
      // The parse rides along — without it a parser bug looks identical to a
      // genuine catalog gap.
      expect(row!.parsed_number).toBe(999);
      expect(row!.parsed_set_total).toBe(165);
    });

    it("increments a counter on a repeat instead of adding a row", async () => {
      const q = Q("repeat me");
      for (let i = 0; i < 3; i++) {
        const { error } = await anon.rpc("log_zero_result_search", { p_query: q });
        expect(error).toBeNull();
      }

      const { data, error } = await admin
        .from("search_zero_result_queries")
        .select("hits")
        .eq("query_normalized", q);
      expect(error).toBeNull();
      // One row, three hits — the property that keeps search traffic off the
      // disk-growth curve.
      expect(data).toHaveLength(1);
      expect((data as { hits: number }[])[0].hits).toBe(3);
    });

    it("normalizes case and whitespace into one row", async () => {
      const base = Q("Case Folding");
      await anon.rpc("log_zero_result_search", { p_query: base });
      await anon.rpc("log_zero_result_search", { p_query: `  ${base.toUpperCase()}   ` });

      const row = await rowFor(base.toLowerCase());
      expect(row).not.toBeNull();
      expect(row!.hits).toBe(2);
    });

    it("truncates an over-long query rather than failing the call", async () => {
      const q = `${Q("long")}${"x".repeat(200)}`;
      const { error } = await anon.rpc("log_zero_result_search", { p_query: q });
      expect(error).toBeNull();

      const { data } = await admin
        .from("search_zero_result_queries")
        .select("query_normalized")
        .like("query_normalized", `zzlog${STAMP} long%`);
      expect(data).toHaveLength(1);
      expect((data as { query_normalized: string }[])[0].query_normalized).toHaveLength(80);
    });

    it("treats blank input as a no-op", async () => {
      const { error } = await anon.rpc("log_zero_result_search", { p_query: "   " });
      expect(error).toBeNull();

      const { count } = await admin
        .from("search_zero_result_queries")
        .select("*", { count: "exact", head: true })
        .eq("query_normalized", "");
      expect(count).toBe(0);
    });
  });

  describe("what the write path must NOT open up", () => {
    it("hides every row from anon", async () => {
      const { data, error } = await anon.from("search_zero_result_queries").select("*");
      // RLS with no anon SELECT policy: zero rows, not an error.
      expect(error).toBeNull();
      expect(data).toEqual([]);
    });

    it("hides every row from a signed-in non-operator", async () => {
      const { data, error } = await user.from("search_zero_result_queries").select("*");
      expect(error).toBeNull();
      expect(data).toEqual([]);
    });

    it("hides the admin view from a non-operator", async () => {
      const { data, error } = await user.from("admin_search_zero_results").select("*");
      expect(error).toBeNull();
      expect(data).toEqual([]);
    });

    it("refuses a direct insert, so the function stays the only writer", async () => {
      const { error } = await anon
        .from("search_zero_result_queries")
        .insert({ query_normalized: Q("direct"), query_sample: "direct" });
      // No INSERT policy → RLS refuses. Table privileges are granted broadly by
      // 20260717000000, so this assertion is the actual gate.
      expect(error).not.toBeNull();
    });

    it("refuses a direct update of the counter", async () => {
      const q = Q("charizard 999/165");
      const { error } = await anon
        .from("search_zero_result_queries")
        .update({ hits: 999999 })
        .eq("query_normalized", q);
      // No UPDATE policy: either an explicit error or zero rows matched — what
      // matters is that the stored count is untouched.
      const row = await rowFor(q);
      expect(row!.hits).not.toBe(999999);
      void error;
    });

    it("refuses a delete", async () => {
      const q = Q("charizard 999/165");
      await anon.from("search_zero_result_queries").delete().eq("query_normalized", q);
      expect(await rowFor(q)).not.toBeNull();
    });

    it("keeps the prune function off the client (invariant #9)", async () => {
      const { error: anonErr } = await anon.rpc("prune_search_zero_result_queries", {
        p_keep_days: 0,
      });
      expect(anonErr).not.toBeNull();

      const { error: userErr } = await user.rpc("prune_search_zero_result_queries", {
        p_keep_days: 0,
      });
      expect(userErr).not.toBeNull();
    });
  });

  describe("operator read + retention", () => {
    it("shows an operator the rows, flagging the ones with a parsed number", async () => {
      // is_operator() falls back to the role for service_role callers.
      const { data, error } = await admin
        .from("admin_search_zero_results")
        .select("*")
        .like("query_normalized", `zzlog${STAMP}%`);
      expect(error).toBeNull();
      expect((data ?? []).length).toBeGreaterThan(0);

      const withNumber = (data as Record<string, unknown>[]).find(
        (r) => r.query_normalized === Q("charizard 999/165"),
      );
      expect(withNumber?.parse_split_a_number).toBe(true);

      const withoutNumber = (data as Record<string, unknown>[]).find(
        (r) => r.query_normalized === Q("repeat me"),
      );
      expect(withoutNumber?.parse_split_a_number).toBe(false);
    });

    it("prunes by last_seen_at", async () => {
      const q = Q("stale row");
      await anon.rpc("log_zero_result_search", { p_query: q });
      // Age the row past any sane retention window.
      const { error: ageErr } = await admin
        .from("search_zero_result_queries")
        .update({ last_seen_at: "2020-01-01T00:00:00Z" })
        .eq("query_normalized", q);
      expect(ageErr).toBeNull();

      const { error } = await admin.rpc("prune_search_zero_result_queries", { p_keep_days: 30 });
      expect(error).toBeNull();

      expect(await rowFor(q)).toBeNull();
      // A fresh row from this run survives the same prune.
      expect(await rowFor(Q("repeat me"))).not.toBeNull();
    });
  });
});
