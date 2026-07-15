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
- [x] Publish ToS and Privacy Policy at public URLs — **done 2026-07-15**: `public-pages` `/terms` + `/privacy` render `legal/*.md` at build time (live on the next public-pages deploy; placeholders intentionally still present pending the items above)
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

- [ ] Configure Supabase Auth redirect URLs for password reset (production domain)
- [ ] Decide: email confirmation required before dashboard access? (recommended: yes for production)
- [ ] Set password minimum length policy in Supabase Auth settings and document it in the UI
- [ ] Decide on waitlist / invite-only mode for initial launch (see MVP-01 Q4)

---

## Infrastructure

- [ ] Register a production domain
- [ ] Configure Supabase project for production (separate from dev/staging)
- [ ] Set all Edge Function secrets in Supabase Vault for production
- [x] ~~Railway proxy (`ebay-finding-proxy`) — decommissioned; eBay Finding API was shut down 2025-02-05. Remove the Railway service and delete `EBAY_FINDING_PROXY_URL` / `EBAY_FINDING_PROXY_SECRET` from Supabase secrets.~~
- [ ] Verify all pg_cron jobs are active in production
- [ ] Set up transactional email provider and configure Supabase SMTP settings

---

## Business

- [ ] Open a business bank account once entity is formed
- [ ] Set up accounting (even just a spreadsheet) before first payment clears
- [ ] Decide on free trial offer (MVP-02 Q1 — recommended: 14-day Seller Pro trial)
- [ ] Decide on launch mode: open sign-up vs. waitlist (MVP-01 Q4)
