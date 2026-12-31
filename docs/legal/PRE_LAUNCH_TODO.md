# Pre-Launch To-Do

Things that must be completed before the platform goes live and accepts paying users.

---

## Audit summary — 2026-08-30 (lead session, repo-side)

Every item below was verified against the repository. **No stale checkboxes — the doc is honest.**
Headline finding: **the app is launch-ready; code is not the blocker.** All open items are
business / legal / ops.

**Critical path — two root blockers gate almost everything (do both first, in parallel):**

1. **Form the legal entity + obtain an EIN** → unblocks every legal-doc placeholder (company
   name / address / governing-law state), Stripe business verification, and the business bank account.
2. **Register the production domain** → unblocks Supabase Auth `site_url` + redirect allow-list,
   Resend domain verification + SMTP, the public-pages / listing-admin production URLs, and the
   entire "Password setup and reset — production verification" block below.

**Verified DONE in repo (code complete, not the gate):**

- Legal docs published + sign-up wiring — `AuthPage.tsx` links `/terms` + `/privacy` via
  `VITE_PUBLIC_SITE_URL` (raw-markdown fallback in dev); public-pages renders both at build time.
- `MIN_PASSWORD_LENGTH = 8` (`authErrors.ts:67`) matches local `config.toml`
  (`minimum_password_length = 8`, `secure_password_change = true`, `enable_confirmations = true`).
- Resend code path shipped — `alert-dispatcher/index.ts` reads `RESEND_API_KEY` + `ALERT_EMAIL_FROM`,
  inert until both secrets are set.
- Stripe shipped — checkout (env-based `allowedPriceIds()` allowlist), portal, webhook.

**Only repo edit still open:** fill the legal placeholders (all still present — `[COMPANY NAME]`
×11, `[CONTACT EMAIL]`, `[MAILING ADDRESS]`, `[STATE]`, `[EMAIL PROVIDER]`→Resend, `[LOCATION]`);
one ~5-min pass once entity details exist, then live on the next public-pages deploy.

**Everything else splits into:** (A) operator-only ops — entity/EIN, Stripe account, Resend
account, production domain, prod Supabase project, attorney review, bank account, and the
launch-mode + trial decisions; (B) dashboard/config verification the repo cannot assert — prod
Auth redirects, custom SMTP, prod Vault secrets, pg_cron active, and the prod-only password-reset
test passes.

---

## Legal documents

- [x] Form a legal entity: **Pettyfolk LLC**, registered (confirmed by the operator 2026-12-29)
- [ ] Confirm the EIN has been obtained
- [x] Fill in `[COMPANY NAME]` in `TERMS_OF_SERVICE.md` and `PRIVACY_POLICY.md` (both say Pettyfolk LLC)
- [ ] Fill in `[CONTACT EMAIL]` in both documents
- [ ] Fill in `[MAILING ADDRESS]` in both documents
- [ ] Fill in `[STATE]` (governing law) in `TERMS_OF_SERVICE.md`
- [x] Choose a transactional email provider — **Resend, decided 2026-07-15** (alert-dispatcher integration shipped; still to do: create the Resend account, verify the sending domain, set `RESEND_API_KEY`/`ALERT_EMAIL_FROM` edge secrets, and fill in `[EMAIL PROVIDER]`/`[LOCATION]` in `PRIVACY_POLICY.md`)
- [ ] Have a qualified attorney review both documents — specifically:
  - The aggregate data / anonymization language and GDPR legitimate interests claim
  - The governing law clause and its interaction with EU consumer protection law
  - Standard Contractual Clauses (SCCs) for US data transfers — obtain actual SCC documentation
  - CCPA "do not sell" position relative to Stripe and Supabase data flows
- [x] Publish ToS and Privacy Policy at public URLs — **done 2026-07-15**: `public-pages` `/terms` + `/privacy` render `docs/legal/*.md` at build time (live on the next public-pages deploy; placeholders intentionally still present pending the items above)
- [x] Wire those URLs into the sign-up form checkbox (MVP-01) — **done 2026-07-15**: `AuthPage.tsx` links to `<VITE_PUBLIC_SITE_URL>/terms|/privacy`, falling back to the raw markdown copies when that env var is unset (dev)

---

## Stripe

- [ ] Create a Stripe account and complete business verification
- [ ] Add ToS URL and Privacy Policy URL to Stripe account settings (required before going live)
- [ ] Create Stripe Products and Prices for each tier in test mode
- [ ] Test full Checkout → webhook → tier upgrade flow with Stripe CLI
- [ ] Switch to live mode Stripe keys before launch
- [ ] Configure Stripe Customer Portal (cancel, update payment method)
- [ ] Set up Stripe Tax if US nexus applies

---

## Auth and sign-up

- [ ] Configure Supabase Auth redirect URLs for password reset (production domain) — **see
      "Password setup and reset" below for how to verify it; this one fails silently**
- [ ] Decide: email confirmation required before dashboard access? (recommended: yes for production)
      — *audit 2026-08-30: local `config.toml` has `enable_confirmations = true`, so the decision is
      effectively **yes**; confirm the production dashboard matches*
- [ ] Set password minimum length policy in Supabase Auth settings and document it in the UI
      (must equal `MIN_PASSWORD_LENGTH` = 8 in `listing-admin/src/authErrors.ts`)
      — *audit 2026-08-30: `MIN_PASSWORD_LENGTH = 8` and local `config.toml` = 8 both confirmed; the
      production dashboard is the only unverified surface*
- [ ] Decide on waitlist / invite-only mode for initial launch (see MVP-01 Q4)

---

## Password setup and reset — production verification

Magic-link password setup shipped 2026-07-27 (`765f755`) and is **fully verified against local
Supabase only**: 13 DB-backed cases, 35 component cases, and a browser pass that closed 26 of 28
boxes with zero defects in the feature (`docs/MAGIC_LINK_PASSWORD_TEST_PLAN.md`). None of that
touches the hosted project, and this feature depends more on hosted **configuration** than on
code. `supabase/config.toml` governs the local stack only — every item below is a dashboard
setting the repo cannot see, assert, or deploy.

Do not consider this feature launched until each is checked against production:

- [ ] **Redirect allow-list + `site_url` include the real `/reset-password` URL.** This is the
      one that bites: when `redirectTo` is not allow-listed GoTrue does **not** error, it
      silently falls back to `site_url`. That exact failure was hit locally — reset links
      landing on `:3000` instead of `/reset-password` — and in production it means every reset
      email drops the user somewhere useless with no error surfaced anywhere. Blocked on
      "Register a production domain" (Infrastructure).
- [ ] **Verify it by reading a real email, not the dashboard.** Send one password reset to a
      real address and confirm the link's `redirect_to` is the production `/reset-password`.
      A correct-looking dashboard field is not evidence; the emitted link is.
- [ ] **Custom SMTP configured for auth email** (shares the Resend work in Infrastructure).
      Supabase's built-in sender is rate-limited to a handful of messages per hour and is not
      intended for production. Password reset is a high-volume auth email — without this,
      resets throttle silently and users see "check your email" for mail that never arrives.
- [ ] **Email templates carry the sign-in code (blocks deploying the code sign-in).** `/auth`
      asks for a 6-digit code, so the hosted "Magic Link" and "Confirm signup" templates must
      include `{{ .Token }}`: paste `supabase/auth-emails/magic_link.html` and
      `confirmation.html` into the dashboard, and check Email OTP length is 6 and expiry is
      3600 s. Then sign in once with a new address and once with an existing one.
- [ ] **Full journey once on production**: magic-link sign-up → "Forgot password?" → set a
      password → sign in with it → confirm the magic link still works.
- [ ] **Confirm the dashboard still matches `config.toml`**: minimum password length 8 and
      Secure Password Change ON. Both were confirmed in the hosted dashboard during the
      2026-07-14 Auth Phase 3 audit, but nothing keeps them in sync — a drift here changes
      which branch of `AccountPasswordSection` runs.
- [ ] **Mobile (~375px).** Unverified — the browser pass could not resize below 1111px. Reset
      links are overwhelmingly opened on phones, so check `/auth`, `/reset-password` and
      `/settings` by hand on a real device.
- [ ] **The reauthentication-nonce path.** Never exercised against real GoTrue anywhere: it is
      unit-tested against a mocked `reauthentication_needed`, and every session a test or
      browser pass can build is freshly authenticated. If a stale session triggers it in
      production, that 6-digit-code flow runs for the first time in front of a user.
- [ ] **Email rate-limit copy.** `over_email_send_rate_limit` has never been seen in a real
      run; confirm the message a throttled user gets is the friendly one, not raw GoTrue prose.

---

## eBay Partner Network

The app's disclosure (`listing-admin/src/ebayDisclosure.ts`) calls us an eBay Partner.

- [x] **Accepted into the program** (2026-12-31, per the operator).
- [x] **Campaign ID on eBay links**, web only (`listing-admin/src/ebayAffiliate.ts`).
- [ ] **Written approval for the iPhone app**, via https://partnernetwork.ebay.com/page/mobile-apps.
      `ebayAffiliateUrl()` leaves tracking out of the app until then.
- [x] **Privacy Policy section 8** covers eBay links and cookies. Update its iPhone sentence when
      tracking is turned on in the app.
- [x] **Terms of Service section 5** now names the eBay Partner Network
      (`docs/legal/` and the copy in `listing-admin/public/legal/`).

---

## Infrastructure

- [ ] Register a production domain
- [ ] Configure Supabase project for production (separate from dev/staging)
- [ ] Set all Edge Function secrets in Supabase Vault for production
- [ ] Verify all pg_cron jobs are active in production
- [ ] Transactional email — provider chosen (Resend, see Legal above). Remaining: create the
      Resend account, verify the sending domain, set the `RESEND_API_KEY` / `ALERT_EMAIL_FROM`
      edge secrets, and configure Supabase SMTP settings

---

## Business

- [ ] Open a business bank account once entity is formed
- [ ] Set up accounting (even just a spreadsheet) before first payment clears
- [ ] Decide on free trial offer (MVP-02 Q1 — recommended: 14-day Seller Pro trial)
- [ ] Decide on launch mode: open sign-up vs. waitlist (MVP-01 Q4)
- [ ] **Resolve PokemonPriceTracker commercial-use licensing before paid launch.** PPT's terms (effective for existing accounts 2026-11-12) require a Business ($99/mo) or Enterprise plan for commercial use; we are on the $9.99 "API" plan (pricing page: "commercial use: Not included") and feed it into paid-only graded prices. Operator chose to stay on it for now (2026-11-30) — upgrade, negotiate, or drop graded before charging.
