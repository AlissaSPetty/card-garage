# CLAUDE.md — tcgcard-research-price-app

**This is the primary entry point for all AI agents.** Read this file first. Do not index the entire repository. After reading this file, open only the files directly relevant to your assigned task.

---

## What This App Is

A **Pokémon TCG market-intelligence platform** for operators/sellers. It unifies three data sources on a single catalog of 250k+ cards:

- **TCGplayer prices** — nightly sync via [tcgcsv.com](https://tcgcsv.com) (free, no API key)
- **eBay sold comps** — per-finish (Normal / Holo / Reverse Holo) via eBay Finding API
- **eBay active BIN comps** — Browse API, triggered on card detail page view (cooldown-gated)

The catalog grid shows sold + TCGplayer prices. BIN (active listings) data appears only on the card detail page. A **Hot 24** widget surfaces the top-24 cards by TCGplayer price movement, and those are the only cards that auto-refresh sold comps.

**Current status:** Public sign-up shipped (magic link + email/password, both require email confirmation). Stripe billing shipped (Seller Pro $12/mo, 14-day trial). Roadmap includes tier gating (MVP-03), price alerts, and a card scanner.

---

## Repository Layout

```
tcgcard-research-price-app/
├── CLAUDE.md                          ← you are here; primary agent entry point
├── AGENTS.md                          ← brief repo map; points here
├── README.md                          ← setup / quick-start for humans
├── supabase/
│   ├── migrations/                    ← all schema changes (Postgres + pg_cron)
│   └── functions/                     ← Deno Edge Functions (Supabase)
│       ├── _shared/listing/           ← shared TypeScript modules
│       ├── market-sold-comps-queue-worker/   ← SOLE writer to market_sold_comps
│       ├── market-observed-qty-poll/         ← observed sales: getItem qty deltas (pg_cron 2x/day)
│       ├── market-comps-ingest/              ← BIN comps batch (manual/operator)
│       ├── market-comps-card-fetch/          ← BIN comps on card detail view
│       ├── market-comps-scheduled-ingest/    ← BIN comps orchestrator (pg_cron weekly)
│       ├── pokemon-card-images-ingest/       ← TCGplayer catalog via tcgcsv
│       ├── tcgcsv-catalog-scheduled-ingest/ ← catalog orchestrator (pg_cron nightly)
│       ├── tcgcsv-catalog-retry-failed/     ← retry failed catalog groups
│       ├── stripe-create-checkout/          ← create Stripe Checkout Session (user JWT auth)
│       ├── stripe-create-portal/            ← create Stripe Customer Portal session (user JWT auth)
│       ├── stripe-webhook/                  ← sync Stripe subscription state → billing_subscriptions (Stripe sig auth)
│       ├── alert-dispatcher/                ← POST-04 sold-threshold + POST-05 hot-mover-entry alert evaluator (pg_cron every 10 min); email delivery stubbed (logs only, no provider wired up)
│       └── portfolio-snapshot/               ← POST-10 daily portfolio value snapshot writer (pg_cron daily 21:05 UTC); sole writer of portfolio_value_snapshots
├── listing-admin/                     ← Vite + React operator UI
│   └── src/
│       ├── App.tsx                    ← auth shell + routing (delegates to AuthPage when unauthenticated)
│       ├── AuthPage.tsx               ← public sign-up/sign-in — magic link or email/password + ToS checkbox
│       ├── BillingPage.tsx            ← subscription tier display, Upgrade CTA, Manage Subscription link
│       ├── AlertsPage.tsx             ← `/alerts` route — lists the user's sold-threshold and hot-mover-entry alerts across all cards
│       ├── ThemeToggle.tsx            ← shared theme toggle button
│       ├── PokemonDashboard.tsx       ← main catalog grid + filters + sold comps
│       ├── CardDetailPage.tsx         ← per-card detail: BIN + sold + TCGplayer
│       ├── pokemonDashboardGridFetch.ts ← Supabase query for catalog grid
│       ├── listingCatalogStatus.ts    ← catalog ingest status RPC wrapper
│       ├── tcgFinishScope.ts          ← finish tri-sync (must match SQL + Edge)
│       ├── useCollection.ts           ← user collection hooks (query + adjust RPC)
│       ├── useAlerts.ts               ← POST-04/POST-05 alert hooks (list/create/delete `alert_subscriptions`)
│       ├── CollectionQuantityStepper.tsx ← shared − qty + stepper
│       ├── supabaseClient.ts          ← Supabase JS client init
│       ├── queryClient.ts             ← TanStack Query client + IDB persister
│       └── theme.ts                   ← light/dark theme helpers
├── public-pages/                      ← POST-03 public SEO price pages — thin Astro satellite (see its README.md)
│   └── src/
│       ├── pages/card/[id]/[slug].astro ← server-rendered card price page (canonical slug 301, JSON-LD, CDN cache headers)
│       ├── pages/sitemap.xml.ts       ← hot movers + top-5k priced cards
│       ├── lib/supabaseServer.ts      ← service-role server-only reads: card identity + TCG prices + sold comps ONLY
│       └── middleware.ts              ← best-effort per-IP rate limit on /card/
├── listing-pipeline/                  ← Node tsx CLI scripts
│   └── cli/                          ← operator scripts (ingest, enqueue, etc.)
├── __tests__/                         ← Jest tests for shared pipeline logic
│   └── integration/                  ← DB-backed Jest tests (opt-in via RUN_DB_INTEGRATION_TESTS=1, own jest.integration.config.js, never runs under plain `npm test`/CI)
├── Market Research/                   ← Business plan, competitors, user stories
│   ├── PLATFORM_OVERVIEW.md          ← product strategy + roadmap summary
│   ├── BUSINESS_PLAN.md
│   ├── competitors/
│   └── user-stories/
└── .cursor/rules/                     ← agent behavior rules (Cursor + Claude)
    ├── platform-agent-onboarding.mdc  ← always-on: read order + invariants
    ├── ebay-sold-comps.mdc            ← sold comps subsystem deep reference
    ├── market-research-docs.mdc       ← doc conventions for Market Research/
    └── claude-md-maintenance.mdc      ← rule: keep this file current
```

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Database + Auth | Supabase (Postgres 15, RLS, Realtime, pg_cron, pg_net) |
| Edge Functions | Deno (Supabase Edge Functions) |
| Frontend | React 19, Vite 6, React Router 7, TanStack Query 5 |
| Frontend persistence | IndexedDB via `idb-keyval` + TanStack persister |
| Language | TypeScript ~5.9 throughout |
| CLI runtime | Node + `tsx` (listing-pipeline) |
| Testing | Jest 29 + ts-jest (root, pure-function unit tests), Vitest 4 (listing-admin), Jest DB-integration project (`jest.integration.config.js`, `__tests__/integration/`, opt-in via `RUN_DB_INTEGRATION_TESTS=1` against local Supabase — not run by plain `npm test` or CI) |
| Scheduling | pg_cron only — no GitHub Actions cron |
| CI | GitHub Actions (`.github/workflows/`) — build/test only, not scheduling |

---

## Data Flows

### 1. TCGplayer Catalog (nightly)

```
tcgcsv.com (JSON) 
  → pokemon-card-images-ingest (Edge, per group/set)
  → pokemon_card_images (upsert on tcgplayer_product_id)
  → insert_tcgplayer_snapshots_if_changed() — change-only write to tcgplayer_price_snapshots
  → listing_catalog_meta (generation bump, realtime)
  → dashboard_hot_movers (repopulate top-24 by price delta)
  → dashboard_hot_sealed_movers (repopulate top-25 sealed products by price delta)
  → dashboard_hot_sealed_movers_by_category (repopulate top-25 per sealed-product category: booster_box / elite_trainer_box / booster_bundle / collection_tin / single_pack)
  → pokemon_series_summary (repopulate series → newest-release aggregate; backs list_distinct_pokemon_series())
```

- Orchestrated by `tcgcsv-catalog-scheduled-ingest` via pg_cron in **burst windows** around tcgcsv's ~00:00/~06:00 UTC price publishes: `20,35,50 0,6 * * *` plus a tail fire at 01:05/07:05 (`tcgcsv-catalog-ingest-tail`), migration `20260706203718`. Same-day group skip (`tcgcsv_group_last_success_date`) makes extra fires idempotent no-ops that still log.
- `POKEMON_CARD_IMAGES_GROUPS_PER_RUN` code default is 500 but **prod sets the edge secret to 40** (2026-07-06 hardening). At 500 the single call processed the whole catalog, blew past the edge-function kill window, and died before its end-of-run `ingest_run_log` write — every night, silently (per-group successes and snapshots persisted, so the system converged and nothing alarmed; digest `ingest_log_gap` now watches for this). At 40 groups/call every invocation completes and logs, and the orchestrator's between-batches 50s deadline + `clearIngestRunning` path actually functions. A legacy `pokemon-card-images-ingest-daily` pg_cron job (06:00 UTC, called the ingest **directly** via `net.http_post` — not via the orchestrator; created outside migrations) had been kept as a mop-up pending a clean week of the burst schedule; **retired 2026-07-15** (migration `20260715000000_retire_legacy_catalog_ingest_daily_cron.sql`) once `ingest_run_log` showed clean runs across every burst window for over a week.
- Snapshot writes are **change-only**: a new `tcgplayer_price_snapshots` row is only inserted when `market_price_cents` differs from the last stored value. Cards with stable prices generate zero snapshot writes per ingest run.
- **Card upserts are no-op-suppressed (migration `20260703045951`):** a BEFORE UPDATE trigger on `pokemon_card_images` (`trg_pokemon_card_images_noop_suppress`) skips the heap write when nothing but `updated_at` would change, and owns the `updated_at` bump on material changes — the ingest no longer sends `updated_at`, whose meaning is now *last material change*, not last ingest touch (ingest recency comes from `list_recent_tcgplayer_ingest_dates()`, which reads snapshots). Suppressed rows are absent from upsert RETURNING, so the ingest backfills their card ids before writing snapshots (fails the group closed if the backfill errors). Before this, every 6-hour run rewrote all ~32k rows (82 MB heap vs ~31 MB live; VACUUM FULLed to 29 MB on 2026-07-03). The same migration dropped five never-scanned indexes (`idx_pokemon_card_images_name_lower` — the dashboard's `%…%` ilike can't use it — `idx_pokemon_card_images_updated`, `idx_pokemon_card_images_card_set`, `idx_market_rss_cards_updated`, `idx_market_rss_cards_ebay_item`) and the never-populated, never-read `pokemon_set_display` table.
- Failures tracked in `tcgcsv_ingest_failed_groups`; retried by `tcgcsv-catalog-retry-failed` (pg_cron 5x/day).
- **Contract parity (DATA_STRUCTURE_PLAN item 6, 2026-07-02):** tcgcsv payloads are strictly validated before any write, mirroring the PPT adapter's refuse-unknown-shapes posture. `validateTcgcsvGroupPayload()` (in `tcgcsv_product.ts`) type/range-checks every consumed field (prices: finite, > 0, ≤ $1M — same bounds as PPT's `dollarsToCents()`); a failing group goes to `tcgcsv_ingest_failed_groups` with a `shape_mismatch` error and **no partial upsert**. A failed `/prices` fetch also fails the group closed (proceeding would null every stored price). Then a run-level plausibility gate (`tcgcsvGroupPricePlausibility()`): if the incoming payload would null — or shift by > 50% relative — more than 40% of a group's existing non-null prices (min sample 5), the whole group fails closed and the catalog keeps yesterday's prices ("change" means *material* change; counting cent-level daily drift would fail volatile-but-healthy groups closed). Failed groups surface in the AdminPage failed-groups panel and as the digest's `catalog_failed_groups` WARN (migration `20260702160000`). Jest fixtures: `__tests__/listingPipeline/tcgcsvProduct.test.ts`.
- Generation bump triggers `finalize_listing_catalog_generation_bump()`, which first calls `refresh_tcgplayer_price_deltas()` (materializes delta columns onto `pokemon_card_images`) and `refresh_pokemon_series_summary()` (materializes the series → newest-release aggregate onto `pokemon_series_summary`, migration `20260709030000`), then repopulates `dashboard_hot_movers` with the top-24 cards by delta, `dashboard_hot_sealed_movers` with the top-25 sealed products (`card_number` null/blank) by delta, and `dashboard_hot_sealed_movers_by_category` with the top-25 sealed products *per category* (migration `20260706000000`; categories added later phase in automatically — the insert partitions dynamically by `public.sealed_product_category(name)`, no `finalize` change needed per new category). Both refreshes must run before finalize reads their outputs — this ordering is baked into `finalize` itself. Both sealed tables are price-only — finalize's new-entrant sold-comp enqueue loop is not extended to them (migrations `20260705000000`, `20260706000000`), since no sold-comp source can serve sealed products (see `20260704120000_exclude_sealed_products_sold_comps.sql`).
- **New-entrant detection also feeds POST-05 (migration `20260711000000`):** the same `v_prev_hot_ids` diff `finalize` already computes for the sold-comp priority enqueue now also inserts a row per new entrant into `dashboard_hot_mover_entries` (append-only, pruned to 90 days). This is the only place that persists hot-mover membership history — `dashboard_hot_movers` itself only ever holds today's top-24, so without this log there'd be no way to detect "entered Hot 24 since I last checked" for the alert evaluator.
- **Per-category sealed Hot 25 (migration `20260706000000`, extended `20260707000000`):** `public.sealed_product_category(name)` name-pattern-matches sealed products into `booster_box` / `elite_trainer_box` / `booster_bundle` / `collection_tin` / `single_pack` (case/display bulk variants are excluded first, same rule as the combined widget). **Trick or Trade exclusion (migration `20260706010000`):** Trick or Trade Booster Bundles (Halloween-themed promo product) matched the `booster_bundle` branch purely on the "Booster Bundle" substring; they're now excluded up front (same early-return pattern as case/display) and fall through to `null`. **Code Card / single_pack (migration `20260707000000`):** `single_pack` matches `\ybooster pack\y` excluding `blister`/`bundle` substrings (rules out multi-pack blisters and "Booster Pack Art Bundle"/"... Bundle [Set of N]" bulk SKUs; "Sleeved Booster Pack" is correctly included — it's an individually-sleeved single pack). While adding it, a latent bug was fixed: TCGplayer's digital "Code Card - `<product>`" SKUs (online codes, not physical product) were matching `booster_box`/`elite_trainer_box`/`booster_bundle`/`collection_tin` purely by name; `code card` is now excluded up front for all categories. Uncategorized products (Trick or Trade, Build & Battle Box, blister packs, code cards, etc.) get `null` and simply don't appear in any per-category row — they still surface in the combined Hot Sealed 25 widget and the general sealed catalog grid. `dashboard_hot_sealed_movers_by_category` holds top-25 rows per category, `primary key (category, pokemon_card_image_id)`, unique `(category, rank)`.
- **`refresh_tcgplayer_price_deltas()` performance:** Uses a single `MATERIALIZED` CTE with `ROW_NUMBER() OVER (PARTITION BY pokemon_card_image_id, sub_type_name ORDER BY ingested_at DESC)` — one index scan via `idx_tcgplayer_price_snapshots_card_ingested`, no sort step. `rn=1` = latest price, `rn=2` = previous price. The function carries `SET statement_timeout = '10min'` at the function level (migration `20260625020038`).
- **`finalize_listing_catalog_generation_bump()` timeout:** Also carries `SET statement_timeout = '10min'` (migration `20260625032203`). Without it the session default (2 min) cancels the hot-mover INSERT and meta UPDATE on slow runs.
- **`finalize` null-price guard:** Cards are only inserted into `dashboard_hot_movers` when `tcgplayer_price_cents IS NOT NULL` (migration `20260625_hot_movers_exclude_null_price_cards`). Vintage cards can have a non-null snapshot delta but a null current price when TCGplayer has no market data — without the guard they top the Hot 24 with "—".
- **Finalize safety net:** `maybe_finalize_catalog_generation()` (pg_cron every 30 min) fires `finalize` if all groups have a success record for today, `ingest_running = false`, and `dashboard_hot_movers` hasn't been updated today. Catches the case where the Edge Function was killed before reaching the `done` path. Failed attempts are written to `ingest_run_log` (`triggered_by='safety_net'`, `ok=false`). A stuck `ingest_running=true` blocks it — use `SELECT public.force_catalog_finalize();` to clear the lock and run finalize, or `SELECT * FROM catalog_finalize_status();` to diagnose.

### 2. eBay Sold Comps (queue-based, hot movers only)

```
dashboard_hot_movers (top-24 cards)
  → market_sold_enqueue_due() [pg_cron every 30 min]
  → market_sold_finish_queue (one row per card+finish)
  → market-sold-comps-queue-worker [pg_cron every 10 min]
  → observed sales inference OR PokemonPriceTracker OR Browse BIN estimate
  → market_sold_comps (upsert) + market_sold_comp_snapshots (on change)
  → Realtime → listing-admin UI
```

- **Only top-24 hot movers auto-refresh.** Non-hot-mover cards keep their last-known sold data indefinitely.
- Budget-gated by `ebay_finding_budget` (token bucket, 5000 calls/day default).
- Dead-letters after `MARKET_SOLD_COMPS_MAX_ATTEMPTS` (default 5) failures.
- **Finding API status (2026-06):** eBay permanently decommissioned the Finding API on 2025-02-05. The worker no longer calls it. The Railway proxy (`ebay-finding-proxy/`) is retired — remove the Railway service and `EBAY_FINDING_PROXY_URL` / `EBAY_FINDING_PROXY_SECRET` env vars when convenient. See `SOLD_COMPS_RELIABILITY_PLAN.md` for the approved multi-source strategy.
- **No-overwrite semantics (Phase 0):** throttle/error responses (HTTP 503, HTML bodies, `ack=Failure`) throw and retry — they are never recorded as "no sold items". A verified-clean empty (ack=Success, 0 items) keeps the last-known-good comp values and bumps `market_sold_comps.last_checked_at` only. Cards park in the 365-day dormant tier only after 3 consecutive clean empties (`pokemon_card_market_refresh.consecutive_empty_sold_count`); cards ≥ $50 TCGplayer never park.
- **Background sweep (resized, Phase 4):** `market_sold_sweep_background(p_observed_batch, p_ppt_batch)` only enqueues work the source chain can serve. Part A (every 30 min, priority 50 → 7-day cycle): non-hot-mover cards with usable observed summaries. Part B (`sold-comps-ppt-tranche`, hourly, priority 35 → 30-day cycle): priced (≥ $3) cards for PPT, PRIMARY FINISH ONLY, 24 cards/day to fit the credit budget. **Dead-letter exclusion (migration `20260702190000`):** Part B skips any card with a dead-letter row (active or retired) — items that failed the full source chain re-enter only via the daily requeue's resurrection ladder; Part A skips finishes with an *active* dead letter (retired items with grown observed data still recover via Part A). The exclusion self-heals: worker success deletes the card+finish's dead-letter rows (`20260703000000`). The worker also pushes `next_sold_refresh_at` +30 days on every dead-letter so failed cards sink in the sweep ordering. Without these, sweep Part B re-enqueued the same 18 unservable items (code cards/sealed) hourly forever — ~200 worker errors/day and a 10x-inflated dead-letter count (2026-07-02 digest triage).
- **Sealed products — sold comps via observed-sales inference (migration `20260704120000`; BIN-ingest fix, no migration — TS-only):** sealed products (booster boxes, cases, bundles — `card_number` null/blank) have no PPT (singles-only database) or Browse-BIN-estimate (`tryBrowseSoldFallback` explicitly refuses sealed — query match quality would be poor at fetch time) source, and never did. Part B of the sweep excludes sealed products outright (they were being selected for PPT, a source that can never serve them), and `market_sold_requeue_dead_letters()`'s PPT-eligibility check requires a real card number — previously a sealed dead letter was judged "PPT-eligible" forever and resurrected on the 3/7-day ladder indefinitely instead of retiring. This was the cause of the 2026-07-03 `worker_error_rate` WARN (175 errors, all `no_sold_data_source_available` from the same ~12 sealed items).
  The real fix (see §3 below) was upstream: BIN ingest silently no-op'd for every sealed product because its search-query builders (`ebayCompSearchQuery`/`canonicalMarketRssTitle`) required a non-empty `card_number`, so `market_rss_cards`/`market_rss_active_observations` never had sealed rows to infer sales from — contrary to an earlier (incorrect) claim here that BIN already worked for sealed products. `market_comps_ingest_card.ts` now routes sealed products through the already-existing `isSealedProduct()`/`ebaySealedSearchQuery()`/`canonicalSealedRssTitle()` helpers (`market_comps.ts`), so both the on-demand fetch and the weekly crawl populate real BIN data for sealed products. `market_observed_detect_disappearances()`, `market_observed_sold_summary`, `market_sold_finish_servable()` (already special-cased sealed `'Normal'`), and sweep Part A needed no changes — all are keyed purely on `(pokemon_card_image_id, card_type)` with no finish-count assumptions, so sealed sold comps now phase in automatically via `source='observed'` as BIN observation history accumulates. **Accepted limitation:** `market-observed-qty-poll` (confirmed qty-delta sales) only polls `dashboard_hot_movers` listings, which excludes sealed products by design — so sealed sold comps are disappearance-inferred only (confidence capped ~0.90, "Observed (est)" badge) until/unless the poller is extended to also cover `dashboard_hot_sealed_movers`. PPT and the Finding-API-era Browse-estimate fallback remain correctly excluded for sealed (genuinely can't serve them).
- **Finish-drift guard (migration `20260702150000`):** `market_sold_finish_servable(card_id, finish)` (finish ∈ `tcgplayer_active_finishes()`, or sealed-product 'Normal') is the single gate for sold-comp work. `market_sold_enqueue_background()` refuses unservable finishes, sweep Part A filters observed finishes through it, and `market_sold_requeue_dead_letters()` retires dead letters whose finish went inactive. Drifted `market_sold_comps` rows (finish no longer servable) are pruned daily at 12:30 UTC by `market_sold_prune_drifted_comps(30)` — empty placeholders immediately, data-carrying rows after 30 days without refresh (history survives in `market_sold_comp_snapshots`, FK is ON DELETE SET NULL — but is hidden from `card_price_history` by that view's servability filter, migration `20260709000000`, so drifted series never render on charts). The same migration one-off deleted all then-unservable snapshot rows (~2,584: 6 wrong-finish data rows from pre-guard writes — found via a Holo-only Flareon Star charting a "Normal (sold)" line — plus null-price placeholders); a data correction, not a prune policy change. Note: vintage cards whose only TCGplayer finish keys are `"Unlimited Holofoil"`/`"1st Edition Holofoil"` match no canonical finish, so `tcgplayer_active_finishes()` falls back to its legacy `tcgplayer_price_cents`-counts-as-Normal branch — their sold comps are legitimately servable but display under the 'Normal' label; relabeling them means extending the finish tri-sync (invariant #4), deliberately not done in the 2026-07-06 cleanup.
- **Hot-mover failure plateau:** hot items that exhaust attempts park on a 6-hour lease (retried ~4x/day for residual Finding windows) instead of short-cycling, so they don't starve sweep items out of the batch.
- **PPT miss cache:** cards PPT doesn't know are recorded in `ppt_lookup_misses` and skipped for 7 days — lookups cost 2 credits and retry churn was draining the daily budget.
- **Sold-source fallback chain (worker, per queue item):** **observed sales** (our own inferred events via `market_observed_sold_summary`; per finish; needs sample ≥ 3 within 30 days; `source='observed'`) → **PokemonPriceTracker** (card-level; primary finish only; `source='pokemonpricetracker'`) → **Browse BIN estimate** (active listing median; `source='browse_estimate'`; also writes BIN data to `market_rss_cards` as side effect) → retryable error. **browse_estimate write guard (2026-07-06):** an asking-price median is only stored when the sample is ≥ 5 listings AND (when a TCG baseline exists for the finish) the median passes the same 25%–400% ratio band as `sold_comp_ratio_ok` — `browseEstimateAcceptable()` in `_shared/listing/browse_estimate_guard.ts` (pure, Jest-tested, must stay in sync with the SQL function and `soldCompFlagged()`). Rejections return the clean-empty shape, so last-known-good values are kept and `last_checked_at` bumps — no dead-letter churn. Added after browse_estimate dominated `admin_sold_comp_outliers` (worst: 858x TCG on sample 3). The eBay Finding API was permanently decommissioned on 2025-02-05 and is no longer called. `market_observed_sold_summary.average_price_cents` is the **median** (`percentile_cont(0.5)`) — outlier-robust, not the mean — and the view also exposes `price_spread_cents` (IQR) for dispersion (migration `20260628150000`).
- **Graded card separation — DORMANT:** the graded pipeline's only writer was the Finding API path, which died with the API's 2025-02-05 decommission; `graded_card_sold_comps` has **zero rows** in production (verified 2026-07-06) and no current source can populate it. The detection harness is retained for a future graded source: graded listings (PSA / CGC / BGS / SGC / BCCG) detected by title regex in `finding_sold_parse.ts`/`graded_detect.ts` route to `graded_card_sold_comps` instead of the sold average; the CardDetailPage graded table renders only when data exists, so users never see the empty state. Browse fallback uses query-level exclusion (`-PSA -CGC -BGS -SGC -BCCG -graded`) to keep graded items out of the ungraded average — that part is still active.
- **Observed-sales inference (Phase 3):** `market_observed_detect_disappearances()` (pg_cron every 30 min) turns vanished single-quantity BIN listings into probabilistic sale events; `market-observed-qty-poll` (Edge, 2x/day) polls Browse getItem `estimatedSoldQuantity` deltas on hot-mover listings for certain sales. Events accumulate permanently in `market_observed_sales`.

### 3. eBay BIN / Active Comps (demand-triggered)

```
User opens card detail page in listing-admin
  → market-comps-card-fetch (Edge, cooldown-gated)
  → eBay Browse API
  → market_rss_cards (upsert)
  → CardDetailPage displays BIN section
```

- Full catalog BIN backfill: `market-comps-scheduled-ingest` (pg_cron weekly, Sundays 03:00 UTC).
- Cooldown controlled by `MARKET_COMPS_CARD_COOLDOWN_MINUTES` env var.
- **Latency (on-demand path):** `market-comps-card-fetch` runs its per-finish Browse searches concurrently with no inter-search delay (`ingestOneCardMarketComps` option `concurrentFinishes: true`, `delayMs: 0`) — a user is waiting, the path is cooldown-gated, and each finish writes its own `market_rss_cards` row so parallel writes are safe. The batch crawl (`market-comps-ingest`) stays sequential with `MARKET_COMPS_SEARCH_DELAY_MS` spacing for throttle protection.
- **Frontend stale-while-revalidate:** `CardDetailPage` reads stored `market_rss_cards` rows directly on mount (authenticated SELECT) and renders the BIN section immediately; the Edge invoke runs as a background refresh under the "Updating listings…" overlay and swaps in fresh rows when it returns. A background-refresh error no longer hides already-rendered listings.
- **Sealed products:** `ingestOneCardMarketComps()`/`ingestBrowseListingsForFinish()` (`_shared/listing/market_comps_ingest_card.ts`) route sealed products (`card_number` null/blank) through `isSealedProduct()`/`ebaySealedSearchQuery()`/`canonicalSealedRssTitle()` (`market_comps.ts`) instead of the singles-only `ebayCompSearchQuery()`/`canonicalMarketRssTitle()`, which require a card number and previously returned `null` for every sealed product — so BIN comps silently never populated for them (both this on-demand path and the weekly crawl). Sealed products always resolve to a single `'Normal'` comp row (no finish variants). This also feeds `market_rss_active_observations`, which is what unblocked observed-sales-inferred sold comps for sealed products (see §2 above).

---

## Key Database Tables

| Table | Role |
|-------|------|
| `pokemon_card_images` | Master catalog — 250k+ cards, TCGplayer prices + metadata. `retail_price_cents` (migration `20260705030000`) — nullable manual MSRP/retail price, no ingest source provides this; populated by hand, sealed-product use case |
| `pokemon_card_images_with_market_activity` | View: catalog + delta fields + last-comp timestamps |
| `market_sold_comps` | eBay sold comp aggregates by `(card_id, card_type)`. `updated_at` = value last refreshed with data; `last_checked_at` = last fetch attempt of any outcome; `source_confidence` = for source=observed, weighted avg confidence of underlying events (1.0 = all qty-delta, <1.0 = mix of disappearance inferences) |
| `market_sold_comp_snapshots` | Append-only sold comp history (inserted on value change). `source_confidence` added `20260702170000`, persisted per snapshot by the queue worker (null on older rows) |
| `card_price_history` | **View — the unified price-history contract (DATA_STRUCTURE_PLAN item 5, migration `20260702170000`).** `(card_id, card_type, series, price_cents, observed_at, sample_size, source, confidence)` unioning `tcgplayer_price_snapshots` (`series='tcgplayer'`), `market_sold_comp_snapshots` (`'ebay_sold'`), `graded_card_sold_comps` (`'graded_sold'`). `card_type` normalized to canonical finishes (Holofoil → Holo etc.). security_invoker, granted to `authenticated` (product data, no operator gate). **Freeze contract:** the ONLY history surface the frontend reads — display work adds series toggles over this view, never new table reads; no new pipeline writers/sources without reopening the plan. Per-card queries verified index-backed on all three branches. **Servability filter (migration `20260709000000`):** the `ebay_sold` branch excludes rows failing `market_sold_finish_servable()` — snapshots are permanent while drifted `market_sold_comps` rows get pruned, so without the filter a wrong/drifted-finish snapshot rendered on `PriceHistoryChart` forever (forward-filled into a flat line) |
| `market_sold_finish_queue` | Work queue for sold comp refresh jobs |
| `market_sold_finish_dead_letter` | Failed queue items after max attempts. Auto-resurrected by daily pg_cron with decay (1d → 3d → 7d, max 3); hot movers are never dead-lettered. **Servability filter (migrations `20260628170000`, `20260702150000`):** `market_sold_requeue_dead_letters()` immediately retires (resurrections=3) any dead letter that has no current fallback — finish no longer in `market_sold_finish_servable()`, or no observed data for the finish AND not PPT-eligible (wrong finish or no product ID or recent PPT miss). Sweep Part A re-enqueues retired items independently once observed data grows (Part B never does — see the dead-letter exclusion above). Dead-lettering also sinks the card's `next_sold_refresh_at` +30 days. Duplicate rows per (card, finish) were collapsed one-off in `20260702190000`; the sweep exclusion prevents new ones. **Cleared on success (migration `20260703000000`):** the worker's success path deletes all rows (active + retired) for the succeeding card+finish — a row's presence means the item's *most recent* outcome is failure; success re-opens Part B eligibility and stops pointless resurrections. Failure history lives in `market_sold_fetch_log` (30 d), not here. |
| `market_sold_worker_lock` | Single-row claim lock enforcing the queue worker's single-writer guarantee |
| `market_sold_fetch_log` | Per-run worker summary (dequeued/processed/empties/errors); `market_sold_fetch_health` view aggregates the trailing 24 h; pruned to 30 days |
| `market_rss_cards` | eBay BIN (active listing) comps |
| `pokemon_card_market_refresh` | Per-card refresh timestamps + tiers |
| `dashboard_hot_movers` | Top-24 cards by price delta; gates sold enqueue. RLS: authenticated-only SELECT (policy from `20260607213126`) — **had been dormant since creation** because no migration ever ran `ENABLE ROW LEVEL SECURITY` on the table, leaving it fully readable/writable by `anon` until migration `20260707220000` turned RLS on (found via the DB advisor 2026-07-07). Writers (`finalize_listing_catalog_generation_bump()`) are `security definer` and unaffected. |
| `dashboard_hot_mover_entries` | POST-05: append-only log of cards newly entering `dashboard_hot_movers`, one row per entrant per finalize run (migration `20260711000000`). Written inside `finalize_listing_catalog_generation_bump()`'s existing new-entrant loop (the same `v_prev_hot_ids` diff used for the sold-comp priority enqueue). Pruned to 90 days by pg_cron. Backs `due_hot_mover_alerts()` — an alert fires when an entry lands after the alert's `last_triggered_at`/`created_at`. Operator-only RLS select (no frontend reads it directly). |
| `dashboard_hot_sealed_movers` | Top-25 sealed products by TCGplayer price delta; price-only, no sold-comp enqueue — mirrors `dashboard_hot_movers` for singles (migration `20260705000000`). **Excludes multi-box "case" quantities** (migration `20260705010000`): no structured pack/unit-count column exists on `pokemon_card_images` (tcgcsv ingest never captures one), so eligibility is name-based — `name ~* '\ycase\y'` (word-boundary, case-insensitive) is excluded unless it matches the carve-out `case file\|pencil case\|on the case`, which keeps unrelated products (Detective Pikachu "Case File" sets, "Pencil Case" merch) that happen to contain the word. Relies on TCGplayer's convention of appending literal "Case" to the bulk variant of a base product (e.g. "Booster Box" vs "Booster Box Case") — verify against new naming patterns if this starts under/over-filtering. |
| `dashboard_hot_sealed_movers_by_category` | Top-25 sealed products *per category* by TCGplayer price delta (migration `20260706000000`, extended `20260707000000`). `category` ∈ `booster_box` / `elite_trainer_box` / `booster_bundle` / `collection_tin` / `single_pack`, assigned by `public.sealed_product_category(name)` (name-pattern match — case/display/code-card/Trick-or-Trade excluded up front, same rule as `dashboard_hot_sealed_movers`). `primary key (category, pokemon_card_image_id)`, unique `(category, rank)`. Price-only, no sold-comp enqueue. Products that don't match any category are absent here but still appear in `dashboard_hot_sealed_movers`. |
| `pokemon_sealed_products_browse` | **View** (migration `20260708000000`) — paginated sealed-product browse source for the sealed dashboard's tabs, NOT capped at 25 rows like `dashboard_hot_sealed_movers(_by_category)`. `security_invoker`, defers to `pokemon_card_images`' own RLS (authenticated select, true). Selects all of `pokemon_card_images` plus a computed `category` column (`public.sealed_product_category(name)`), filtered to sealed products (`card_number` null/blank) with case/display bulk variants excluded (same rule as `dashboard_hot_sealed_movers`). Delta columns (`tcgplayer_card_max_abs_price_delta_cents`/`_sign`) come straight from `pokemon_card_images`, which `refresh_tcgplayer_price_deltas()` materializes reliably — no separate deltas join needed, unlike the top-25 tables' now-removed frontend hooks. Four supporting indexes on `pokemon_card_images` back the "all"/per-category × hot/newest sort combinations used by `fetchSealedProductsPage()`. |
| `pokemon_series_summary` | `(series primary key, sort_newest date)` — materialized `GROUP BY series` aggregate over `pokemon_card_images` (single-card rows only), migration `20260709030000`. Refreshed by `refresh_pokemon_series_summary()`, called from `finalize_listing_catalog_generation_bump()` right after `refresh_tcgplayer_price_deltas()`. Backs `list_distinct_pokemon_series()` (identical output shape as before), turning the series-filter dropdown's 3.2s cold full-scan into an index-backed read. |
| `listing_catalog_meta` | Single-row: catalog generation + ingest_running flag. RLS: authenticated-only SELECT (policy from `20260608044707`) — same dormant-RLS issue as `dashboard_hot_movers` above; actually enabled by migration `20260707220000`. Writers (`set_listing_catalog_ingest_running()`, `finalize_listing_catalog_generation_bump()`) are `security definer` and unaffected. |
| `ebay_finding_budget` | Token bucket: daily eBay API call budget |
| `ppt_api_budget` | Daily counter for PokemonPriceTracker credits (`consume_ppt_call()`, cap 96/day) |
| `market_observed_sales` | **Permanent** observed-sale events inferred from our Browse data: `qty_delta` (real sales, confidence 1.0) + `disappearance` (probabilistic, 0.5–0.9). The accumulating moat dataset |
| `market_listing_qty_observations` | estimatedSoldQuantity time series per listing (qty poller); pruned to 90 days |
| `browse_getitem_budget` | Daily cap on Browse getItem polling (`consume_browse_getitem_call()`, 400/day) |
| `ppt_lookup_misses` | Negative cache: cards not in PPT's database, skipped for 7 days to protect credits |
| `profiles` | One row per auth user — `email`, `display_name`, `agreed_to_terms_at` (set by `handle_new_user` trigger on first sign-up). RLS: users read/update own row only. `is_operator boolean` gates all ops surfaces (admin views, ingest logs, budgets, dead letters, cron errors) via `public.is_operator()`; see migration `20260702120000`. `/admin` route and dashboard link are hidden for non-operators. |
| `billing_subscriptions` | One row per user — `stripe_customer_id`, `stripe_subscription_id`, `tier` (free/collector_pro/seller_pro/collector_seller/shop), `status` (active/trialing/past_due/canceled/incomplete), `current_period_end`. Provisioned free on sign-up by `handle_new_user`; all paid writes via `stripe-webhook` service role. RLS: users SELECT own row only. |
| `stripe_webhook_events` | Idempotency log — one row per processed Stripe event ID (`evt_...`). Service role only; no authenticated grants. |
| `alert_subscriptions` | POST-04 sold-threshold + POST-05 hot-mover-entry price alerts: `(user_id, pokemon_card_image_id, card_type, alert_kind ∈ sold_above/sold_below/hot_mover_enter, threshold_cents, last_triggered_at)`, migration `20260710000000`, extended `20260711000000` for `hot_mover_enter`. `threshold_cents` is nullable — required (`> 0`) for `sold_above`/`sold_below`, must be null for `hot_mover_enter` (check constraint). **Null-handling fix (migration `20260712000000`):** `20260711000000` dropped `threshold_cents`'s `NOT NULL` but its replacement CHECK constraint had a NULL-propagation gap — `threshold_cents > 0` evaluates to NULL (not FALSE) when `threshold_cents` is NULL, and Postgres CHECK constraints only reject on a definite FALSE, so `false OR NULL = NULL` silently passed, letting `sold_above`/`sold_below` rows through with no threshold (which `due_sold_threshold_alerts()` would then compare against NULL forever — never erroring, just never firing). Fixed by adding an explicit `threshold_cents is not null` conjunct to the `sold_above`/`sold_below` branch, which collapses it to a definite FALSE. Caught by the DB integration test suite (see Testing section below) — a reminder that dropping a `NOT NULL` alongside a same-migration CHECK rewrite needs the same OR-of-NULL scrutiny. A partial unique index (`user_id, pokemon_card_image_id where alert_kind = 'hot_mover_enter'`) caps hot-mover alerts at one per user+card, since the table's general uniqueness constraint includes `threshold_cents` and NULLs don't collide there. `card_type` is a required-but-ignored placeholder (`'Normal'`) for `hot_mover_enter` rows — hot-mover membership is card-level, not per-finish. Owner-only RLS (select/insert/delete). Per-tier cap enforced by a BEFORE INSERT trigger via `alert_subscription_cap_for_tier(tier)` — **currently a stub**: every tier including free gets the Collector Pro cap (25) since MVP-03 tier gating doesn't exist yet; swap the `else` branch to 0 once it ships (the cap counts all alert kinds together). Evaluated by `public.due_sold_threshold_alerts()` (alerts whose current `market_sold_comps` value satisfies the threshold, 24h-debounced, gated on a `market_sold_comp_snapshots` row having landed since the alert last fired — so a re-check with no actual price change never re-fires) and `public.due_hot_mover_alerts()` (alerts on a card currently in `dashboard_hot_movers` with a `dashboard_hot_mover_entries` row landed since the alert last fired), both dispatched by the `alert-dispatcher` Edge Function. Email delivery is stubbed (console-logged, no PII) pending an email provider decision (Resend/Postmark). |
| `user_collections` | Per-user collection headers. One implicit default per user today (`is_default` + partial unique index); designed so named collections later need no schema change |
| `user_collection_cards` | Owned quantities per `(collection, card, card_type)`. Per-user RLS; delete-at-zero (`check quantity > 0`). All writes go through the `collection_adjust_quantity(card_id, card_type, delta)` RPC — atomic delta upsert returning the new quantity; the app's only frontend write path |
| `user_collection_card_lots` | Per-user purchase lots for cost-basis tracking: `(user_id, pokemon_card_image_id, card_type, quantity, price_cents, acquired_at)`. Supplementary to `user_collection_cards` — the stepper remains the source-of-truth for owned count. RLS: authenticated users manage their own rows. Written by `useAddCollectionLot` / `useDeleteCollectionLot` hooks in `listing-admin/src/useCollectionLots.ts`. POST-10 also reads it (bulk, all of a user's lots) to derive per-line gain/loss — see `usePortfolioValuation.ts`. |
| `portfolio_value_snapshots` | **POST-10**, migration `20260713000000`. One row per user per day: `(user_id, snapshot_date, total_value_cents, singles_value_cents, sealed_value_cents)`, `primary key (user_id, snapshot_date)`. Sole writer is the `portfolio-snapshot` Edge Function (service role, pg_cron daily 21:05 UTC) — recomputes every user's current blended value (same `combineUnitValueCents()` logic as `usePortfolioValuation.ts`, duplicated in the Edge Function with an explicit sync-comment; both call the shared `primaryPriceCentsForFinish()` from `_shared/listing/tcg_finish_scope.ts` for the per-finish TCG price). RLS: owner SELECT only, no authenticated insert/update policy. Pruned to 400 days by `prune_portfolio_value_snapshots()` (pg_cron daily) — not declared permanent-by-policy since the chart only ever reads the last 90 days. Backs `usePortfolioHistory.ts` / `PortfolioHistoryChart.tsx` on `/collection`, gated to `billing_subscriptions.tier !== 'free'`. |
| `tcgplayer_price_snapshots` | TCGplayer price change-log per card+finish — change-only writes; pruned to 1 row/card/day for data >48h by pg_cron |
| `market_rss_active_observations` | Append-only BIN listing observation log; pruned to last 30 days by pg_cron |
| `graded_card_sold_comps` | **Dormant — zero rows in production (2026-07-06):** its only writer was the decommissioned Finding API; kept (with the write path) as harness for a future graded source. Individual graded card sold prices extracted from Finding API responses — excluded from `market_sold_comps` averages (ungraded-only). Columns: `pokemon_card_image_id`, `card_type`, `grading_company`, `grade`, `price_cents`, `sold_at`, `source`, `ebay_item_id`. RLS: authenticated SELECT. Written by `processSoldFinish()` via `upsert(onConflict: ebay_item_id, ignoreDuplicates)` — dedup index `uq_graded_card_sold_comps_item` (partial, where `ebay_item_id is not null`) stops the same graded sale being re-inserted on every refresh (migration `20260628140000`). |
| `admin_sold_comp_outliers` | View: sold comps whose price is outside 25%–400% of the card's TCGplayer market price — likely parse errors, wrong-card matches, or graded/lot items that slipped through. Columns: `card_name`, `card_type`, `source`, `sample_size`, `average_price_cents`, `tcgplayer_price_cents`, `price_ratio`, `updated_at`. Operator-only (invariant #8). Surfaced in AdminPage "Sold Comp Outliers" panel (migration `20260628160000`). Bounds live in `public.sold_comp_ratio_ok(avg_cents, tcg_cents)` (migration `20260702130000`), mirrored by `soldCompFlagged()` in `listing-admin/src/soldCompSource.ts` — the two must stay in sync. Flagged comps render dimmed with a tooltip (never hidden) on the grid, Hot 24, and card detail page. |
| `observed_confidence_calibration` (+ `_summary`) | Views (migration `20260702180000`): backtest of disappearance-inferred prices vs qty_delta ground truth — each disappearance paired with the nearest later confirmed sale (same card+finish, ≤ 14 d), `rel_error = abs(inferred − confirmed) / confirmed`, bucketed by confidence band; summary aggregates n/median/p80/mean per band. Operator-gated (invariant #8). Standing views — calibration sharpens as qty_delta data accumulates; first read (2026-07-02, n=23): 0.80–0.90 band median ±6%, 0.70–0.79 ±21%, 0.60–0.69 ±382% (n=5). The `>= 0.60` summary cutoff was deliberately NOT changed yet (would cut observed coverage 253 → 179 card+finishes on n=5 evidence; summary median already dampens outliers) — recalibrate when bands hold at n ≥ 30, citing these views. Surfaced as a one-liner in AdminPage's Observed Sales Coverage panel |
| `tcgcsv_ingest_failed_groups` | Failed catalog groups pending retry — fetch errors, `shape_mismatch` (strict validation), and `plausibility` (run-level price gate) refusals. Rows clear on the group's next successful ingest; surfaced in the AdminPage panel and the digest `catalog_failed_groups` WARN |
| `tcgcsv_group_last_success_date` | Per-group success log (skip same-day re-ingest) |
| `ingest_run_log` | Unified run log for all large-data ingest calls. One row per function invocation: `function_name` (`pokemon-card-images-ingest`, `catalog-finalize`, future callers), `triggered_by`, `ok`, `done`, `items_processed/skipped/failed`, `rows_written`, `error_summary`, `meta` (function-specific jsonb). Pruned to 30 days. |
| `cron_http_errors` | **Fixed 2026-07-14** (was a known gap found 2026-07-07 — despite the name, it used to only log a missing-Vault-secret condition; `cron_post()` fired `net.http_post()` fire-and-forget and nothing scanned `net._http_response` for non-2xx results, which is exactly how `alert-dispatcher` ran against a 404 for ~4 days with no alarm). Now populated two ways: (1) still directly by `private.cron_post()` on missing-Vault-secret (`response like 'Vault secret missing%'`), and (2) by the new `public.check_cron_http_responses()` monitor (see `cron_http_requests` row + `cron-http-response-monitor` pg_cron job below) on real non-2xx/timeout/no-response outcomes. The digest's `cron_http_failures` check excludes the Vault-missing rows so it stays specific to "a deployed cron target returned an error or never responded." |
| `cron_http_requests` (`private` schema) | **New (migration `20260714000000`).** Tracking table `private.cron_post()` writes to on every successful `net.http_post()` call: `(request_id, job_name, url, requested_at)`. Joined against `net._http_response` by `public.check_cron_http_responses()` (pg_cron every 5 min) to detect real HTTP failures; matched/handled rows are deleted each run, and rows older than 15 minutes with no response are logged to `cron_http_errors` and cleared (pg_net prunes `_http_response` on its own TTL, so unmatched-forever rows would otherwise accumulate). Not exposed via PostgREST (private schema), no RLS/grants needed. |
| `data_health_digest` | One row per day: `healthy`, `issues` jsonb, `metrics` jsonb (incl. structural checks `finish_drift_count` / `snapshot_gap_cards` and `table_size_bytes` growth trend). Written by `run_data_health_digest()` (pg_cron daily 13:00 UTC). Push alert via Vault secret `data_health_webhook_url` when issues exist. RLS: operator SELECT. `catalog_failed_groups` WARN + metric/sample added in `20260702160000` (item 6): any row in `tcgcsv_ingest_failed_groups` means part of the catalog is on stale prices. `dead_letters_active` counts DISTINCT card+finish items since `20260702190000` (raw rows in `dead_letter_rows`) — the 2026-07-02 sweep loop inflated rows 10x over the real backlog. Structural checks refined in `20260702150000` after the first run's triage: `snapshot_gap` now compares per-finish JSON `market_cents` against the latest snapshot per `(card, sub_type_name)` (the old card-level comparison flagged 641 fallback-priced cards — all false positives; never compare `tcgplayer_price_cents`, which falls back market → lowWithShipping → low → directLow, against snapshot values); `finish_drift` warns only on drifted rows older than the pruner tolerance (`finish_drift_stale`), with the full count kept in metrics. **Zero-write sentinels (migration `20260706210148`):** `sealed_bin_stalled` (no sealed-product BIN row updated in 7 d), `bin_ingest_stalled` (no `market_rss_cards` write in 2 d), `ingest_log_gap` (snapshots written in 24 h but no ok ingest log row — an ingest is dying before its end-of-run log write) — added after the sealed BIN fix sat undeployed for days through four green digests; this class of check catches deployed-code drift and silent kills. Also new trend metrics: `sold_source_counts`, `sealed_bin_rows_7d/total`, `snapshots_24h`. **`cron_http_failures` critical check (migration `20260714000000`):** any non-Vault-missing `cron_http_errors` row in the last 24h — see `cron_http_requests` row above; new metrics `cron_http_errors_24h`/`cron_http_errors_sample`. |

**Retention policy (decided 2026-07-02, DATA_STRUCTURE_PLAN item 4):**
`market_sold_comp_snapshots`, `market_observed_sales`, and `graded_card_sold_comps` are **permanent by policy** — they are the historical product and the moat. Never add a prune for them without a plan doc. Pruned tables keep their existing policies: `tcgplayer_price_snapshots` (1 row/card/day after 48 h), `market_rss_active_observations` (30 d), `market_listing_qty_observations` (90 d), `dashboard_hot_mover_entries` (90 d), `ingest_run_log` / `market_sold_fetch_log` (30 d), `cron.job_run_details` (7 d). Sizes are trended daily in `data_health_digest.metrics.table_size_bytes`; when any permanent table passes ~10 M rows or ~5 GB, revisit with monthly partitioning on its time column (`sold_at` / `observed_at` / `created_at`).

---

## Key Shared Modules (`supabase/functions/_shared/listing/`)

| File | Purpose |
|------|---------|
| `tcg_finish_scope.ts` | `tcgplayerActiveFinishes()` — must stay in sync with SQL + frontend |
| `market_sold_comps_ingest_card.ts` | `processSoldFinish()`, `prepareCardSoldFinishes()` |
| `market_comps_ingest_card.ts` | BIN comp ingest logic. Routes sealed products (`isSealedProduct()`) through the sealed-specific query/title builders — see "Sealed products" note under §3 |
| `market_comps.ts` | eBay search strings + canonical card titles. `ebayFindingSearchQuery()` (no graded exclusions — Finding API, filtered at parse time) and `ebayCompSearchQuery()` (appends `-PSA -CGC -BGS -SGC -BCCG -graded` — Browse/BIN), plus sealed-product equivalents `isSealedProduct()`/`ebaySealedSearchQuery()`/`canonicalSealedRssTitle()` (name-only search, no card number). `ebaySealedSearchQuery()` strips TCGplayer's bracketed qualifiers via `stripBracketQualifiers()` ("Base Set Booster Box [Revised Unlimited Edition]" → "Base Set Booster Box") — sellers don't title listings with them, so the bracketed query returned zero results (2026-07-06); the stored `rss_title` keeps the full name. Mirrored by the sealed branch of `ebaySoldSearchQuery()` in `listing-admin/src/ebaySoldSearchUrl.ts`. Jest: `__tests__/listingPipeline/marketCompsSealed.test.ts` |
| `graded_detect.ts` | Pure utility: `detectGradedInfo(title)` — extracts grading company + grade from an eBay listing title. No Deno deps, Jest-testable |
| `browse_estimate_guard.ts` | Pure plausibility gate for `browse_estimate` sold writes: `browseEstimateAcceptable(median, sample, tcgCents)` — sample ≥ 5 + 25%–400% ratio band. **Sync contract:** bounds mirror SQL `sold_comp_ratio_ok()` (migration `20260702130000`) and `soldCompFlagged()` in `listing-admin/src/soldCompSource.ts`. Jest: `__tests__/listingPipeline/browseEstimateGuard.test.ts` |
| `rss_market.ts` | Price/shipping rings, averages |
| `ebay_market.ts` | Browse BIN listing search (`searchBrowseBinListings`), OAuth token helper, `BrowseBinListing` + `SoldCompsFetchResult` types. |
| `finding_sold_parse.ts` | Pure parser for findCompletedItems bodies (error vs clean-empty vs data) — Jest-tested, no Deno deps. Detects graded listings by title and returns them in `gradedItems` separately from the ungraded average. |
| `pokemon_price_tracker.ts` | PokemonPriceTracker sold-data source — joins on `tcgplayer_product_id`, strict ungraded-sold extractor (refuses unknown shapes), used as Finding-failure fallback for a card's primary finish only |
| `tcgcsv_product.ts` | tcgcsv → `pokemon_card_images` mapping + strict contract validation: `validateTcgcsvGroupPayload()` (field/type/range checks, refuses on `shape_mismatch`) and `tcgcsvGroupPricePlausibility()` (run-level gate: > 40% of existing non-null prices nulled or shifted > 50% → group fails closed). Pure, Jest-tested |
| `browse_item_qty.ts` | Pure parser for Browse getItem `estimatedSoldQuantity` — Jest-tested, feeds the qty-delta observed-sales method |
| `ebay_env.ts` | eBay credential helpers |
| `types.ts` | Shared TypeScript types |

---

## Frontend: `listing-admin/src/`

| File | Role |
|------|------|
| `App.tsx` | Auth shell — routing, session management via `getSession` + `onAuthStateChange`. Delegates unauthenticated rendering to `AuthPage`. |
| `AuthPage.tsx` | Public auth UI — a method toggle (`auth-method-toggle`) switches between **Magic Link** (email + ToS checkbox → `signInWithOtp`; modes `request-link` → `check-email`) and **Password** (`signInWithPassword` for existing users; sign-up sub-mode collects email/password/confirm + ToS → `signUp`, then `check-email` pending confirmation — same `handle_new_user` trigger provisions the profile/free tier regardless of method). Password sign-in requires no extra Supabase config — email/password is part of the same Email auth provider used for magic link. |
| `BillingPage.tsx` | `/billing` route — tier + status display, past-due banner, Upgrade CTA (→ `stripe-create-checkout`), Manage Subscription (→ `stripe-create-portal`). Exports `BILLING_QUERY_PREFIX` to exclude from IDB persistence. |
| `AlertsPage.tsx` | `/alerts` route — lists all of the user's `alert_subscriptions` across cards (card name resolved via a separate batched lookup, not embedded in the alert query) with delete, rendering `hot_mover_enter` rows with "enters Hot 24" copy (no finish, no threshold) alongside the sold-threshold rows. Cross-linked with Billing in both page headers and from the dashboard nav. |
| `CollectionPage.tsx` | **POST-08** `/collection` route — full per-line portfolio valuation: every owned `(card, finish)` row with quantity, blended unit value, and a line total, plus a header total split singles/sealed. Backed entirely by `usePortfolioValuation.ts`; no new migration or RPC (client-side join, per the phase-2 plan's "no migration strictly required" option). Cross-linked in the header nav of the dashboard, Alerts, and Billing pages, and from a "Full valuation →" link on the dashboard's existing top-N portfolio banner (which still shows a quick TCG-only estimate, unchanged). **POST-10 additions:** a header "Unrealized P&L" stat (sum of per-line P&L), a per-line P&L column (color-coded, tooltip shows cost basis or a nudge to log a purchase price), and a `PortfolioHistoryChart` (90-day value line from `portfolio_value_snapshots`) — both gated on `billing_subscriptions.tier !== 'free'` (real tier check, not a stub — the field already exists and is populated by Stripe); Free users see an "Upgrade →" CTA in place of the chart and no P&L column, matching POST-10 spec AC #3. |
| `ThemeToggle.tsx` | Shared theme toggle. |
| `PokemonDashboard.tsx` | **Catalog mode toggle** (`db-catalog-mode-toggle`, "Singles" / "Sealed Products", persisted to localStorage + `?catalog=` URL param, default `singles`) gates the rest of the page into two parallel sections. **Singles mode:** Hot 24 widget (deltas/prices from `dashboard_hot_movers` + `pokemon_card_images` directly — NOT the view, delta columns are null for hot movers there) + filter bar (name, series, set, card number, sort) + card/compact/list grid via `fetchPokemonDashboardGrid()`, pagination, sold comps (read-only), Realtime, hover-prefetch. **Hot-mover alert toggle (POST-05):** each Hot 24 tile has a bell button (`.hot-mover-alert-toggle`, positioned top-left outside the tile's `<Link>` with its own `stopPropagation`, same pattern as the collection stepper) that creates/deletes a threshold-free `hot_mover_enter` alert for that card via `useAlerts.ts`; filled/highlighted when `findHotMoverAlert()` finds an existing subscription. Only rendered when signed in (`sessionUserId`). Auto-selects newest released series+set on first load via `pickNewestReleasedName()`; Clear filters resets to same default. Name filter clears series/set; series/set is additive. **Grid load gating (2026-07-09):** `gridQuery` is gated on `filtersReady` state (`hasUrlFilters || storedFiltersApplied`, set once the auto-select/stored-filter effect resolves) so a bare-URL first load never fires the unfiltered whole-catalog grid query before filters are known — previously that unfiltered `count: "exact"` query fired on every fresh navigation and its result was discarded once filters flipped. Last-used `{series, card_set, sort}` persist to `listing-admin-dashboard-last-filters` in localStorage (mirrors the `catalogMode` pattern) and seed the initial filter state on a bare URL; the auto-select effect still resolves the newest released series+set in the background and overwrites the stored pick if it differs (self-heals a stored set that no longer exists). URL params always win over localStorage. `gridQueryKeyFor()` also now includes the hot-mover IDs (joined) as a key component when the query is unfiltered, since the unfiltered grid excludes hot IDs from page 1 but that exclusion previously wasn't reflected in the query key. **Sealed mode (2026-07 redesign, paginated 2026-07-08):** a single tabbed movers widget — no browse-all-sealed-products grid, no filter bar. Tabs (`SEALED_HOT_TABS`, tab titles deliberately omit "Hot 25") are "All Sealed Products" (combined, default), then Single Packs / Booster Bundles / Elite Trainer Boxes / Booster Boxes / Collection Boxes & Tins. Exactly one tab's cards render at a time via the shared `SealedCategoryMoversSection` component, laid out as a wrapping grid (`.hot-movers-grid`, `repeat(auto-fill, minmax(168px, 1fr))`) rather than the horizontal-scroll row the singles Hot 24 widget still uses; an empty tab shows "No price movers yet in this category." instead of hiding. A sort control (`SEALED_SORT_OPTIONS`, "Hot Movers" default / "Newest Release") and pagination (25/page, reusing the singles `.pagination-bar` markup) both query `fetchSealedProductsPage()` server-side against the `pokemon_sealed_products_browse` view — **not** the top-25-capped `dashboard_hot_sealed_movers(_by_category)` tables, so users can page past the top 25 per category. Changing tab or sort resets to page 1. A **sealed name search** box (2026-07-06) spans every category at once via `fetchSealedProductsSearch()` (`pokemon_sealed_products_browse` ilike on name, capped at `SEALED_PRODUCTS_SEARCH_LIMIT` 200 rows, not paginated); while active it replaces the tabbed browse and renders results grouped by the view's computed `category` column client-side. `tcgplayer_card_max_abs_price_delta_cents`/`_sign` come straight off the view (== `pokemon_card_images`, materialized directly by `refresh_tcgplayer_price_deltas()` — reliable, unlike the `pokemon_card_images_with_market_activity` view's own delta computation which goes null for just-changed hot movers). Sealed tiles show a manual **Retail** price row (`pokemon_card_images.retail_price_cents`, migration `20260705030000`) when set. **Collecting sealed products (2026-07-08):** each sealed tile has a `CollectionQuantityStepper` (card_type `'Normal'`, no finish selector — see `useCollection.ts` row) below the tile's `Link`, same `db-card-stepper-row` markup the singles grid uses. No migration needed — `user_collection_cards`/`collection_adjust_quantity()` already work on any `pokemon_card_images` row. The mode-agnostic "My Collection Portfolio" banner (rendered above both the singles and sealed sections, driven by `portfolioStats`/`ownedCardIds` off the full `collectionQuantities` map) picks up owned sealed products automatically since it doesn't distinguish card types. The `view` (card/compact/list) toggle and `cardSetOptions` series→set lookup are singles-only now. `fetchPokemonSealedDashboardGrid()`, `PokemonSealedCardFilters`, and `EMPTY_POKEMON_SEALED_CARD_FILTERS` were deleted from `pokemonDashboardGridFetch.ts` in the 2026-07 redesign (that grid's dead code) — the 2026-07-08 pagination work added a *different*, unrelated `fetchSealedProductsPage()` to the same file, not a revival of the deleted grid fetch. |
| `CardDetailPage.tsx` | Per-card: TCGplayer per-finish prices + hero sold row + Market Overview table (delegated to the shared `CardPricingPanel` since the POST-03 step-1 extraction, with the sales-velocity stats row passed as its `children`), BIN comps (stored `market_rss_cards` rows render instantly; Edge fetch refreshes in background — stale-while-revalidate), sold comps (read-only, Realtime). Skeleton renders immediately; identity, sold comps, graded comps, stored BIN rows, and BIN observations load in parallel. Sold values show source badge, min–max, staleness. **Graded (eBay sold)** table from `graded_card_sold_comps` (paginated, only when data exists). `PriceHistoryChart` between market overview and BIN. "In my collection" per-finish steppers (union of active + owned finishes). **Price Alerts panel** (POST-04, below the Collection panel): per-finish sold_above/sold_below threshold subscribe form + delete list (list also shows any `hot_mover_enter` alert on the card as "enters Hot 24"), backed by `useAlerts.ts`/`alert_subscriptions` — tier-gated only by the stub cap (see table row), no UI-level tier check yet. The panel itself only creates sold-threshold alerts; the `hot_mover_enter` toggle lives on the Hot 24 tiles in `PokemonDashboard.tsx` per the POST-05 spec (card-level, not per-finish). Hero header has a **"View sold on eBay" outbound link** (`ebaySoldSearchUrl.ts` — builds an `ebay.com/sch` sold+completed search URL, `_sacat=183454` for singles, name-only query for sealed; mirrors `market_comps.ts` query construction). Outbound link only — the user's browser loads eBay; we never crawl eBay search pages server-side (ToS + bot-protection; keep it that way). Add EPN affiliate params (`campid` etc.) here if/when we join eBay Partner Network. |
| `CardPricingPanel.tsx` | **POST-03 step 1 (2026-07-07):** presentational pricing panel extracted from `CardDetailPage.tsx` — the hero eBay-sold/TCG price row plus the per-finish Market Overview table and sold-freshness footnote. Pure props (`card`, `soldByFinish`, `activeFinishes`, loading flags, optional `soldJustUpdated` Realtime-highlight set) — no Supabase reads, no session, no Realtime; built to be shared with the future public SEO price pages, so it must stay free of auth/client-subscription dependencies. Optional `children` render between the hero row and the Market Overview (CardDetailPage passes its sales-velocity stats row there, preserving the original layout). Also exports the shared pure price helpers `fmtCents`, `formatRelativeAgo`, `isSealedProduct`, `tcgcsvPricesForFinish`, `tcgPrimaryCents` (moved here from CardDetailPage, which now imports them). |
| `PriceHistoryChart.tsx` | Recharts line chart of daily price per finish from the `card_price_history` contract view (one query: `series in (tcgplayer, ebay_sold)`); sold history renders as dashed overlay lines. Collapsed to last-per-day, forward-filled (step lines). Hidden until ≥2 days of data. Never reads snapshot tables directly. |
| `ebaySoldSearchUrl.ts` | Pure helpers `ebaySoldSearchQuery()`/`ebaySoldSearchUrl()` — outbound eBay sold/completed search links (Vitest: `ebaySoldSearchUrl.test.ts`). Never used for server-side crawling. |
| `soldCompSource.ts` | `soldSourceMeta(source, confidence?)` (source → badge label/tooltip/variant) + `soldStaleness()` (fresh < 7d, aging 7–21d, stale > 21d). For source=observed: confidence ≥ 0.9 → "Observed" badge (confirmed qty-delta); <0.9 or null → "Observed (est)" badge (probabilistic disappearances). |
| `pokemonDashboardGridFetch.ts` | `fetchPokemonDashboardGrid()` — queries `pokemon_card_images_with_market_activity` with filters + pagination (singles: `card_number` not null/blank). `fetchPokemonSealedDashboardGrid()` was removed 2026-07 along with the sealed browse grid (see `PokemonDashboard.tsx` row above) — not the same thing as `fetchSealedProductsPage()` (added 2026-07-08), which queries the `pokemon_sealed_products_browse` view for the sealed dashboard's paginated Hot Movers / Newest Release tabs. |
| `listingCatalogStatus.ts` | Calls `listing_catalog_status()` RPC. Handles PostgREST bigint-as-string coercion for `generation`. |
| `tcgFinishScope.ts` | `tcgplayerActiveFinishes()` — **must stay in sync** with `_shared/listing/tcg_finish_scope.ts` and SQL `tcgplayer_active_finishes()` |
| `useCollection.ts` | `useCollectionQuantities(userId)` (`cardId::finish → qty` map) + `useCollectionAdjust(userId)` (optimistic mutation via `collection_adjust_quantity` RPC). Type-agnostic across singles and sealed products — both are just rows in `pokemon_card_images`/`user_collection_cards`, keyed by whatever `card_type` the caller passes (singles: real finish; sealed: always `'Normal'`, 2026-07-08). No schema change was needed to support collecting sealed products. |
| `useCollectionLots.ts` | `useCollectionLots(userId, cardId)` (fetch lots), `useAddCollectionLot`, `useDeleteCollectionLot` — cost-basis tracking for `user_collection_card_lots`. Cache key `["collection-lots", userId, cardId]`. |
| `useAlerts.ts` | `useUserAlerts(userId)` (all of a user's `alert_subscriptions`), `useCreateAlert` (`thresholdCents` optional — omit for `hot_mover_enter`), `useDeleteAlert`, `findHotMoverAlert(alerts, cardId)` (POST-05 helper — finds a user's existing `hot_mover_enter` subscription for a card). Plain RLS-scoped table reads/writes, no RPC. Cache key `["user-alerts", userId]`. |
| `usePortfolioValuation.ts` | **POST-08** `usePortfolioValuation(userId)` — joins `useCollectionQuantities()` output against `pokemon_card_images` (TCG price, same-finish lookup via `tcgFinishScope.ts`'s exported `primaryPriceCentsForFinish()`) and `market_sold_comps` (sold average) for every owned card+finish, returning per-line values and a total. Exports the pure `combineUnitValueCents(tcg, sold)` blend helper (`max` of whichever is present, Vitest-tested in `usePortfolioValuation.test.ts`) — business rule: never mixes finishes, falls back to TCG-only when no sold comp exists. Subscribes to `market_sold_comps` Realtime changes (debounced 800ms, filtered client-side to owned card IDs) so the portfolio total updates without a full refetch. No new table/RPC — a client-side join per the phase-2 plan's stated option; revisit as a SQL view only if this join becomes a performance problem for large collections. **POST-10 additions:** also fetches all of the user's `user_collection_card_lots` rows (paginated, 1000/page like `useCollection.ts`) and derives per-line `costBasisUnitCents`/`costBasisTotalCents`/`unrealizedPnlCents` via the exported pure `averageCostBasisUnitCentsByKey(lots)` (quantity-weighted average per card+finish key, Vitest-tested) — a card+finish with no logged lots gets `null` P&L (AC #1 "value only, P&L —"), since lots are supplementary and don't assume FIFO/LIFO disposal. `totals.unrealizedPnlCents` sums line P&L, `null` only when no line has a cost basis. |
| `usePortfolioHistory.ts` | **POST-10** `usePortfolioHistory(userId)` — reads `portfolio_value_snapshots` for the trailing 90 days (`PORTFOLIO_HISTORY_DAYS`), read-only (never computed client-side, unlike POST-08's current-value join — snapshots are written server-side so the chart reflects the actual historical blend even after today's prices change). |
| `PortfolioHistoryChart.tsx` | **POST-10** Recharts line chart (pattern mirrors `PriceHistoryChart.tsx`, simplified to a single total-value line) of `portfolio_value_snapshots.total_value_cents` over the last 90 days. Rendered on `/collection` only for `billing_subscriptions.tier !== 'free'`. |
| `CollectionQuantityStepper.tsx` | Presentational − qty + stepper; stops click propagation; minus disabled at 0. |
| `queryClient.ts` | TanStack Query client with IDB persistence via `idb-keyval`. `main.tsx` excludes `user-collection` keys from IDB. |

**Key TanStack cache keys:**
- `["listing-catalog-status"]` — catalog ingest status
- `["pokemon-dashboard-hot-ids"]` — hot mover card IDs from `dashboard_hot_movers`
- `["pokemon-dashboard-hot-cards-v2", ids]` — card rows from `pokemon_card_images` directly (NOT the view — delta columns are null there)
- `["pokemon-dashboard-hot-deltas"]` — delta cents + sign from `dashboard_hot_movers` keyed by card ID
- `["pokemon-dashboard-sealed-browse", tab, sort, page]` — paginated sealed product rows (25/page) from `pokemon_sealed_products_browse` via `fetchSealedProductsPage()`; `tab` is `"all"` or a `SealedHotCategory`, `sort` is `"hot" | "newest"` (migration `20260708000000`, superseding the old top-25-only `pokemon-dashboard-hot-sealed-*` keys)
- `["pokemon-dashboard-sealed-search", term]` — cross-category sealed name-search rows via `fetchSealedProductsSearch()` (≤200 rows, grouped by category client-side)
- `["pokemon-dashboard-hot-ingest-dates"]` — latest two ingest timestamps via `list_recent_tcgplayer_ingest_dates()` RPC, rewritten (migration `20260709040000`) as a loose-scan recursive CTE over `idx_tcgplayer_price_snapshots_ingested_at` instead of a `DISTINCT ... ORDER BY ... LIMIT` full sort (1.7s cold → index-probe speed); same signature/output shape
- `["card-detail-identity", id]` — card row (prefetched on hover)
- `["card-detail-sold-comps", id]` — sold comps (prefetched on hover)
- `["user-collection", userId]` — `cardId::finish → qty` map; excluded from IDB persistence
- `["billing-subscription", userId]` — `billing_subscriptions` row; excluded from IDB persistence
- `["user-alerts", userId]` — all of a user's `alert_subscriptions` rows (POST-04 sold-threshold + POST-05 hot-mover-entry)
- `["portfolio-valuation-cards", userId, ownedIds]` / `["portfolio-valuation-sold", userId, ownedIds]` / `["portfolio-valuation-lots", userId]` — POST-08/POST-10 per-line valuation inputs (TCG price rows, sold comp rows, and purchase lots for every owned card); combined client-side by `usePortfolioValuation.ts`
- `["portfolio-history", userId, days]` — POST-10 `portfolio_value_snapshots` rows for the value-over-time chart, via `usePortfolioHistory.ts`
- `[BILLING_QUERY_PREFIX, userId]` (`"billing-subscription"`) — also read by `CollectionPage.tsx` (POST-10) to gate the history chart/P&L column on paid tier; shares cache with `BillingPage.tsx`

---

## Non-Negotiable Invariants

1. **Single writer:** `market-sold-comps-queue-worker` is the ONLY code that writes `market_sold_comps`, `market_sold_comp_snapshots`, and `pokemon_card_market_refresh` (sold path). Enforced by the `market_sold_worker_lock` claim table (`claim_sold_comps_worker_lock()` / `release_sold_comps_worker_lock()`, TTL 240 s).

2. **No user-triggered sold refresh:** The React app is read-only for sold comps. No buttons, no on-mount fetches, no refresh. Realtime only.

3. **pg_cron scheduling only:** Never add `.github/workflows/*.yml` cron files for ingest or scheduling. All recurring work runs in pg_cron via migrations. Secrets in Vault; `private.cron_post()` handles HTTP calls.

4. **Finish tri-sync:** `tcgplayerActiveFinishes()` logic exists in three places that must always agree:
   - SQL: `public.tcgplayer_active_finishes()` in migrations
   - Edge: `supabase/functions/_shared/listing/tcg_finish_scope.ts`
   - Frontend: `listing-admin/src/tcgFinishScope.ts`

5. **Hot 24 gate:** Only cards in `dashboard_hot_movers` (top-24) are auto-enqueued for sold refresh. Non-hot-mover backfill requires `market_sold_force_enqueue()` via psql (service_role only).

6. **Do not recreate deleted paths:** `market-sold-comps-ingest`, `market-sold-comps-card-fetch` (sold variant), `market-sold-comps-hot-refresh` are permanently deleted. The queue worker replaced them. The entire legacy listing-tool surface was also removed on 2026-07-03 (migration `20260703051553`): `lp_*` tables (zero lifetime rows), `listing-batch-bundles` / `ebay-oauth-start` / `ebay-oauth-callback` and the deployed-only orphans `listing-draft-create` / `listing-publish` / `listing-batch-pricing` / `listing-pipeline-job` / `rss-market-ingest`, the `listing-card-images` bucket, and the folder-ingest/bundling CLI. If listing features return (e.g. scanner → eBay export), design fresh — per-user eBay OAuth included.

7. **CLAUDE.md stays current:** Update this file in the same change as any feature addition or subsystem modification (see `.cursor/rules/claude-md-maintenance.mdc`).

8. **Operator-only ops surfaces:** any new admin view/table must be gated with `(select public.is_operator())` (view predicate or RLS policy), never a blanket `grant ... to authenticated`. `is_operator()` stays SECURITY INVOKER — the role fallback for pg_cron/service-role callers depends on it.

---

## pg_cron Schedules

| Job | Schedule | Target | Migration |
|-----|----------|--------|-----------|
| `sold-comps-queue-worker` | `*/10 * * * *` | `market-sold-comps-queue-worker` | `20260512020000_pg_cron_setup.sql` |
| `sold-comps-enqueue-due` | `*/30 * * * *` | `SELECT market_sold_enqueue_due()` | `20260512020000_pg_cron_setup.sql` |
| `tcgcsv-catalog-ingest` | `20,35,50 0,6 * * *` (burst around 00:20 + 06:20 UTC) | `tcgcsv-catalog-scheduled-ingest` | `20260706203718_catalog_ingest_burst_schedule.sql` |
| `tcgcsv-catalog-ingest-tail` | `5 1,7 * * *` (tail of each burst) | `tcgcsv-catalog-scheduled-ingest` | `20260706203718_catalog_ingest_burst_schedule.sql` |
| `recompute_pokemon_market_tiers_nightly` | `0 3 * * *` | `SELECT recompute_pokemon_market_tiers(500, 100)` | created outside migrations (legacy) |
| `tcgcsv-catalog-retry-failed` | `20 2,8,14,20 * * *` | `tcgcsv-catalog-retry-failed` | `20260512020000_pg_cron_setup.sql` |
| `market-comps-weekly-ingest` | `0 3 * * 0` (Sundays) | `market-comps-scheduled-ingest` | `20260512020000_pg_cron_setup.sql` |
| `tcgplayer-snapshots-prune` | `50 */6 * * *` | `prune_tcgplayer_price_snapshots(48)` | `20260606120000_prune_tcgplayer_price_snapshots.sql` |
| `market-rss-observations-prune` | `15 1 * * *` (daily) | `prune_market_rss_active_observations(30)` | `20260607041448_prune_market_rss_active_observations.sql` |
| `market_comps_ingest_every_minute` | `*/10 * * * *` | `market-comps-ingest` (BIN crawl) | `20260607040920_reduce_market_comps_ingest_frequency.sql` |
| `sold-comps-requeue-dead-letters` | `40 4 * * *` (daily) | `market_sold_requeue_dead_letters(200)` | `20260610130000_sold_comps_dead_letter_recovery.sql` |
| `market-sold-fetch-log-prune` | `25 1 * * *` (daily) | prune `market_sold_fetch_log` to 30 days | `20260610140000_sold_comps_schema_adoption_fetch_log.sql` |
| `market-observed-detect-disappearances` | `*/30 * * * *` | `market_observed_detect_disappearances()` | `20260610160000_observed_sales.sql` |
| `market-observed-qty-poll` | `15 7,19 * * *` (2x/day) | `market-observed-qty-poll` (Browse getItem) | `20260610160000_observed_sales.sql` |
| `market-listing-qty-obs-prune` | `35 1 * * *` (daily) | prune qty observations to 90 days | `20260610160000_observed_sales.sql` |
| `sold-comps-background-sweep` | `*/30 * * * *` | `market_sold_sweep_background(10, 0)` — observed-servable cards | `20260610180000_ppt_miss_cache_and_tranche_cadence.sql` |
| `sold-comps-ppt-tranche` | `45 * * * *` (hourly) | `market_sold_sweep_background(0, 1)` — PPT tranche, primary finish | `20260610180000_ppt_miss_cache_and_tranche_cadence.sql` |
| `catalog-ingest-lock-watchdog` | `10 * * * *` (hourly) | `reset_stale_catalog_ingest_lock(120)` — clears `tcgcsv_ingest_running` if stuck > 2 h | `20260614000000_catalog_ingest_lock_watchdog.sql` |
| `catalog-finalize-safety-net` | `*/30 * * * *` | `maybe_finalize_catalog_generation()` — fires `finalize` if all groups processed today but hot movers not yet updated | `20260620015439_catalog_finalize_safety_net.sql` |
| `catalog-finalize-verifier` | `*/10 * * * *` | `verify_catalog_finalize_if_recent_ingest()` — fires `finalize` only within the 20-min window after a completed ingest when hot movers haven't been updated today; logs to `ingest_run_log` as `catalog-finalize-verifier` | `20260626032200_finalize_verifier_and_fix_log_table.sql` |
| `ingest-run-log-prune` | `10 2 * * *` (daily) | prune `ingest_run_log` to 30 days | `20260622030000_ingest_run_log.sql` |
| `cron-job-run-details-prune` | `20 3 * * *` (daily) | prune `cron.job_run_details` to 7 days | `20260629000000_prune_cron_job_run_details.sql` |
| `data-health-digest` | `0 13 * * *` (daily) | `SELECT run_data_health_digest()` | `20260702121000_data_health_digest.sql` |
| `sold-comps-prune-drifted` | `30 12 * * *` (daily, before the digest) | `market_sold_prune_drifted_comps(30)` — delete drifted sold comps (empty immediately, data rows after 30 d) | `20260702150000_finish_drift_snapshot_gap_remediation.sql` |
| `alert-dispatcher` | `*/10 * * * *` | `alert-dispatcher` — POST-04 sold-threshold + POST-05 hot-mover-entry alert dispatch (email stubbed) | `20260710000000_alert_subscriptions.sql` |
| `dashboard-hot-mover-entries-prune` | `40 1 * * *` (daily) | prune `dashboard_hot_mover_entries` to 90 days | `20260711000000_hot_mover_alerts.sql` |
| `portfolio-value-snapshot` | `5 21 * * *` (daily) | `portfolio-snapshot` — POST-10 daily portfolio value snapshot per user | `20260713000000_portfolio_value_snapshots.sql` |
| `portfolio-value-snapshots-prune` | `45 1 * * *` (daily) | `prune_portfolio_value_snapshots(400)` | `20260713000000_portfolio_value_snapshots.sql` |
| `cron-http-response-monitor` | `*/5 * * * *` | `SELECT check_cron_http_responses()` — joins `private.cron_http_requests` against `net._http_response`, logs real non-2xx/timeout/no-response outcomes to `cron_http_errors` | `20260714000000_cron_http_response_monitor.sql` |

Vault secrets: `listing_cron_secret`, `supabase_functions_base_url`, `data_health_webhook_url` (optional — enables digest push alerts).

---

## Environment Variables

**listing-admin** (`listing-admin/.env`, from `.env.example`):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `TEST_LOGIN_EMAIL` / `TEST_LOGIN_PASSWORD` — credentials for a real signed-up Supabase test account, for agents that need to log in to the running app to verify a UI change end-to-end (e.g. via a browser-automation script). **Deliberately not `VITE_`-prefixed** — Vite inlines `VITE_*` vars into the public JS bundle for any code that references them, which would ship the password to production if it were ever read from frontend source; only Node-side scripts (not `import.meta.env`) should read these. Never wire these into `AuthPage.tsx` or any other app source file.

**public-pages** (`public-pages/.env`, from `.env.example`):
- `SUPABASE_URL` — same project as listing-admin
- `SUPABASE_SERVICE_ROLE_KEY` — **server-side only**; catalog/sold-comp RLS grants are authenticated-only so anonymous pages must read server-side. Pages ship plain server-rendered HTML; the key never reaches the browser. Never prefix with `PUBLIC_`.
- `PUBLIC_SITE_URL` — public origin of the satellite (canonical URLs + sitemap)
- `PUBLIC_APP_URL` — listing-admin URL for sign-up CTAs

**Edge Functions** (see `supabase/edge-secrets.env.example`):
- `EBAY_APP_ID` — required for BIN and sold comps
- `EBAY_CERT_ID` — required for Browse API (BIN) and Browse fallback for sold comps
- `LISTING_CRON_SECRET` — auth for cron + CLI calls
- `MARKET_SOLD_COMPS_BATCH_SIZE` — default 4, clamp [1,20]
- `MARKET_SOLD_COMPS_SEARCH_DELAY_MS` — inter-call spacing, default 3000
- `MARKET_SOLD_COMPS_TIME_BUDGET_MS` — worker wall-clock budget, default 100000, clamp [10s, 140s]
- `POKEMONPRICETRACKER_API_KEY` — enables the PPT sold-data fallback (free tier 100 credits/day); integration is inert without it
- `STRIPE_SECRET_KEY` — Stripe server-side API key (test or live); required for all three Stripe edge functions
- `STRIPE_WEBHOOK_SECRET` — signing secret for `stripe-webhook`; get from Stripe Dashboard after registering the webhook endpoint
- `STRIPE_SELLER_PRO_MONTHLY_PRICE_ID` — Stripe Price ID for Seller Pro $12/mo; required for `stripe-create-checkout`
- `STRIPE_COLLECTOR_PRO_MONTHLY_PRICE_ID` / `STRIPE_COLLECTOR_SELLER_MONTHLY_PRICE_ID` / `STRIPE_SHOP_MONTHLY_PRICE_ID` — future tier Price IDs (create now, wire gating in MVP-03+)
- `STRIPE_TRIAL_DAYS` — days of free trial on new subscriptions (default 14; set 0 to skip trial)
- `PUBLIC_APP_URL` — public URL of listing-admin (used for Checkout success/cancel redirect defaults)
- `MARKET_OBSERVED_QTY_BATCH` — listings per qty-poll run, default 40, clamp [1,150]
- `MARKET_SOLD_COMPS_MAX_ATTEMPTS` — default 5
- `MARKET_SOLD_COMPS_FINDING_LIMIT` — default 100
- `POKEMON_CARD_IMAGES_GROUPS_PER_RUN` — code default 500; **prod sets 40** (2026-07-06) so every ingest call finishes inside the edge kill window and writes its `ingest_run_log` row (see Data Flow §1)
- `MARKET_COMPS_CARD_COOLDOWN_MINUTES` — BIN fetch cooldown
- `EDGE_FUNCTIONS_MAINTENANCE` — set `true` to return 503 from all functions

---

## Where to Start for Different Work

| Task | Start here |
|------|-----------|
| Auth / sign-up UI | `listing-admin/src/App.tsx`, `AuthPage.tsx`, migrations for new tables |
| Billing / subscription | `listing-admin/src/BillingPage.tsx`, `supabase/functions/stripe-webhook/`, `supabase/migrations/20260624120000_stripe_billing.sql` |
| Sold comps / queue / budget | `supabase/functions/market-sold-comps-queue-worker/`, `.cursor/rules/ebay-sold-comps.mdc` |
| BIN / active comps | `supabase/functions/market-comps-ingest/`, `market-comps-card-fetch/` |
| TCGplayer catalog sync | `supabase/functions/pokemon-card-images-ingest/` |
| Catalog grid / filters / Hot 24 widget | `listing-admin/src/PokemonDashboard.tsx`, `pokemonDashboardGridFetch.ts` |
| Card detail page | `listing-admin/src/CardDetailPage.tsx` |
| Database schema | `supabase/migrations/` (newest file first) |
| Finish logic (Normal/Holo/RH) | `listing-admin/src/tcgFinishScope.ts` + `_shared/listing/tcg_finish_scope.ts` — update both |
| Collections (owned quantities) | `listing-admin/src/useCollection.ts`, `CollectionQuantityStepper.tsx`, migration `20260611090000_user_collections.sql` |
| Price alerts (POST-04/POST-05) | `listing-admin/src/useAlerts.ts`, `AlertsPage.tsx`, alert panel in `CardDetailPage.tsx`, Hot 24 bell toggle in `PokemonDashboard.tsx`, `supabase/functions/alert-dispatcher/`, migrations `20260710000000_alert_subscriptions.sql` + `20260711000000_hot_mover_alerts.sql` + `20260712000000_fix_alert_threshold_null_check.sql`; regression coverage in `__tests__/integration/alertSubscriptions.integration.test.ts` (run via `RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration` — see that file's header) |
| Portfolio valuation (POST-08) | `listing-admin/src/usePortfolioValuation.ts`, `CollectionPage.tsx` (`/collection` route); no migration — see `HIGH-LEVERAGE-IMPLEMENTATION-PLAN.md` Phase 2. Regression coverage: `usePortfolioValuation.test.ts` (Vitest, pure blend logic), `__tests__/integration/portfolioValuation.integration.test.ts` (Jest DB-integration, RLS + blend against real Postgres — same opt-in convention as the alerts integration test), `listing-pipeline/cli/verify-portfolio-valuation.ts` (`npm run verify-portfolio-valuation` — standalone seed/read/teardown smoke script, no test framework) |
| Portfolio history / gain-loss (POST-10) | `listing-admin/src/usePortfolioHistory.ts`, `PortfolioHistoryChart.tsx`, P&L additions in `usePortfolioValuation.ts`/`CollectionPage.tsx`; `supabase/functions/portfolio-snapshot/`; migration `20260713000000_portfolio_value_snapshots.sql`. Regression coverage: `averageCostBasisUnitCentsByKey` Vitest cases in `usePortfolioValuation.test.ts`. No integration test yet — see Testing note below. |
| Public SEO price pages (POST-03) | `public-pages/` (Astro satellite — its README.md covers routes/env/deploy), shared `listing-admin/src/CardPricingPanel.tsx` (must stay free of Supabase/session/Realtime imports — the satellite's build depends on it) |
| Scanner | User stories in `Market Research/user-stories/` first |
| Strategy / roadmap | `Market Research/PLATFORM_OVERVIEW.md` |

---

## Ops Runbook (Quick Reference)

| Problem | Fix |
|---------|-----|
| `ingest_running` stuck true | Auto-cleared within 2 h by `catalog-ingest-lock-watchdog`. Immediate: `SELECT public.set_listing_catalog_ingest_running(false);` |
| "Catalog generation: unknown" in UI | RLS blocking `listing_catalog_status()`. Check: `SELECT policyname FROM pg_policies WHERE tablename = 'listing_catalog_meta';` — if missing, apply migration `20260608044707`; if the policy exists but RLS itself is off (`SELECT relrowsecurity FROM pg_class WHERE relname = 'listing_catalog_meta';`), apply `20260707220000`. |
| Hot 24 empty / not showing | `SELECT * FROM catalog_finalize_status();` — if `needs_finalize = true`, run `SELECT public.force_catalog_finalize();`. Safety-net pg_cron fires every 30 min and recovers automatically. Hot movers requires ≥2 price snapshots with a measurable delta. |
| Hot 24 delta/price shows "—" | View delta columns are null for hot movers — UI reads from `dashboard_hot_movers` via `pokemon-dashboard-hot-deltas` cache key. Null `tcgplayer_price_cents` cards are excluded by finalize. |
| Sold comps stale / no fallback data | Check `market_sold_fetch_health`. Observed data needs ≥3 events/30 days per card+finish; PPT covers primary finish only. Both build over time. |
| Sold comps stale / 503 dead letters | Expected — Finding API decommissioned. No-overwrite semantics protect stored values. |
| Dead-lettered sold items | `select public.market_sold_requeue_dead_letters(200);` — items with no current fallback (no observed data, wrong finish for PPT) are retired immediately without consuming a resurrection slot. `market_sold_force_enqueue()` per card for manual override. |
| Dead-letter count climbing with duplicate items | Check `select count(*), count(distinct (pokemon_card_image_id, card_type)) from market_sold_finish_dead_letter where retry_after is not null;` — if rows ≫ items, an enqueue path is bypassing the sweep's dead-letter exclusion (`20260702190000`). The same items failing hourly means the sweep is re-picking them: verify the worker's dead-letter path still bumps `next_sold_refresh_at` +30 d. |
| Sold worker health | `select * from market_sold_fetch_health;` |
| Budget exhausted | `UPDATE public.ebay_finding_budget SET daily_cap = <new_cap> WHERE day_utc = CURRENT_DATE;` — columns: `day_utc`, `calls_used`, `daily_cap`, `tokens_available`. |
| 504 / WORKER_LIMIT | Lower `MARKET_SOLD_COMPS_BATCH_SIZE`, raise `MARKET_SOLD_COMPS_SEARCH_DELAY_MS`. |
| Cron HTTP failures | `select * from public.cron_http_errors order by detected_at desc limit 20;` — now real HTTP-status-aware (migration `20260714000000`); a deployed-but-unreachable function shows up here within 5 minutes instead of never. Manual re-check: `select public.check_cron_http_responses();` |
| Digest warns `cron_http_failures` | A cron-invoked Edge Function returned non-2xx, timed out, or never responded — check `metrics.cron_http_errors_sample` for `job_name`/`status_code`, then `supabase functions list` to confirm the function is actually deployed and `verify_jwt` is set correctly in `supabase/config.toml` (see the `alert-dispatcher` 2026-07-07 incident in `HIGH-LEVERAGE-IMPLEMENTATION-PLAN.md`). |
| Data health at a glance | `select day_utc, healthy, issue_count, issues from data_health_digest order by day_utc desc limit 7;` — written daily 13:00 UTC; `select public.run_data_health_digest();` to run on demand (service role) |
| Digest warns `finish_drift` | Drifted comps outlived the pruner tolerance — check `sold-comps-prune-drifted` ran (cron.job_run_details) and inspect `metrics.finish_drift_sample`. Manual: `select public.market_sold_prune_drifted_comps(30);`. A new drift source means an enqueue path bypassed `market_sold_finish_servable()`. |
| Digest warns `snapshot_gap` | A finish's JSON `market_cents` mismatched its latest `tcgplayer_price_snapshots` row for > 2 days — check `ingest_run_log` for `insert_tcgplayer_snapshots_if_changed` errors (`error_summary like '%price_snapshots%'`). |
| Ingest run health | `select function_name, ran_at, ok, items_processed, items_failed, error_summary from ingest_run_log order by ran_at desc limit 20;` |
| Catalog cards silently failing | `SELECT function_name, ran_at, items_processed, items_failed, error_summary FROM ingest_run_log WHERE ok = true AND items_failed > 0 ORDER BY ran_at DESC LIMIT 20;` — or query `catalog_ingest_anomalies` view |
| TCGplayer group failures | Query `tcgcsv_ingest_failed_groups`; trigger `tcgcsv-catalog-retry-failed`. |
| Digest warns `catalog_failed_groups` | Groups failed closed — `last_error` says why: `shape_mismatch` = upstream schema drift (inspect the payload, extend `validateTcgcsvGroupPayload()` only after confirming the new shape is legit); `plausibility` = suspected upstream price bug (verify against tcgplayer.com before overriding); fetch errors retry automatically. Catalog keeps yesterday's prices meanwhile. |
| Disk IO budget exhausted | `SELECT public.prune_tcgplayer_price_snapshots(48); SELECT public.prune_market_rss_active_observations(30);` |
| Schema-drift CI (`schema-drift.yml`) failing | Real drift: capture it as a migration and push it (see `20260716000000_remediate_prod_schema_drift.sql` for the hand-written pattern; a raw `supabase db diff -f` capture is a starting point, not a committable migration). The workflow compares a migrations-built local DB against prod using **upstream migra**, NOT `supabase db diff` — the CLI differ has an open false-positive bug ([supabase/cli#4027](https://github.com/supabase/cli/issues/4027), since v2.34.3) that re-emits byte-identical views forever; don't switch the workflow back until that issue is fixed. History (2026-07-08): `20260716000000` dropped the prod-resurrected `catalog_finalize_log` and re-asserted drifted function/view texts; `20260717000000` codified the project's legacy API-role default grants (`grant all` + `alter default privileges` on schema public) so freshly-replayed databases match prod's grant posture — prod predates Supabase's restrictive-grant baseline; RLS remains the access gate (invariant #8 unaffected). A conclusion of `startup_failure` (no job, no logs) is repo-level, not drift: the repo's Actions policy must allow GitHub-owned actions + `supabase/setup-cli` (was `local_only` until 2026-07-08 — every run since the workflow's creation failed at startup without executing), and the `SUPABASE_DB_PASSWORD` Actions secret must exist (first created 2026-07-08). |

---

## Subsystem Deep-Dives

For more detail on specific subsystems, read the relevant cursor rule after this file:

- **Sold comps (Finding API, queue, pg_cron, Realtime):** `.cursor/rules/ebay-sold-comps.mdc`
- **Market Research docs and user story conventions:** `.cursor/rules/market-research-docs.mdc`
- **Platform invariants and built vs roadmap:** `Market Research/PLATFORM_OVERVIEW.md`

---

## Maintenance

**This file must be updated in the same PR/commit as:**
- Any new Edge Function that reads or writes market/catalog data
- Any migration that adds or changes a table, view, RPC, or pg_cron schedule
- Any change to a non-negotiable invariant
- Any new environment variable introduced to an Edge Function
- Any Frontend route or major component added
- Any change to the finish tri-sync logic
- Any subsystem that moves from "not built" to "shipped"

See `.cursor/rules/claude-md-maintenance.mdc` for the full rule.
