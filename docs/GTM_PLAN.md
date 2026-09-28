# GTM Launch Plan

**Created:** 2026-09-09  
**Purpose:** Actionable checklist to take Card Garage from "built" to "marketed." Work through phases in order — each one gates the next.

---

## Phase 1 — Legal & Business Foundations

Nothing can go live without these. No domain registration or Stripe account is possible without a legal entity.

- [ ] Form a legal entity (LLC or S-Corp) and obtain an EIN
- [ ] Open a business bank account once entity is formed
- [ ] Set up accounting before the first payment clears (spreadsheet is fine)
- [ ] Fill in `[COMPANY NAME]`, `[CONTACT EMAIL]`, `[MAILING ADDRESS]`, `[STATE]` in `docs/legal/TERMS_OF_SERVICE.md` and `docs/legal/PRIVACY_POLICY.md`
  - These placeholders are **currently live** on the public site at `/terms` and `/privacy`
- [ ] Have a qualified attorney review both documents — specifically:
  - Aggregate data / anonymization language and GDPR legitimate interests claim
  - Governing law clause and its interaction with EU consumer protection law
  - Standard Contractual Clauses (SCCs) for US data transfers
  - CCPA "do not sell" position relative to Stripe and Supabase data flows
- [ ] Redeploy `public-pages` after filling placeholders (Vercel deploys on push to `main`)

---

## Phase 2 — Infrastructure

Depends on Phase 1 (domain registration requires a legal entity in practice; Supabase auth config requires a domain).

- [ ] Register a production domain
- [ ] Configure DNS (Vercel for `listing-admin` and `public-pages`, Supabase project for API)
- [ ] Confirm all Edge Function secrets are set in Supabase Vault for production
  - `RESEND_API_KEY` ✅ (already configured — alert emails are live)
  - `ALERT_EMAIL_FROM` ✅
  - `INVITE_EMAIL_FROM` ✅
  - `LIVE_APP_URL` ✅ (set 2026-09-28; replaced the Edge `PUBLIC_APP_URL`, which was deleted) — re-point it if the production domain changes
  - `PRICECHARTING_API_KEY` — set this if not already; the leg is inert without it
  - `GITHUB_ISSUE_TOKEN` + `GITHUB_ISSUE_REPO` — for in-app feedback to file real issues
  - Stripe keys (see Phase 3)
- [ ] Apply all pending migrations via `supabase db push`
  - Confirm `20261003000000`, `20261003010000`, `20261003020000` (sealed catalog + value-at-add) are applied
  - Confirm `20261048000000`, `20261049000000`, `20261050000000` (PriceCharting) are applied
  - Query `select version from supabase_migrations.schema_migrations order by version desc limit 20` to see what's applied
- [ ] Verify all pg_cron jobs are active in production (see `docs/OPERATIONS.md` for the full schedule)
- [ ] Confirm `PUBLIC_APP_URL` env var is set for `public-pages` in Vercel (its sign-up CTAs link to the app). Stripe return URLs and invite emails use the Edge secret `LIVE_APP_URL`, not a Vercel variable

---

## Phase 3 — Stripe

Depends on Phase 1 (business verification requires a legal entity and bank account).

- [ ] Create a Stripe account and complete business verification (KYC)
- [ ] Add the production ToS URL and Privacy Policy URL to Stripe account settings (Stripe requires this before going live)
- [ ] Create the "Seller Pro" Product and Price in **test mode**: $12.00/month recurring, 14-day trial
- [ ] Run the full test-mode billing cycle end-to-end:
  - Sign up with a test account → upgrade → Checkout (card `4242 4242 4242 4242`) → webhook fires → tier flips to `pro` in `billing_subscriptions` → Portal opens
  - Confirm the 14-day trial is withheld for a repeat subscriber (test by subscribing, cancelling, and re-subscribing)
  - Confirm the downgrade enforcement fires when a subscription is cancelled
- [ ] Configure the Stripe Customer Portal: enable cancel + update payment method
- [ ] Evaluate whether Stripe Tax is needed for US nexus
- [ ] Switch to **live-mode** Stripe keys and update the production Vault secrets before launch
- [ ] Update `listing-admin` Vercel env vars with live Stripe publishable key

---

## Phase 4 — Auth Production Verification

Depends on Phase 2 (requires a real domain and Supabase auth redirect config). Code is correct; production config is unverified.

- [ ] Add the production domain to Supabase Auth redirect allow-list and set `site_url`
  - **This fails silently.** An unallow-listed `redirectTo` falls back to `site_url` with no error logged anywhere — the wrong URL lands in every reset email.
- [ ] Send a real password reset email from production and read it: confirm the link's `redirect_to` is `https://<your-domain>/reset-password`, not `site_url`
- [ ] Run the full auth journey on production:
  - Magic-link sign-up → receive email → land on dashboard
  - "Forgot password?" → receive reset email → `/reset-password` → set password → sign in with password → confirm magic link still works
- [ ] Verify in the Supabase hosted dashboard that minimum password length is 8 and Secure Password Change is ON (these were confirmed 2026-07-14 but drift silently)
- [ ] Test the auth flow on a real mobile device at ~375px — reset links are overwhelmingly opened on phones; this has never been verified
- [ ] Test the reauthentication-nonce path in `/settings` → Password & security (the 6-digit code flow has never been exercised against real GoTrue)
- [ ] Confirm the rate-limit copy: trigger `over_email_send_rate_limit` and verify the user sees the friendly message, not raw GoTrue prose

---

## Phase 5 — Core UX Browser Passes

These features are code-complete and automated-test-green, but no human has verified them in a running browser against real data. Run these against production after Phases 2–4 are done.

Work through each test plan document; mark boxes as you go.

### Critical paths (do these first)

- [ ] **Sign-up → upgrade → dashboard** — the full new-user golden path, combining auth and billing
- [ ] **SiteHeader** — no browser pass has ever been run; it is the persistent chrome above every page
  - Verify: brand/nav/account menu, theme toggle, search (live debounced routing), My Collection dropdown, mobile two-row + bottom tab bar, header badge counts
- [ ] **Catalog grid** (`/`) — verify sold-comp badges (Asking/Sold/Est.), TCG "Asking" basis pill, tile vs. list view toggle, Series/Promos & specials dropdowns, sort chips, Reset button, Hot 24 widget
- [ ] **Card detail page** — verify BIN listings, sold comp receipt, `SoldTrustMeter`, graded prices (paid gate), Mark sold control, price alerts panel

### Important paths

- [ ] **Settings page** (`/settings`) — no browser pass run; covers account, password change, plan & billing, notifications, danger zone. Use `docs/MAGIC_LINK_PASSWORD_TEST_PLAN.md` for the password flows.
- [ ] **`/search`** — no browser pass; verify the two independently-paginated sections (Cards / Sealed), full filter/sort parity with dashboard, live debounced header routing
- [ ] **`/alerts`** — use `docs/PRICE_ALERTS_TEST_PLAN.md`
- [ ] **`/deals`** — verify deal cards show real sold comps (not asking), Mark sold control, anon-accessible
- [ ] **`/collection`** — use `docs/COLLECTION_DETAIL_TEST_PLAN.md`; run against production data (the local pass used a small fixture)
- [ ] **Collaborative binders** — use `docs/COLLABORATIVE_BINDERS_TEST_PLAN.md`; no browser pass has been run

### Mobile pass (can combine with above)

- [ ] Verify all above pages at ~375px on a real device (not an iframe resize — the iconography pass was verified only via an emulated 390px frame, not a phone)

---

## Phase 6 — Soft Launch (Invite-Only)

Before opening sign-ups publicly, validate the full system with 5–20 real users you know.

- [ ] Set launch mode to invite-only (decide: waitlist page, direct invite links, or social-only share)
- [ ] Confirm one real end-to-end billing transaction clears: a real user upgrades, Stripe charges, tier flips in the DB, downgrade enforcement fires on cancel
- [ ] Watch `run_data_health_digest()` output for one full week — confirm no unexpected WARNs (see `docs/OPERATIONS.md` runbook)
- [ ] Confirm pg_cron jobs are running on schedule: check `cron.job_run_details` for the sold-comps, BIN crawl, and alert-dispatcher jobs
- [ ] Verify the in-app feedback button files real GitHub issues (not `mode:"stub"`)
- [ ] Measure PriceCharting coverage: `select count(*) from market_sold_comps where source = 'pricecharting'` — should be non-zero within a few days of the API key being set

---

## Phase 7 — Open Marketing

Only check these when Phase 6 is stable.

- [ ] Open sign-ups publicly
- [ ] Publish legal docs with finalized company info (if not already done in Phase 1)
- [ ] Enable the "25% off" deal alert emails (confirm `ALERT_EMAIL_FROM` copy reads correctly for sold-threshold alerts)
- [ ] Set up eBay Partner Network affiliate links for the "View on eBay →" BIN surface (current roadmap item — every visitor sees BIN listings, which is the planned affiliate surface)
- [ ] Decide on marketing channels and begin (the business plan is in `market-research/PLATFORM_OVERVIEW.md`)

---

## Known Decisions Still Open

These are not blockers but will need resolution before or shortly after launch:

1. **`/deals` "Comp confidence" filter defaults to "2+ sales"** — PriceCharting comps have no sale count (`sample_size IS NULL`) and will not appear at this default. Decide whether to change the default to "Any / not published" or add a UI label making this self-explanatory.
2. **Lots price_cents readable by public-binder visitors** — flagged in migration `20261036000000` header; the lots-privacy decision for public binders was deferred.
3. **`duplicate_personal_to_binder` has no UI** — the function exists; the entry point does not.
4. **`agent-ready` label safety** — confirm the 5 GitHub labels (`bug`, `feature`, `enhancement`, `question`, `user-feedback`) exist in the repo before feedback emails are live at scale.
5. **No `index.html` title alignment** — some routes still render a third brand name in the `<title>` tag. Minor, but visible in browser tabs and search snippets.
