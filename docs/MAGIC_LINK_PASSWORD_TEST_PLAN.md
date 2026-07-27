# Magic-link password setup — test plan (2026-07-27)

Covers the feature shipped in `765f755`: an account created via magic link can now get a
password, via the recovery email (`/reset-password`) or `/settings`. Companion to the
automated suites listed in §2; §1 is the browser pass, §3 is what nothing covers.

**Scope.** `AuthPage.tsx` (failed-sign-in hint, "Forgot password?"), `ResetPasswordPage.tsx`
(four arrival states), `AccountPasswordSection.tsx` (`/settings`), `authErrors.ts`, and the
`supabase/config.toml` auth block the flow depends on.

---

## 0. Pass log

**2026-07-27 — automated pass.** 13 DB-backed cases added
(`__tests__/integration/magicLinkPasswordSetup.integration.test.ts`), all green against local
Supabase; 35 component/unit cases green; root Jest 175 green. §1 browser pass **not yet run**.

**Config drift found while writing the integration suite.** The local stack was running
`SITE_URL=http://127.0.0.1:3000`, `PASSWORD_MIN_LENGTH=6` and **no**
`UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION` — i.e. the container predated the `config.toml` fix
in this very commit, because **a running stack does not pick up `config.toml` edits**. Under
that stale config, `generateLink({ redirectTo: '…/reset-password' })` silently fell back to
`:3000` and the 8-character minimum was really 6. `supabase stop && supabase start` fixed all
three (verified via `docker inspect supabase_auth_…`). Anyone re-running this plan must restart
first, or they are testing a configuration the repo does not describe.

---

## 1. Manual browser pass

### Setup

```bash
supabase stop && supabase start     # REQUIRED — see §0; config.toml is baked in at start
cd listing-admin && npm run dev     # must be :5174 — site_url and the redirect allow-list say so
```

Mailpit (all local mail): <http://127.0.0.1:54324>. Nothing is sent to a real address.

Create the fixture account **through the UI**, not the admin API — a magic-link sign-up is the
state under test:

- [ ] `/auth` → "Email me a sign-in link" → a fresh address → open Mailpit → click through.
      You are signed in and the account has **no password**.

> Two accounts make the pass sharper: **M** (magic-link only, above) and **P** (created with
> email + password at `/auth`). Several steps below compare them.

### 1.1 The dead end this feature removes

- [ ] Sign out. At `/auth`, choose email + password and sign in as **M** with any password.
      → "Incorrect email or password." plus the hint: *"Signed up with a magic link? You may
      not have a password yet…"* with **Forgot password?** and **Email me a sign-in link**.
- [ ] Do the same for **P** with a deliberately wrong password. → **Identical** error and
      **identical** hint. The hint must make no claim about the account; if it ever says
      "this account has no password", that is an account-existence oracle and a defect.
- [ ] The standalone "Forgot password?" link is suppressed while the hint panel is showing
      (the panel carries its own) — exactly one is on screen at a time.

### 1.2 Recovery email → set a password

- [ ] Hint → **Forgot password?** → submit **M**'s address. → "Check your email" copy.
- [ ] Submit an address with **no account**. → the same success screen, no error. (GoTrue
      refuses to distinguish; the UI must not either.)
- [ ] In Mailpit, open the reset email. The link's `redirect_to` is
      `http://localhost:5174/reset-password` — **not** `:3000`. A `:3000` link means §0's
      config drift is back.
- [ ] Click it. Briefly "Verifying your link…", then **Set a new password**. The URL hash is
      cleared by supabase-js after the exchange.
- [ ] Submit `1234567` (7 chars). → "Password must be at least 8 characters." — client-side,
      no network call.
- [ ] Submit two different values in the two fields. → "Passwords do not match."
- [ ] Submit a valid password. → "Password updated" → **Continue to dashboard** works.
- [ ] Sign out, sign in as **M** with that password. → **works.** This is the feature.
- [ ] Magic link for **M** still signs in. Adding a password takes nothing away.

### 1.3 `/reset-password` arrival states

- [ ] **Reused link.** Click the same email link a second time. → "This reset link is invalid
      or has expired", with the inline resend form. Not the password form, and not a raw
      GoTrue string.
- [ ] Resend from that panel → new email arrives → new link works.
- [ ] **Back to sign in** returns to `/auth`.
- [ ] **Cold visit.** Open `/reset-password` directly, signed out, no hash. → "Checking your
      session…" then the invalid panel (*not* the password form).
- [ ] **Tampered hash.** Visit `/reset-password#error=access_denied&error_code=otp_expired`.
      → invalid panel immediately, no spinner flash.
- [ ] Nothing in this section requires being signed in — the route is public by design.

### 1.4 `/settings` — first-time set and later change

- [ ] Sign in as **M** *via magic link* (so the account still has no password at this point —
      use a second fresh magic-link account if 1.2 already gave M one). Go to `/settings`.
- [ ] The Password section reads as neutral: "Set the password you use to sign in, or change
      the one you have." It must **not** state whether a password exists.
- [ ] Save a valid password. → "Your password has been saved." No 6-digit code was requested
      (a freshly authenticated session satisfies `secure_password_change`).
- [ ] Sign out → sign in with that password. → works.
- [ ] **Change it again** returns to the form; set a different password; sign in with the new
      one and confirm the old one fails.
- [ ] Reuse the current password. → "That's already your password — choose a different one."
- [ ] Enter 7 characters. → the 8-character message, client-side.
- [ ] **Nonce path (hard to reach on purpose).** If GoTrue ever answers
      `reauthentication_needed`, the form reveals a **6-digit code** field, the notice
      explains why, and a code from Mailpit completes the save. Measured as *not* the normal
      path — see §3.

### 1.5 Chrome and regressions

- [ ] `/settings` and `/billing` render with real styling (the frame/card CSS this commit
      added — `.billing-page`, `.billing-page-title`, `.billing-card` had never had rules).
- [ ] Light **and** dark theme on `/auth`, `/reset-password`, `/settings`; the theme toggle is
      present on `/reset-password` (it is reachable while signed out).
- [ ] Narrow viewport (~375px): no horizontal scroll on any of the three.
- [ ] Password fields are `type="password"` with `autocomplete="new-password"`; the 6-digit
      field is `one-time-code`. A password manager offers to save on success.
- [ ] Errors are announced (`role="alert"`), notices/success as `role="status"`.
- [ ] Zero console errors across the whole pass.

---

## 2. Automated coverage (all green 2026-07-27)

```bash
cd listing-admin && npx vitest run AuthPage ResetPasswordPage AccountPasswordSection authErrors
npm test                              # root Jest, 175
RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration
```

**Component/unit — 35 cases**, supabase-js mocked. `authErrors.test.ts` (code-before-substring
precedence, `validateNewPassword` boundaries), `AuthPage.test.tsx` (hint on every failure,
mode switching), `ResetPasswordPage.test.tsx` (the four arrival states, resend),
`AccountPasswordSection.test.tsx` (direct call, nonce escalation, validation).

**DB-backed E2E — 13 cases**,
`__tests__/integration/magicLinkPasswordSetup.integration.test.ts`, real GoTrue. These prove
the things a mocked suite structurally cannot, because they assert GoTrue's actual behavior
rather than our description of it:

| Group | What it pins down |
|---|---|
| No enumeration | A passwordless account and a wrong password both return `invalid_credentials` with byte-identical message/status, and map to identical UI copy. `resetPasswordForEmail` on an unknown address returns no error. |
| Arrival shape | The recovery link 303s to `http://localhost:5174/reset-password` with `#access_token=…&type=recovery` and **no** `?code=` — the IMPLICIT-grant assumption the page's phase detection is built on. A reused link comes back `#error_code=otp_expired` with the hash intact (what makes the synchronous read race-free). A tampered token yields no session. |
| End-to-end | Passwordless account → recovery link followed over HTTP → `setSession` from the hash → `updateUser` succeeds **with `secure_password_change = true`** → password sign-in works → magic link still works. |
| `/settings` | A magic-link session sets a first password on the **direct** call, no nonce; a recently authenticated session changes an existing password and the old one stops working. |
| Error contract | Real GoTrue emits `weak_password` / `same_password` / `invalid_credentials` — the exact keys `ERROR_CODE_MAP` is keyed by — and its minimum length equals `MIN_PASSWORD_LENGTH`, both boundaries (N−1 rejected, N accepted). |

The suite creates and deletes every account it uses (verified: no residue in `auth.users`).

---

## 3. Not covered by anything

1. **The reauthentication-nonce branch.** `AccountPasswordSection`'s escalation is unit-tested
   against a mocked `reauthentication_needed`, but no test provokes the real one — every
   session the integration suite can build is freshly authenticated, which is precisely the
   measured finding that the branch is a safety net rather than the normal path. Reaching it
   for real needs a session older than GoTrue's recency window. §1.4's last box is the only
   check on it, and it is conditional.
2. **Real email delivery.** Everything runs through Mailpit or `admin.generateLink`. The
   hosted templates, the sender domain, and the 1-hour link expiry in production are unproven
   here.
3. **Rate limiting.** `auth.rate_limit.email_sent = 2/hour` applies with real SMTP; local mail
   does not exercise it, so the `over_email_send_rate_limit` copy has never been seen in
   anger. (The integration suite deliberately spends few emails to stay under it.)
4. **Actual link expiry.** `otp_expired` is reached by reusing or tampering with a link, never
   by waiting an hour.
5. **Prod config parity.** The integration suite asserts the *local* container matches
   `config.toml`. It cannot see the hosted project's dashboard settings; `site_url`,
   `minimum_password_length` and Secure Password Change there are still confirmed by hand.
6. **Cross-browser / real password managers.** Chrome only.
