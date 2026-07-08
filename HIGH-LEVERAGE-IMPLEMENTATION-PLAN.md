# High-Leverage Feature Implementation Plan

> **Purpose:** Sequencing and technical plan for the four backlog items with the best feature-richness-per-effort given what's already built. Cross-references the full specs in `post-mvp/`. Also captures a **net-new ideas backlog** (not yet scoped as formal user stories) for future reference.
>
> **Created:** 2026-07-06

---

## Why these four

All four reuse infrastructure that already exists and ships nothing net-new at the pipeline layer — they're UI + evaluation logic + small migrations on top of `card_price_history`, `market_sold_comps`, `user_collection_cards`/`_lots`, and the daily-digest pg_cron pattern. None require a new data source, a new Edge Function subsystem, or touching the sold-comps queue worker's single-writer invariant.

| Item | Stories | Combined estimate | Blocking dependency | Status |
|------|---------|--------------------|----------------------|--------|
| Price alerts | POST-04, POST-05 | M + S (~3–3.5w) | MVP-02 tier (done); MVP-03 tier gating recommended first | ✅ **Done** (2026-07-11) |
| Portfolio valuation + gain/loss | POST-08, POST-10 | S + M (~3–5w) | POST-07 (done — collections shipped) | ✅ **Done** (POST-08 2026-07-07; POST-10 2026-07-07) |
| Public SEO price pages | POST-03 | L (~3–4w) | MVP-06 trust signals, MVP-04 CTAs | Not started |
| CSV import/export | POST-12, POST-13 | M + M (~4w) | POST-07 (done) | Not started |

---

## Recommended sequencing

**Phase 0 (prerequisite, not in this plan's scope but blocking monetization):** MVP-03 tier feature gating. Alerts and CSV export are both meant to be tier-gated (Collector Pro / Shop); building them before gating exists means retrofitting access checks later. If tier gating isn't imminent, alerts/export can still be built with a stub `is_operator()`-style tier check that defaults everyone to allowed, swapped for the real gate when MVP-03 lands.

**Phase 1 — Price alerts (POST-04 → POST-05). ✅ Done (2026-07-11)**
1. ~~Migration: `alert_subscriptions` table (`user_id`, `pokemon_card_image_id`, `card_type`, `condition` [`sold_above`/`sold_below`/`tcgplayer_delta`/`hot_mover_enter`], `threshold_cents`, `last_fired_at`, `active`). RLS: owner-only CRUD.~~ Shipped as `20260710000000_alert_subscriptions.sql` (`sold_above`/`sold_below`) + `20260711000000_hot_mover_alerts.sql` (`hot_mover_enter`, nullable `threshold_cents`, partial unique index). `tcgplayer_delta` was not built — not needed once hot-mover-membership covered the "this card is moving" use case; revisit only if a user asks for a raw-delta-percentage alert distinct from Hot 24 membership.
2. ~~`alert-dispatcher` Edge Function...~~ Shipped, pg_cron every 10 min. Email delivery is **stubbed** (console-logged, no PII) pending a Resend/Postmark decision — this was a deliberate scope cut, not an oversight; see `supabase/functions/alert-dispatcher/index.ts` and the CLAUDE.md `alert_subscriptions` row. **Deployment gap found and fixed 2026-07-07:** the function's code was correct and merged, but it was never actually run through `supabase functions deploy` — `supabase functions list` showed it absent from the remote project entirely, so the pg_cron job had been POSTing to a 404 since the migration landed on 2026-07-11, and no alert has ever actually fired in production. Compounding this, `cron_http_errors` only logs missing-Vault-secret failures, never actual HTTP response status codes (`private.cron_post()` fires-and-forgets via `net.http_post`, nothing scans `net._http_response` for non-2xx), so the outage was silent — no digest WARN, no cron_http_errors row. Fixed by adding `[functions.alert-dispatcher]` / `[functions.portfolio-snapshot]` `verify_jwt = false` to `supabase/config.toml` (both were also missing this, causing 401s from the platform gateway since `cron_post()` only sends `x-cron-secret`, no JWT) and deploying both with `--no-verify-jwt`. Verified live via manual invoke matching the real cron call shape. **Follow-up shipped 2026-07-14** (migration `20260714000000_cron_http_response_monitor.sql`): `private.cron_post()` now logs every request it issues to a new `private.cron_http_requests` tracking table; a new `public.check_cron_http_responses()` function (pg_cron `cron-http-response-monitor`, every 5 min) joins pending requests against `net._http_response` and logs any non-2xx/timeout/no-response-within-15-min outcome to `cron_http_errors`; `run_data_health_digest()` gets a new `cron_http_failures` critical check (excludes the pre-existing Vault-missing rows, so it stays specific to real call failures). See CLAUDE.md's `cron_http_errors`/`cron_http_requests` rows and the pg_cron Schedules table for details.
3. ~~POST-05's hot-mover-membership condition reuses the same table/dispatcher...~~ Shipped as the `hot_mover_enter` alert kind, evaluated by `public.due_hot_mover_alerts()`. Rather than a "today vs. yesterday" diff computed at evaluation time, membership history is captured once at the source: `finalize_listing_catalog_generation_bump()` already computes a new-entrant diff (`v_prev_hot_ids`) for the sold-comp priority enqueue, so migration `20260711000000` piggybacks a `dashboard_hot_mover_entries` append-only log (pruned 90 days) onto that same loop. The alert evaluator just checks for an entry newer than the alert's last fire.
4. ~~Frontend: subscribe/unsubscribe control on `CardDetailPage.tsx` (threshold input) and Hot 24 tiles (toggle only, no threshold). Alerts list page under `/alerts`.~~ Shipped: sold-threshold form + list on `CardDetailPage.tsx`, bell toggle (no threshold) on each Hot 24 tile in `PokemonDashboard.tsx`, unified list at `/alerts` (`AlertsPage.tsx`) showing both kinds.

**Not done / explicitly deferred from this phase:**
- MVP-03 tier gating (Phase 0) still doesn't exist — the per-tier alert cap (`alert_subscription_cap_for_tier()`) remains the documented stub (every tier gets the Collector Pro cap of 25). Swap the `else` branch once MVP-03 ships.
- Email delivery — dispatcher logs only, no provider wired up.
- End-to-end manual/integration test pass — drafted but not yet executed; see `TEMP_POST05_TESTING.md` at repo root for the test plan and an agent-completable integration test skeleton.

**Phase 2 — Portfolio valuation + gain/loss (POST-08 → POST-10).**
1. ~~POST-08 first: per-collection-row `unit_value_cents` = `max(tcg_market_price_cents, sold_avg_cents)`...~~ ✅ **Done (2026-07-07).** Shipped as a client-side join (no migration/RPC, per the option noted here) — `listing-admin/src/usePortfolioValuation.ts` joins `useCollectionQuantities()` against `pokemon_card_images` (same-finish TCG price via `tcgFinishScope.ts`'s exported `primaryPriceCentsForFinish()`) and `market_sold_comps`, exposing the pure `combineUnitValueCents()` blend + a `market_sold_comps` Realtime subscription (800ms debounce, client-filtered to owned IDs). New `/collection` route (`CollectionPage.tsx`) lists every owned line with unit value, a "Sold N/A" badge when the sold comp is missing (TCG-only fallback, AC #4), and a header total split singles/sealed (AC #1). Cross-linked from the dashboard's existing top-N portfolio banner and the Alerts/Billing header nav. **Deferred:** the `profiles.valuation_mode` enum / user-configurable blend setting (spec Question 1) — shipped default-blend-only, matching the "S" sizing; revisit if a user asks for a TCG-only or sold-only mode toggle.
2. Portfolio header total = `sum(quantity × unit_value_cents)`, live via existing Realtime subscription pattern. ✅ Done as part of POST-08 above (`CollectionPage.tsx` header stats).
3. ~~POST-10 builds on POST-08's valuation function: daily `portfolio_value_snapshots` table...~~ ✅ **Done (2026-07-07).** Migration `20260713000000_portfolio_value_snapshots.sql` adds `portfolio_value_snapshots` (`user_id, snapshot_date, total/singles/sealed_value_cents`, PK `(user_id, snapshot_date)`, owner-SELECT RLS, pruned to 400 days). Sole writer is the new `portfolio-snapshot` Edge Function (pg_cron daily 21:05 UTC, `x-cron-secret` auth like `alert-dispatcher`) — recomputes every user's blend server-side (duplicates `combineUnitValueCents()` with an explicit sync comment, reuses the shared `primaryPriceCentsForFinish()` from `_shared/listing/tcg_finish_scope.ts`) and upserts one row/user/day. Frontend: `usePortfolioHistory.ts` (read-only, last 90 days) + `PortfolioHistoryChart.tsx` (Recharts single-line chart, pattern mirrors `PriceHistoryChart.tsx`). Per-item gain/loss: `usePortfolioValuation.ts` now also bulk-fetches the user's `user_collection_card_lots` and derives per-line P&L via the exported pure `averageCostBasisUnitCentsByKey()` (quantity-weighted average cost, Vitest-tested) — a card+finish with no logged lots gets `null` P&L (AC #1). **Tier gate implemented for real, not stubbed:** `CollectionPage.tsx` reads `billing_subscriptions.tier` (already populated by Stripe) and shows the chart + P&L column only when `tier !== 'free'`; Free users get an "Upgrade →" CTA in place of the chart and no P&L column (AC #3). Total unrealized P&L sums line P&L (AC #4). **Deferred:** the DB-integration test (matches the note already logged for POST-08/alerts-style coverage) — Vitest pure-function coverage exists but no integration test was added in this pass; add one following the `portfolioValuation.integration.test.ts` pattern if this becomes a source of regressions. Sealed products are included in snapshots (spec Question 1 resolved: yes, matching POST-08's existing sealed handling).

**Phase 3 — Public SEO price pages (POST-03).**
1. Extract a presentational `CardPricingPanel` from `CardDetailPage.tsx` (shared between authenticated and public views).
2. New public route (`/p/{slug}` or `/card/{id}/price`), SSR/ISR — this is the one item needing real infra decisions (framework can't stay pure client-SPA for crawlability); confirm Vite SSR vs. a thin Next.js/Astro satellite before starting, since it's the highest-risk unknown in this batch.
3. No BIN data or Hot 24 for anonymous users (matches Free-tier read rules); canonical URL + `sitemap.xml` generation prioritized by hot movers + high-traffic cards; Schema.org Product/Offer markup; CDN cache headers; anonymous rate limiting.
4. Do this after Phase 1–2 ship, since it benefits from MVP-04/06 CTA and trust-signal patterns being stable, and it's the largest single estimate (3–4w) — sequencing it last means a scope slip here doesn't block the higher-retention features.

**Phase 4 — CSV import/export (POST-12 → POST-13).**
1. POST-12 (import) first: upload UI, column-mapping, fuzzy match against `pokemon_card_images` (name/set/number/finish) with a manual-confirm picker for low-confidence matches, import report (matched/skipped/errors), dedupe-or-merge choice on re-import.
2. POST-13 (export) second, since Shop tier export can reuse POST-12's catalog-matching/column vocabulary in reverse: filtered or full-collection CSV export including TCGplayer, sold, BIN, and per-finish deltas — straightforward server-side query + CSV stream, no new tables.

---

## Cross-cutting notes

- All four phases are additive-only against `card_price_history` (frozen contract view) — no new pipeline writers, consistent with the invariant that `card_price_history` never gets new upstream sources without reopening DATA_STRUCTURE_PLAN.
- Alerts and portfolio valuation both want Realtime on `market_sold_comps`/snapshot changes — reuse the existing Realtime subscription pattern from `PokemonDashboard.tsx`/`CardDetailPage.tsx` rather than inventing a new one.
- Update `CLAUDE.md` in the same change as any new table, Edge Function, env var, or route per the existing maintenance rule — this applies to `alert_subscriptions`, `alert-dispatcher`, `portfolio_value_snapshots`, and the new public SEO routes.

---

## Net-new ideas backlog (not yet scoped — for future reference)

These aren't formal user stories yet. They surfaced from data already being collected but not yet exposed as a feature. Revisit and convert to `POST-XX` stories when picking up the next batch of work.

- **Deal finder / underpriced-listing radar.** You store active BIN listings (`market_rss_cards`) and sold medians and TCGplayer prices. Flag active listings priced meaningfully below the sold median or TCG market — "cards you can buy under comp right now." No competitor with free data can do this; it's arguably the most seller-valuable feature the schema permits, and it's a query + a page, not a pipeline.
- **Liquidity / velocity score per card.** `market_observed_sales` is the self-described moat, but users never see it as a signal. Sales-per-30-days plus the IQR spread already computed (`price_spread_cents`) gives a "how fast and how predictably does this card actually sell" badge — sellers care about this as much as price.
- **Watchlist.** Lighter than a collection: follow cards you don't own. It's essentially `user_collection_cards` semantics with quantity-free rows, and it becomes the natural target for alerts and a personal movers widget (feeding POST-09 and POST-11).
- **Set completion tracker.** The full catalog with series/set and owned quantities already exists — "you own 84/165 of Surging Sparks, cost to complete: $212 at market" is a collector favorite and is computable today with one grouped query.
- **Sealed ROI vs. MSRP.** `retail_price_cents` was just added. Surface "appreciation since retail" (% and $) on sealed tiles and a leaderboard tab — it makes the sealed dashboard tell a story instead of just listing prices.
- **Weekly email digest for users.** A daily operator digest already runs; a user-facing version ("your portfolio moved X, these 3 watched cards spiked") reuses the same pg_cron + evaluation pattern and drives re-engagement between sessions.
- **Grading ROI calculator (longer-term).** The graded pipeline is dormant for lack of a source, but if a source is ever wired up (PPT has some graded data, or a future eBay source), "raw price vs PSA 10 price minus grading fees" is a killer seller feature the harness was built for.

### Sequencing note (carried over)

If monetization matters near-term, MVP-03 tier gating is the prerequisite — none of the above becomes revenue until features can be gated to Seller Pro. A pragmatic order: tier gating → deal finder + alerts (gated, gives the paid tier teeth) → portfolio valuation + watchlist (free-tier hooks that create upgrade pressure) → SEO pages for top-of-funnel.
