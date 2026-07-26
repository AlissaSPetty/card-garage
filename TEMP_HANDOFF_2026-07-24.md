# Handoff — 2026-07-24 disk/qty_delta session

All six follow-ups are resolved in code (2026-07-26). **What remains is a deploy
with a required ordering.** Delete this file once step 2 is done.

---

## Deploy order — Edge Functions BEFORE the migrations

`20260925020000` drops `market_rss_active_observations.shipping`, and the shared
writer (`_shared/listing/market_comps_ingest_card.ts`) stopped sending that
column in the same commit. If the migration lands first, every BIN observation
insert fails with *"column shipping does not exist"* until the deploy catches
up. Same hazard and same ordering as `20260808000000` (the `listing_url` drop).

1. **Push to main** → CI's `deploy-functions` job redeploys the Edge Functions.
   Affected: `market-comps-ingest`, `market-comps-card-fetch`,
   `market-sold-comps-queue-worker` (its Browse fallback writes BIN rows too).
   Confirm the job went green before continuing.
2. **`supabase db push`** → applies, in order:
   - `20260925000000_reindex_disk_guard.sql`
   - `20260925010000_digest_qty_delta_stalled_and_reindex_guard.sql`
   - `20260925020000_observations_slim_and_retention.sql`

No `VACUUM FULL` step. Dropped-column bytes come back as the 16-day prune churns
rows out (a full turnover inside the window); a rewrite would need free space
equal to the result and WAL-log the whole thing, which is the 2026-07-24 outage
profile.

## Verify after step 2

```sql
-- retention re-pointed, and the first 01:15 UTC tick clears ~140k rows
select command from cron.job where jobname = 'market-rss-observations-prune';

-- guard evaluated at the current disk state (reindex_enabled should be false
-- until the prune lands — that is correct, and the digest will say so)
select public.guard_weekly_reindex();

-- new digest metrics present, no new WARNs beyond reindex_disabled
select metrics->'qty_delta_stale_days', metrics->'reindex_jobs_active'
  from data_health_digest order by day_utc desc limit 1;
```

Watch `data_health_digest.metrics.table_size_bytes.market_rss_active_observations`
over the next two weeks: it should flatten near ~90 MB instead of climbing toward
the ~260 MB steady state the 30-day window implied.

---

## Fixed in passing: `20260924000000` could not be applied to a fresh database

`create or replace view public.pokemon_sealed_products_browse` had been reverted
to `select pci.*`, which expands in the table's PHYSICAL column order. That
matches prod (the order the explicit list in `20260716000000` was written from)
but not a database built by replaying migrations, so every fresh replay failed:

```
ERROR: cannot change name of view column "tcgplayer_product_id"
       to "tcgplayer_price_cents" (SQLSTATE 42P16)
```

`supabase db reset`, shadow-DB builds and the schema-drift check were all blocked
at that migration. Fixed 2026-07-26 by restoring the explicit column list that
`20260716000000` introduced for exactly this reason. Verified: a full
`supabase db reset` now replays every migration cleanly, and the resulting view's
28 columns match prod's in the same order. Prod was never affected — the
migration was already applied there, and the corrected file produces the identical
view.
