# Listing pipeline (CLI)

Optional Node helpers for operator backfills against the Edge Functions. Day-to-day pipelines run on pg_cron; this folder is for manual runs only — see the [root README](../README.md).

## Environment

- `SUPABASE_URL` — project URL (e.g. `https://xxx.supabase.co`)
- `SUPABASE_ANON_KEY` — anon key (CLI signs in as operator)
- `LISTING_EMAIL` / `LISTING_PASSWORD` — Supabase Auth operator user
- `LISTING_CRON_SECRET` — alternative auth for cron-gated functions

## Usage

```bash
cd listing-pipeline
npm install
```

**Market comps (eBay Browse → `market_rss_cards`):** optional **operator backfill** — the CLI chains **`market-comps-ingest`** until `completed`. Day-to-day **Buy It Now** rows are updated from **listing-admin** via **`market-comps-card-fetch`** (per card, with cooldown), not from a daily cron. For a full pass, the Edge function uses **stale-first** ordering (coldest comps first via keyset cursor). Legacy **id** order + offset: `MARKET_COMPS_ORDER=id npm run market-comps-ingest -- --offset 500`. See Edge secrets `MARKET_COMPS_BATCH_SIZE`, `MARKET_COMPS_ORDER`, etc. Start partway only in **id** mode:

```bash
npm run market-comps-ingest
npm run market-comps-ingest -- --offset 500
```

**Sold comps (queue worker → `market_sold_comps`):** `npm run market-sold-comps-ingest` is a thin shim that calls `market_sold_enqueue_due()` directly (see `cli/enqueue-due-sold-comps.ts`) — use after a catalog ingest repopulates `dashboard_hot_movers`. Force-enqueue a specific card via psql: `select public.market_sold_force_enqueue('<card_uuid>', 'Normal');`.

**Catalog refresh:** `cli/refresh-pokemon-card-images.ts` calls `pokemon-card-images-ingest` directly.

**HTTP 504 / `WORKER_LIMIT` / “Non-JSON response”:** each invocation must stay within Supabase Edge **CPU/time** limits. Use **`MARKET_COMPS_BATCH_SIZE=1`**, lower **`MARKET_COMPS_MAX_LISTINGS_PER_SEARCH`** (e.g. **3**), lower **`MARKET_COMPS_BROWSE_MAX_RETRIES`** (e.g. **3**), and avoid huge **`MARKET_COMPS_SEARCH_DELAY_MS`** × many eBay retries in one invocation. The ingest CLI **retries** transient 502/504 and JSON **`code: "WORKER_LIMIT"`** responses.

## Edge Function secrets (Supabase)

`EBAY_APP_ID` + `EBAY_CERT_ID` (Browse client-credentials) and `LISTING_CRON_SECRET`. All names are documented in **`supabase/edge-secrets.env.example`**.
