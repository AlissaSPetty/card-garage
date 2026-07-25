# User Stories — TCG Card Research & Pricing Platform

> **Audience:** AI agents implementing product deliverables.  
> **Source of truth:** [`competitors/COMPETITIVE_MARKET_SYNTHESIS.md`](../competitors/COMPETITIVE_MARKET_SYNTHESIS.md), [`BUSINESS_PLAN.md`](../BUSINESS_PLAN.md), [`.cursor/rules/ebay-sold-comps.mdc`](../.cursor/rules/ebay-sold-comps.mdc).  
> **Last updated:** May 2026

---

## How to use this folder

Each file is a **self-contained implementation brief**. Read the story's **Dependencies**, **Existing Repo Assets**, and **Business Rules** before writing code. Do not recreate capabilities marked ✅ in [`00-FOUNDATION-ALREADY-BUILT.md`](./00-FOUNDATION-ALREADY-BUILT.md).

### Story file schema

Every story includes:

| Section | Purpose |
|---------|---------|
| **Story ID / Priority / Estimate** | Ordering and planning |
| **User Story** | Who, what, why (verbose) |
| **Competitive Context** | Which competitors this displaces |
| **Existing Repo Assets** | Tables, edge functions, React components to reuse |
| **Scope** | In / out |
| **Acceptance Criteria** | Testable outcomes (Given/When/Then where useful) |
| **Business Rules** | Non-negotiable product + technical constraints |
| **Technical Notes** | Migrations, RLS, env vars, file paths |
| **Questions & Follow-ups** | Decisions for product owner or downstream agent |
| **Definition of Done** | Ship checklist |

### Time estimate legend

Estimates assume **1 senior full-stack engineer** familiar with this repo, including migrations, RLS, frontend, and basic QA. Add 30–50% for Stripe/legal review, design pass, or multi-agent coordination overhead.

| Symbol | Meaning |
|--------|---------|
| **S** | 1–3 days |
| **M** | 1–2 weeks |
| **L** | 2–4 weeks |
| **XL** | 4–8 weeks |
| **XXL** | 8+ weeks |

---

## Build sequence (ordered)

### Phase 0 — MVP: Seller Pro SaaS (disrupt 130point + Terapeak)

**Goal:** Ship a paid, self-serve product on top of the **already-built** finish-aware sold comps pipeline. Revenue validation before expansion.

| Order | Story | Estimate | Cumulative |
|-------|-------|----------|------------|
| — | [00-FOUNDATION-ALREADY-BUILT](./00-FOUNDATION-ALREADY-BUILT.md) | — | Reference only |
| 1 | [MVP-01 Public auth & sign-up](./mvp/MVP-01-public-auth-and-signup.md) | ✅ Shipped | — |
| 2 | [MVP-02 Stripe billing & tiers](./mvp/MVP-02-stripe-billing-subscription-tiers.md) | ✅ Shipped (Stripe setup pending) | ~2w |
| 3 | [MVP-03 Tier feature gating](./mvp/MVP-03-tier-feature-gating.md) | S (3–5d) | ~3w |
| 4 | [MVP-04 Landing & onboarding](./mvp/MVP-04-seller-pro-landing-onboarding.md) | M (1w) | ~4w |
| 5 | [MVP-05 Finish comparison conversion UX](./mvp/MVP-05-conversion-demo-finish-comparison-ux.md) | S (2–4d) | ~4.5w |
| 6 | [MVP-06 Data freshness trust signals](./mvp/MVP-06-data-freshness-trust-signals.md) | S (2–3d) | ~5w |
| 7 | [MVP-07 Operator observability](./mvp/MVP-07-operator-observability-dashboard.md) | M (1w) | ~6w |
| 8 | [MVP-08 Free tier catalog limits](./mvp/MVP-08-free-tier-catalog-limits.md) | S (3–5d) | **~6–7w total MVP** |

**MVP competitive wedge:** Per-finish eBay sold + TCGplayer + Hot 24 + automated refresh + Realtime — none of which 130point or Terapeak combine. MVP work is **go-to-market wrapper**, not pipeline rebuild.

---

### Phase 1+ — Post-MVP (easiest → hardest)

| Order | Story | Estimate | Difficulty (1–10) | Displaces |
|-------|-------|----------|-------------------|-----------|
| 9 | [POST-01 Catalog UX generation gating](./post-mvp/POST-01-catalog-ux-generation-gating.md) | S (3–5d) | 2.5 | Internal polish |
| 10 | [POST-02 Price history charts](./post-mvp/POST-02-price-history-charts-snapshots.md) | M (1.5–2w) | 4.5 | PriceCharting |
| 11 | [POST-03 Public SEO price pages](./post-mvp/POST-03-public-seo-price-pages.md) | L (3–4w) | 3.5 | PriceCharting |
| 12 | [POST-04 Sold threshold alerts](./post-mvp/POST-04-sold-threshold-alerts.md) | M (2–3w) | 4.2 | TCGDex, Card Hedge |
| 13 | [POST-05 Hot mover membership alerts](./post-mvp/POST-05-hot-mover-membership-alerts.md) | S (3–5d) | 3.8 | Market Movers |
| 14 | [POST-06 BIN comps queue parity](./post-mvp/POST-06-bin-comps-queue-worker-parity.md) | L (4–6w) | 5.0 | Tier-1 G5 gap |
| 15 | [POST-07 Collector core collection](./post-mvp/POST-07-collector-portfolio-core-collection.md) | M (3–4w) | 5.8 | Collectr, Dex |
| 16 | [POST-08 Collector portfolio valuation](./post-mvp/POST-08-collector-portfolio-valuation.md) | S (1–2w) | 4.5 | Collectr |
| 17 | [POST-09 Collector personal movers](./post-mvp/POST-09-collector-personal-movers-dashboard.md) | M (2w) | 5.0 | Collectr, Dex |
| 18 | [POST-10 Collector history & P&L](./post-mvp/POST-10-collector-history-gain-loss.md) | M (2–3w) | 5.5 | PriceCharting |
| 19 | [POST-11 Collector alerts & queue boost](./post-mvp/POST-11-collector-alerts-queue-priority-boost.md) | M (2–3w) | 5.0 | TCGDex |
| 20 | [POST-12 Collector CSV import](./post-mvp/POST-12-collector-csv-import.md) | M (2w) | 6.0 | Pokellector migration |
| 21 | [POST-13 Shop bulk CSV export](./post-mvp/POST-13-shop-tier-bulk-csv-export.md) | M (2w) | 5.6 | Sortly, COMC |
| 22 | [POST-14 Shop buylist calculator](./post-mvp/POST-14-shop-tier-buylist-calculator.md) | L (3–4w) | 6.0 | Sortly |
| 23 | [POST-15 Shop orgs multi-user](./post-mvp/POST-15-shop-tier-organizations-multi-user.md) | XL (6–8w) | 7.0 | Enterprise shops |
| 24 | [POST-16 Scanner manual inventory (S1)](./post-mvp/POST-16-scanner-manual-inventory-foundation.md) | M (2–3w) | 5.5 | DittoDex prep |
| 25 | [POST-17 Scanner barcode sealed (S2)](./post-mvp/POST-17-scanner-barcode-sealed-products.md) | M (2w) | 6.5 | Sealed tracking |
| 26 | [POST-18 Scanner OCR PWA (S3)](./post-mvp/POST-18-scanner-ocr-card-identification-pwa.md) | XL (4–6w) | 7.5 | DittoDex, CollX |
| 27 | [POST-19 Scanner batch + finish (S4)](./post-mvp/POST-19-scanner-batch-mode-finish-detection.md) | L (3–4w) | 7.9 | **Unique: sold at scan** |
| 28 | [POST-20 Scanner React Native (S5)](./post-mvp/POST-20-scanner-react-native-native-app.md) | XXL (8–12w) | 8.5 | Native polish |
| 29 | [POST-21 Scanner eBay listing export (S6)](./post-mvp/POST-21-scanner-ebay-listing-export.md) | L (4w) | 7.0 | Listing prep |

**Blocked / waiting on a precondition** — filed 2026-07-25 out of the retired
high-leverage plan. Both are small builds gated on something other than engineering time,
so they sit outside the ordered sequence until their precondition clears:

| Story | Estimate | Difficulty (1–10) | Blocked on |
|-------|----------|-------------------|------------|
| [POST-22 Sealed ROI vs. MSRP](./post-mvp/POST-22-sealed-roi-vs-msrp.md) | S (3–5d) | 3.0 feature / 7.0 data | No MSRP source — `retail_price_cents` populated on 32 of 250k rows |
| [POST-23 User weekly email digest](./post-mvp/POST-23-user-weekly-email-digest.md) | S (3–5d) | 3.5 | No audience — 4 users with collection rows as of 2026-07-25 |

### Deferred (explicit non-goals v1)

| Story | Why deferred |
|-------|--------------|
| [DEFER-01 Multi-TCG](./deferred/DEFER-01-multi-tcg-expansion.md) | Difficulty 8.5+; Pokémon depth is moat |
| [DEFER-02 EU Cardmarket](./deferred/DEFER-02-eu-cardmarket-integration.md) | US-first; API complexity |
| [DEFER-03 Auction-house sold ingest](./deferred/DEFER-03-auction-house-sold-ingest.md) | 130point premium niche |

---

## Architecture invariants (all stories)

These apply to **every** story unless explicitly overridden:

1. **`market-sold-comps-queue-worker` is the only writer** to `market_sold_comps`, `market_sold_comp_snapshots`, `pokemon_card_market_refresh` (sold path). No user-triggered Finding API calls from the React app.
2. **`dashboard_hot_movers` gates sold-comp auto-refresh** for non–force-enqueued cards. Collection boost (POST-11) must not violate budget caps.
3. **`tcgplayer_active_finishes()` / `tcgFinishScope.ts` / `listing-admin/src/tcgFinishScope.ts`** must stay in sync when finish logic changes.
4. **Scheduling is pg_cron only** — no new `.github/workflows/*.yml` cron jobs.
5. **Global catalog/sold/BIN data** is read-only for users; collection/alerts are RLS-scoped to `auth.uid()`.

---

## Dependency graph (simplified)

```mermaid
flowchart TD
  FOUND[00 Foundation built] --> MVP[MVP-01..08 Seller Pro]
  MVP --> POST01[POST-01 Catalog UX]
  MVP --> POST02[POST-02 Charts]
  MVP --> POST03[POST-03 SEO pages]
  MVP --> POST06[POST-06 BIN queue]
  POST02 --> POST04[POST-04 Sold alerts]
  POST03 --> POST07[POST-07 Collection C1]
  POST07 --> POST08[POST-08 Valuation]
  POST08 --> POST09[POST-09 Personal movers]
  POST08 --> POST10[POST-10 History P&L]
  POST04 --> POST11[POST-11 Collection alerts]
  POST07 --> POST12[POST-12 CSV import]
  POST07 --> POST16[POST-16 Manual inventory]
  MVP --> POST13[POST-13 CSV export]
  POST07 --> POST13
  POST13 --> POST14[POST-14 Buylist]
  POST14 --> POST15[POST-15 Orgs]
  POST16 --> POST17[POST-17 Barcode]
  POST17 --> POST18[POST-18 OCR]
  POST18 --> POST19[POST-19 Batch scan]
  POST19 --> POST20[POST-20 Native app]
  POST19 --> POST21[POST-21 eBay export]
```

---

## Pricing tiers (reference)

| Tier | Price | Key gates |
|------|-------|-----------|
| Free | $0 | Limited catalog browse; 7d history; no BIN |
| Collector Pro | $8/mo | Unlimited collection; alerts; 90d history |
| Seller Pro | $12/mo | Full research dashboard; BIN; export |
| Collector + Seller | $18/mo | Bundle |
| Shop | $25/mo | Buylist; bulk export; batch scan (later) |

Exact limits are defined per story in MVP-03 and MVP-08.
