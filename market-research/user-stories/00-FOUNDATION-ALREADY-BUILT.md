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
| Budget | `public.ebay_finding_budget` | Token bucket for Finding API |
| Hot movers | `public.dashboard_hot_movers` | Top 24 by TCGplayer delta; drives enqueue priority |
| Single writer | `supabase/functions/market-sold-comps-queue-worker/` | ONLY writer to sold comps |
| Enqueue cron | `market_sold_enqueue_due()` via pg_cron `*/30 * * * *` | SQL-only |
| Worker cron | pg_cron `*/10 * * * *` → queue worker | Every 10 min |
| Shared ingest | `supabase/functions/_shared/listing/market_sold_comps_ingest_card.ts` | `prepareCardSoldFinishes`, `processSoldFinish` |
| eBay Finding | `supabase/functions/_shared/listing/ebay_market.ts` | `fetchSoldCompsAverageCents` with retries |
| Finish scope | `supabase/functions/_shared/listing/tcg_finish_scope.ts` + SQL `tcgplayer_active_finishes()` | Must stay in sync with `listing-admin/src/tcgFinishScope.ts` |
| Docs | `.cursor/rules/ebay-sold-comps.mdc` | Authoritative sold-comps spec |

**Business rules (do not violate):**
- No user JWT on queue worker; cron secret only.
- No React-triggered sold refresh (read-only + Realtime).
- `market_sold_force_enqueue` is service_role / psql ops only.

---

## Catalog (TCGplayer / tcgcsv)

| Asset | Location | Behavior |
|-------|----------|----------|
| Card catalog | `public.pokemon_card_images` | 250k+ cards; nightly tcgcsv sync |
| Catalog meta | `public.listing_catalog_meta` | Generation + `ingest_running` flag; Realtime |
| Ingest | `supabase/functions/pokemon-card-images-ingest/` | Nightly + `targetGroupIds` retry path |
| Scheduled orchestrator | `supabase/functions/tcgcsv-catalog-scheduled-ingest/` | Chains ingest until complete |
| Retry failed | `supabase/functions/tcgcsv-catalog-retry-failed/` | Gates on `ingest_running=false` |
| Failed groups | `public.tcgcsv_ingest_failed_groups` | Per-group retry tracking |
| View | `public.pokemon_card_images_with_market_activity` | Dashboard + card detail identity + deltas |
| TCGplayer snapshots | `public.tcgplayer_price_snapshots` | Historical listed/market prices |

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
| Auth gate | `src/App.tsx` | Email/password sign-in only; no public sign-up |
| Dashboard | `src/PokemonDashboard.tsx` | Hot 24 strip, paginated grid, filters, sold comps Realtime merge, prefetch on hover, owned-qty steppers |
| Card detail | `src/CardDetailPage.tsx` | TCGplayer + sold + BIN per finish; price history chart; sold Realtime; read-only sold section |
| Admin | `src/AdminPage.tsx` | Ingest run log (last 60 rows), sold comps worker health, failed catalog groups |
| Collection | `src/useCollection.ts`, `CollectionQuantityStepper.tsx` | Per-user owned quantities; optimistic `collection_adjust_quantity` RPC |
| Finish scope | `src/tcgFinishScope.ts` | Mirrors edge `tcg_finish_scope.ts` |
| Grid fetch | `src/pokemonDashboardGridFetch.ts` | TanStack Query integration |
| Stack | React 19, Vite 6, React Router 7, TanStack Query 5, Supabase JS 2.49 |

**Not built:** Stripe, tier gating, public routes, price alerts, scanner.

---

## Scheduling

All recurring jobs in `supabase/migrations/20260512020000_pg_cron_setup.sql`:

- `sold-comps-queue-worker` — every minute
- `sold-comps-enqueue-due` — every 30 min
- `tcgcsv-catalog-ingest` — 00:20 + 06:20 UTC (2×/day)
- `tcgcsv-catalog-retry-failed` — staggered retries
- `market-comps-weekly-ingest` — Sunday 03:00 UTC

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
