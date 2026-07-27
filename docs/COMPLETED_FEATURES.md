# Completed Features

A running record of shipped features: what each one does, when it landed, and what state its
verification is in. Newest first.

**What "completed" means here.** The feature is built, merged to `main`, and its tests pass. It
does **not** by itself mean the feature is live or production-verified — several things in this
app depend on hosted configuration the repo cannot see or deploy. Each entry states its
verification status plainly, and anything still outstanding is linked to the checklist that
tracks it. If an entry has open pre-launch items, they are the truth; this doc is a record, not
a sign-off.

**Convention.** Add an entry in the same change that ships the feature. Include: what it does
(from the user's point of view, not the implementation's), the completion date, the commits,
the surfaces it touches, how it was verified, and what is *not* verified. Keep the "not
verified" part honest — it is the most useful line in the entry.

Related: `CLAUDE.md` (current architecture and invariants — the authority on how things work
today), `docs/legal/PRE_LAUNCH_TODO.md` (what blocks launch), `docs/decisions/` (settled plan
records kept for the paper trail their migrations cite).

---

## Magic-link password setup

**Completed 2026-07-27.** Merged to `main` the same day, no PR.

### What it does

Before this, an account created with a magic link had **no path to ever getting a password**,
and nothing in the UI said so. The three ways a person would try all dead-ended:

- "Forgot password?" returned the same success screen whether or not mail was actually sent
  (GoTrue's anti-enumeration behavior).
- Password sign-in answered "Incorrect email or password" — technically true, but there was no
  password to get right, so the advice was useless.
- `/settings` was a placeholder.

Now a magic-link user can set a password two ways, and both serve first-time set *and* later
change with the same UI:

1. **Via the reset email** — "Forgot password?" → emailed link → `/reset-password` → set it.
   The page handles four arrival states: verifying, ready, invalid/expired (with an inline
   "send me a fresh link" form), and done.
2. **Via `/settings`** — a Password section that tries the direct update and escalates to
   GoTrue's emailed 6-digit reauthentication code only if the server asks for one.

A failed password sign-in now offers both escape hatches inline ("Forgot password?" and "Email
me a sign-in link") with a hint that a magic-link account may not have a password yet.

**Two constraints that any future change must preserve** (both also recorded in `CLAUDE.md`):

- **Never look up whether an account has a password.** The failed-sign-in hint and the
  `/settings` copy are deliberately generic so that "wrong password" and "no password set" stay
  indistinguishable, exactly as GoTrue intends. There is no endpoint or RPC for this and none
  should be added — it would be an account-existence oracle. Verified server-side: both cases
  return byte-identical `invalid_credentials`.
- **The recovery flow is supabase-js's default IMPLICIT grant, not PKCE.** A valid link arrives
  as `#access_token=…&type=recovery` (hash cleared after exchange), an expired one as
  `#error_code=otp_expired` (hash intact, no session, no auth event); `?code=` never occurs.
  `/reset-password` detects its state from the hash plus one awaited `getSession()`. Setting
  `flowType: 'pkce'` would silently break the page — an integration test guards this.

### Surfaces

New: `AccountPasswordSection.tsx` (the `/settings` section), `authErrors.ts` (shared GoTrue
error copy keyed by `AuthApiError.code` before message substrings, plus `validateNewPassword` /
`MIN_PASSWORD_LENGTH` = 8).

Changed: `ResetPasswordPage.tsx` (rewritten to the four arrival states), `AuthPage.tsx`
(post-failure hint), `SettingsPage.tsx`, `styles.css` (`.billing-page` / `.billing-page-title` /
`.billing-card` had never had any rules, so Billing and Settings had been rendering with browser
defaults), `supabase/config.toml` (`site_url` pointed at `:3000` over https while Vite dev
serves 5174, so every emailed link silently fell back and the flow was untestable locally).

### Verification

**Automated — all green.** 35 component/unit cases (`authErrors`, `AuthPage`,
`ResetPasswordPage`, `AccountPasswordSection`; supabase-js mocked) and 13 DB-backed end-to-end
cases in `__tests__/integration/magicLinkPasswordSetup.integration.test.ts`, which drive real
GoTrue: a real passwordless account, a real recovery link fetched over HTTP, the implicit-grant
hash shape, the no-enumeration property, `updateUser` succeeding under
`secure_password_change`, and `ERROR_CODE_MAP`'s keys and `MIN_PASSWORD_LENGTH` matching what
GoTrue actually emits. Whole repo at time of merge: 739 tests (175 root Jest, 76 integration,
488 frontend), `tsc` clean.

**Manual — 26 of 28 boxes, zero defects in the feature.** Browser pass logged in
`docs/MAGIC_LINK_PASSWORD_TEST_PLAN.md`. Two boxes deliberately left unticked: mobile at ~375px
(the driver could not resize below 1111px) and the reauthentication-nonce branch (every session
a test or browser pass can build is freshly authenticated, so GoTrue never asks).

**Not verified: anything on the hosted project.** All of the above ran against local Supabase.
`config.toml` governs the local stack only, and this feature depends more on hosted dashboard
configuration than on code — most sharply the redirect allow-list, where an unallow-listed
`redirectTo` does not error but silently falls back to `site_url`, which would drop every
production reset email somewhere useless. Eight items track this in
**`docs/legal/PRE_LAUNCH_TODO.md` → "Password setup and reset — production verification"**.
Until those are checked, treat this as merged-and-tested, not launched.

### Commits

| Commit | What |
|---|---|
| `765f755` | The feature: `authErrors.ts`, `/reset-password` rewrite, AuthPage hint, `/settings` section, CSS, `config.toml` |
| `fcf795d` | 13-case DB-backed E2E suite + the manual test plan |
| `76a36ab` | Browser pass logged; corrected a wrong comment about `encrypted_password` |
| `52d9455` | Brand rename to "Card Garage" on seven surfaces (found during the pass) |
| `7c3e12a` | Design-rules to-do moved to `docs/design/DESIGN_TOKENS.md` |
| `6210a3c` | Pre-launch production-verification checklist |

### Incidental findings

Two things surfaced during this work that were **not** caused by it:

- **A running Supabase stack does not pick up `config.toml` edits.** The local container was
  found running `site_url=:3000`, `PASSWORD_MIN_LENGTH=6` and no reauthentication requirement —
  i.e. it predated the config fix in the very commit it was validating. `supabase stop && start`
  before any auth testing, or you are testing a configuration the repo does not describe.
- **Brand-name drift.** Five routes and both loading gates rendered "Pokemon Cards" while the
  dashboard, auth pages and `/collection` rendered "Card Garage" — from identical markup, so a
  stale string rather than a styling difference. All seven were renamed (`52d9455`). Nothing
  enforces it, and `index.html`'s `<title>` is still a third name; both are carried in
  `docs/design/DESIGN_TOKENS.md` → "Open — take a deeper dive into the design rules".
