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
│       ├── market-sold-comps-queue-worker/   ← SOLE writer to market_sold_comps (card select carries retail_price_cents since 20260923010000 — MSRP guard baseline for sealed)
│       ├── market-observed-qty-poll/         ← observed sales: getItem qty deltas (pg_cron 6x/day); targets reserve a 60% revisit budget (`20260916000000`) — a qty_delta needs a PRIOR reading of the same listing, so a first-look-only target list produces zero ground truth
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
│       ├── App.tsx                    ← public routing shell — browse routes render logged-out; `/auth` route (AuthRoute → AuthPage, Navigates to ?next= once a session lands); RequireSession redirect wrapper on /collection /alerts /billing (+ /admin); `/deals` is public like the catalog
│       ├── AuthPage.tsx               ← public sign-up/sign-in — magic link or email/password + ToS checkbox; mounted at `/auth`, honors `?next=` (threaded through emailRedirectTo for the email flows)
│       ├── authRedirect.ts            ← `sanitizeNextPath()` (open-redirect guard) + `signInPath()` + `useSignInRedirect()` — the /auth?next= helpers behind every sign-in CTA
│       ├── SignInPrompt.tsx           ← `useSignInPrompt(message)` — anchored "Sign in →" popover logged-out clicks open in place (steppers, Import CSV); link carries ?next=
│       ├── ResetPasswordPage.tsx      ← `/reset-password` — set a new password (via AuthPage "Forgot password?" email link)
│       ├── BillingPage.tsx            ← subscription tier display, Upgrade CTA, Manage Subscription link
│       ├── AlertsPage.tsx             ← `/alerts` route — lists the user's sold-threshold and hot-mover-entry alerts across all cards
│       ├── ThemeToggle.tsx            ← shared theme toggle button
│       ├── DealsPage.tsx              ← `/deals` route (public) — active BIN listings under the sold comp, via the `market_deal_finder` view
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
│       ├── pages/terms.astro + privacy.astro ← legal docs rendered at build time from `docs/legal/*.md` (single source of truth; audit #4, 2026-07-15) — linked from AuthPage's ToS checkbox
│       ├── lib/supabaseServer.ts      ← service-role server-only reads: card identity + TCG prices + sold comps ONLY
│       └── middleware.ts              ← best-effort per-IP rate limit on /card/
├── listing-pipeline/                  ← Node tsx CLI scripts
│   └── cli/                          ← operator scripts (ingest, enqueue, etc.)
├── __tests__/                         ← Jest tests for shared pipeline logic
│   └── integration/                  ← DB-backed Jest tests (opt-in via RUN_DB_INTEGRATION_TESTS=1, own jest.integration.config.js, never runs under plain `npm test`/CI)
├── docs/                              ← the reference docs this file links to
│   ├── DATA_FLOWS.md · DATABASE.md · BACKEND.md · FRONTEND.md · OPERATIONS.md · DEPLOYMENT.md
│   ├── DESIGN_HANDOFF.md             ← paste-into-a-fresh-chat context for Artifact design work (moved from repo root 2026-07-25)
│   ├── legal/                        ← ToS + Privacy Policy (**single source of truth** — `public-pages` imports these at build time) + PRE_LAUNCH_TODO.md; moved from repo root 2026-07-25. `listing-admin/public/legal/` is a separate dev-fallback copy, not the source.
│   └── decisions/                    ← shipped/settled plan records kept for the paper trail their migrations cite (moved from repo root 2026-07-25) — see its README.md for the convention and per-file status; **history, not work queues — CLAUDE.md wins on any disagreement**
├── market-research/                   ← Business plan, competitors, user stories
│   ├── PLATFORM_OVERVIEW.md          ← product strategy + roadmap summary
│   ├── BUSINESS_PLAN.md
│   ├── competitors/
│   └── user-stories/
└── .cursor/rules/                     ← agent behavior rules (Cursor + Claude)
    ├── platform-agent-onboarding.mdc  ← always-on: read order + invariants
    ├── ebay-sold-comps.mdc            ← sold comps subsystem deep reference
    ├── market-research-docs.mdc       ← doc conventions for market-research/
    └── claude-md-maintenance.mdc      ← rule: keep this file current
```

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Database + Auth | Supabase (Postgres 15, RLS, Realtime, pg_cron, pg_net) |
| Edge Functions | Deno (Supabase Edge Functions) — **third-party imports use pinned `npm:` specifiers only** (`npm:@supabase/supabase-js@2.49.1`, `npm:stripe@17.7.0`); never `https://esm.sh/...`, which 522'd mid-bundle and failed a whole deploy on 2026-07-24. Supabase's own runtime typings stay on `jsr:@supabase/functions-js/edge-runtime.d.ts`. |
| Frontend | React 19, Vite 6, React Router 7, TanStack Query 5 |
| Frontend persistence | IndexedDB via `idb-keyval` + TanStack persister |
| Language | TypeScript ~5.9 throughout |
| CLI runtime | Node + `tsx` (listing-pipeline) |
| Testing | Jest 29 + ts-jest (root, pure-function unit tests), Vitest 4 (listing-admin), Jest DB-integration project (`jest.integration.config.js`, `__tests__/integration/`, opt-in via `RUN_DB_INTEGRATION_TESTS=1` against local Supabase — not run by plain `npm test` or CI) |
| Scheduling | pg_cron only — no GitHub Actions cron |
| CI | GitHub Actions (`.github/workflows/`) — build/test + Edge Function deploy on main (`ci.yml` `deploy-functions` job, added 2026-07-15 after prod ran pre-remediation function code for four days; needs the `SUPABASE_ACCESS_TOKEN` repo secret; migrations stay a manual `supabase db push`; the deploy step retries 3× with backoff since bundling resolves every remote import over the network), not scheduling |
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

The Deno Edge shared-module reference (sold/BIN ingest, write/plausibility guards, low-value guard, PPT source + graded extract, tcgcsv contract validation, eBay/market helpers) lives in **[`docs/BACKEND.md`](docs/BACKEND.md)**. Read it before editing anything under `supabase/functions/_shared/listing/` or the queue worker's fetch logic.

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

5. **Hot 24 gate:** Only cards in `dashboard_hot_movers` (top-24) are auto-enqueued for sold refresh, plus (since 2026-07-17) every singles card in the 5 most-recently-released real-expansion `card_set`s (top-5 since `20260818000000`; code-prefix filter since `20260817000000`) via `market_sold_enqueue_newest_release_sets()` — see Data Flow §2. That enqueuer honours empty-dormancy (`20260909000000`): a sub-$50 card parked in the `dormant` tier after 3 straight verified-empty results (`next_sold_refresh_at` ~365 d out) is skipped instead of re-enqueued every 12/24 h — it was the bulk of the sold worker's ~74% empty-result churn. All other non-hot-mover backfill requires `market_sold_force_enqueue()` via psql (service_role only). **Sealed products ARE sold-queued as of 2026-07-25** (`20260923010000`, reversing `20260919000000`): Browse now serves sealed via `ebaySealedSearchQuery()` — the query the sealed BIN crawl always used; the old refusal cited match quality "vs the Finding sold query", and Finding is dead — and the observed leg always could (PPT stays singles-only). Coverage is **catalog-wide** via `market_sold_enqueue_sealed()` (pg_cron hourly, 500/tick, priority **40** — deliberately below the hot-mover 76–99 and newest-set 76 bands so a ~10–20k-product sweep fills idle capacity instead of starving demand-driven singles). Guard baseline is `sealedSoldBaselineCents()` (TCG price, else hand-entered `retail_price_cents` MSRP). **The bounding mechanism is dormancy, not enqueue selection**: sealed is excluded from the `>= $50` high-value dormancy exemption (most sealed is over $50, so exempting it would recreate `20260919000000`'s unbounded churn under a new name) — do not "fix" that by restoring the exemption. The `before insert` trigger from `20260919000000` **stays** and still enforces `market_sold_source_available()` by construction; only the predicate changed (now: has a searchable name). Per-enqueuer filters failed twice — do not add one, and do not assume an enqueuer's body is authoritative about what actually lands in the queue.

6. **Do not recreate deleted paths:** `market-sold-comps-ingest`, `market-sold-comps-card-fetch` (sold variant), `market-sold-comps-hot-refresh` are permanently deleted. The queue worker replaced them. The entire legacy listing-tool surface was also removed on 2026-07-03 (migration `20260703051553`): `lp_*` tables (zero lifetime rows), `listing-batch-bundles` / `ebay-oauth-start` / `ebay-oauth-callback` and the deployed-only orphans `listing-draft-create` / `listing-publish` / `listing-batch-pricing` / `listing-pipeline-job` / `rss-market-ingest`, the `listing-card-images` bucket, and the folder-ingest/bundling CLI. If listing features return (e.g. scanner → eBay export), design fresh — per-user eBay OAuth included.

7. **CLAUDE.md stays current:** Update this file in the same change as any feature addition or subsystem modification (see `.cursor/rules/claude-md-maintenance.mdc`).

8. **Operator-only ops surfaces:** any new admin view/table must be gated with `(select public.is_operator())` (view predicate or RLS policy), never a blanket `grant ... to authenticated`. `is_operator()` stays SECURITY INVOKER — the role fallback for pg_cron/service-role callers depends on it.

9. **Internal SECURITY DEFINER functions are not API endpoints:** the legacy grant posture + Postgres's implicit EXECUTE-to-PUBLIC made every `public` SECURITY DEFINER function callable via PostgREST `/rpc/` by anon+authenticated — migration `20260822000000_revoke_definer_function_execute.sql` revoked EXECUTE (from public/anon/authenticated; explicit service_role grant kept) on all 32 cron/worker-only definer functions (queue enqueue/dequeue, worker lock, ingest state, budget counters, pruners, trigger functions). Any NEW SECURITY DEFINER function must ship with the same `revoke execute ... from public, anon, authenticated;` in its migration unless it is deliberately a client surface with an internal auth check (current keeps: `market_sold_finish_servable` — evaluated as the querying role inside anon-readable `card_price_history`; `current_user_tier`; `review_sold_comp`). The Supabase security advisor's `anon/authenticated_security_definer_function_executable` WARNs flag regressions.

10. **No mechanical/condensed display face (retired 2026-07-25):** the app has exactly three font tokens — `--font-body` and `--font-display` (both Space Grotesk) and `--font-mono` (Space Mono). `--font-mechanical` (Big Shoulders Display) is **gone**: the token, its three usages (`.hot-mover-set`/`.hot-mover-meta`/`.cd-art-number` dark-mode rule, `.garage-certified-stamp`, `.cd-brand-subtitle` — all now `--font-display`), its four `@font-face` blocks in `fonts.css`, and the `public/fonts/big-shoulders-display-*.woff2` files were all removed by operator decision ("it's just hard to read"). Do not reintroduce a condensed display face; it read worse than its measured contrast ratio suggested at every size it shipped at. The related dark-mode fix stands: `--neutral-500`/`--neutral-600` alias `--cg-text-muted` (~4.9–6.2:1) rather than their old ~3.2:1 values — small muted copy must use the *lightest/most legible* text-muted token, never a dimmer one.

---

## pg_cron Schedules & Environment Variables

The full pg_cron job table (schedule · target · migration) and the environment-variable reference (Edge Functions, listing-admin, public-pages) live in **[`docs/OPERATIONS.md`](docs/OPERATIONS.md)**, alongside the Ops Runbook. Read it before scheduling work, wiring secrets/env vars, or debugging cron delivery. (Invariant #3: pg_cron only — never GitHub Actions cron.)

---

## Where to Start for Different Work

| Task | Start here |
|------|-----------|
| Auth / sign-up UI / public browsing | `listing-admin/src/App.tsx` (routing shell, RequireSession, AuthRoute), `AuthPage.tsx`, `authRedirect.ts` (`?next=` helpers), `SignInPrompt.tsx` (anchored sign-in popover), `ResetPasswordPage.tsx` (password reset, `/reset-password`), migration `20260810000000_public_anon_browse.sql` (anon RLS), migrations for new tables |
| Billing / subscription | `listing-admin/src/BillingPage.tsx`, `supabase/functions/stripe-webhook/`, `supabase/functions/stripe-create-checkout/`, `supabase/migrations/20260624120000_stripe_billing.sql` + `20260804000000_stripe_correctness.sql` (idempotency, out-of-order-event guard, price/URL allowlisting, trial-farming guard — remediation Phase 10) + `20260806000000_stripe_apply_result.sql` (applied/stale/no_row outcome contract + webhook retry-on-failure + checkout customer race — audit #5) |
| Tier gating (MVP-03, re-scoped 2026-07-17) | `listing-admin/src/tierConfig.ts` + `useSubscriptionTier.ts` (UI), migrations `20260807000000_tier_gating.sql` (`current_user_tier()`, alert cap) + `20260811000000_bin_free_graded_paid.sql` (BIN free / graded-price RLS swap; same commit removed the card-fetch free-caller 403), integration coverage in `__tests__/integration/gradedSoldIngest.integration.test.ts` (paid-vs-free RLS). **Alert-cap sync contract:** `ALERT_CAP_BY_TIER` in `tierConfig.ts` (free 0 / pro 25 / shop 100) is a UX-only mirror driving the "X of N used" meter + at-cap "+ Add" disable in `PriceAlertsPanel.tsx` — the authoritative gate is the SQL `alert_subscription_cap_for_tier()` trigger in `20260807000000`; keep the two numbers in sync. |
| Sold comps / queue / budget | `supabase/functions/market-sold-comps-queue-worker/`, `.cursor/rules/ebay-sold-comps.mdc`; Admin backlog tiles read `market_sold_queue_depth` (operator-gated view, `20260910000000` — ready/leased/oldest-ready/dead-lettered) alongside the throughput view `market_sold_fetch_health`; error attribution via `market_sold_error_reasons` (operator-gated 24 h reason histogram, `20260911000000`) fed by the worker's `classifySoldError()` → `market_sold_fetch_log.error_reasons` jsonb. **Freshness is measured off `coalesce(last_checked_at, updated_at)`, never `updated_at` alone** (`20260914000000`): a verified-empty recheck deliberately bumps only `last_checked_at`/`last_verified_empty_at` (see `market_sold_comps_ingest_card.ts`), so an `updated_at`-only window reports empty placeholders as stale forever — it read 6,605 stale on prod when the true figure was 68. `admin_sold_source_summary` now also splits `empty_placeholders` (sample_size 0, no price ever found) from `priced_stale_21d` (the actionable signal). `run_data_health_digest()` got the same treatment in `20260915000000` — `stale_ratio_pct` is now measured over priced rows only (48.3% → 1.2% on prod) and `hot_movers_stale_48h` is recheck-aware, with a new `empty_placeholder_count` metric. **Any new sold-comp freshness metric must use `coalesce(last_checked_at, updated_at)`.** The **21-day staleness threshold is settled — do not re-open it** (measured 2026-07-26): of 14,168 comps, 8,453 are empty placeholders (parked ~365 d out by dormancy, `20260909000000`) and only 5,715 are priced; of those just **99 (1.73%) are past 21 days and 3 past 30**. The old "a full table pass takes ~27 days so a tail is permanently stale by definition" worry counted the placeholders in the denominator — against the rows that actually carry a price the worker keeps up. Neither widening the enqueue gate (costs eBay/PPT budget for no gain) nor moving the threshold to 30 days (only 3 rows stale — the metric would be near-blind) is warranted. Retry-ladder policy lives in `_shared/listing/sold_queue_failure_policy.ts` (Jest-tested): priority `>= 76` items plateau on a 6 h lease instead of dead-lettering, but **only for 72 h after `enqueued_at`** — the unbounded version of that branch kept 53 sealed products cycling for a week (2026-07-17). Stall signals: `market_sold_queue_depth.stuck_at_attempt_cap` + the digest's `sold_queue_stuck` WARN (`20260919000001`). |
| Write-guard rejection analytics (Admin) | `20260921000000_admin_guard_rejection_stats.sql` — three operator-gated SECURITY INVOKER views over `sold_comp_guard_rejections`: `admin_sold_guard_rejection_summary` (single row: 24 h/7 d/30 d totals + prior-7 d for trend, band sides, distinct cards, sub-$1 share, ratio percentiles, and `rejection_rate_pct` = 24 h rejections ÷ 24 h `market_sold_fetch_log.processed`), `admin_sold_guard_rejection_breakdown` (long-format `dimension, label, count` covering source / finish / band side / baseline price / card set in ONE request), and `admin_sold_guard_rejection_daily` (14 d, gap-filled). Frontend: **the first section on `/admin`** (by operator request — it renders directly under the header, above Sold Comp Outliers) as the `.guard-widget` card + `listing-admin/src/guardRejectionNotes.ts` (pure, Vitest-tested). **`buildGuardVerdict()` is the lead** — a ranked one-line answer (guard drift > too-low share > card concentration > volume spike > benign) with a headline/detail/action, rendered above every chart so the reader is not re-deriving the conclusion each visit; it returns `subsumes` so the finding it covers is filtered out below it. Notes carry a `kind`: `finding` (data-dependent, inline, capped at 4 and asserted glanceable in the tests) vs `reference` (standing caveats, collapsed behind "How to read this"). `withOtherBucket()` folds long tails (the set dimension returns ~169 rows) into an explicit "Other (N more)" row — never silently slice a breakdown, the total must survive. **Data-viz conventions (validated, do not casually change):** two categorical hues + a neutral, bound to MEANING via `GUARD_BAND_COLORS` and never to rank; magnitude bars/columns use ONE sequential hue with the leader in `--gw-series-1` and the rest in the de-emphasis step `--gw-series-1-dim` (an ordinal pair: single hue, monotone lightness). Palettes were checked with the dataviz validator against this app's real surfaces (`#ffffff` / `--cg-surface #48484f`); light passes every gate, **dark passes separation/band but sits at 2.71–2.73 contrast — a WARN that obligates visible labels**, which is why every bar, segment and legend row prints its own value and a table view exists. Do not strip those labels. Keep copy terse; the panel is read at a glance. **Aggregate server-side, never in the client:** PostgREST caps a response at 1000 rows, so a client-side breakdown silently truncates — the original tile's badge rendered `rows.length` off a `.limit(20)` query and therefore displayed "20" against a real 30-day volume of 15,700. **Rejection counts scale with queue throughput, so compare `rejection_rate_pct`, not raw counts**, and treat volume as a cost signal (wasted eBay calls) rather than a correctness alarm — a refused value is discarded and the card falls through to the next source. The dominant benign pattern is sub-$1 cards with no sold history falling through to `browse_estimate`, which reads *asking* prices: 92.7% of prod's 30-day rejections were sub-$1 cards and 98.6% were too-HIGH (median 7.1× baseline). The 25%/400% band constants are **duplicated** between the Edge guard and the breakdown view's `band_side` bucket — a nonzero "inside band" row means they have drifted. Note the log is pruned to 30 days but prod was retaining only ~17, so "30 d" totals are a floor. |
| Low-value card exclusion (sub-$0.99) | `supabase/functions/_shared/listing/low_value_guard.ts` (shared threshold/helper), `market_comps_ingest_card.ts` + `market_sold_comps_ingest_card.ts` (fetch paths that set the flag), `market-comps-card-fetch/index.ts` (on-demand gate), migration `20260905000000_low_value_card_exclusion.sql` (`pokemon_card_market_refresh` columns, clear-trigger, enqueue/crawl-cursor/digest edits); catalog **history snapshots** also skip sub-$0.99 cards since `20260913000000_low_value_snapshot_exclusion.sql` (skip clause in `insert_tcgplayer_snapshots_if_changed` + one-time purge of never-≥99¢ history — was 52.8% of `tcgplayer_price_snapshots`; current-price update on `pokemon_card_images` still fires the recovery trigger) |
| BIN / active comps | `supabase/functions/market-comps-ingest/`, `market-comps-card-fetch/` |
| TCGplayer catalog sync | `supabase/functions/pokemon-card-images-ingest/` |
| Catalog grid / filters / Hot 24 widget | `listing-admin/src/PokemonDashboard.tsx`, `pokemonDashboardGridFetch.ts`, `msrpComparison.ts` (sealed MSRP + multiple on tiles, pure/Vitest-tested) |
| Card detail page | `listing-admin/src/CardDetailPage.tsx` (container) + its panel components (`MyCollectionPanel.tsx`, `PriceAlertsPanel.tsx`, `OwnerCountPanel.tsx`, `GradedPricesTable.tsx`, `ActiveListingsPanel.tsx`, `SetCompletionBox.tsx`, `SalesVelocityStats.tsx`) and shared leaves (`LotLineList.tsx`, `PaidFeatureLock.tsx`, `lotPriceInput.ts`, `binListing.ts`, `cardNumberFormat.ts`) |
| Database schema | `supabase/migrations/` (newest file first) |
| Disk / storage pressure (free tier) | **Never judge an index unused from `pg_stat_user_indexes` alone — a restart resets it** (2026-07-24: every index read as "0 scans" 15 min after a reboot, including `idx_tcgplayer_price_snapshots_product_ingested`, which `20260702200000` records at **745k lifetime scans**). Verify statically against migrations + Edge Functions + frontend before dropping. `drop index` reclaims space instantly with no rewrite; `delete` does NOT return space without `VACUUM FULL`, which needs free space equal to the result. Growth driver is the **weekly full-catalog BIN crawl** — one pass writes ~25% of `market_rss_active_observations` (~9 MB/day incl. indexes). Retention cuts below **14 days** break `market_observed_detect_disappearances()` (needs two observations ≤14 d apart; crawls are 7 d apart) — that's the source of 99.6% of observed sales; the window is **16 days** since `20260925020000` (the floor plus two days of cron-slip tolerance). **Never "dedupe" observations or write only on price change:** the detector infers a sale from a listing present in one pass and absent from the next, so a still-listed item that stops being re-recorded manufactures a false sale. Presence must keep costing a row — narrow the row instead (`20260925020000` dropped the unread `shipping`/`source`/`created_at`, ~36% of heap; `market_rss_card_id` **stays** — `CardDetailPage.tsx` embeds `market_rss_cards ( rss_title )` through that FK, which no grep for the column name reveals). Migrations: `20260917000000` (write-only index drop), `20260913000000` (snapshot purge + its manual `VACUUM FULL` post-deploy step), `20260925020000` (row narrowing + 16 d retention), `20260925000000` (`guard_weekly_reindex()` — parks the Sunday REINDEX crons below 120 MB free, since `reindex table concurrently` duplicates every index and WAL-logs the rebuild; digest WARNs `reindex_disabled` while parked). |
| Finish logic (Normal/Holo/RH) | `listing-admin/src/tcgFinishScope.ts` + `_shared/listing/tcg_finish_scope.ts` — update both |
| Collections (owned quantities) | `listing-admin/src/useCollection.ts` (raw) + `useGradedCollection.ts` (graded, Phase 4), `CollectionQuantityStepper.tsx`, migrations `20260611090000_user_collections.sql` + `20260726000000_graded_collection.sql` |
| Collection cost-basis lots (atomic writes) | `listing-admin/src/useCollectionLots.ts` (`addCollectionLot()`, `useAddCollectionLot`, `useDeleteCollectionLot`, `useQuickAdjustLot`, `hasUnpricedTodayEntry()`), migration `20260801000000_atomic_lot_writes.sql` (`collection_add_lot()` / `collection_delete_lot()` RPCs) + `20260829000000_quick_adjust_lot.sql` (`price_cents` made nullable, `collection_quick_adjust_lot()` RPC — backs CardDetailPage's plain stepper +/-) + `20260903000000_backfill_unlotted_lots.sql` (`collection_backfill_unlotted_lots()` RPC — CardDetailPage auto-materializes lot rows for un-lotted owned quantity) + `20260904000000_set_lot_date.sql` (`collection_set_lot_date()` RPC — `useSetLotDate`/`EditLotDateButton` click-to-edit acquired date) + `20260923000000_lot_market_value_at_add.sql` (**market value captured at add** — see the row below); integration test `__tests__/integration/atomicLotWrites.integration.test.ts` |
| Bulk CSV collection import | `listing-admin/src/CollectionCsvImportModal.tsx` + `listing-admin/src/csvImport/` (`parseCollectionCsv.ts`, `matchCsvRowToCard.ts`, `importCollectionRows.ts`); no migration — writes through the same `addCollectionLot()` as the manual UI. Since `20260923000000` **every** row goes through `collection_add_lot()`, priced or not (a price-less row used to take a bare `collection_adjust_quantity()` bump that created no lot at all — the same divergence `collection_backfill_unlotted_lots()` exists to repair). |
| Price alerts (POST-04/POST-05/graded) | `listing-admin/src/useAlerts.ts`, `AlertsPage.tsx`, alert panel in `CardDetailPage.tsx`, `supabase/functions/alert-dispatcher/`, migrations `20260710000000_alert_subscriptions.sql` + `20260711000000_hot_mover_alerts.sql` + `20260712000000_fix_alert_threshold_null_check.sql` + `20260725000000_graded_alerts.sql`; regression coverage in `__tests__/integration/alertSubscriptions.integration.test.ts` (run via `RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration` — see that file's header) |
| Bulk CSV collection **export** (POST-13) | `listing-admin/src/csvExport/collectionCsv.ts` (pure: row mapping, tier row cap, UTF-8 BOM, `#` attribution footer) + the Export CSV button on `CollectionPage.tsx`; gate `tierAllowsCollectionExport()` in `tierConfig.ts`, caps in `EXPORT_ROW_CAP_BY_TIER` (free 0 / Pro 500 / Shop unlimited). No migration and **no Edge Function** — rendered client-side from rows `usePortfolioValuation()` already fetched, all owner-scoped by RLS, so the cap is a plan limit and not a security boundary. Columns deliberately re-use POST-12's import headers so an export round-trips back through `CollectionCsvImportModal` (asserted in `collectionCsv.test.ts`). **Still open:** the story's catalog-wide filtered export (set/rarity/hot-only, BIN columns, async job → Storage signed URL) — build as `export-pricing-csv` if demand appears. |
| Deal finder (BIN under sold comp) | `listing-admin/src/DealsPage.tsx` + `useDealFinder.ts`, route `/deals` (public — see below), nav link in `PokemonDashboard.tsx`; migration `20260920000000_deal_finder.sql` (`market_deal_finder` security_invoker view + `deal_finder_max_bin_age()`). **All quality gating lives in the view, not the client:** BIN row newer than `deal_finder_max_bin_age()` (14 d), sold comp priced + `sample_size > 0` + `>= 99c` + passing `sold_comp_ratio_ok()`, and a BIN/sold ratio in **[0.25, 0.80]** — the 0.80 end is "at least 20% under comp", the 0.25 end is a bad-data floor (a listing under a quarter of comp is nearly always damaged, a proxy/lot, or a title mismatch, and surfacing those as deals is the fastest way to lose trust). **Anon+authenticated by design**, matching BIN's free posture (`20260811000000`): every row is an outbound eBay affiliate link, so gating it would gate the affiliate surface. No new index — join keys are covered and the BIN side is ~26k rows (free-tier disk pressure, 2026-07-24). |
| Grading ROI ("is it worth grading?") | `listing-admin/src/gradingRoi.ts` (pure, Vitest-tested) + `GradingRoiPanel.tsx`, rendered under `GradedPricesTable` on `CardDetailPage.tsx`. No migration, no new fetch — derived from the `graded_card_sold_summaries` rows and raw price the page already loads, so it inherits the paid-or-operator graded gate. Deliberately **conditional, not predictive**: it shows net profit per grade ("if it grades PSA 10…") and never estimates which grade a card will receive. Every cost (grading fee, both shipping legs, sale fee rate, raw cost) is an editable input with a default rather than a hardcoded fee schedule — baked-in grading/marketplace rates go stale silently and produce confidently wrong numbers. Raw cost defaults to the user's logged cost basis when they own a copy, else `rawValueCents()` (the same higher-of-sold-vs-TCG blend the portfolio uses). |
| Card Detail "Owned by Collectors" stat | `listing-admin/src/useCardOwnerCount.ts`, panel in `CardDetailPage.tsx` (beside Price Alerts in a `.cd-section-row`), migration `20260901000000_card_owner_count.sql` (`card_owner_count()` SECURITY DEFINER RPC, aggregates across `user_collection_cards` + `user_graded_cards`) |
| Portfolio valuation (POST-08) | `listing-admin/src/usePortfolioValuation.ts`, `CollectionPage.tsx` (`/collection` route); no migration — the valuation blend is a client-side join, not a view or RPC. Regression coverage: `usePortfolioValuation.test.ts` (Vitest, pure blend logic), `__tests__/integration/portfolioValuation.integration.test.ts` (Jest DB-integration, RLS + blend against real Postgres — same opt-in convention as the alerts integration test), `listing-pipeline/cli/verify-portfolio-valuation.ts` (`npm run verify-portfolio-valuation` — standalone seed/read/teardown smoke script, no test framework) |
| Market value captured at add (estimated cost basis) | `supabase/migrations/20260923000000_lot_market_value_at_add.sql` — when a copy is added with **no purchase price**, a `before insert` trigger on `user_collection_card_lots` stamps `market_value_at_add_cents` / `_source` (`blend` \| `graded` \| `raw_estimate`) / `_captured_at` from `card_market_value_cents()`, so an unpriced holding still yields a P&L number instead of "—". **`price_cents` keeps meaning "what the user actually paid" — never write a market price into it.** Capture lives in a TABLE TRIGGER, not in the four inserting RPCs (`collection_add_lot`, `collection_quick_adjust_lot`, `collection_backfill_unlotted_lots`, CSV import via the first): per-writer hooks already failed twice for the sold queue (invariant #5). `card_market_value_cents()` is **SECURITY INVOKER on purpose** — a free-tier caller can't read `graded_card_sold_summaries` (paid RLS, `20260811000000`) and falls through to `raw_estimate`, so the capture can't become a side channel for paid graded prices. It mirrors `combineUnitValueCents()`/`gradedUnitValueCents()` in `usePortfolioValuation.ts`, and its `tcgplayer_primary_price_cents()` helper mirrors `primaryPriceCentsForFinish()` — **a fourth place finish logic must stay in sync** (cf. invariant #4). Frontend: `averageCostBasisUnitCentsByKey()` now returns `{unitCents, estimated}` and prefers a logged price per lot, falling back to the captured value; `PortfolioLine.costBasisEstimated` / `totals.unrealizedPnlEstimated` drive the "est." tags on `CollectionPage.tsx` and `LotLineList.tsx`; pure helpers + copy in `lotValueAtAdd.ts` (Vitest-tested). **An estimated basis must never round-trip as a purchase price:** `collectionCsv.ts` writes it to a separate `estimated_cost_basis` column and leaves `price_paid` empty, because the importer reads `price_paid` back as a real price. The migration also backfills pre-existing unpriced lots with TODAY's value — those rows read as backfilled via `_captured_at > acquired_at` and are labelled differently. |
| Portfolio history / gain-loss (POST-10) | `listing-admin/src/usePortfolioHistory.ts`, `PortfolioHistoryChart.tsx`, P&L additions in `usePortfolioValuation.ts`/`CollectionPage.tsx`; `supabase/functions/portfolio-snapshot/` (pagination + skip-and-log error handling, remediation Phase 9, migration `20260803000000_portfolio_snapshot_stalled_sentinel.sql` for the digest sentinel, `20260809000000_fix_portfolio_snapshot_sentinel_timing.sql` for its yesterday-or-later timing fix); migration `20260713000000_portfolio_value_snapshots.sql`. Regression coverage: `averageCostBasisUnitCentsByKey` Vitest cases in `usePortfolioValuation.test.ts`. No integration test of the Edge Function's pagination yet — see Testing note below. |
| Public SEO price pages (POST-03) | `public-pages/` (Astro satellite — its README.md covers routes/env/deploy), shared `listing-admin/src/CardPricingPanel.tsx` (must stay free of Supabase/session/Realtime imports — the satellite's build depends on it) |
| Graded card prices | `_shared/listing/pokemon_price_tracker.ts` (`extractPptGradedSold`), `persistPptGradedData()` in `_shared/listing/market_sold_comps_ingest_card.ts`, `listing-admin/src/gradedSummaries.ts` + graded table in `CardDetailPage.tsx`, migrations `20260724000000_graded_ppt_ingest.sql` + `20260724010000_graded_digest_metrics.sql`; Jest `pokemonPriceTracker.test.ts`, Vitest `gradedSummaries.test.ts` + `PriceHistoryChart.test.tsx` + `usePortfolioValuation.test.ts` graded cases, integration `gradedSoldIngest` / `gradedAlerts` / `gradedCollection` `.integration.test.ts`. Alerts: migration `20260725000000`; collection: `20260726000000` (`user_graded_cards` + `useGradedCollection.ts` + graded valuation/snapshot parity) |
| Scanner | User stories in `market-research/user-stories/` first |
| Strategy / roadmap | `market-research/PLATFORM_OVERVIEW.md` |

---

## Ops Runbook (Quick Reference)

Production troubleshooting steps — stuck ingest locks, empty Hot 24, stale/dead-lettered sold comps, cron HTTP failures, digest warnings, grid statement-timeouts, budget exhaustion, billing drift — live in **[`docs/OPERATIONS.md`](docs/OPERATIONS.md)**. Reach for it when diagnosing a production issue.

---

## Subsystem Deep-Dives

For more detail on specific subsystems, read the relevant cursor rule after this file:

- **Sold comps (Finding API, queue, pg_cron, Realtime):** `.cursor/rules/ebay-sold-comps.mdc`
- **Market Research docs and user story conventions:** `.cursor/rules/market-research-docs.mdc`
- **Platform invariants and built vs roadmap:** `market-research/PLATFORM_OVERVIEW.md`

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
