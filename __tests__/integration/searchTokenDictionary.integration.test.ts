// DB-backed integration test for the catalog name-token dictionary and its
// typo-correction RPC (migration 20261064000000, fuzzy search phase 2).
//
// The client half is pure and Vitest-covered (listing-admin/src/
// searchSuggest.test.ts, with supabase mocked). What only a real Postgres can
// answer is (a) whether the correction actually works against a real
// dictionary and (b) the access posture, which is unusual here and easy to get
// backwards:
//
//   1. suggest_search_tokens() IS anon-callable — catalog search is public, so
//      the fallback that rescues a misspelled search has to be too. It is a
//      DELIBERATE invariant-#9 client-surface exception, exactly like
//      log_zero_result_search().
//   2. pokemon_card_name_tokens is NOT readable by anon or by a signed-in
//      non-operator. RLS is enabled with no policies AND the legacy blanket
//      table grants (20260717000000) are revoked, so a direct select is a hard
//      permission error, not an empty list.
//   3. refresh_card_name_tokens() is cron-only — no client role keeps EXECUTE.
//   4. A word that IS in the catalog is never "corrected" (mew, ex), nothing
//      under 4 characters is corrected at all, and the input is capped at 8
//      elements so an anon caller cannot make it do unbounded work.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start` (+ `supabase migration up`)
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key from `supabase status`> \
//      npm run test:integration
//
// Assumes the local database holds the real catalog (the dictionary is built
// from pokemon_card_images.name). The correction cases below are the ones the
// design was measured on; a catalog missing those cards will fail them.

import { createClient, SupabaseClient } from "@supabase/supabase-js";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping searchTokenDictionary.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("catalog name-token dictionary (integration)", () => {
  const SUPABASE_URL = (process.env.SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/$/, "");
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const STAMP = Date.now();

  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let user: SupabaseClient;
  let userId: string | null = null;

  type SuggestRow = { original: string; suggestion: string };

  const suggest = async (client: SupabaseClient, tokens: string[]) => {
    const { data, error } = await client.rpc("suggest_search_tokens", { p_tokens: tokens });
    expect(error).toBeNull();
    return (data ?? []) as SuggestRow[];
  };

  const suggestionFor = (rows: SuggestRow[], token: string) =>
    rows.find((r) => r.original === token)?.suggestion ?? null;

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

    // A signed-in NON-operator: allowed to search, not allowed to read the
    // dictionary table.
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: `zztok${STAMP}@example.com`,
      password: "test-password-1234",
      email_confirm: true,
    });
    if (createErr) throw createErr;
    userId = created.user?.id ?? null;

    user = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: signInErr } = await user.auth.signInWithPassword({
      email: `zztok${STAMP}@example.com`,
      password: "test-password-1234",
    });
    if (signInErr) throw signInErr;
  }, 60_000);

  afterAll(async () => {
    if (admin && userId) await admin.auth.admin.deleteUser(userId);
  }, 60_000);

  describe("the dictionary itself", () => {
    it("is populated from the catalog", async () => {
      const { count, error } = await admin
        .from("pokemon_card_name_tokens")
        .select("*", { count: "exact", head: true });
      expect(error).toBeNull();
      // ~4,755 on the real 32,828-row catalog. A floor, not an equality — the
      // catalog grows.
      expect(count ?? 0).toBeGreaterThan(1000);
    });

    it("keeps 1-character tokens, which exist to be recognised rather than suggested", async () => {
      // A dictionary missing "v" would try to CORRECT "v" — the exact-match
      // check is what stops that, and it needs the row.
      const { data, error } = await admin
        .from("pokemon_card_name_tokens")
        .select("token")
        .eq("token", "v")
        .maybeSingle();
      expect(error).toBeNull();
      expect(data?.token).toBe("v");
    });

    it("returns exactly the number of rows it wrote", async () => {
      // Read-after-write, both AFTER the rebuild — deliberately not "the count
      // is the same as before", which is a race: the other suites in this
      // folder run in parallel and insert transient pokemon_card_images rows,
      // so the dictionary legitimately changes size between two refreshes.
      // Nothing rewrites this table except the refresh itself, so the count is
      // stable once it has committed.
      const { data: n, error } = await admin.rpc("refresh_card_name_tokens");
      expect(error).toBeNull();
      const after = await admin
        .from("pokemon_card_name_tokens")
        .select("*", { count: "exact", head: true });
      expect(after.error).toBeNull();
      expect(n).toBe(after.count);
      expect(n).toBeGreaterThan(1000);
    }, 60_000);
  });

  describe("suggest_search_tokens()", () => {
    it("corrects a misspelled Pokémon name", async () => {
      const rows = await suggest(anon, ["charizrd"]);
      expect(suggestionFor(rows, "charizrd")).toBe("charizard");
    });

    it("corrects the rest of the measured battery", async () => {
      const rows = await suggest(anon, [
        "blastoice",
        "rayquayza",
        "gardevior",
        "greninga",
        "dragapolt",
        "mewtow",
        "umbrion",
      ]);
      expect(suggestionFor(rows, "blastoice")).toBe("blastoise");
      expect(suggestionFor(rows, "rayquayza")).toBe("rayquaza");
      expect(suggestionFor(rows, "gardevior")).toBe("gardevoir");
      expect(suggestionFor(rows, "greninga")).toBe("greninja");
      expect(suggestionFor(rows, "dragapolt")).toBe("dragapult");
      expect(suggestionFor(rows, "mewtow")).toBe("mewtwo");
      expect(suggestionFor(rows, "umbrion")).toBe("umbreon");
    });

    it("leaves a word that IS in the catalog alone", async () => {
      // "mew" and "ex" are real catalog words. Correcting them would break
      // searches that work today — the one thing this feature must not do.
      const rows = await suggest(anon, ["mew", "ex", "charizard", "eevee"]);
      expect(rows).toEqual([]);
    });

    it("refuses to guess at anything under 4 characters", async () => {
      // "vmx" has a plausible neighbour ("vmax") and is still refused: below
      // four characters there are too many neighbours for a guess to be a
      // correction.
      const rows = await suggest(anon, ["vmx", "chr", "xyz"]);
      expect(rows).toEqual([]);
    });

    it("emits nothing for a word with no plausible neighbour", async () => {
      const rows = await suggest(anon, ["qqqqzzzzwwww"]);
      expect(rows).toEqual([]);
    });

    it("caps the input at 8 elements", async () => {
      // Bounded work on an anon-callable endpoint: the 9th element is ignored
      // even though it is perfectly correctable on its own.
      const filler = ["aaaa", "bbbb", "cccc", "dddd", "eeee", "ffff", "gggg", "hhhh"];
      const rows = await suggest(anon, [...filler, "charizrd"]);
      expect(suggestionFor(rows, "charizrd")).toBeNull();
      // Same token, inside the cap, does come back.
      const ok = await suggest(anon, ["charizrd"]);
      expect(suggestionFor(ok, "charizrd")).toBe("charizard");
    });

    it("tolerates null and empty input", async () => {
      expect(await suggest(anon, [])).toEqual([]);
      const { error } = await anon.rpc("suggest_search_tokens", { p_tokens: null });
      expect(error).toBeNull();
    });

    it("is callable by a signed-in user too", async () => {
      const rows = await suggest(user, ["charizrd"]);
      expect(suggestionFor(rows, "charizrd")).toBe("charizard");
    });
  });

  describe("the access posture (invariant #9)", () => {
    it("hides the dictionary table from anon", async () => {
      const { error } = await anon.from("pokemon_card_name_tokens").select("token").limit(1);
      // RLS with no policy AND no table grant: a hard permission error, not an
      // empty list. Either would be safe; this asserts the stricter one we
      // actually shipped, so a future re-grant is noticed.
      expect(error).not.toBeNull();
    });

    it("hides the dictionary table from a signed-in non-operator", async () => {
      const { error } = await user.from("pokemon_card_name_tokens").select("token").limit(1);
      expect(error).not.toBeNull();
    });

    it("refuses a direct write from anon", async () => {
      const { error } = await anon
        .from("pokemon_card_name_tokens")
        .insert({ token: `zztok${STAMP}`, freq: 1 });
      expect(error).not.toBeNull();
    });

    it("keeps the refresh function off the client", async () => {
      const { error: anonErr } = await anon.rpc("refresh_card_name_tokens");
      expect(anonErr).not.toBeNull();
      const { error: userErr } = await user.rpc("refresh_card_name_tokens");
      expect(userErr).not.toBeNull();
    });
  });

});
