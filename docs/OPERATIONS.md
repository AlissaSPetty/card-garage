# Operations — pg_cron, Environment Variables, Ops Runbook

> Reference doc split out of CLAUDE.md to keep the entry-point file lean. Open when doing work in this area. Keep current per the same maintenance rule as CLAUDE.md.

---

## pg_cron Schedules

| Job | Schedule | Target | Migration |
|-----|----------|--------|-----------|
| `sold-comps-queue-worker` | `*/10 * * * *` | `market-sold-comps-queue-worker` | `20260512020000_pg_cron_setup.sql` |
| `sold-comps-enqueue-due` | `*/30 * * * *` | `SELECT market_sold_enqueue_due()` | `20260512020000_pg_cron_setup.sql` |
| `sold-comps-enqueue-newest-sets` | `*/30 * * * *` | `SELECT market_sold_enqueue_newest_release_sets(5)` | `20260818000000_newest_sets_top5_tiered_dedupe.sql` (was 3, `20260812000000`) |
| `sold-comps-enqueue-sealed` | `35 * * * *` | `SELECT market_sold_enqueue_sealed(500)` | `20260923010000_sealed_sold_comps.sql` — catalog-wide sealed sweep at priority 40 (below the singles bands); 7-day dedupe, dormancy-aware |
| `tcgcsv-catalog-ingest` | `20,35,50 0,6 * * *` (burst around 00:20 + 06:20 UTC) | `tcgcsv-catalog-scheduled-ingest` | `20260706203718_catalog_ingest_burst_schedule.sql` |
| `tcgcsv-catalog-ingest-tail` | `5 1,7 * * *` (tail of each burst) | `tcgcsv-catalog-scheduled-ingest` | `20260706203718_catalog_ingest_burst_schedule.sql` |
| `recompute_pokemon_market_tiers_nightly` | `0 3 * * *` | `SELECT recompute_pokemon_market_tiers(500, 100)` | created outside migrations (legacy) |
| `tcgcsv-catalog-retry-failed` | `20 2,8,14,20 * * *` | `tcgcsv-catalog-retry-failed` | `20260512020000_pg_cron_setup.sql` |
| `market-comps-weekly-ingest` | `0 3 * * 0` (Sundays) | `market-comps-scheduled-ingest` | `20260512020000_pg_cron_setup.sql` |
| `tcgplayer-snapshots-prune` | `50 */6 * * *` | `prune_tcgplayer_price_snapshots(48)` | `20260606120000_prune_tcgplayer_price_snapshots.sql` |
| `market-rss-observations-prune` | `15 1 * * *` (daily) | `prune_market_rss_active_observations(9)` — **do not go below 7**: every tier of `market_observed_qty_poll_targets()` requires an observation newer than 7 days, so a shorter window starves the qty poll of targets | `20260607041448_prune_market_rss_active_observations.sql`, window cut 30 → 16 d by `20260925020000`, then 16 → 9 d by `20260928000000_remove_disappearance_detection.sql` (the old 14-day floor belonged to the deleted disappearance detector) |
| `market-rss-observations-prune-excluded` | `5 1 * * *` (daily, ahead of the retention prune) | `prune_market_rss_excluded_card_observations()` — drops observations for cards excluded from every crawl path by `low_value_excluded_at`. An excluded card gets no future pass, so its rows are inert. (Its second motive — that a price-recovery flag clear would let the deleted disappearance detector manufacture false sales — went away on 2026-07-29; the prune is kept on size grounds.) Was 57% of the table at install | `20260927000000_prune_excluded_card_observations.sql` |
| `market_comps_ingest_every_minute` | `*/10 * * * *` | `market-comps-ingest` (BIN crawl) | `20260607040920_reduce_market_comps_ingest_frequency.sql` |
| `sold-comps-requeue-dead-letters` | `40 4 * * *` (daily) | `market_sold_requeue_dead_letters(200)` | `20260610130000_sold_comps_dead_letter_recovery.sql` |
| `market-sold-fetch-log-prune` | `25 1 * * *` (daily) | prune `market_sold_fetch_log` to 30 days | `20260610140000_sold_comps_schema_adoption_fetch_log.sql` |
| `market-observed-qty-poll` | `15 3,7,11,15,19,23 * * *` (6x/day, every 4 h) | `market-observed-qty-poll` (Browse getItem; 240 calls/day worst case vs 400 cap) | `20260813000000_qty_poll_launch_cadence.sql` (was 2x/day, `20260610160000`) |
| `market-listing-qty-obs-prune` | `35 1 * * *` (daily) | prune qty observations to 90 days | `20260610160000_observed_sales.sql` |
| `market-listing-qty-ended-prune` | `40 1 * * *` (daily) | prune `market_listing_qty_ended` to 90 days | `20260930010000_qty_poll_widen_targets.sql` |
| `sold-comps-background-sweep` | `*/30 * * * *` | `market_sold_sweep_background(10, 0)` — observed-servable cards | `20260610180000_ppt_miss_cache_and_tranche_cadence.sql` |
| `sold-comps-ppt-tranche` | `45 * * * *` (hourly) | `market_sold_sweep_background(0, 20)` — PPT tranche, primary finish | `20260610180000_ppt_miss_cache_and_tranche_cadence.sql`, batch raised `20260723000000` |
| `catalog-ingest-lock-watchdog` | `10 * * * *` (hourly) | `reset_stale_catalog_ingest_lock(120)` — clears `tcgcsv_ingest_running` if stuck > 2 h | `20260614000000_catalog_ingest_lock_watchdog.sql` |
| `catalog-finalize-safety-net` | `*/30 * * * *` | `maybe_finalize_catalog_generation()` — fires `finalize` if all groups processed today but hot movers not yet updated | `20260620015439_catalog_finalize_safety_net.sql` |
| `catalog-finalize-verifier` | `*/10 * * * *` | `verify_catalog_finalize_if_recent_ingest()` — fires `finalize` only within the 20-min window after a completed ingest when hot movers haven't been updated today; logs to `ingest_run_log` as `catalog-finalize-verifier` | `20260626032200_finalize_verifier_and_fix_log_table.sql` |
| `ingest-run-log-prune` | `10 2 * * *` (daily) | prune `ingest_run_log` to 30 days | `20260622030000_ingest_run_log.sql` |
| `cron-job-run-details-prune` | `20 3 * * *` (daily) | prune `cron.job_run_details` to 7 days | `20260629000000_prune_cron_job_run_details.sql` |
| `data-health-digest` | `0 13 * * *` (daily) | `SET statement_timeout '10min'; SELECT run_data_health_digest()` — the SET must stay in the job command: the function's own `SET statement_timeout` (proconfig) cannot extend a statement already in flight, so without it the pg_cron session's 2-min default killed slow runs (2026-07-20/22, no digest row those days) | `20260702121000_data_health_digest.sql`, timeout + snapshot_gap LATERAL rewrite `20260902000000` |
| `sold-comps-prune-drifted` | `30 12 * * *` (daily, before the digest) | `market_sold_prune_drifted_comps(30)` — delete drifted sold comps (empty immediately, data rows after 30 d) | `20260702150000_finish_drift_snapshot_gap_remediation.sql` |
| `alert-dispatcher` | `*/10 * * * *` | `alert-dispatcher` — POST-04 sold-threshold + POST-05 hot-mover-entry + graded-threshold alert dispatch; Resend delivery when configured (marks per user after send success), stub-log-only otherwise (2026-07-15) | `20260710000000_alert_subscriptions.sql` |
| `dashboard-hot-mover-entries-prune` | `40 1 * * *` (daily) | prune `dashboard_hot_mover_entries` to 90 days | `20260711000000_hot_mover_alerts.sql` |
| `portfolio-value-snapshot` | `5 21 * * *` (daily) | `portfolio-snapshot` — POST-10 daily portfolio value snapshot per user | `20260713000000_portfolio_value_snapshots.sql` |
| `portfolio-value-snapshots-prune` | `45 1 * * *` (daily) | `prune_portfolio_value_snapshots(400)` | `20260713000000_portfolio_value_snapshots.sql` |
| `cron-http-response-monitor` | `*/5 * * * *` | `SELECT check_cron_http_responses()` — joins `private.cron_http_requests` against `net._http_response`, logs real non-2xx/timeout/no-response outcomes to `cron_http_errors` | `20260714000000_cron_http_response_monitor.sql` |
| `sold-comp-guard-rejections-prune` | `55 1 * * *` (daily) | `prune_sold_comp_guard_rejections(30)` | `20260721000000_sold_comp_review_queue.sql` |
| `card-fetch-throttle-prune` | `5 2 * * *` (daily) | `prune_card_fetch_throttle(2)` | `20260802000000_card_fetch_rate_limit.sql` |
| `guard-weekly-reindex` | `41 7 * * 0` (Sundays) | `guard_weekly_reindex()` — preflight 30 min ahead of the three rebuilds below; deactivates them when free disk is under 120 MB and reactivates them when it recovers. A parked job raises the digest's `reindex_disabled` WARN | `20260925000000_reindex_disk_guard.sql` |
| `reindex-snapshots-indexes` | `11 8 * * 0` (Sundays) | `reindex table concurrently public.tcgplayer_price_snapshots` — online index-bloat reclaim (no rows touched) | `20260912000000_reindex_churned_indexes_cron.sql` |
| `reindex-rss-obs-indexes` | `31 8 * * 0` (Sundays) | `reindex table concurrently public.market_rss_active_observations` | `20260912000000_reindex_churned_indexes_cron.sql` |
| `reindex-graded-sold-indexes` | `51 8 * * 0` (Sundays) | `reindex table concurrently public.graded_card_sold_comps` | `20260912000000_reindex_churned_indexes_cron.sql` |

Vault secrets: `listing_cron_secret`, `supabase_functions_base_url`, `data_health_webhook_url` (optional — enables digest push alerts).

---

## Environment Variables

**listing-admin** (`listing-admin/.env`, from `.env.example`):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_PUBLIC_SITE_URL` — optional; public origin of the `public-pages` satellite. Used by `SoldTrustMeter.tsx`'s `PRICE_METHODOLOGY_URL` (absolute link to `/how-we-calculate-prices`) and by `AuthPage.tsx`'s ToS-checkbox links (`/terms`, `/privacy` — audit #4, 2026-07-15). Unset in dev — the methodology link falls back to a same-origin relative path (404s inside the SPA), and the legal links fall back to the raw markdown copies in `listing-admin/public/legal/`.
- `TEST_LOGIN_EMAIL` / `TEST_LOGIN_PASSWORD` — credentials for a real signed-up Supabase test account, for agents that need to log in to the running app to verify a UI change end-to-end (e.g. via a browser-automation script). **Deliberately not `VITE_`-prefixed** — Vite inlines `VITE_*` vars into the public JS bundle for any code that references them, which would ship the password to production if it were ever read from frontend source; only Node-side scripts (not `import.meta.env`) should read these. Never wire these into `AuthPage.tsx` or any other app source file.

**public-pages** (`public-pages/.env`, from `.env.example`):
- `SUPABASE_URL` — same project as listing-admin
- `SUPABASE_SERVICE_ROLE_KEY` — **server-side only**; the satellite's server reads predate anon-browse (`20260810000000`) and stay service-role for stability. Pages ship plain server-rendered HTML; the key never reaches the browser. Never prefix with `PUBLIC_`.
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
- `PUBLIC_APP_URL` — public URL of listing-admin (used for Checkout success/cancel redirect defaults, and for card/alerts links in alert emails)
- `RESEND_API_KEY` — Resend API key for alert-dispatcher email delivery; with it unset the dispatcher stays in stub mode (logs due alerts, sends nothing, marks nothing)
- `ALERT_EMAIL_FROM` — sender for alert emails, must be on a Resend-verified domain (e.g. `TCG Card Research <alerts@yourdomain.com>`); both this and `RESEND_API_KEY` are required for delivery mode
- `MARKET_OBSERVED_QTY_BATCH` — listings per qty-poll run, default 40, clamp [1,150]
- `MARKET_SOLD_COMPS_MAX_ATTEMPTS` — default 5
- `POKEMON_CARD_IMAGES_GROUPS_PER_RUN` — code default 500; **prod sets 40** (2026-07-06) so every ingest call finishes inside the edge kill window and writes its `ingest_run_log` row (see Data Flow §1)
- `MARKET_COMPS_CARD_COOLDOWN_MINUTES` — BIN fetch cooldown
- `MARKET_COMPS_CARD_FETCH_WINDOW_MINUTES` — per-user card-fetch rate-limit window, default 10, clamp [1, 60] (remediation Phase 8)
- `MARKET_COMPS_CARD_FETCH_RATE_LIMIT` — per-user card-fetch calls allowed per window, default 30, clamp [1, 500] (remediation Phase 8)
- `EDGE_FUNCTIONS_MAINTENANCE` — set `true` to return 503 from all functions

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
| Budget exhausted | `UPDATE public.sold_fetch_budget SET daily_cap = <new_cap> WHERE day_utc = CURRENT_DATE;` — columns: `day_utc`, `calls_used`, `daily_cap`, `tokens_available`. |
| 504 / WORKER_LIMIT | Lower `MARKET_SOLD_COMPS_BATCH_SIZE`, raise `MARKET_SOLD_COMPS_SEARCH_DELAY_MS`. |
| Cron HTTP failures | `select * from public.cron_http_errors order by detected_at desc limit 20;` — now real HTTP-status-aware (migration `20260714000000`); a deployed-but-unreachable function shows up here within 5 minutes instead of never. Manual re-check: `select public.check_cron_http_responses();` |
| Digest warns `cron_http_failures` | A cron-invoked Edge Function returned non-2xx or never responded (timeouts are the separate `cron_http_timeouts` WARN since `20260718000000`) — check `metrics.cron_http_errors_sample` for `job_name`/`status_code`, then `supabase functions list` to confirm the function is actually deployed and `verify_jwt` is set correctly in `supabase/config.toml`. Both failure modes are real: on 2026-07-07 `alert-dispatcher` was merged but never deployed, so cron POSTed to a 404 for days, and it was *also* missing `verify_jwt = false`, which would have 401'd at the gateway (`cron_post()` sends only `x-cron-secret`, no JWT). Check deployment before debugging the function's code. |
| Digest warns `cron_http_timeouts` | A cron target took longer than `cron_post`'s 150s pg_net timeout to respond. The request was delivered, so the function is deployed and reachable and usually finished after pg_net stopped waiting — confirm via `ingest_run_log` (catalog/finalize) or the target's own write trail (e.g. `market_listing_qty_observations` for the qty poll). Recurring timeouts on the same job mean the job genuinely runs > 150s — investigate the function, don't raise the timeout blindly. |
| Data health at a glance | `select day_utc, healthy, issue_count, issues from data_health_digest order by day_utc desc limit 7;` — written daily 13:00 UTC; `select public.run_data_health_digest();` to run on demand (service role) |
| Digest warns `finish_drift` | Drifted comps outlived the pruner tolerance — check `sold-comps-prune-drifted` ran (cron.job_run_details) and inspect `metrics.finish_drift_sample`. Manual: `select public.market_sold_prune_drifted_comps(30);`. A new drift source means an enqueue path bypassed `market_sold_finish_servable()`. |
| Digest warns `snapshot_gap` | A finish's JSON `market_cents` mismatched its latest `tcgplayer_price_snapshots` row for > 2 days — check `ingest_run_log` for `insert_tcgplayer_snapshots_if_changed` errors (`error_summary like '%price_snapshots%'`). Since `20260930000000` the metric only counts finishes at or above `low_value_price_threshold_cents()`, so a nonzero value is now actionable — before that fix it sat at 14,226 with a perfectly healthy writer, because it counted the sub-99¢ cards the writer skips by design. If it jumps, also suspect the recovery clear-trigger that resumes snapshotting when a card climbs back over the threshold. |
| Digest warns `observed_calibration_ready` | **Gone — the WARN, both `observed_confidence_calibration` views and the whole disappearance detector were removed on 2026-07-29 (`20260928000000`).** It had been asking for the 0.5–0.9 confidence formula to be re-derived against qty_delta ground truth. A 150-listing eBay `getItem` sample answered a prior question instead: 149 were still live, and a survivor control group returned the identical 149/150, so the signal being calibrated carried no information. Nothing to retune. If you see this code in a stored digest row, it predates the removal. See `docs/decisions/DISAPPEARANCE_DETECTION_REMOVAL.md`. |
| Ingest run health | `select function_name, ran_at, ok, items_processed, items_failed, error_summary from ingest_run_log order by ran_at desc limit 20;` |
| Catalog cards silently failing | `SELECT function_name, ran_at, items_processed, items_failed, error_summary FROM ingest_run_log WHERE ok = true AND items_failed > 0 ORDER BY ran_at DESC LIMIT 20;` — or query `catalog_ingest_anomalies` view |
| TCGplayer group failures | Query `tcgcsv_ingest_failed_groups`; trigger `tcgcsv-catalog-retry-failed`. |
| Digest warns `catalog_failed_groups` | Groups failed closed — `last_error` says why: `shape_mismatch` = upstream schema drift (inspect the payload, extend `validateTcgcsvGroupPayload()` only after confirming the new shape is legit); `plausibility` = suspected upstream price bug (verify against tcgplayer.com before overriding); fetch errors retry automatically. Catalog keeps yesterday's prices meanwhile. **A row clears only on a successful ingest of that group — there is no acknowledge path** — so a group that fails for a standing reason parks the WARN forever and masks the next real failure; treat a long-lived entry as needing a fix, not a mute. Diagnose by diffing `tcgcsv.com/tcgplayer/3/<groupId>/prices` against `/products`: **a product missing from `/prices` has no active TCGplayer listings, which is normal** (4.3% of the catalog carries a null price) and reads as a "nulled" price to the gate. That is what stuck `Kids WB Promos` (group 2214) 07-26 → 07-30, fixed by the `minImplausible` floor rather than by anything upstream. |
| Disk IO budget exhausted | `SELECT public.prune_tcgplayer_price_snapshots(48); SELECT public.prune_market_rss_active_observations(30);` |
| Disk filling — one-time reclaim inventory | Sub-$0.99 bulk commons no longer get history snapshots (`20260913000000`); if `tcgplayer_price_snapshots` regrows, confirm the skip clause is live (`select pg_get_functiondef('public.insert_tcgplayer_snapshots_if_changed(jsonb)'::regprocedure) ilike '%>= 99%'`) and re-run its purge + `VACUUM (FULL, ANALYZE) public.tcgplayer_price_snapshots;`. Other safe one-time reclaims: `VACUUM FULL net._http_response;` (pg_net log bloats), `VACUUM (FULL, ANALYZE)` on `pokemon_card_images` / `market_rss_cards` when `pgstattuple().free_percent` is high. |
| Disk filling / DB size jumped without matching row growth | Almost always btree **index bloat** on the daily-churned tables, not data. Confirm: `select avg_leaf_density, leaf_fragmentation from pgstatindex('idx_tcgplayer_price_snapshots_card_ingested');` — healthy ~90% density / ~0% frag; bloated is ~58% / ~43%. Reclaim online with no data loss: `reindex table concurrently public.tcgplayer_price_snapshots;` (also `market_rss_active_observations`, `graded_card_sold_comps`). The `reindex-*-indexes` weekly Sunday crons do this automatically (`20260912000000`); if bloat recurs faster, tighten their schedule. **A rebuild needs free space roughly equal to the table's existing indexes plus a WAL burst** — the 2026-07-24 outage profile — so `guard-weekly-reindex` (`20260925000000`) parks them below 120 MB free and the digest then WARNs `reindex_disabled`. If you see that WARN, the fix is to recover disk, not to re-enable the jobs by hand; `select public.guard_weekly_reindex();` re-evaluates on demand. Unbounded *row* growth of `tcgplayer_price_snapshots` (one daily point/card, kept forever) is a separate, open retention question — see `docs/decisions/SNAPSHOT_RETENTION_DECISION.md`; the answer is disk headroom, not deleting price history. |
| Grid errors "canceling statement due to statement timeout" | Largely fixed 2026-07-19 (migrations `20260824000000`–`20260826000000`: estimated counts, trgm name/card# indexes, card-set summary RPCs, sort indexes; API-role timeouts now anon 8s / authenticated 15s). If it recurs, `EXPLAIN` the failing PostgREST query for a seq scan — a new filter/sort path probably lacks an index. Don't raise the role timeouts further; they're the connection-pool backstop. |
| A user's billing tier/status looks stale or wrong | Compare `select stripe_customer_id, tier, status, last_stripe_event_created, had_paid_subscription, updated_at from billing_subscriptions where user_id = '<id>';` against the Stripe Dashboard. `last_stripe_event_created` older than the Dashboard's latest event usually means a stale redelivery was correctly rejected as out-of-order — check the webhook delivery log. A processing failure returns 500 (after clearing the event's idempotency row), so Stripe retries with backoff up to 3 days and failed deliveries are visible in the Dashboard; the `stripe-webhook` logs carry the detail (`no_row` = no billing row carries that customer id). Only a failure that exhausted Stripe's retries needs a manual `apply_stripe_subscription_event(...)` or a Dashboard "resend webhook". |
| Whole API tier down — REST + Auth + direct Postgres all timing out, Cloudflare 522 | **Suspect free-tier disk exhaustion first.** Precedent 2026-07-24: PostgREST transactions began hanging (leaked idle-in-transaction sessions) at 21:29 UTC, first 522 at 21:33, ~20% success rate until an operator DB restart at 22:18 restored the API by 22:21. Ruled out along the way — Supabase platform incident (status page clean), project paused (`ACTIVE_HEALTHY`), the REINDEX cron (Sundays; it was Friday), lock contention (none), connection exhaustion (~18 of 60 per role). Root cause was disk. **A restart does not buy headroom:** it clears WAL via forced checkpoint (160 MB → 128 MB) and temp files, but `database_size` was 399 MB flat before and after. Reclaim with index drops (see the two rows above) — `DELETE` returns nothing without a `VACUUM FULL`, which itself needs free space equal to the result and so is unavailable precisely when you need it. |
| Schema-drift CI (`schema-drift.yml`) failing | Real drift: capture it as a migration and push (see `20260716000000` for the hand-written pattern; a raw `supabase db diff -f` capture is a starting point, not committable). The workflow diffs a migrations-built local DB against prod using **upstream migra**, NOT `supabase db diff` — the CLI differ re-emits byte-identical views forever ([supabase/cli#4027](https://github.com/supabase/cli/issues/4027)); don't switch back until fixed. History: `20260716000000` dropped the prod-resurrected `catalog_finalize_log` + re-asserted drifted function/view texts; `20260820000000` codified the ad-hoc `pgstattuple` extension and fixed the workflow's silent-failure mode (`bash -e` aborted on migra's exit 2 before the drift DDL printed); `20260717000000` codified the legacy API-role default grants so replayed databases match prod's grant posture (prod predates Supabase's restrictive-grant baseline; RLS remains the access gate). `startup_failure` (no job, no logs) is repo-level, not drift: the Actions policy must allow GitHub-owned actions + `supabase/setup-cli`, and the `SUPABASE_DB_PASSWORD` secret must exist (both fixed 2026-07-08). |

---

