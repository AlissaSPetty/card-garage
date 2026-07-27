// DB-backed end-to-end test for magic-link password setup (2026-07-27).
//
// The unit suites for AuthPage / ResetPasswordPage / AccountPasswordSection mock
// supabase-js, so they prove the components react correctly to a *described*
// GoTrue. They cannot prove the description is true. This file closes that gap by
// driving the real thing: a real passwordless account, a real recovery link
// fetched over HTTP, and real `updateUser` calls against a local GoTrue running
// this repo's supabase/config.toml.
//
// Everything asserted here is load-bearing for the feature:
//
//   * The recovery flow is supabase-js's default IMPLICIT grant — a valid link
//     lands as `#access_token=…&type=recovery` and `?code=` never occurs.
//     ResetPasswordPage detects its arrival state from exactly that shape, so if
//     GoTrue (or a future `flowType: "pkce"`) changed it, the page would break in
//     a way no mocked test could see.
//   * A passwordless account and a wrong password are INDISTINGUISHABLE
//     (`invalid_credentials` both times). That is what lets AuthPage's failed
//     sign-in hint stay generic instead of becoming an account-existence oracle.
//   * `secure_password_change = true` does NOT block the recovery session or a
//     recently-authenticated one, which is why AccountPasswordSection tries the
//     direct call first and treats the reauthentication nonce as a safety net.
//   * The server's minimum password length equals MIN_PASSWORD_LENGTH, and the
//     `code` values in ERROR_CODE_MAP are the codes GoTrue actually emits — the
//     map is keyed by code precisely so it survives GoTrue message rewording, and
//     that only holds if the keys are right.
//
// Opt-in only (never runs under plain `npm test` / CI):
//   1. `supabase start`
//   2. RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local service_role key from `supabase status`> \
//      npm run test:integration
//
// IMPORTANT — a running stack does NOT pick up supabase/config.toml edits. The
// auth settings this file asserts (site_url, minimum_password_length,
// secure_password_change) are baked into the GoTrue container at start. If these
// tests fail on config grounds, `supabase stop && supabase start` first; the
// failure messages below say so where it is the likely cause.

import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  ERROR_CODE_MAP,
  MIN_PASSWORD_LENGTH,
  friendlyError,
} from "../../listing-admin/src/authErrors";

const RUN = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const describeIfEnabled = RUN ? describe : describe.skip;

if (!RUN) {
  // eslint-disable-next-line no-console
  console.log(
    "Skipping magicLinkPasswordSetup.integration.test.ts — set RUN_DB_INTEGRATION_TESTS=1 to run against local Supabase.",
  );
}

describeIfEnabled("magic-link password setup (integration)", () => {
  const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ANON_KEY =
    process.env.SUPABASE_ANON_KEY ??
    // Fixed, non-secret local demo anon key (`supabase status`).
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

  // Where the app's recovery link is expected to land. Mirrors
  // supabase/config.toml's site_url + the /reset-password redirect the app asks
  // for; GoTrue silently falls back to site_url when a redirect is not in the
  // allow-list, which is the bug the config.toml fix in this feature addressed.
  const APP_ORIGIN = process.env.APP_ORIGIN ?? "http://localhost:5174";
  const RESET_URL = `${APP_ORIGIN}/reset-password`;

  let admin: SupabaseClient;
  /** Every user created here, torn down in afterAll. */
  const createdUserIds: string[] = [];

  /** A fresh, session-less client — one per sign-in so sessions never bleed. */
  function anonClient(): SupabaseClient {
    return createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  /**
   * Create an account in the state a magic-link sign-up leaves behind: email
   * confirmed, and no password the user could possibly know.
   *
   * Note what GoTrue actually does, since it is not what "no password" suggests:
   * `createUser` without a `password` still writes a 60-char bcrypt hash to
   * `auth.users.encrypted_password` — of an unguessable value, not of the empty
   * string (verified in-browser 2026-07-27: the column is non-empty, `crypt('',
   * hash)` does not match, and signing in with an empty password is refused).
   * The app's own magic-link path (`signInWithOtp` in AuthPage) produces exactly
   * the same shape, so this fixture is faithful — but any test that tries to
   * assert passwordlessness by inspecting that column will be misled. The only
   * observable signal is the one asserted below: every password fails with
   * `invalid_credentials`.
   */
  async function createPasswordlessUser(label: string): Promise<string> {
    const email = `mlpw-${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
    });
    if (error) throw error;
    createdUserIds.push(data.user!.id);
    return email;
  }

  /** Generate a recovery link the same way the emailed one is built. */
  async function recoveryLink(email: string) {
    const { data, error } = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: { redirectTo: RESET_URL },
    });
    if (error) throw error;
    return data.properties!;
  }

  /**
   * Follow a verify link exactly as a browser does — WITHOUT following the
   * redirect — and return the Location it hands back. This is the raw material
   * ResetPasswordPage reads off `window.location.hash`.
   *
   * Note this CONSUMES the link (single use), so a link fetched here cannot also
   * be used with verifyOtp.
   */
  async function followVerifyLink(actionLink: string): Promise<URL> {
    const res = await fetch(actionLink, { redirect: "manual" });
    expect(res.status).toBe(303);
    const location = res.headers.get("location");
    expect(location).toBeTruthy();
    return new URL(location!);
  }

  function hashParams(location: URL): URLSearchParams {
    return new URLSearchParams(location.hash.replace(/^#/, ""));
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
  });

  afterAll(async () => {
    if (!admin) return;
    for (const id of createdUserIds) {
      await admin.auth.admin.deleteUser(id);
    }
  });

  // ---------------------------------------------------------------------------
  // 1. The starting state: an account with no password, and no way to detect it
  // ---------------------------------------------------------------------------

  describe("a passwordless account is indistinguishable from a wrong password", () => {
    it("returns invalid_credentials for BOTH, with identical copy", async () => {
      const passwordless = await createPasswordlessUser("nopw");

      // Account that DOES have a password, signed in with the wrong one.
      const withPassword = await createPasswordlessUser("haspw");
      const id = createdUserIds[createdUserIds.length - 1];
      const { error: setErr } = await admin.auth.admin.updateUserById(id, {
        password: "correct-horse-battery",
      });
      if (setErr) throw setErr;

      const noPasswordAttempt = await anonClient().auth.signInWithPassword({
        email: passwordless,
        password: "anything-at-all-1",
      });
      const wrongPasswordAttempt = await anonClient().auth.signInWithPassword({
        email: withPassword,
        password: "definitely-not-it-1",
      });

      expect(noPasswordAttempt.data.session).toBeNull();
      expect(wrongPasswordAttempt.data.session).toBeNull();

      // The whole no-enumeration argument in one assertion: same code, same
      // message, same status. Nothing here tells a caller which account exists,
      // or which one merely lacks a password.
      const a = noPasswordAttempt.error!;
      const b = wrongPasswordAttempt.error!;
      expect(a.code).toBe("invalid_credentials");
      expect(b.code).toBe("invalid_credentials");
      expect(a.message).toBe(b.message);
      expect(a.status).toBe(b.status);

      // ...and both render as the same user-facing string, so the UI cannot leak
      // the distinction either.
      expect(friendlyError(a.message, a.code)).toBe(friendlyError(b.message, b.code));
      expect(friendlyError(a.message, a.code)).toBe(ERROR_CODE_MAP.invalid_credentials);
    });

    it("resetPasswordForEmail reports success for an address with no account", async () => {
      // AuthPage's "Forgot password?" shows "check your email" unconditionally
      // because GoTrue itself refuses to distinguish. If this ever starts
      // erroring, that copy becomes a lie AND an enumeration oracle.
      const { error } = await anonClient().auth.resetPasswordForEmail(
        `definitely-nobody-${Date.now()}@example.com`,
        { redirectTo: RESET_URL },
      );
      expect(error).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Link arrival shapes — the contract ResetPasswordPage's phase detection reads
  // ---------------------------------------------------------------------------

  describe("recovery link arrival shape", () => {
    it("lands on the app's /reset-password route (config.toml allow-list honored)", async () => {
      const email = await createPasswordlessUser("redirect");
      const link = await recoveryLink(email);
      const location = await followVerifyLink(link.action_link);

      // A redirectTo outside additional_redirect_urls does not error — GoTrue
      // silently falls back to site_url. That fallback is exactly why the flow
      // was untestable locally before this feature fixed config.toml, so assert
      // the real destination rather than trusting the request.
      expect(`${location.origin}${location.pathname}`).toBe(RESET_URL);
    });

    it("is an IMPLICIT grant: #access_token=…&type=recovery, never ?code=", async () => {
      const email = await createPasswordlessUser("implicit");
      const link = await recoveryLink(email);
      const location = await followVerifyLink(link.action_link);
      const hash = hashParams(location);

      expect(hash.get("access_token")).toBeTruthy();
      expect(hash.get("refresh_token")).toBeTruthy();
      expect(hash.get("type")).toBe("recovery");

      // PKCE would put a `code` in the QUERY string and no tokens in the hash.
      // ResetPasswordPage has no `?code=` branch at all, and this is the check
      // that keeps that omission honest.
      expect(location.searchParams.get("code")).toBeNull();

      // ResetPasswordPage's own synchronous hash sniff must classify this as a
      // recovery arrival ("Verifying your link…" rather than "Checking your
      // session…"). Same regex as the component.
      expect(/access_token=|type=recovery/.test(location.hash)).toBe(true);
      // ...and find no error code, so it awaits getSession() instead of
      // short-circuiting to the invalid panel.
      expect(hash.get("error_code") ?? hash.get("error")).toBeNull();
    });

    it("a reused link comes back as #error_code=otp_expired with the hash intact", async () => {
      const email = await createPasswordlessUser("reuse");
      const link = await recoveryLink(email);

      await followVerifyLink(link.action_link); // consumes it
      const second = await followVerifyLink(link.action_link);
      const hash = hashParams(second);

      // The error arrives in the HASH (it is also mirrored in the query string).
      // ResetPasswordPage reads the hash synchronously on first render, which is
      // race-free only because supabase-js leaves it intact on this path — there
      // is no session for it to exchange.
      expect(hash.get("error_code")).toBe("otp_expired");
      expect(hash.get("error")).toBe("access_denied");
      expect(friendlyError("", "otp_expired")).toBe(ERROR_CODE_MAP.otp_expired);
    });

    it("an expired/invalid token yields no session, so the page shows the invalid panel", async () => {
      const email = await createPasswordlessUser("badtoken");
      const link = await recoveryLink(email);
      const client = anonClient();

      const { data, error } = await client.auth.verifyOtp({
        token_hash: `${link.hashed_token}-tampered`,
        type: "recovery",
      });
      expect(data.session).toBeNull();
      expect(error).not.toBeNull();

      // Belt and braces: the page resolves phase via getSession(), which must
      // agree there is nothing to reset with.
      const { data: sessionData } = await client.auth.getSession();
      expect(sessionData.session).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // 3. The end-to-end journey this feature exists to make possible
  // ---------------------------------------------------------------------------

  describe("end-to-end: magic-link account gains a password", () => {
    it("recovery link → set password → sign in with it, and magic link still works", async () => {
      const email = await createPasswordlessUser("e2e");
      const userId = createdUserIds[createdUserIds.length - 1];
      const password = "chosen-at-reset-01";

      // Precondition: the account genuinely cannot sign in with a password yet.
      const before = await anonClient().auth.signInWithPassword({ email, password });
      expect(before.data.session).toBeNull();
      expect(before.error!.code).toBe("invalid_credentials");

      // --- Click the emailed link. -----------------------------------------
      const link = await recoveryLink(email);
      const location = await followVerifyLink(link.action_link);
      const hash = hashParams(location);

      // --- What supabase-js does with that hash on the /reset-password route.
      const client = anonClient();
      const { data: sessionData, error: sessionError } = await client.auth.setSession({
        access_token: hash.get("access_token")!,
        refresh_token: hash.get("refresh_token")!,
      });
      expect(sessionError).toBeNull();
      expect(sessionData.session).not.toBeNull();
      expect(sessionData.user!.id).toBe(userId);

      // --- The form submit. ------------------------------------------------
      // secure_password_change = true is ON here, and this still succeeds with
      // no nonce: the recovery session counts as freshly authenticated. It has
      // to — a magic-link user has no old password to re-verify, so if GoTrue
      // ever demanded one the feature would be unreachable by design.
      const { error: updateError } = await client.auth.updateUser({ password });
      expect(updateError).toBeNull();

      // --- The payoff: password sign-in now works. --------------------------
      const after = await anonClient().auth.signInWithPassword({ email, password });
      expect(after.error).toBeNull();
      expect(after.data.session).not.toBeNull();
      expect(after.data.user!.id).toBe(userId);

      // --- And the original way in is not taken away. -----------------------
      const { data: magic } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });
      const magicClient = anonClient();
      const { data: magicData, error: magicError } = await magicClient.auth.verifyOtp({
        token_hash: magic.properties!.hashed_token,
        type: "magiclink",
      });
      expect(magicError).toBeNull();
      expect(magicData.session).not.toBeNull();
      expect(magicData.user!.id).toBe(userId);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. The /settings path (AccountPasswordSection)
  // ---------------------------------------------------------------------------

  describe("/settings password section", () => {
    it("a magic-link session sets a first password on the direct call, no nonce", async () => {
      // AccountPasswordSection tries updateUser({ password }) first and escalates
      // to a reauthentication nonce only when GoTrue asks. This asserts the
      // normal path really is the direct one for a user who just followed a
      // magic link — i.e. the nonce branch is a safety net for stale sessions,
      // not the common case.
      const email = await createPasswordlessUser("settings-first");
      const { data: magic } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });

      const client = anonClient();
      const { data: signedIn } = await client.auth.verifyOtp({
        token_hash: magic.properties!.hashed_token,
        type: "magiclink",
      });
      expect(signedIn.session).not.toBeNull();

      const { error } = await client.auth.updateUser({ password: "set-from-settings-1" });
      expect(error).toBeNull();

      const after = await anonClient().auth.signInWithPassword({
        email,
        password: "set-from-settings-1",
      });
      expect(after.error).toBeNull();
      expect(after.data.session).not.toBeNull();
    });

    it("a recently authenticated session changes an existing password directly", async () => {
      const email = await createPasswordlessUser("settings-change");
      const id = createdUserIds[createdUserIds.length - 1];
      await admin.auth.admin.updateUserById(id, { password: "original-password-1" });

      const client = anonClient();
      const { data: signedIn } = await client.auth.signInWithPassword({
        email,
        password: "original-password-1",
      });
      expect(signedIn.session).not.toBeNull();

      const { error } = await client.auth.updateUser({ password: "replacement-pass-2" });
      expect(error).toBeNull();

      const withNew = await anonClient().auth.signInWithPassword({
        email,
        password: "replacement-pass-2",
      });
      expect(withNew.error).toBeNull();

      const withOld = await anonClient().auth.signInWithPassword({
        email,
        password: "original-password-1",
      });
      expect(withOld.data.session).toBeNull();
      expect(withOld.error!.code).toBe("invalid_credentials");
    });
  });

  // ---------------------------------------------------------------------------
  // 5. The error contract: real GoTrue codes vs. ERROR_CODE_MAP / validateNewPassword
  // ---------------------------------------------------------------------------

  describe("server error codes match the shared client copy", () => {
    let client: SupabaseClient;
    const existing = "known-good-password-1";
    let email: string;

    beforeAll(async () => {
      email = await createPasswordlessUser("errcodes");
      const id = createdUserIds[createdUserIds.length - 1];
      await admin.auth.admin.updateUserById(id, { password: existing });
      client = anonClient();
      const { data } = await client.auth.signInWithPassword({ email, password: existing });
      expect(data.session).not.toBeNull();
    });

    it("rejects a short password with weak_password, at exactly MIN_PASSWORD_LENGTH", async () => {
      const tooShort = "a".repeat(MIN_PASSWORD_LENGTH - 1);
      const { error } = await client.auth.updateUser({ password: tooShort });

      expect(error).not.toBeNull();
      expect((error as { code?: string }).code).toBe("weak_password");
      expect(friendlyError(error!.message, (error as { code?: string }).code)).toBe(
        ERROR_CODE_MAP.weak_password,
      );

      // The server's threshold and the client's must be the same number, or the
      // form either rejects passwords the server would take or waves through
      // ones it won't. A mismatch here (commonly the CLI default 6) usually
      // means the running stack predates supabase/config.toml's
      // minimum_password_length — `supabase stop && supabase start`.
      const stated = /at least (\d+) characters/.exec(error!.message);
      expect(stated).not.toBeNull();
      expect(Number(stated![1])).toBe(MIN_PASSWORD_LENGTH);
    });

    it("accepts a password of exactly MIN_PASSWORD_LENGTH", async () => {
      // The boundary the other direction — validateNewPassword() allows exactly
      // MIN_PASSWORD_LENGTH, so the server must too.
      const exact = "b".repeat(MIN_PASSWORD_LENGTH);
      const { error } = await client.auth.updateUser({ password: exact });
      expect(error).toBeNull();
    });

    it("rejects reusing the current password with same_password", async () => {
      // Follows on from the test above, whose password is now current.
      const { error } = await client.auth.updateUser({
        password: "b".repeat(MIN_PASSWORD_LENGTH),
      });
      expect(error).not.toBeNull();
      expect((error as { code?: string }).code).toBe("same_password");
      expect(friendlyError(error!.message, (error as { code?: string }).code)).toBe(
        ERROR_CODE_MAP.same_password,
      );
    });

    it("rejects updateUser with no session as session_not_found copy", async () => {
      // The stale-tab case: ResetPasswordPage's form submitted after the
      // recovery session is gone. supabase-js raises this client-side.
      const { error } = await anonClient().auth.updateUser({ password: "no-session-here-1" });
      expect(error).not.toBeNull();
      expect(friendlyError(error!.message, (error as { code?: string }).code)).toBe(
        "Your session has expired. Please start again.",
      );
    });
  });
});
