# 00 — Foundation Already Built (Reference for Agents)

> **Type:** Reference — not a deliverable story.  
> **Status:** ✅ Shipped in private MVP  
> **Do not rebuild** these capabilities unless fixing bugs or extending per downstream stories.

---

## Purpose

Agents must **reuse** this foundation when implementing MVP and post-MVP stories. The competitive synthesis identifies these as the **core moat** — faster to ship SaaS wrapper (MVP) than to duplicate pipeline work competitors lack.

---

## Data pipeline (sold comps)

| Asset | Location | Behavior |
|-------|----------|----------|
| Sold comps table | `public.market_sold_comps` | PK `id`; unique `(pokemon_card_image_id, card_type)`; finish enum `market_rss_card_type` |
| Snapshots | `public.market_sold_comp_snapshots` | Append-only on `(average_price_cents, sample_size)` change only |
| Queue | `public.market_sold_finish_queue` | Hot-mover-gated enqueue; lease + dead letter |
| Dead letter | `public.market_sold_finish_dead_letter` | Auto-resurrected daily with decay (1d→3d→7d, max 3); hot movers never dead-lettered |
| Worker lock | `public.market_sold_worker_lock` | Single-row claim lock; TTL 240 s; replaces old advisory lock |
| Fetch log | `public.market_sold_fetch_log` | Per-run worker summary; `market_sold_fetch_health` view aggregates trailing 24 h |
| Budget | `public.ebay_finding_budget` | Token bucket for Finding API (5000 calls/day default) |
| PPT budget | `public.ppt_api_budget` | Daily counter for PokemonPriceTracker credits (96/day cap) |
| PPT miss cache | `public.ppt_lookup_misses` | Cards not in PPT's database; skipped for 7 days to protect credits |
| Hot movers | `public.dashboard_hot_movers` | Top 24 by TCGplayer delta; drives enqueue priority |
| Single writer | `supabase/functions/market-sold-comps-queue-worker/` | ONLY writer to sold comps |
| Enqueue cron | `market_sold_enqueue_due()` via pg_cron `*/30 * * * *` | SQL-only |
| Worker cron | pg_cron `*/10 * * * *` → queue worker | Every 10 min |
| Shared ingest | `supabase/functions/_shared/listing/market_sold_comps_ingest_card.ts` | `prepareCardSoldFinishes`, `processSoldFinish` |
| eBay Finding | `supabase/functions/_shared/listing/ebay_market.ts` | `fetchSoldCompsAverageCents` with retries; Finding → observed → PPT fallback chain |
| PPT module | `supabase/functions/_shared/listing/pokemon_price_tracker.ts` | PokemonPriceTracker sold-data fallback; primary finish only |
| Finish scope | `supabase/functions/_shared/listing/tcg_finish_scope.ts` + SQL `tcgplayer_active_finishes()` | Must stay in sync with `listing-admin/src/tcgFinishScope.ts` |
| Docs | `.cursor/rules/ebay-sold-comps.mdc` | Authoritative sold-comps spec |

**Business rules (do not violate):**
- No user JWT on queue worker; cron secret only.
- No React-triggered sold refresh (read-only + Realtime).
- `market_sold_force_enqueue` is service_role / psql ops only.
- No-overwrite semantics: throttle/error responses never recorded as "no sold items".

---

## Observed sales (inferred eBay data)

| Asset | Location | Behavior |
|-------|----------|----------|
| Observed sales | `public.market_observed_sales` | Permanent append-only: `qty_delta` (real sales, confidence 1.0) + `disappearance` (probabilistic, 0.5–0.9) |
| Qty observations | `public.market_listing_qty_observations` | `estimatedSoldQuantity` time series per listing; pruned to 90 days |
| Browse getItem budget | `public.browse_getitem_budget` | Daily cap (400/day) on Browse getItem polling |
| Disappearance detector | `market_observed_detect_disappearances()` pg_cron `*/30 * * * *` | Turns vanished single-qty BIN listings into probabilistic sale events |
| Qty poller | `supabase/functions/market-observed-qty-poll/` | Browse getItem `estimatedSoldQuantity` deltas; 2×/day |
| Browse qty parser | `supabase/functions/_shared/listing/browse_item_qty.ts` | Pure parser; Jest-tested |

---

## Catalog (TCGplayer / tcgcsv)

| Asset | Location | Behavior |
|-------|----------|----------|
| Card catalog | `public.pokemon_card_images` | 250k+ cards; nightly tcgcsv sync |
| Catalog meta | `public.listing_catalog_meta` | Generation + `ingest_running` flag; Realtime; RLS authenticated SELECT required |
| Price snapshots | `public.tcgplayer_price_snapshots` | Change-only writes; pruned to 1 row/card/day for data >48 h |
| Ingest run log | `public.ingest_run_log` | Unified log for all large-data ingest calls; pruned to 30 days |
| Ingest | `supabase/functions/pokemon-card-images-ingest/` | Full catalog per call; `insert_tcgplayer_snapshots_if_changed()` |
| Scheduled orchestrator | `supabase/functions/tcgcsv-catalog-scheduled-ingest/` | Every 6 h; chains ingest + finalize |
| Retry failed | `supabase/functions/tcgcsv-catalog-retry-failed/` | Gates on `ingest_running=false`; 5×/day |
| Failed groups | `public.tcgcsv_ingest_failed_groups` | Per-group retry tracking |
| View | `public.pokemon_card_images_with_market_activity` | Dashboard + card detail identity + deltas |

---

## BIN comps (partial)

| Asset | Location | Status |
|-------|----------|--------|
| BIN card fetch | `supabase/functions/market-comps-card-fetch/` | On-demand per card (CardDetailPage mount) |
| Scheduled BIN ingest | `supabase/functions/market-comps-scheduled-ingest/` | Weekly batch orchestrator |
| BIN tables | `market_rss_cards`, `market_rss_active_observations` | Partial; queue parity in POST-06 |

---

## Frontend (`listing-admin/`)

| Component | File | Capabilities |
|-----------|------|--------------|
| Auth gate | `src/App.tsx` | Session management; delegates unauthenticated render to `AuthPage` |
| Auth UI | `src/AuthPage.tsx` | Magic link sign-in + ToS checkbox; modes: `request-link` → `check-email`; mode is local state (resets on sign-out) |
| Theme toggle | `src/ThemeToggle.tsx` | Shared button used by `AuthPage` and the App loading shell |
| Dashboard | `src/PokemonDashboard.tsx` | Hot 24 strip, paginated grid, filters, sold comps Realtime merge, prefetch on hover, owned-qty steppers |
| Card detail | `src/CardDetailPage.tsx` | TCGplayer + sold + BIN per finish; price history chart; sold Realtime; source badge + staleness styling; read-only sold section |
| Price history chart | `src/PriceHistoryChart.tsx` | Recharts line chart of daily TCGplayer market price per finish from `tcgplayer_price_snapshots`; hidden until ≥2 days of data |
| Admin | `src/AdminPage.tsx` | Ingest run log (last 60 rows), sold comps worker health, failed catalog groups |
| Collection | `src/useCollection.ts`, `CollectionQuantityStepper.tsx` | Per-user owned quantities; optimistic `collection_adjust_quantity` RPC; unlimited items |
| Sold source helpers | `src/soldCompSource.ts` | `soldSourceMeta()` (badge label/tooltip) + `soldStaleness()` (fresh/aging/stale thresholds) |
| Finish scope | `src/tcgFinishScope.ts` | Mirrors edge `tcg_finish_scope.ts` |
| Grid fetch | `src/pokemonDashboardGridFetch.ts` | TanStack Query integration |
| Stack | React 19, Vite 6, React Router 7, TanStack Query 5, Supabase JS 2.49 |

**Not built:** Stripe, tier gating, price alerts, scanner.

---

## Scheduling

All recurring jobs defined via migrations in `supabase/migrations/`:

| Job | Schedule | Target |
|-----|----------|--------|
| `sold-comps-queue-worker` | `*/10 * * * *` | `market-sold-comps-queue-worker` |
| `sold-comps-enqueue-due` | `*/30 * * * *` | `market_sold_enqueue_due()` |
| `tcgcsv-catalog-ingest` | `20 0,6 * * *` | `tcgcsv-catalog-scheduled-ingest` |
| `tcgcsv-catalog-retry-failed` | `20 2,8,14,20 * * *` | `tcgcsv-catalog-retry-failed` |
| `market-comps-weekly-ingest` | `0 3 * * 0` | `market-comps-scheduled-ingest` |
| `tcgplayer-snapshots-prune` | `50 */6 * * *` | `prune_tcgplayer_price_snapshots(48)` |
| `market-rss-observations-prune` | `15 1 * * *` | `prune_market_rss_active_observations(30)` |
| `market_comps_ingest_every_minute` | `*/10 * * * *` | `market-comps-ingest` (BIN crawl) |
| `sold-comps-requeue-dead-letters` | `40 4 * * *` | `market_sold_requeue_dead_letters(200)` |
| `market-sold-fetch-log-prune` | `25 1 * * *` | prune `market_sold_fetch_log` to 30 days |
| `market-observed-detect-disappearances` | `*/30 * * * *` | `market_observed_detect_disappearances()` |
| `market-observed-qty-poll` | `15 7,19 * * *` | `market-observed-qty-poll` (Browse getItem) |
| `market-listing-qty-obs-prune` | `35 1 * * *` | prune qty observations to 90 days |
| `sold-comps-background-sweep` | `*/30 * * * *` | `market_sold_sweep_background(10, 0)` — observed-servable cards |
| `sold-comps-ppt-tranche` | `45 * * * *` | `market_sold_sweep_background(0, 1)` — PPT tranche, primary finish |
| `catalog-ingest-lock-watchdog` | `10 * * * *` | `reset_stale_catalog_ingest_lock(120)` |
| `catalog-finalize-safety-net` | `*/30 * * * *` | `maybe_finalize_catalog_generation()` |
| `ingest-run-log-prune` | `10 2 * * *` | prune `ingest_run_log` to 30 days |

Secrets: Vault `listing_cron_secret`, `supabase_functions_base_url`.

---

## Competitive capabilities already delivered

| Capability | Competitors lacking | Your status |
|------------|---------------------|-------------|
| Per-finish eBay sold averages | 18/18 | ✅ |
| TCGplayer + eBay unified card detail | 16/18 | ✅ |
| Hot 24 global movers | 17/18 | ✅ |
| Automated refresh (not manual search) | 15/18 | ✅ |
| Realtime sold push | 14/18 | ✅ |
| Catalog-linked research | 12/18 | ✅ |
| Per-card price history chart | 14/18 | ✅ |
| Collection / owned quantities | 13/18 | ✅ |
| Observed sales inference (disappearance + qty delta) | 18/18 | ✅ |

---

## Questions for product (foundation maintenance)

1. Should foundation doc link to automated test coverage map (`__tests__/listingPipeline/`)? Currently tcgFinishScope only.
2. Is operator-only ingest UI in dashboard (`pokemonIngestBusy`) staying post-MVP or hidden from Seller Pro users?
3. When BIN queue ships (POST-06), will `market-comps-card-fetch` remain for cold cards or be retired?

---

## Agent checklist before any new feature

- [ ] Read `.cursor/rules/ebay-sold-comps.mdc` if touching sold comps
- [ ] Grep for `from("market_sold_comps")` writes — only queue worker allowed
- [ ] New user data → RLS on `auth.uid()`
- [ ] New cron → migration in `supabase/migrations/`, not GitHub Actions
- [ ] Finish logic changes → update SQL + TS + `listing-admin/src/tcgFinishScope.ts` + tests
