# CLAUDE.md — tcgcard-research-price-app

**This is the primary entry point for all AI agents.** Read this file first. Do not index the entire repository. After reading this file, open only the files directly relevant to your assigned task.

---

## What This App Is

A **Pokémon TCG market-intelligence platform** for operators/sellers. It unifies three data sources on a single catalog of 250k+ cards:

- **TCGplayer prices** — nightly sync via [tcgcsv.com](https://tcgcsv.com) (free, no API key)
- **eBay sold comps** — per-finish (Normal / Holo / Reverse Holo) via observed-sales inference → PokemonPriceTracker → Browse estimate (the Finding API is dead — see Data Flow §2)
- **eBay active BIN comps** — Browse API, triggered on card detail page view (cooldown-gated)

The catalog grid shows sold + TCGplayer prices. BIN (active listings) data appears only on the card detail page. A **Hot 24** widget surfaces the top-24 cards by TCGplayer price movement, and those are the only cards that auto-refresh sold comps.

**Current status:** Public sign-up shipped (magic link + email/password, both email-confirmed; self-service password reset 2026-07-14). **Public logged-out browsing shipped 2026-07-16** (`20260810000000`): anon reads product data at the free tier's exact RLS posture (catalog, Hot 24, sealed dashboard, sold comps, BIN listings, card detail incl. sales velocity) — no whole-app login gate. Logged-out clicks on personalized controls (steppers, Import CSV) open an anchored "Sign in →" popover (`SignInPrompt.tsx`) linking to `/auth?next=<path>`; direct visits to `/collection` `/alerts` `/billing` redirect there — both return after sign-in. Same migration dropped the last two legacy `for all to authenticated` write policies (`pokemon_card_images`, `market_sold_comps`). Stripe billing shipped (Seller Pro $12/mo, 14-day trial). **MVP-03 tier gating shipped 2026-07-15** (`20260807000000`), **re-scoped 2026-07-17** (`20260811000000`): **graded price data, alert creation, and price-history charts are paid-only; BIN comps are FREE product data** (anon+authenticated reads — the card-detail "View on eBay →" links are the planned eBay Partner Network affiliate surface, so every visitor must see them; the live-refresh edge fetch stays signed-in-only + rate-limited, anon renders stored rows). Graded gating is server-enforced (paid-or-operator RLS on both graded tables) with matching UI locks/upgrade CTAs; alert cap + chart gate unchanged. By explicit operator decision there is NO free-tier daily card-detail view cap. Alert email delivery shipped 2026-07-15 (Resend, inert until secrets set). Roadmap includes a card scanner.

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
│       ├── market-observed-qty-poll/         ← observed sales: getItem qty deltas (pg_cron 6x/day)
│       ├── market-comps-ingest/              ← BIN comps batch (manual/operator)
│       ├── market-comps-card-fetch/          ← BIN comps on card detail view (any signed-in JWT caller since 20260811000000 — cooldown + per-user rate limit; anon 401s)
│       ├── market-comps-scheduled-ingest/    ← BIN comps orchestrator (pg_cron weekly)
│       ├── pokemon-card-images-ingest/       ← TCGplayer catalog via tcgcsv
│       ├── tcgcsv-catalog-scheduled-ingest/ ← catalog orchestrator (pg_cron nightly)
│       ├── tcgcsv-catalog-retry-failed/     ← retry failed catalog groups
│       ├── stripe-create-checkout/          ← create Stripe Checkout Session (user JWT auth); price_id/success_url/cancel_url allowlisted, trial withheld from repeat subscribers (remediation Phase 10c/10d)
│       ├── stripe-create-portal/            ← create Stripe Customer Portal session (user JWT auth); return_url origin-allowlisted against PUBLIC_APP_URL (2026-07-15 audit — same open-redirect fix as checkout's Phase 10c)
│       ├── stripe-webhook/                  ← sync Stripe subscription state → billing_subscriptions (Stripe sig auth); idempotency + out-of-order-event guard hardened (remediation Phase 10a/10b)
│       ├── alert-dispatcher/                ← POST-04 sold-threshold + POST-05 hot-mover-entry + graded alert evaluator (pg_cron every 10 min); **email delivery via Resend (2026-07-15, audit #3)** — one email per user per tick when RESEND_API_KEY + ALERT_EMAIL_FROM are set (composer: `_shared/listing/alert_email.ts`, Jest-tested); mark_alerts_triggered() fires PER USER only after that user's send returned 2xx (never bulk); falls back to the old stub-log-and-don't-mark mode when either env var is unset
│       └── portfolio-snapshot/               ← POST-10 daily portfolio value snapshot writer (pg_cron daily 21:05 UTC); sole writer of portfolio_value_snapshots (incl. graded_value_cents since Phase 4); every read paginated with .range() + per-batch skip-and-log error handling (remediation Phase 9, 2026-07-14 — see the `portfolio_value_snapshots` row below)
├── listing-admin/                     ← Vite + React operator UI
│   └── src/
│       ├── App.tsx                    ← public routing shell — browse routes render logged-out; `/auth` route (AuthRoute → AuthPage, Navigates to ?next= once a session lands); RequireSession redirect wrapper on /collection /alerts /billing (+ /admin)
│       ├── AuthPage.tsx               ← public sign-up/sign-in — magic link or email/password + ToS checkbox; mounted at `/auth`, honors `?next=` (threaded through emailRedirectTo for the email flows)
│       ├── authRedirect.ts            ← `sanitizeNextPath()` (open-redirect guard) + `signInPath()` + `useSignInRedirect()` — the /auth?next= helpers behind every sign-in CTA
│       ├── SignInPrompt.tsx           ← `useSignInPrompt(message)` — anchored "Sign in →" popover logged-out clicks open in place (steppers, Import CSV); link carries ?next=
│       ├── ResetPasswordPage.tsx      ← `/reset-password` — set a new password (via AuthPage "Forgot password?" email link)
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
├── public-pages/                      ← POST-03 public SEO price pages — thin Astro satellite (see its README.md); hosted on Vercel (`@astrojs/vercel` adapter) — deploys on push to main, see docs/DEPLOYMENT.md (2026-07-15)
│   └── src/
│       ├── pages/card/[id]/[slug].astro ← server-rendered card price page (canonical slug 301, JSON-LD, CDN cache headers)
│       ├── pages/sitemap.xml.ts       ← hot movers + top-5k priced cards
│       ├── pages/terms.astro + privacy.astro ← legal docs rendered at build time from repo-root legal/*.md (single source of truth; audit #4, 2026-07-15) — linked from AuthPage's ToS checkbox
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
| CI | GitHub Actions (`.github/workflows/`) — build/test + Edge Function deploy on main (`ci.yml` `deploy-functions` job, added 2026-07-15 after prod ran pre-remediation function code for four days; needs the `SUPABASE_ACCESS_TOKEN` repo secret; migrations stay a manual `supabase db push`), not scheduling |
| Hosting / deploys | Vercel GitHub integration, two projects off this monorepo: `listing-admin` (Vite SPA + `vercel.json` rewrite) and `public-pages` (Astro SSR, `@astrojs/vercel@^8`); deploys on push to main, PR previews automatic — full setup + env-var matrix in `docs/DEPLOYMENT.md` (2026-07-15) |

---

## Data Flows

The three core pipelines are documented in full in **[`docs/DATA_FLOWS.md`](docs/DATA_FLOWS.md)** — read it before touching ingest, the sold-comp queue worker, observed-sales inference, or BIN fetch paths:

1. **TCGplayer Catalog** (nightly) — tcgcsv → `pokemon-card-images-ingest` → snapshots + hot-mover/sealed dashboards + series/set summaries; finalize + safety nets.
2. **eBay Sold Comps** (queue-based, hot-movers + newest-release sets only) — `market_sold_finish_queue` → `market-sold-comps-queue-worker` → observed-sales inference → PokemonPriceTracker → Browse BIN estimate; write-guard/plausibility gates, dead-letter recovery, graded via PPT.
3. **eBay BIN / Active Comps** (demand-triggered) — card-detail view → `market-comps-card-fetch` (cooldown + per-user rate limit) → `market_rss_cards`; weekly full-catalog crawl.

---
## Key Database Tables

The full table-by-table reference — roles, RLS posture, single-writer invariants, and the retention policy — lives in **[`docs/DATABASE.md`](docs/DATABASE.md)**. Read it before schema work or any query against the market / catalog / billing / collection / alert tables.

---

## Key Shared Modules (`supabase/functions/_shared/listing/`)

| File | Purpose |
|------|---------|
| `tcg_finish_scope.ts` | `tcgplayerActiveFinishes()` — must stay in sync with SQL + frontend |
| `market_sold_comps_ingest_card.ts` | `processSoldFinish()`, `prepareCardSoldFinishes()`, `persistPptGradedData()` (graded summaries + high-water history writes inside the PPT leg — best-effort, never fails the queue item) |
| `market_comps_ingest_card.ts` | BIN comp ingest logic. Routes sealed products (`isSealedProduct()`) through the sealed-specific query/title builders — see "Sealed products" note under §3 |
| `market_comps.ts` | eBay search strings + canonical card titles. `ebayFindingSearchQuery()` (no graded exclusions — Finding API, filtered at parse time) and `ebayCompSearchQuery()` (appends `-PSA -CGC -BGS -SGC -BCCG -graded` — Browse/BIN — plus conditional variant exclusions `-promo -special -prerelease -stamped`, each dropped when the token appears in the card's own name/`card_set` so promo cards like "SVP: Special Promos" keep their legitimate listings — 2026-07-17, mixed promo-variant BIN comps skewing prices), plus sealed-product equivalents `isSealedProduct()`/`ebaySealedSearchQuery()`/`canonicalSealedRssTitle()` (name-only search, no card number). `ebaySealedSearchQuery()` strips TCGplayer's bracketed qualifiers via `stripBracketQualifiers()` ("Base Set Booster Box [Revised Unlimited Edition]" → "Base Set Booster Box") — sellers don't title listings with them, so the bracketed query returned zero results (2026-07-06); the stored `rss_title` keeps the full name. Mirrored by the sealed branch of `ebaySoldSearchQuery()` in `listing-admin/src/ebaySoldSearchUrl.ts`. Jest: `__tests__/listingPipeline/marketCompsSealed.test.ts` |
| `graded_detect.ts` | Pure utility: `detectGradedInfo(title)` — extracts grading company + grade from an eBay listing title. No Deno deps, Jest-testable |
| `alert_email.ts` | Pure composer for alert-dispatcher notification emails: `composeAlertEmail(bundle, appUrl)` (subject/text/html, HTML-escaped card names, card + `/alerts` links when `PUBLIC_APP_URL` is set), `groupAlertsByUser()`, `bundleAlertIds()`, plus the `Due*Alert` row types the dispatcher imports. Never includes recipient addresses. Jest: `__tests__/listingPipeline/alertEmail.test.ts` |
| `browse_estimate_guard.ts` | Pure plausibility gate for `browse_estimate` sold writes: `browseEstimateAcceptable(estimate, sample, tcgCents)` — sample ≥ 5 + 25%–400% ratio band — plus `browseAskingEstimateCents(prices)`, the P25 (lower-quartile, linear-interpolation) asking-price statistic the fallback stores instead of the median (2026-07-17). **Sync contract:** bounds mirror SQL `sold_comp_ratio_ok()` (migration `20260702130000`) and `soldCompFlagged()` in `listing-admin/src/soldCompSource.ts`. Jest: `__tests__/listingPipeline/browseEstimateGuard.test.ts` |
| `ppt_sold_guard.ts` | Pure plausibility gate for PPT sold writes AND observed sold medians (both 2026-07-08): `pptSoldAcceptable(avg, sample, baseline)` — 25%–400% band applied only when `tcgBaselineSelfConsistent()` (finish market inside its own low..high; a contradicted baseline means the sold source may be the correct number — accept, never silently discard). No min sample beyond ≥ 1 (real sold events, unlike browse asking medians). Rejection → the worker falls through to the next source in the chain (observed → PPT → Browse estimate; sealed products are exempt on the observed leg). Imports the ratio bounds from `browse_estimate_guard.ts` (same `sold_comp_ratio_ok` sync contract). Baseline comes from `tcgFinishBaselineForFinish()` in `tcg_finish_scope.ts`. Jest: `__tests__/listingPipeline/pptSoldGuard.test.ts` |
| `low_value_guard.ts` | Low-value card exclusion (`20260905000000`): `LOW_VALUE_PRICE_THRESHOLD_CENTS = 99`, `isLowValuePriceExcluded(cents)`, and `lowValueExclusionFields(cents)` (the `{ low_value_excluded_at, low_value_excluded_price_cents }` object to merge into a `pokemon_card_market_refresh` upsert, or `{}` when not excluded — never clobbers an existing exclusion). Shared by `market_comps_ingest_card.ts` (BIN) and `market_sold_comps_ingest_card.ts` (sold) so both fetch paths set the flag identically; SQL-side threshold must stay in sync (`>= 99` in the migration's enqueue functions and the AFTER UPDATE clear-trigger). Pure module, no Deno deps. Jest: `__tests__/listingPipeline/lowValueGuard.test.ts` |
| `rss_market.ts` | Price/shipping rings, averages |
| `ebay_market.ts` | Browse BIN listing search (`searchBrowseBinListings`), OAuth token helper, `BrowseBinListing` + `SoldCompsFetchResult` types. |
| `finding_sold_parse.ts` | Pure parser for findCompletedItems bodies (error vs clean-empty vs data) — Jest-tested, no Deno deps. Detects graded listings by title and returns them in `gradedItems` separately from the ungraded average. |
| `pokemon_price_tracker.ts` | PokemonPriceTracker sold-data source — joins on `tcgplayer_product_id`, strict ungraded-sold extractor (refuses unknown shapes), used as Finding-failure fallback for a card's primary finish only. **2026-07-09:** also extracts a daily `priceHistory` array (`daysFromPriceHistoryKey(ebay, "ungraded")`) consumed by the queue worker to backfill dated `market_sold_comp_snapshots` history at no extra credit cost. **Graded (2026-07-09, paid tier):** `parseGradeKey()` (`psa10`→PSA/10, `cgc8_5`→CGC/8.5) + `extractPptGradedSold()` (per-grade aggregates incl. smartMarketPrice + per-grade daily history; independent of the ungraded path; malformed blocks skipped individually, `[ppt_graded_unrecognized_shape]` logged). `fetchPptSoldByTcgplayerId()` returns `{ sold: PptSoldResult, graded: PptGradedResult \| null }`. Jest: `__tests__/listingPipeline/pokemonPriceTracker.test.ts` (probe-shape fixture) |
| `tcgcsv_product.ts` | tcgcsv → `pokemon_card_images` mapping + strict contract validation: `validateTcgcsvGroupPayload()` (field/type/range checks, refuses on `shape_mismatch`) and `tcgcsvGroupPricePlausibility()` (run-level gate: > 40% of existing non-null prices nulled or shifted > 50% → group fails closed). Pure, Jest-tested |
| `browse_item_qty.ts` | Pure parser for Browse getItem `estimatedSoldQuantity` — Jest-tested, feeds the qty-delta observed-sales method |
| `ebay_env.ts` | eBay credential helpers |
| `types.ts` | Shared TypeScript types |

---

## Frontend: `listing-admin/src/`

The full file-by-file reference (`App.tsx` routing shell, pages, panels, hooks, pure helpers) and the **TanStack cache-key list** live in **[`docs/FRONTEND.md`](docs/FRONTEND.md)**. Read it before frontend work — especially anything touching routing/auth gating, the dashboard grid, `CardDetailPage` and its panels, collection/lot mutations, or query-cache keys.

---

## Non-Negotiable Invariants

1. **Single writer:** `market-sold-comps-queue-worker` is the ONLY code that writes `market_sold_comps`, `market_sold_comp_snapshots`, and `pokemon_card_market_refresh` (sold path). Enforced by the `market_sold_worker_lock` claim table (`claim_sold_comps_worker_lock()` / `release_sold_comps_worker_lock()`, TTL 240 s).

2. **No user-triggered sold refresh:** The React app is read-only for sold comps. No buttons, no on-mount fetches, no refresh. Realtime only.

3. **pg_cron scheduling only:** Never add `.github/workflows/*.yml` cron files for ingest or scheduling. All recurring work runs in pg_cron via migrations. Secrets in Vault; `private.cron_post()` handles HTTP calls.

4. **Finish tri-sync:** `tcgplayerActiveFinishes()` logic exists in three places that must always agree:
   - SQL: `public.tcgplayer_active_finishes()` in migrations
   - Edge: `supabase/functions/_shared/listing/tcg_finish_scope.ts`
   - Frontend: `listing-admin/src/tcgFinishScope.ts`

5. **Hot 24 gate:** Only cards in `dashboard_hot_movers` (top-24) are auto-enqueued for sold refresh, plus (since 2026-07-17) every singles card in the 5 most-recently-released real-expansion `card_set`s (top-5 since `20260818000000`; code-prefix filter since `20260817000000`) via `market_sold_enqueue_newest_release_sets()` — see Data Flow §2. All other non-hot-mover backfill requires `market_sold_force_enqueue()` via psql (service_role only).

6. **Do not recreate deleted paths:** `market-sold-comps-ingest`, `market-sold-comps-card-fetch` (sold variant), `market-sold-comps-hot-refresh` are permanently deleted. The queue worker replaced them. The entire legacy listing-tool surface was also removed on 2026-07-03 (migration `20260703051553`): `lp_*` tables (zero lifetime rows), `listing-batch-bundles` / `ebay-oauth-start` / `ebay-oauth-callback` and the deployed-only orphans `listing-draft-create` / `listing-publish` / `listing-batch-pricing` / `listing-pipeline-job` / `rss-market-ingest`, the `listing-card-images` bucket, and the folder-ingest/bundling CLI. If listing features return (e.g. scanner → eBay export), design fresh — per-user eBay OAuth included.

7. **CLAUDE.md stays current:** Update this file in the same change as any feature addition or subsystem modification (see `.cursor/rules/claude-md-maintenance.mdc`).

8. **Operator-only ops surfaces:** any new admin view/table must be gated with `(select public.is_operator())` (view predicate or RLS policy), never a blanket `grant ... to authenticated`. `is_operator()` stays SECURITY INVOKER — the role fallback for pg_cron/service-role callers depends on it.

9. **Internal SECURITY DEFINER functions are not API endpoints:** the legacy grant posture + Postgres's implicit EXECUTE-to-PUBLIC made every `public` SECURITY DEFINER function callable via PostgREST `/rpc/` by anon+authenticated — migration `20260822000000_revoke_definer_function_execute.sql` revoked EXECUTE (from public/anon/authenticated; explicit service_role grant kept) on all 32 cron/worker-only definer functions (queue enqueue/dequeue, worker lock, ingest state, budget counters, pruners, trigger functions). Any NEW SECURITY DEFINER function must ship with the same `revoke execute ... from public, anon, authenticated;` in its migration unless it is deliberately a client surface with an internal auth check (current keeps: `market_sold_finish_servable` — evaluated as the querying role inside anon-readable `card_price_history`; `current_user_tier`; `review_sold_comp`). The Supabase security advisor's `anon/authenticated_security_definer_function_executable` WARNs flag regressions.

10. **Mechanical font contrast (2026-07-21):** never set `font-family: var(--font-mechanical)` (Big Shoulders Display — a condensed/bold display face) on small copy (roughly under ~0.8rem), and never pair it with the lightest muted-gray text color available (whatever token currently sits at the dim end — e.g. `--neutral-500`/`--neutral-600`/`--cg-text-muted`'s darker predecessors). That combo was shipped on the Hot 24 tile's set/rarity subtitle (`.hot-mover-set`/`.hot-mover-meta`, `font-mechanical` + `.text-muted` in dark mode) and was unreadable — root-caused 2026-07-21 to dark-mode `--neutral-500`/`--neutral-600` sitting at ~3.2:1 contrast, since fixed by aliasing both to `--cg-text-muted` (~4.9–6.2:1). Any new mechanical-font element must use a small enough dose (accent lines, catalog numbers, badges) and the app's *lightest/most legible* text-muted token, never a dimmer one, regardless of contrast math looking "close enough" — this font reads worse than its measured contrast ratio suggests at small sizes.

---

## pg_cron Schedules

| Job | Schedule | Target | Migration |
|-----|----------|--------|-----------|
| `sold-comps-queue-worker` | `*/10 * * * *` | `market-sold-comps-queue-worker` | `20260512020000_pg_cron_setup.sql` |
| `sold-comps-enqueue-due` | `*/30 * * * *` | `SELECT market_sold_enqueue_due()` | `20260512020000_pg_cron_setup.sql` |
| `sold-comps-enqueue-newest-sets` | `*/30 * * * *` | `SELECT market_sold_enqueue_newest_release_sets(5)` | `20260818000000_newest_sets_top5_tiered_dedupe.sql` (was 3, `20260812000000`) |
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
| `market-observed-qty-poll` | `15 3,7,11,15,19,23 * * *` (6x/day, every 4 h) | `market-observed-qty-poll` (Browse getItem; 240 calls/day worst case vs 400 cap) | `20260813000000_qty_poll_launch_cadence.sql` (was 2x/day, `20260610160000`) |
| `market-listing-qty-obs-prune` | `35 1 * * *` (daily) | prune qty observations to 90 days | `20260610160000_observed_sales.sql` |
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
- `MARKET_SOLD_COMPS_FINDING_LIMIT` — default 100
- `POKEMON_CARD_IMAGES_GROUPS_PER_RUN` — code default 500; **prod sets 40** (2026-07-06) so every ingest call finishes inside the edge kill window and writes its `ingest_run_log` row (see Data Flow §1)
- `MARKET_COMPS_CARD_COOLDOWN_MINUTES` — BIN fetch cooldown
- `MARKET_COMPS_CARD_FETCH_WINDOW_MINUTES` — per-user card-fetch rate-limit window, default 10, clamp [1, 60] (remediation Phase 8)
- `MARKET_COMPS_CARD_FETCH_RATE_LIMIT` — per-user card-fetch calls allowed per window, default 30, clamp [1, 500] (remediation Phase 8)
- `EDGE_FUNCTIONS_MAINTENANCE` — set `true` to return 503 from all functions

---

## Where to Start for Different Work

| Task | Start here |
|------|-----------|
| Auth / sign-up UI / public browsing | `listing-admin/src/App.tsx` (routing shell, RequireSession, AuthRoute), `AuthPage.tsx`, `authRedirect.ts` (`?next=` helpers), `SignInPrompt.tsx` (anchored sign-in popover), `ResetPasswordPage.tsx` (password reset, `/reset-password`), migration `20260810000000_public_anon_browse.sql` (anon RLS), migrations for new tables |
| Billing / subscription | `listing-admin/src/BillingPage.tsx`, `supabase/functions/stripe-webhook/`, `supabase/functions/stripe-create-checkout/`, `supabase/migrations/20260624120000_stripe_billing.sql` + `20260804000000_stripe_correctness.sql` (idempotency, out-of-order-event guard, price/URL allowlisting, trial-farming guard — remediation Phase 10) + `20260806000000_stripe_apply_result.sql` (applied/stale/no_row outcome contract + webhook retry-on-failure + checkout customer race — audit #5) |
| Tier gating (MVP-03, re-scoped 2026-07-17) | `listing-admin/src/tierConfig.ts` + `useSubscriptionTier.ts` (UI), migrations `20260807000000_tier_gating.sql` (`current_user_tier()`, alert cap) + `20260811000000_bin_free_graded_paid.sql` (BIN free / graded-price RLS swap; same commit removed the card-fetch free-caller 403), integration coverage in `__tests__/integration/gradedSoldIngest.integration.test.ts` (paid-vs-free RLS). **Alert-cap sync contract:** `ALERT_CAP_BY_TIER` in `tierConfig.ts` (free 0 / pro 25 / shop 100) is a UX-only mirror driving the "X of N used" meter + at-cap "+ Add" disable in `PriceAlertsPanel.tsx` — the authoritative gate is the SQL `alert_subscription_cap_for_tier()` trigger in `20260807000000`; keep the two numbers in sync. |
| Sold comps / queue / budget | `supabase/functions/market-sold-comps-queue-worker/`, `.cursor/rules/ebay-sold-comps.mdc` |
| Low-value card exclusion (sub-$0.99) | `supabase/functions/_shared/listing/low_value_guard.ts` (shared threshold/helper), `market_comps_ingest_card.ts` + `market_sold_comps_ingest_card.ts` (fetch paths that set the flag), `market-comps-card-fetch/index.ts` (on-demand gate), migration `20260905000000_low_value_card_exclusion.sql` (`pokemon_card_market_refresh` columns, clear-trigger, enqueue/crawl-cursor/digest edits) |
| BIN / active comps | `supabase/functions/market-comps-ingest/`, `market-comps-card-fetch/` |
| TCGplayer catalog sync | `supabase/functions/pokemon-card-images-ingest/` |
| Catalog grid / filters / Hot 24 widget | `listing-admin/src/PokemonDashboard.tsx`, `pokemonDashboardGridFetch.ts` |
| Card detail page | `listing-admin/src/CardDetailPage.tsx` (container) + its panel components (`MyCollectionPanel.tsx`, `PriceAlertsPanel.tsx`, `OwnerCountPanel.tsx`, `GradedPricesTable.tsx`, `ActiveListingsPanel.tsx`, `SetCompletionBox.tsx`, `SalesVelocityStats.tsx`) and shared leaves (`LotLineList.tsx`, `PaidFeatureLock.tsx`, `lotPriceInput.ts`, `binListing.ts`, `cardNumberFormat.ts`) |
| Database schema | `supabase/migrations/` (newest file first) |
| Finish logic (Normal/Holo/RH) | `listing-admin/src/tcgFinishScope.ts` + `_shared/listing/tcg_finish_scope.ts` — update both |
| Collections (owned quantities) | `listing-admin/src/useCollection.ts` (raw) + `useGradedCollection.ts` (graded, Phase 4), `CollectionQuantityStepper.tsx`, migrations `20260611090000_user_collections.sql` + `20260726000000_graded_collection.sql` |
| Collection cost-basis lots (atomic writes) | `listing-admin/src/useCollectionLots.ts` (`addCollectionLot()`, `useAddCollectionLot`, `useDeleteCollectionLot`, `useQuickAdjustLot`, `hasUnpricedTodayEntry()`), migration `20260801000000_atomic_lot_writes.sql` (`collection_add_lot()` / `collection_delete_lot()` RPCs) + `20260829000000_quick_adjust_lot.sql` (`price_cents` made nullable, `collection_quick_adjust_lot()` RPC — backs CardDetailPage's plain stepper +/-) + `20260903000000_backfill_unlotted_lots.sql` (`collection_backfill_unlotted_lots()` RPC — CardDetailPage auto-materializes lot rows for un-lotted owned quantity) + `20260904000000_set_lot_date.sql` (`collection_set_lot_date()` RPC — `useSetLotDate`/`EditLotDateButton` click-to-edit acquired date); integration test `__tests__/integration/atomicLotWrites.integration.test.ts` |
| Bulk CSV collection import | `listing-admin/src/CollectionCsvImportModal.tsx` + `listing-admin/src/csvImport/` (`parseCollectionCsv.ts`, `matchCsvRowToCard.ts`, `importCollectionRows.ts`); no migration — writes through the same `collection_adjust_quantity` RPC / `addCollectionLot()` as the manual UI |
| Price alerts (POST-04/POST-05/graded) | `listing-admin/src/useAlerts.ts`, `AlertsPage.tsx`, alert panel in `CardDetailPage.tsx`, Hot 24 bell toggle in `PokemonDashboard.tsx`, `supabase/functions/alert-dispatcher/`, migrations `20260710000000_alert_subscriptions.sql` + `20260711000000_hot_mover_alerts.sql` + `20260712000000_fix_alert_threshold_null_check.sql` + `20260725000000_graded_alerts.sql`; regression coverage in `__tests__/integration/alertSubscriptions.integration.test.ts` (run via `RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration` — see that file's header) |
| Card Detail "Owned by Collectors" stat | `listing-admin/src/useCardOwnerCount.ts`, panel in `CardDetailPage.tsx` (beside Price Alerts in a `.cd-section-row`), migration `20260901000000_card_owner_count.sql` (`card_owner_count()` SECURITY DEFINER RPC, aggregates across `user_collection_cards` + `user_graded_cards`) |
| Portfolio valuation (POST-08) | `listing-admin/src/usePortfolioValuation.ts`, `CollectionPage.tsx` (`/collection` route); no migration — see `HIGH-LEVERAGE-IMPLEMENTATION-PLAN.md` Phase 2. Regression coverage: `usePortfolioValuation.test.ts` (Vitest, pure blend logic), `__tests__/integration/portfolioValuation.integration.test.ts` (Jest DB-integration, RLS + blend against real Postgres — same opt-in convention as the alerts integration test), `listing-pipeline/cli/verify-portfolio-valuation.ts` (`npm run verify-portfolio-valuation` — standalone seed/read/teardown smoke script, no test framework) |
| Portfolio history / gain-loss (POST-10) | `listing-admin/src/usePortfolioHistory.ts`, `PortfolioHistoryChart.tsx`, P&L additions in `usePortfolioValuation.ts`/`CollectionPage.tsx`; `supabase/functions/portfolio-snapshot/` (pagination + skip-and-log error handling, remediation Phase 9, migration `20260803000000_portfolio_snapshot_stalled_sentinel.sql` for the digest sentinel, `20260809000000_fix_portfolio_snapshot_sentinel_timing.sql` for its yesterday-or-later timing fix); migration `20260713000000_portfolio_value_snapshots.sql`. Regression coverage: `averageCostBasisUnitCentsByKey` Vitest cases in `usePortfolioValuation.test.ts`. No integration test of the Edge Function's pagination yet — see Testing note below. |
| Public SEO price pages (POST-03) | `public-pages/` (Astro satellite — its README.md covers routes/env/deploy), shared `listing-admin/src/CardPricingPanel.tsx` (must stay free of Supabase/session/Realtime imports — the satellite's build depends on it) |
| Graded card prices | `_shared/listing/pokemon_price_tracker.ts` (`extractPptGradedSold`), `persistPptGradedData()` in `_shared/listing/market_sold_comps_ingest_card.ts`, `listing-admin/src/gradedSummaries.ts` + graded table in `CardDetailPage.tsx`, migrations `20260724000000_graded_ppt_ingest.sql` + `20260724010000_graded_digest_metrics.sql`; Jest `pokemonPriceTracker.test.ts`, Vitest `gradedSummaries.test.ts` + `PriceHistoryChart.test.tsx` + `usePortfolioValuation.test.ts` graded cases, integration `gradedSoldIngest` / `gradedAlerts` / `gradedCollection` `.integration.test.ts`. Alerts: migration `20260725000000`; collection: `20260726000000` (`user_graded_cards` + `useGradedCollection.ts` + graded valuation/snapshot parity) |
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
| Digest warns `cron_http_failures` | A cron-invoked Edge Function returned non-2xx or never responded (timeouts are the separate `cron_http_timeouts` WARN since `20260718000000`) — check `metrics.cron_http_errors_sample` for `job_name`/`status_code`, then `supabase functions list` to confirm the function is actually deployed and `verify_jwt` is set correctly in `supabase/config.toml` (see the `alert-dispatcher` 2026-07-07 incident in `HIGH-LEVERAGE-IMPLEMENTATION-PLAN.md`). |
| Digest warns `cron_http_timeouts` | A cron target took longer than `cron_post`'s 150s pg_net timeout to respond. The request was delivered, so the function is deployed and reachable and usually finished after pg_net stopped waiting — confirm via `ingest_run_log` (catalog/finalize) or the target's own write trail (e.g. `market_listing_qty_observations` for the qty poll). Recurring timeouts on the same job mean the job genuinely runs > 150s — investigate the function, don't raise the timeout blindly. |
| Data health at a glance | `select day_utc, healthy, issue_count, issues from data_health_digest order by day_utc desc limit 7;` — written daily 13:00 UTC; `select public.run_data_health_digest();` to run on demand (service role) |
| Digest warns `finish_drift` | Drifted comps outlived the pruner tolerance — check `sold-comps-prune-drifted` ran (cron.job_run_details) and inspect `metrics.finish_drift_sample`. Manual: `select public.market_sold_prune_drifted_comps(30);`. A new drift source means an enqueue path bypassed `market_sold_finish_servable()`. |
| Digest warns `snapshot_gap` | A finish's JSON `market_cents` mismatched its latest `tcgplayer_price_snapshots` row for > 2 days — check `ingest_run_log` for `insert_tcgplayer_snapshots_if_changed` errors (`error_summary like '%price_snapshots%'`). |
| Ingest run health | `select function_name, ran_at, ok, items_processed, items_failed, error_summary from ingest_run_log order by ran_at desc limit 20;` |
| Catalog cards silently failing | `SELECT function_name, ran_at, items_processed, items_failed, error_summary FROM ingest_run_log WHERE ok = true AND items_failed > 0 ORDER BY ran_at DESC LIMIT 20;` — or query `catalog_ingest_anomalies` view |
| TCGplayer group failures | Query `tcgcsv_ingest_failed_groups`; trigger `tcgcsv-catalog-retry-failed`. |
| Digest warns `catalog_failed_groups` | Groups failed closed — `last_error` says why: `shape_mismatch` = upstream schema drift (inspect the payload, extend `validateTcgcsvGroupPayload()` only after confirming the new shape is legit); `plausibility` = suspected upstream price bug (verify against tcgplayer.com before overriding); fetch errors retry automatically. Catalog keeps yesterday's prices meanwhile. |
| Disk IO budget exhausted | `SELECT public.prune_tcgplayer_price_snapshots(48); SELECT public.prune_market_rss_active_observations(30);` |
| Grid errors "canceling statement due to statement timeout" | Largely fixed 2026-07-19 (migrations `20260824000000`–`20260826000000`: estimated counts, trgm name/card# indexes, card-set summary RPCs, sort indexes; API-role timeouts now anon 8s / authenticated 15s). If it recurs, `EXPLAIN` the failing PostgREST query for a seq scan — a new filter/sort path probably lacks an index. Don't raise the role timeouts further; they're the connection-pool backstop. |
| A user's billing tier/status looks stale or wrong | Compare `select stripe_customer_id, tier, status, last_stripe_event_created, had_paid_subscription, updated_at from billing_subscriptions where user_id = '<id>';` against the Stripe Dashboard. `last_stripe_event_created` older than the Dashboard's latest event usually means a stale redelivery was correctly rejected as out-of-order — check the webhook delivery log. A processing failure returns 500 (after clearing the event's idempotency row), so Stripe retries with backoff up to 3 days and failed deliveries are visible in the Dashboard; the `stripe-webhook` logs carry the detail (`no_row` = no billing row carries that customer id). Only a failure that exhausted Stripe's retries needs a manual `apply_stripe_subscription_event(...)` or a Dashboard "resend webhook". |
| Schema-drift CI (`schema-drift.yml`) failing | Real drift: capture it as a migration and push (see `20260716000000` for the hand-written pattern; a raw `supabase db diff -f` capture is a starting point, not committable). The workflow diffs a migrations-built local DB against prod using **upstream migra**, NOT `supabase db diff` — the CLI differ re-emits byte-identical views forever ([supabase/cli#4027](https://github.com/supabase/cli/issues/4027)); don't switch back until fixed. History: `20260716000000` dropped the prod-resurrected `catalog_finalize_log` + re-asserted drifted function/view texts; `20260820000000` codified the ad-hoc `pgstattuple` extension and fixed the workflow's silent-failure mode (`bash -e` aborted on migra's exit 2 before the drift DDL printed); `20260717000000` codified the legacy API-role default grants so replayed databases match prod's grant posture (prod predates Supabase's restrictive-grant baseline; RLS remains the access gate). `startup_failure` (no job, no logs) is repo-level, not drift: the Actions policy must allow GitHub-owned actions + `supabase/setup-cli`, and the `SUPABASE_DB_PASSWORD` secret must exist (both fixed 2026-07-08). |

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
