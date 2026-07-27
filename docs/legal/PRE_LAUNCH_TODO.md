# Pre-Launch To-Do

Things that must be completed before the platform goes live and accepts paying users.

---

## Legal documents

- [ ] Form a legal entity (LLC or corp) and obtain an EIN
- [ ] Fill in `[COMPANY NAME]` in `TERMS_OF_SERVICE.md` and `PRIVACY_POLICY.md`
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
- [ ] Set password minimum length policy in Supabase Auth settings and document it in the UI
      (must equal `MIN_PASSWORD_LENGTH` = 8 in `listing-admin/src/authErrors.ts`)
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
