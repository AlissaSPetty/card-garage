# tcgcard-research-price-app

A **Pokémon TCG market-intelligence platform** for operators and sellers. Unifies TCGplayer prices (via tcgcsv nightly sync), eBay sold comps (per finish, queue-based), and eBay BIN active comps into a single catalog of 32k+ cards (32,548 rows, singles + sealed). See [`CLAUDE.md`](CLAUDE.md) for the full technical reference.

## Layout

| Path | Role |
|------|------|
| `supabase/migrations/` | All schema changes (Postgres + pg_cron) |
| `supabase/functions/` | Deno Edge Functions |
| `supabase/functions/market-sold-comps-queue-worker/` | Sole writer to `market_sold_comps` |
| `supabase/functions/pokemon-card-images-ingest/` | tcgcsv → `pokemon_card_images` (catalog fetch) |
| `supabase/functions/tcgcsv-catalog-scheduled-ingest/` | Catalog orchestrator (pg_cron, 2×/day) |
| `supabase/functions/tcgcsv-catalog-retry-failed/` | Retry failed catalog groups |
| `supabase/functions/market-comps-card-fetch/` | On-demand BIN comps (card detail view) |
| `supabase/functions/market-comps-scheduled-ingest/` | Weekly BIN batch (pg_cron) |
| `listing-admin/` | Vite + React operator UI |
| `listing-pipeline/` | Node tsx CLI scripts (see `listing-pipeline/README.md`) |

## Quick start

1. Link your Supabase project: `supabase link`
2. Apply migrations: `supabase db push`
3. Deploy Edge Functions:
   ```bash
   supabase functions deploy market-sold-comps-queue-worker
   supabase functions deploy pokemon-card-images-ingest
   supabase functions deploy tcgcsv-catalog-scheduled-ingest
   supabase functions deploy tcgcsv-catalog-retry-failed
   supabase functions deploy market-comps-card-fetch
   supabase functions deploy market-comps-scheduled-ingest
   ```
4. Set secrets — see [`supabase/edge-secrets.env.example`](supabase/edge-secrets.env.example). Required: `EBAY_APP_ID`, `EBAY_CERT_ID`, `LISTING_CRON_SECRET`. Optional: `POKEMONPRICETRACKER_API_KEY`, and batching env vars (`MARKET_SOLD_COMPS_BATCH_SIZE`, etc.).
5. Copy `.env.example` → `listing-admin/.env` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
6. `cd listing-admin && npm install && npm run dev`

## Tests

```bash
npm install && npm test                  # root Jest (shared logic)
cd listing-admin && npm run test:run     # Vitest
```

## Scheduling

**All recurring work runs via pg_cron — no GitHub Actions cron jobs.** Secrets live in Vault; `private.cron_post()` handles HTTP calls to Edge Functions.

Key schedules:

| Job | Schedule | What it does |
|-----|----------|-------------|
| `tcgcsv-catalog-ingest` | `20 0,6 * * *` | Full catalog fetch (00:20 + 06:20 UTC, matches tcgcsv update windows) |
| `sold-comps-queue-worker` | `*/10 * * * *` | Process sold comp refresh queue |
| `sold-comps-enqueue-due` | `*/30 * * * *` | Enqueue hot movers for sold refresh |
| `market-comps-weekly-ingest` | `0 3 * * 0` | Weekly BIN backfill |
| `catalog-finalize-safety-net` | `*/30 * * * *` | Fires finalize if all groups done but hot movers not updated |

See `CLAUDE.md` → pg_cron Schedules for the full table.

## Catalog sync

Catalog data comes from [tcgcsv.com](https://tcgcsv.com) (free TCGplayer mirror, no API key). The orchestrator (`tcgcsv-catalog-scheduled-ingest`) fires twice daily; `pokemon-card-images-ingest` processes all ~32.5k cards in a single call. Change-only snapshot writes ensure `tcgplayer_price_snapshots` only grows when prices actually change.

Recovery — if `ingest_running` gets stuck:
```sql
select public.set_listing_catalog_ingest_running(false);
```
(Auto-cleared within 2h by the `catalog-ingest-lock-watchdog` pg_cron job.)

## Sold comps

`market-sold-comps-queue-worker` is the **only** writer to `market_sold_comps`. It processes a priority queue, falling back through: observed sales (qty-delta) → PriceCharting → Browse BIN estimate → error. PokemonPriceTracker is graded-only (since 2026-11-30) and never produces a sold comp. Only cards in `dashboard_hot_movers` (top 24 by TCGplayer delta) auto-enqueue for refresh.

PPT budget is split into two isolated buckets — `hot_mover` (48 credits/day) and `sweep` (48 credits/day) — so neither path can starve the other.

## Ops observability

An `/admin` page in `listing-admin` has three tabs. Health shows:
- **Health**: the latest daily health digest, 30 days of history and the last week's issues
- **Pipeline**: one row per stage (catalog, sold worker, sold prices, observed sales, deal coverage, API budgets) with a status and a 30-day trend
- **Failed scheduled jobs**: cron HTTP errors of the last 7 days, by job (only when there are any)
- **Failed Catalog Groups**: entries in `tcgcsv_ingest_failed_groups` (only when there are any)
- **Refused sold prices**: how many the write guard refused, with charts behind a toggle
- **Ingest runs**: failed runs in 7 days and the last good ones, with the paged `ingest_run_log` behind a toggle

Review lists sold prices far from TCGplayer's, to confirm or reject. Catalog lists searches that found nothing in 14 days, and sealed products by MSRP.
