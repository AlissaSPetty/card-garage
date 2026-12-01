# Data Rules Inventory

> Reference doc — generated 2026-07-23, last updated 2026-07-24. A catalog of
> every hard-coded
> data rule in the app: thresholds, plausibility gates, exclusion filters,
> sample-size floors, ratio/trust bands, retention windows, budget caps, and
> validation rules that govern what data gets accepted, rejected, written,
> enqueued, displayed, or filtered.
>
> Prices are in **cents** unless noted. Layer legend: **SQL** = migration,
> **EDGE** = `_shared/listing/*.ts` or `functions/*/index.ts`, **FE** =
> `listing-admin/src/*`. Rules with a **⇄ sync** note are duplicated across
> layers and must be kept in agreement.

---

## 0. Cross-Layer Sync Contracts (change all sites together)

**This section is the canonical index.** Where a rule also appears in a detail
section below, the detail row carries a "see §0 sync contract" back-pointer — edit
the value here and mirror it, don't let the copies drift.

| Rule | Value | Detail | Sites |
|------|-------|--------|-------|
| Sold-comp ratio band | `[0.25, 4.0]` (25%–400%) | §1 | SQL `sold_comp_ratio_ok()` (`20260702130000`) · EDGE `browse_estimate_guard.ts` + `ppt_sold_guard.ts` · FE `soldCompSource.ts` `soldCompFlagged()` — **invariant #4** |
| Low-value floor | `>= 99` (¢, $0.99) | §5, §6 | SQL `20260905000000` (trigger + enqueue fns) + `20260906000000` (outliers view) + `20260913000000` (catalog snapshot skip) · EDGE `low_value_guard.ts` `LOW_VALUE_PRICE_THRESHOLD_CENTS` |
| Finish tri-sync | 3 finishes: Normal / Holo / Reverse Holo | inv. #4 | SQL `tcgplayer_active_finishes()` · EDGE `_shared/.../tcg_finish_scope.ts` · FE `tcgFinishScope.ts` — **invariant #4** |
| Observed confidence bands | **Retired 2026-07-29** — the bands existed to grade disappearance inference, which was deleted (`20260928000000`). `qty_delta` is the only observed method and is always high-trust. | §3 | FE `soldCompSource.ts` |
| Tier gating | graded/alerts/price-history = paid-only | §11 | SQL `20260807000000` + `20260811000000` · FE `tierConfig.ts` |
| Alert caps | free 0 / pro 25 / shop 100 | §10 | SQL `alert_subscription_cap_for_tier` (`20260807000000`, authoritative) · FE `ALERT_CAP_BY_TIER` in `tierConfig.ts` (usage-meter mirror, 2026-07-23) |
| Sealed search bracket-strip | `stripBracketQualifiers()` | §6 | EDGE `market_comps.ts` · FE `ebaySoldSearchUrl.ts` |
| Stripe API version | pinned `2024-06-20` | §11 | EDGE `stripe-create-checkout` / `stripe-webhook` / `stripe-create-portal` |
| Portfolio valuation blend | `max(tcg, sold)` | §14 | EDGE `portfolio-snapshot/index.ts` · FE `usePortfolioValuation.ts` |

---

## 1. Sold Comps — Plausibility & Trust

| Rule | Value / condition | Layer · Source |
|------|-------------------|----------------|
| Ratio plausibility band | comp within `0.25×–4.0×` per-finish TCG baseline; missing/zero baseline → not flagged | SQL `sold_comp_ratio_ok()` `20260702130000` ⇄ sync |
| Flagged value handling | dimmed (never hidden), ⚠ badge, trust forced to `low` | FE `soldCompSource.ts` |
| Per-finish flag | judged against comp's own finish market price (vintage closest-finish fallback NOT mirrored) | FE `soldCompSource.ts` (matches `admin_sold_comp_outliers` `20260718000000`) |
| Thin-sample floor | `sampleSize < 3` → degrade one trust tier ("thin") | FE `soldCompSource.ts` `THIN_SAMPLE_MIN=3` |
| Staleness tiers | fresh `<7d` / aging `7–21d` / stale `>21d`; degrade one tier if stale | FE `soldCompSource.ts` |
| Trust base by source | finding/marketplace_insights → high; PPT/`_history` → medium; browse_estimate → low | FE `soldCompSource.ts` |
| Trust bars | high=3 / medium=2 / low=1 | FE `SoldTrustMeter.tsx` |
| PPT sold guard | reject if sample `<1`, non-finite, or `<=0`; ratio band applied **only** when TCG baseline self-consistent | EDGE `ppt_sold_guard.ts` |
| Baseline self-consistency | trusted only when `low <= market <= high` (missing bound = no constraint) | EDGE `ppt_sold_guard.ts` `tcgBaselineSelfConsistent()` · SQL metric `20260719000000` |
| Browse-estimate guard | require sample `>= 5` **and** ratio in band; degrade to sample-only if no TCG baseline | EDGE `browse_estimate_guard.ts` |
| Browse-estimate statistic | store **P25** lower-quartile of active asking prices (not median) | EDGE `browse_estimate_guard.ts` `browseAskingEstimateCents()` |
| Outliers view low-value floor | baseline `>= 99` to surface as outlier | SQL `admin_sold_comp_outliers` `20260906000000` ⇄ sync |
| Outliers baseline resolution | exact finish → closest finish by `abs(ln(avg/market))` → card-level; only `market_cents>0` | SQL `20260721000000` / `20260906000000` |
| Manual review pin | verdict pinned to `reviewed_average_price_cents`; nulls out if comp value changes; `bad_data` deletes comp + same-source snapshots | SQL `sold_comp_reviews` `20260721000000` |

**Single-writer invariant:** `market_sold_comps` / `_snapshots` / `pokemon_card_market_refresh` (sold path) written ONLY by `market-sold-comps-queue-worker` (lock TTL 240s). Many rules are read-time-computed to avoid a second writer.

---

## 2. Sold Comps — Queue Priority & Sweep Eligibility

| Rule | Value / condition | Layer · Source |
|------|-------------------|----------------|
| Hot-mover priority band | `priority = 100 - rank` → 99 (rank 1) … 76 (rank 24) | SQL `market_sold_enqueue_due` `20260512010000` |
| Same-day dedupe | skip if `last_sold_ingest_at < 1 day` ago | SQL `market_sold_enqueue()` |
| Hot-mover gate | card must be in `dashboard_hot_movers` | SQL `market_sold_enqueue()` (**invariant #5**) |
| New hot entrant | enqueued at priority 99 | SQL `20260625040000` |
| Newest-set treatment | all singles in top-**5** newest sets enqueued at priority 76 | SQL `market_sold_enqueue_protected` `20260812000000` / top-5 `20260818000000` |
| Newest-set discriminator | `card_set ~ '^[A-Z]{1,4}([0-9]{1,3}(\.[05])?)?: '` AND not promo/energies; release_date `<= today` | SQL `20260817000000` |
| Newest-set dedupe window | 12h if newest `>= today-30`, else 24h | SQL `20260818000000` |
| Newest-set dormancy skip | skip cards with `next_sold_refresh_at > now+60d` — isolates the 365d dormant tier (3 straight clean empties) from every active tier (`<=30d`); NULL/`epoch` (never-processed) stay eligible; high-value (`>=$50`) never dormant so never skipped | SQL `market_sold_enqueue_newest_release_sets` `20260909000000` (**invariant #5**) |
| **Sweep Part A** (observed) | priority 50; requires `sample_size>=3`, `most_recent_observed_at > now-30d`, `tcgplayer_price_cents >= 100`, servable finish, not dead-lettered, not hot | SQL `market_sold_sweep_background` `20260727000000` |
| **Sweep Part B** (PPT tranche) | priority 35; primary finish only; `tcgplayer_price_cents >= 99` (**lowered from 300** `20260907000000`); sealed excluded (blank card_number — now redundant with the `20260919000000` table trigger, kept as a cheap pre-filter); PPT singles-only | SQL `20260907000000` |
| Dequeue order | `priority desc, enqueued_at asc`, DISTINCT ON card; lease 5 min; `p_max_per_card=2` | SQL `market_sold_dequeue` / EDGE worker |
| Worker priority→tier | `>=76` hot / `>=40` warm / else cold | EDGE queue-worker |
| PPT bucket routing | `priority>=76` → `hot_mover` bucket else `sweep` | EDGE queue-worker |

**Operator backlog visibility:** `market_sold_queue_depth` (`20260910000000`, operator-gated view — non-operator sees an all-zeros row) exposes live queue state — `queued_total` / `queued_ready` (no active lease) / `queued_leased` / `oldest_ready_enqueued_at` (backlog age) / `stuck_at_attempt_cap` (`20260919000001` — items at the attempt cap for >48 h; 0 in a healthy queue) / `dead_letter_total` — feeding the Admin "Sold Comps Worker" backlog tiles alongside the throughput view `market_sold_fetch_health`.

---

## 3. Observed Sales ("the moat")

| Rule | Value / condition | Source (SQL `20260610160000` unless noted) |
|------|-------------------|--------------------------------------------|
| Row constraints | `price_cents>0`, `quantity>0`, `method IN (qty_delta, disappearance)`, `confidence` in `(0,1]` default 1.00 | table checks |
| One disappearance per listing | unique index on `ebay_item_id WHERE method='disappearance'` | |
| Disappearance confidence | `0.50 +0.20(seen≥2 passes) +0.10(price≤1.25× ref) +0.10(latest pass<20 items)`, capped `0.90` | |
| Disappearance junk-price gate | `price BETWEEN ref*0.25 AND ref*3` (ref = TCG price else prev-pass median) | |
| Pass detection | passes `>=10 min` apart; 2-min anchor; eligible only if `latest−prev < 14 days` | |
| Summary qualification | `observed_at > now-90d` AND (`qty_delta` OR `confidence>=0.60`) | `market_observed_sold_summary` |
| Robust averaging | headline = median `percentile_cont(0.5)`; IQR spread P75−P25; quantity-weighted `confidence_avg` | `20260628150000` / `20260628120000` |
| Qty-delta attribution | unchanged price → conf 1.0; drift `<=10%` → 0.85 midpoint; drift `>10%` → 0.70 midpoint | EDGE `browse_item_qty.ts` |
| Qty-poll target tiers | newest-set (any price) → hot → broad `>= 300` ($3) fill; `statement_timeout=30s` | SQL `market_observed_qty_poll_targets` `20260905000001` |
| Calibration ground-truth | pair within `14d` (disappearance) / `±7d` (PPT); requires `q.confidence=1.0` | SQL `20260702180000` / `20260813000000` |

---

## 4. Budgets (API call caps)

| Budget | Cap | Source |
|--------|-----|--------|
| Sold-fetch (`sold_fetch_budget` / `consume_sold_fetch_call`) | daily 5000, refill 4/min, `p_n` per call — caps the whole observed → PriceCharting → Browse chain (PPT left it 2026-11-30) | SQL `20260512000000`, renamed `20260908000000` (was `ebay_finding_budget` / `consume_finding_call`) |
| PPT — hot_mover bucket | **2500** (was 1000, was 48, was 96 shared) | SQL `20260818000000` / `20260723000000` / `20260622032000` / `20260610150000` |
| PPT — sweep bucket | **4000** (25% of 20k ceiling); ~12–13% utilized | SQL `20260723000000` |
| PPT cost per fetch | 2 credits (includeEbay); `days=90` window | EDGE `pokemon_price_tracker.ts` |
| PPT miss cache TTL | 7 days (2 days for newest-set) | EDGE `pokemon_price_tracker.ts` / SQL `20260610180000` |
| Browse getItem | daily 400 | SQL `browse_getitem_budget` |
| Per-user card-fetch throttle | 30 calls / 10-min window (env-clamped: window `[1,60]`, limit `[1,500]`); prune `>2d` | SQL `20260802000000` / EDGE `market-comps-card-fetch` |
| Feedback-submission throttle | 5 calls / 60-min window (env-clamped: window `[1,1440]`, limit `[1,100]`); keyed `user:<uuid>` signed-in else `ip:<sha256(ip+salt)>`; prune `>7d` | SQL `20261032000000` / EDGE `report-issue` |

---

## 5. Catalog Ingest (tcgcsv)

| Rule | Value / condition | Source |
|------|-------------------|--------|
| Catalog identity | `tcgplayer_product_id` NOT NULL + unique (single source of truth) | SQL `20260430120000` |
| USD→cents plausibility | finite, `>0`, `<= 1,000,000` ($1M); out-of-range → null | EDGE `tcgcsv_product.ts` |
| Strict shape validation | unknown shape → `shape_mismatch`, whole group refused, no partial upsert (cap 5 violations) | EDGE `tcgcsv_product.ts` `validateTcgcsvGroupPayload()` |
| Run-level plausibility | refuse group if `checked>=5` AND `(nulled+shifted)/checked > 0.40`; "shifted" = price moved `>50%` | EDGE `tcgcsv_product.ts` `tcgcsvGroupPricePlausibility()` |
| Failed-group retry cap | `max_attempts=3`; retry refuses `attempts>=3` | SQL `20260512030000` |
| Text length caps | ext value trunc `>2000`; cardText only if `<=1000`; details trunc `>4000` | EDGE `tcgcsv_product.ts` |
| Snapshot change-only writes | insert only when `market_price_cents` changed **and** price `>= 99` (sub-$0.99 cards not snapshotted) | SQL `20260606130000` + `20260913000000` |
| Bad-price sentinel | exclude `tcgplayer_price_cents = 9999999` | SQL `20260702140000` |
| Refresh-tier thresholds | hot if `abs_delta>=500`; cold if `<=100`; else normal | SQL `recompute_pokemon_market_tiers` `20260429120000` |
| Hot-mover ranking | top-24 singles (card_number + delta + price non-null); sealed excluded | SQL `20260622015900` / `20260704120000` |
| Hot sealed movers | top-25; category-classified; excludes case/display + Trick-or-Trade | SQL `20260705000000` / `20260706000000` |
| BIN crawl cursor eligibility | `tcgplayer_price_cents >= 100 OR null`; newest-set due daily first; tier hot/normal/cold; limit `[1,100]` | SQL `20260727000000` / `20260816000000` |

---

## 6. BIN / Active Comps & Fetch Gating

| Rule | Value / condition | Source |
|------|-------------------|--------|
| Card-fetch cooldown | env `MARKET_COMPS_CARD_COOLDOWN_MINUTES` default 15, clamp `[0,1440]`; serves cached rows if within cooldown | EDGE `market-comps-card-fetch` |
| Cooldown force-bypass | honored ONLY for cron callers, never JWT (Phase 8) | EDGE `market-comps-card-fetch` |
| Low-value exclusion | `low_value_excluded_at` set → skip live eBay, serve stored; cleared when price recovers `>=99` | EDGE `market-comps-card-fetch` / SQL `20260905000000` |
| Browse fetch clamps | `MARKET_COMPS_BROWSE_LIMIT` default 10 `[1,50]`; `MAX_LISTINGS_PER_SEARCH` default 5 `[1,limit]` | EDGE `market-comps-card-fetch` |
| Browse summary price gate | accept `0 < n <= 100,000` ($100k); query sliced to 120 chars | EDGE `ebay_market.ts` |
| Browse shipping bounds | `<=0` → free; `>500` ($500) → unknown | EDGE `ebay_market.ts` |
| Browse rate-limit retry | max attempts default 4 `[1,10]`; backoff `1200·2^(n-1)` cap 8s; Retry-After cap 2 min | EDGE `ebay_market.ts` |
| Graded exclusion tokens | append `-PSA -CGC -BGS -SGC -BCCG -graded` (Browse/BIN only) | EDGE `market_comps.ts` |
| Variant exclusion tokens | `-promo -special -prerelease -stamped`, each dropped if token in card's own name/set | EDGE `market_comps.ts` |
| Sealed detection | blank `card_number` → sealed; name-only search, no card number | EDGE `market_comps.ts` `isSealedProduct()` |
| Sealed never sold-queued | `before insert` trigger on `market_sold_finish_queue` drops rows failing `market_sold_source_available()` (blank `card_number`); worker also early-returns `skippedReason` before fetching | SQL `20260919000000` + EDGE `sold_source_coverage.ts` |
| Sold-queue retry ladder | `<max` → backoff (2 min ×2, cap 24 h); priority `>=76` at cap → 6 h plateau **only within 72 h of `enqueued_at`**, then dead-letter with a 7 d refresh sink (30 d for unprotected); unparseable `enqueued_at` → plateau | EDGE `sold_queue_failure_policy.ts` |
| Price/shipping ring size | keep last 5 entries | EDGE `rss_market.ts` `RING=5` |
| BIN sample display | max 5 distinct-href per finish, sorted ascending by price | FE `binListing.ts` |

---

## 7. Retention / Pruning

| Table | Policy | Cron / Source |
|-------|--------|---------------|
| `tcgplayer_price_snapshots` | keep all `<48h`; older → 1 row/(product,finish,day); sub-$0.99 cards never snapshotted (`< 99` skip in insert fn) | `50 */6 * * *` `20260606120000` + `20260913000000` |
| snapshot size WARN | `> 400 MB` | `20260731000000` |
| `market_rss_active_observations` | delete `>16 days` (**floor 14** — detector pair window) | `20260607041448` + `20260925020000` |
| `market_listing_qty_observations` | delete `>90 days` | `35 1 * * *` |
| `market_sold_fetch_log` | delete `>30 days` | `20260610140000` |
| `cron.job_run_details` | delete `>7 days` | `20260629000000` |
| `dashboard_hot_mover_entries` | delete `>90 days` | `40 1 * * *` `20260711000000` |
| `sold_comp_guard_rejections` | delete `>30 days` | `55 1 * * *` `20260721000000` |
| `card_fetch_throttle` | delete `>2 days` | `20260802000000` |
| `feedback_submission_throttle` | delete `>7 days` | `20 3 * * *` `20261032000000` |
| `portfolio_value_snapshots` | keep 400 days | `45 1 * * *` `20260713000000` |
| `ingest_run_log` | delete `>30 days` | `10 2 * * *` |
| **Permanent (never prune)** | `market_observed_sales`, `market_sold_comp_snapshots`, `graded_card_sold_comps`, `portfolio_value_snapshots` (moat / history) | policy |
| Parked-refresh correction | reset `next_sold_refresh_at > now+90d` back to due | SQL `20260610100000` |

---

## 8. Dead-Letter Recovery

| Rule | Value / condition | Source (`20260610130000` unless noted) |
|------|-------------------|----------------------------------------|
| Resurrection ladder | 1d → 3d → 7d; max 3 resurrections; then `retry_after=null` (terminal) | |
| Requeue priority | 30 | |
| Protected band never dead-lettered | `priority>=76` (Hot 24 + newest-set) → 6h plateau lease instead | EDGE queue-worker / SQL `20260812000000` |
| Servability retirement | immediately retire if no fallback can serve (no observed summary AND not PPT-eligible) | SQL `20260628170000` |
| Sealed never PPT-eligible | requeue requires non-blank `card_number` | SQL `20260704120000` |
| Dead-letter sink | `retry_after=now+24h`; `next_sold_refresh_at=now+30d` | EDGE queue-worker |

---

## 9. Sold Queue Worker Clamps (env)

| Setting | Default | Clamp |
|---------|---------|-------|
| `MARKET_SOLD_COMPS_MAX_ATTEMPTS` | 5 | `[1,20]` |
| `MARKET_SOLD_COMPS_BATCH_SIZE` | 4 | `[1,20]` |
| `MARKET_SOLD_COMPS_SEARCH_DELAY_MS` | 3000 | `>=0` |
| `MARKET_SOLD_COMPS_TIME_BUDGET_MS` | 100000 | `[10000,140000]` |
| Failure backoff | `2min·2^(n-1)` | cap 24h |
| Worker lock TTL | 240s | > time budget |
| `MARKET_OBSERVED_QTY_BATCH` | 40 | `[1,150]` |
| qty-poll inter-call delay | 500ms | — |
| qty-poll time budget | 100000ms | — |

---

## 10. Alerts

| Rule | Value / condition | Source |
|------|-------------------|--------|
| Alert kinds | `sold_above / sold_below / hot_mover_enter / graded_sold_above / graded_sold_below` | SQL `20260710000000` / `20260725000000` |
| Threshold constraint | `hot_mover_enter` → NULL; sold/graded → `threshold_cents IS NOT NULL AND > 0` | SQL `20260712000000` |
| Hot-mover dedupe | unique `(user, card) WHERE kind='hot_mover_enter'` | SQL `20260711000000` |
| Due-alert gate | `entered_at > coalesce(last_triggered_at, created_at)`; 24h debounce | SQL / EDGE dispatcher |
| Per-tier caps (**see §0 sync contract**) | free **0** / collector_pro·seller_pro·collector_seller **25** / shop **100** | SQL `alert_subscription_cap_for_tier` `20260807000000` (authoritative); FE mirror `ALERT_CAP_BY_TIER` `tierConfig.ts` drives the "X of N used" meter + at-cap "+ Add" disable in `PriceAlertsPanel` |
| Cap grandfathering | existing alerts stay listed/deletable; trigger blocks only new inserts | FE `AlertsPage.tsx` |
| Dispatch spacing | 600ms between per-user sends (~2 req/s Resend); mark only after 2xx | EDGE `alert-dispatcher` |
| Delivery gate | requires both `RESEND_API_KEY` + `ALERT_EMAIL_FROM`, else stub mode (marks nothing) | EDGE `alert-dispatcher` |

---

## 11. Billing / Tier Gating

| Rule | Value / condition | Source |
|------|-------------------|--------|
| Fail-closed tier | unknown/no-session → `free` | SQL `current_user_tier()` `20260807000000` · FE `normalizeTier` |
| Graded price reads | paid-or-operator (`current_user_tier()<>'free' OR is_operator()`) | SQL `20260811000000` · FE `tierAllowsGradedPrices` |
| Alerts / price-history | paid-only | FE `tierConfig.ts` / SQL |
| BIN reads | FREE (anon + authenticated) — planned affiliate surface | SQL `20260811000000` |
| Price-ID allowlist | only 4 configured env price IDs → 400 otherwise | EDGE `stripe-create-checkout` / `stripe-webhook` |
| Redirect allowlist | `success/cancel/return_url` origin must exactly equal the resolved app URL (`LIVE_APP_URL` in prod / `DEV_APP_URL` locally, `_shared/app_url.ts`) | EDGE `stripe-create-checkout` / `-portal` |
| Trial gate | `STRIPE_TRIAL_DAYS` default 14; applied only if `>0 AND !had_paid_subscription` (monotonic — anti-trial-farming) | EDGE `stripe-create-checkout` |
| Webhook out-of-order guard | apply only when event `created` strictly newer than watermark | SQL `20260804000000` |
| Webhook idempotency | insert into `stripe_webhook_events`; `23505` → ack dup; failure → 500 + delete idempotency row | EDGE `stripe-webhook` |

---

## 12. Graded Cards

| Rule | Value / condition | Source |
|------|-------------------|--------|
| Constraints | `price_cents>0`; summary `sale_count>=0`, prices `>0`; `window_days` default 90 | SQL `20260724000000` / `20260625060000` |
| Grade parse | `/(psa|cgc|bgs|sgc)(\d{1,2})(_\d)?/`; grade `>0 AND <=10` | EDGE `pokemon_price_tracker.ts` `parseGradeKey()` |
| Graded block acceptance | require parseable avg AND `count>=1` (zero-sale dropped) | EDGE `pokemon_price_tracker.ts` |
| **No ratio guard on graded** | graded legitimately 10–30× raw baseline — write without band | EDGE `market_sold_comps_ingest_card.ts` |
| Dedup | unique `ebay_item_id` (per-sale); unique `(card,company,grade,sold_at)` for PPT daily bucket; `card_type` excluded | SQL `20260628140000` / `20260724000000` |

---

## 13. Ingest-Card Fetch Logic (sold path)

Source: EDGE `market_sold_comps_ingest_card.ts`

| Rule | Value / condition |
|------|-------------------|
| Fallback chain order | observed → PriceCharting → Browse estimate (Finding API decommissioned 2025-02-05; PPT was the 2nd leg until 2026-11-30, now graded-only) |
| Dormancy streak | park in 1-year dormant tier after 3 consecutive verified-clean empties; any data resets |
| High-value dormancy exemption | `tcgplayer_price_cents >= 5000` ($50) never goes dormant |
| Observed fallback gates | `sample_size>=3`, `most_recent_observed_at > now-30d`, `pptSoldAcceptable()` (sealed exempt) |
| PPT fallback gates | primary finish only; miss-cache skip; 2-credit budget; `pptSoldAcceptable()` |
| PPT miss-cache scope | only `ppt_no_card_in_response` cached (7d); other "unavailable" not cached |
| Browse fallback | sealed → null; limit 25; P25 estimate; accept `sample>=5` + band; log rejection only if `items>=5` |
| Empty semantics | `sampleSize=0` = verified clean empty → keep last-known-good, no overwrite, no dead-letter |
| Snapshot-on-change | insert only when `sampleSize>0` AND avg/sample changed |
| Refresh cadence tiers | active hot1/warm7/normal3/cold30; sold adds dormant365 (days) | EDGE `market_refresh.ts` |

---

## 14. Collection / Import / Portfolio

| Rule | Value / condition | Source |
|------|-------------------|--------|
| Max lot price | `100,000_00` ($100,000); reject NaN/`<0`/over-max; blank → unpriced | FE `useCollectionLots.ts` / `lotPriceInput.ts` |
| Lot price DB constraint | `price_cents >= 0`; RPC rejects NULL/`<0` (nullable since quick-adjust) | SQL `20260628032403` / `20260801000000` |
| Quantity clamps | floor at 0 on adjust/consume | FE `useCollectionLots.ts` |
| Card-number format | `^(\d{1,4})/(\d{1,4})$` → `"123/456"`; blank → `—` | FE `cardNumberFormat.ts` |
| CSV finish whitelist | normal/holo/holofoil/reverse holo/reverse holofoil/rh; else row error | FE `parseCollectionCsv.ts` |
| CSV quantity | whole `^\d+$` and `>0`; blank→1; fractional rejected | FE `parseCollectionCsv.ts` |
| CSV price | `^\d+(\.\d{1,2})?$` after stripping `$ ,`; blank→null | FE `parseCollectionCsv.ts` |
| CSV date | `^\d{4}-\d{2}-\d{2}$` else today (soft) | FE `parseCollectionCsv.ts` |
| CSV match query cap | 50 candidates; exactly 1 → matched, >1 → ambiguous, 0 → not_found | FE `matchCsvRowToCard.ts` |
| CSV import throttle | 150ms between sequential writes | FE `importCollectionRows.ts` |
| Portfolio valuation blend (**see §0 sync contract**) | `combineUnitValueCents = max(tcg, sold)`; graded = summary display else raw floor | EDGE `portfolio-snapshot` ⇄ FE `usePortfolioValuation.ts` |
| Portfolio snapshot pagination | `PAGE_SIZE=1000` `.range()`; `.in()` chunk 300; upsert 500; skip-and-log per page | EDGE `portfolio-snapshot` |

---

## 15. Data-Health Digest Thresholds

Source: SQL `run_data_health_digest()` (latest full restate `20260803000000`)

**CRITICAL:** worker `runs_24h=0` · `processed_24h=0` while runs>0 · no `catalog-finalize` ok in 26h · any hard `cron_http_errors_24h>0`

**WARN:** `errors_24h > processed_24h AND > 10` · `qty_delta_30d=0` (moat stalled) · `dead_active>50` · `sold_queue_oldest_ready_hours>48` (`sold_queue_stuck`, `20260919000001`) · outliers delta `>5` · stale-ratio delta `>5` · `hot_stale>12` (hot movers no refresh 48h) · `failed_groups>0` · `finish_drift_stale>0` · `snapshot_gap>0` · `sealed_bin_7d=0` · `bin_newest < now-2d` · `graded_newest < now-3d` · `portfolio_snapshot_today=0` · `cron_http_timeouts_24h>0` · snapshot size `>400MB`

**Windows:** stale ratio = priced rows (`average_price_cents not null`) with `coalesce(last_checked_at, updated_at) < now-21d` · hot-mover stale = no `coalesce(last_checked_at, updated_at)` in 48h — both recheck-aware since `20260915000000`, because a verified-empty recheck bumps `last_checked_at` only and an `updated_at` window would call empty placeholders stale forever · finish-drift = empty `created_at < now-2d` OR non-empty `updated_at < now-32d` · snapshot gap persisted `>2d` · `cron_post` pg_net timeout 150s

---

## 16. Shared Plausibility Ceilings (fetch/parse guards)

The three price/shipping ceilings are defined once in `_shared/listing/plausibility.ts`
(unit-explicit names to prevent a 100× cents/dollars bug); call sites import them.

| Ceiling | Constant (`plausibility.ts`) | Consumers |
|---------|------------------------------|-----------|
| `$1,000,000` USD | `MAX_PLAUSIBLE_PRICE_USD` | `browse_item_qty.ts`, `tcgcsv_product.ts` (×2), `pokemon_price_tracker.ts` |
| `$100,000` (10M¢) Browse item price | `MAX_BROWSE_PRICE_CENTS` | `ebay_market.ts` |
| `$500` shipping cap | `MAX_SHIPPING_USD` | `ebay_market.ts` |

Other (not price ceilings):

| Rule | Value | Where |
|------|-------|-------|
| Price-history buckets | max 400 daily; only `^\d{4}-\d{2}-\d{2}$` keys | `pokemon_price_tracker.ts` |
| Error-log truncation | 300 chars (worker first_error, alert/stripe errors) | various EDGE |

---

## Changelog

### 2026-07-24
- **§2 Newest-set dormancy skip** — `market_sold_enqueue_newest_release_sets`
  (`20260909000000`) now gates on `next_sold_refresh_at` so dormant newest-set
  singles (parked 365d out after 3 straight verified-clean empties) are no longer
  re-enqueued/re-verified/re-parked every 24h. This closed the bulk of the worker's
  ~74% empty-result churn (1609 of 2185 processed finishes were verified-empty).
- **§2 Operator backlog view** — added `market_sold_queue_depth` (`20260910000000`),
  the operator-gated backlog counterpart to the throughput view
  `market_sold_fetch_health`; wired into the Admin "Sold Comps Worker" tiles.

### 2026-07-23 — Fixed low-value BIN inconsistency
In `market_comps_ingest_card.ts`, the main (non-empty-search) BIN branch called
`lowValueExclusionFields(card)` — passing the whole `card` object where every other
call site passes `card.tcgplayer_price_cents ?? null`. `isLowValuePriceExcluded()`
expects a number, so the object failed `Number.isFinite` and the low-value flag was
**never set on the primary BIN-fetch path**. Fixed to pass
`card.tcgplayer_price_cents ?? null`, matching the other three call sites.
