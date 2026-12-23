# CLAUDE.md — tcgcard-research-price-app

**This is the primary entry point for all AI agents.** Read this file first. Do not index the entire repository. After reading this file, open only the files directly relevant to your assigned task.

---

## Working mode — ask before making changes

**Before making any non-trivial change** (a bug fix, a new feature, a refactor, or a multi-file edit), first **ASK the operator** which way to run it, and wait for the answer before editing code:

- **(a) Agent-Teams workflow** — operate as a *lead*: open (or update) a workstream block in `AGENT_STATUS.md` at the repo root, delegate the actual work to a specialized IC agent (via the Agent tool, or a separate session), verify the result yourself, and pause for landing decisions. Never push to `main` or run `supabase db push` without explicit approval.
- **(b) Handle it normally** — do the work directly in this session.

Do **not** ask for read-only work — questions, investigations, code reading — or for trivial one-line edits; just handle those directly. (Agent-Teams is the operator's optional multi-agent operating model; `AGENT_STATUS.md` tracks live workstreams. A contributor who doesn't use it can simply pick (b).)

---

## What This App Is

A **Pokémon TCG market-intelligence platform** for operators/sellers. It unifies three data sources on a single catalog of 32k+ cards (32,548 `pokemon_card_images` rows, singles + sealed, measured 2026-08-10 — the old "250k+" figure was never accurate; ~32.5k is a roughly-complete English Pokémon universe):

- **TCGplayer prices** — nightly sync via [tcgcsv.com](https://tcgcsv.com) (free, no API key)
- **eBay sold comps** — per-finish (Normal / Holo / Reverse Holo) via observed qty-delta sales → PriceCharting → Browse estimate; PokemonPriceTracker is graded-only (the Finding API is dead — see Data Flow §2)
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
│       ├── market-observed-qty-poll/         ← observed sales: getItem qty deltas (pg_cron 12x/day, 800/day getItem cap); **the ONLY writer of `market_observed_sales` since `20260928000000`** — targets reserve a 60% revisit budget (`20260916000000`; biased to ≥$20/vintage cards since `20261090000000`), and a qty_delta needs a PRIOR reading of the same listing, so a first-look-only target list produces zero ground truth
│       ├── market-comps-ingest/              ← BIN comps batch (manual/operator)
│       ├── market-comps-card-fetch/          ← BIN comps on card detail view (any signed-in JWT caller since 20260811000000 — cooldown + per-user rate limit; anon 401s)
│       ├── market-listing-mark-sold/         ← "Mark sold" on a deal card (2026-08-04): signed-in JWT only (anon 401), per-user rate-limited via the shared `consume_card_fetch_call`; getItem-corroborates (404/410/qty-0) then records `market_listing_qty_ended` + a `user_confirmed` `market_observed_sales` row + `market_sold_force_enqueue` — NEVER writes market_sold_comps itself (invariant #1/#2)
│       ├── market-comps-scheduled-ingest/    ← BIN comps orchestrator (pg_cron weekly)
│       ├── pokemon-card-images-ingest/       ← TCGplayer catalog via tcgcsv
│       ├── tcgcsv-catalog-scheduled-ingest/ ← catalog orchestrator (pg_cron nightly)
│       ├── tcgcsv-catalog-retry-failed/     ← retry failed catalog groups
│       ├── stripe-create-checkout/          ← create Stripe Checkout Session (user JWT auth); price_id/success_url/cancel_url allowlisted, trial withheld from repeat subscribers (remediation Phase 10c/10d)
│       ├── stripe-create-portal/            ← create Stripe Customer Portal session (user JWT auth); return_url origin-allowlisted against the resolved app URL (DEV_APP_URL/LIVE_APP_URL by environment, `_shared/app_url.ts`) (2026-07-15 audit — same open-redirect fix as checkout's Phase 10c)
│       ├── stripe-webhook/                  ← sync Stripe subscription state → billing_subscriptions (Stripe sig auth); idempotency + out-of-order-event guard hardened (remediation Phase 10a/10b). **Runs collaborative-binder downgrade enforcement (§7, 2026-09-05):** after an applied-or-stale `customer.subscription.updated` / `.deleted`, `enforceDowngrade()` resolves the uid from `stripe_customer_id` and calls `enforce_downgrade_for_user` (`20261043000000`). Called unconditionally rather than on a "was this a downgrade" heuristic — that RPC is TIER-DRIVEN and idempotent, and the two cases a heuristic would key on (unrecognized price, `past_due`) both leave the stored tier PAID (`apply_stripe_subscription_event` coalesces a null tier), so a heuristic would either miss a real paid→cheaper-paid drop or archive a paying customer's binders on a transient card failure. `'stale'` enforces too — that delivery may be the RETRY of one that applied the tier change and then failed on enforcement
│       ├── alert-dispatcher/                ← POST-04 sold-threshold + POST-05 hot-mover-entry + graded alert evaluator (pg_cron every 10 min); **email delivery via Resend (2026-07-15, audit #3)** — one email per user per tick when RESEND_API_KEY + ALERT_EMAIL_FROM are set (composer: `_shared/listing/alert_email.ts`, Jest-tested); mark_alerts_triggered() fires PER USER only after that user's send returned 2xx (never bulk); falls back to the old stub-log-and-don't-mark mode when either env var is unset. **Honors the /settings notification opt-out (2026-08-08):** a user with `profiles.notif_price_alerts=false` is skipped for delivery (their thresholds still evaluate; the alert stays unmarked so re-enabling resumes) — `skipped_opted_out` in the response. **Transient-blip retry (2026-08-29):** the three `due_*_alerts()` selectors are wrapped in `rpcWithRetry()` (one retry after 750 ms) to absorb intermittent Supabase-gateway failures — a `JWT issued at future` clock-skew rejection or a 502/503 edge blip — that were tripping the digest's `cron_http_failures` CRITICAL (this fn runs every 10 min, so it samples the gateway most and caught ~5/wk); safe because the selectors are idempotent reads, and the later writes are deliberately NOT retried
│       ├── delete-account/                  ← /settings danger-zone account deletion (2026-08-08); JWT-gated (uid from the verified token, never the body); cancels any live Stripe subscription, best-effort clears the user's avatars/ folder, **hands off any shared binders (§9, 2026-09-05)**, then admin.deleteUser() — every user-owned table is ON DELETE CASCADE off auth.users, so the one delete removes collections/lots/alerts/watchlist/snapshots/billing/profiles. That cascade is exactly why the handoff exists: `user_collections.user_id` is the OWNER pointer, so without `transfer_binders_on_owner_delete` (`20261071000000`) one member's deletion would take every collaborator's cards in their shared binders with it. The RPC call is **best-effort** — a failure is logged and the deletion proceeds anyway (a botched handover must not strand a live account the user asked to be rid of, and Stripe is already canceled by that point)
│       ├── portfolio-snapshot/               ← POST-10 daily portfolio value snapshot writer (pg_cron daily 21:05 UTC); sole writer of portfolio_value_snapshots (incl. graded_value_cents since Phase 4); every read paginated with .range() + per-batch skip-and-log error handling (remediation Phase 9, 2026-07-14 — see the `portfolio_value_snapshots` row below)
│       └── report-issue/                     ← in-app "Send feedback" → GitHub issue (2026-09-01, `verify_jwt=false`, anon+signed-in). Derives the opaque reporter uid from the JWT (never the body), rate-limited via `consume_feedback_submission()` (per-user, or salted `sha256(ip+salt)` for anon — no raw IP stored), maps type→ONE label (bug/feature→feature/improvement→enhancement/other→question) + a constant `user-feedback`, and files the issue via the GitHub REST API. **Labels are a frozen server allowlist — the client never supplies one and `agent-ready` can NEVER be applied** (see invariant #6-adjacent note in the Where-to-Start row). **Fail-soft:** returns 200 `{mode:"stub"}` (logs, no issue) until `GITHUB_ISSUE_TOKEN` + `GITHUB_ISSUE_REPO` are set — mirrors alert-dispatcher
├── listing-admin/                     ← Vite + React operator UI
│   └── src/
│       ├── App.tsx                    ← public routing shell — browse routes render logged-out; mounts the global `SiteHeader` via `HeaderGate`; `/auth` route (AuthRoute → AuthPage, Navigates to ?next= once a session lands); RequireSession redirect wrapper on /collection /alerts /settings (+ /admin); legacy `/billing` 301s to `/settings#set-sec-plan` (BillingPage removed 2026-08-08); `/deals` and `/search` (the header-search results page) are public like the catalog. **UI OVERHAUL (branch `09-14-ui-overhaul`, 2026-09-14 — NOT yet landed to main, no browser pass): `/` now renders `HomePage` (domain-aware landing: latest-release feature + binder-scoped `CollectionQuickViewWidget` snapshot + `Top24Carousel` 4×6 + discovery links + `market_deal_finder` partner offers), NOT the catalog grid; `/sets` = `SetsDirectoryPage` (Latest/Upcoming/Past set tiles → drill-in reuses `PokemonDashboard` via additive `showHot24`/`showCollectionQuickView`/`showIntro`/`initialCardSet` props); catch-all `*` → `<Navigate to="/">`. New: semantic-token system **locked to the Ink+lilac palette** (`--cg-*` unconditionally in `:root`/`html[data-theme="dark"]`; the candidate-palette machinery — `data-palette`, `palette.ts`, dev `DesignControls`, citron/cherry — was removed 2026-09-14), `domainScope.ts` Cards/Sealed switch (read only by Home+Sets), `ResearchTabs` on card detail. Full spec: `docs/decisions/UI_OVERHAUL_PLAN.md`.**
│       ├── AuthPage.tsx               ← public sign-up/sign-in — magic link or email/password + ToS checkbox; mounted at `/auth`, honors `?next=` (threaded through emailRedirectTo for the email flows)
│       ├── authRedirect.ts            ← `sanitizeNextPath()` (open-redirect guard) + `signInPath()` + `useSignInRedirect()` — the /auth?next= helpers behind every sign-in CTA
│       ├── SignInPrompt.tsx           ← `useSignInPrompt(message)` — anchored "Sign in →" popover logged-out clicks open in place (steppers, Import CSV); link carries ?next=
│       ├── ResetPasswordPage.tsx      ← `/reset-password` — set a new password (via AuthPage "Forgot password?" email link)
│       ├── AlertsPage.tsx             ← `/alerts` route — lists the user's sold-threshold and hot-mover-entry alerts across all cards
│       ├── ThemeToggle.tsx            ← shared theme toggle button
│       ├── DealsPage.tsx              ← `/deals` route (public) — active BIN listings under the sold comp, via the `market_deal_finder` view
│       ├── PokemonDashboard.tsx       ← main catalog grid + filters + sold comps
│       ├── CardDetailPage.tsx         ← per-card detail: BIN + sold + TCGplayer
│       ├── pokemonDashboardGridFetch.ts ← Supabase query for catalog grid
│       ├── listingCatalogStatus.ts    ← catalog ingest status RPC wrapper
│       ├── seriesGroups.ts            ← series groups: Series vs Promos & specials dropdowns
│       ├── tcgFinishScope.ts          ← finish tri-sync (must match SQL + Edge)
│       ├── useCollection.ts           ← user collection hooks (query + adjust RPC)
│       ├── useMyCollections.ts        ← `useMyCollections(userId)` — all binders + personal collection; `my-collections` query key
│       ├── useCollectionCapabilities.ts ← `useCollectionCapabilities()` — full `{ isMember, isOwner, isArchived, isPublic, isPersonal, canWriteCards, canWriteLots, canWriteAlerts, canInvite, canManage, canTransfer, canImport, tierGates }` matrix; `computeCollectionCapabilities()` + `publicViewerCapabilities()` exported
│       ├── collectionWriteGate.ts     ← `collectionWriteGate(caps, capability, name?)` — pessimistic write-gate helper; only blocks when `isMember` is resolved AND capability is false (loading/failed = open)
│       ├── useBinder.ts               ← all collaborative-binder mutation hooks + `useBinderMembers` + `usePendingTransfers` + `useAcceptTransfer` + `useRejectTransfer` + `BINDER_ERROR_CODES` + `binderErrorMessage`; `pending-transfers` query key
│       ├── activeCollection.ts        ← `CollectionTarget` / `ActiveCollection` types; `useActiveCollectionId()` / `writeActiveCollectionId()` (localStorage + `cg:active-collection` broadcast + cross-tab `storage` event); `useActiveCollection(userId)` resolver; `collectionKeyPart()`
│       ├── BinderSwitcher.tsx         ← header My Collection dropdown: personal + binder list + inline "New binder" form + pending-transfer banners (Accept/Decline via `usePendingTransfers`); `cg-bs-*` CSS
│       ├── BinderManagePanel.tsx      ← binder management panel (rename, visibility, archive/delete, invite, member list, transfer ownership) mounted on `/collection`; `cg-binder-*` CSS
│       ├── AcceptInvitePage.tsx       ← `/accept-invite?token=` — public invite acceptance page (signed-out → /auth link; signed-in → one-shot token redemption)
│       ├── useAlerts.ts               ← POST-04/POST-05 alert hooks (list/create/delete `alert_subscriptions`)
│       ├── CollectionQuantityStepper.tsx ← lot/price-management stepper (distinct from ui/'s lightweight one — see the Shared UI layer row)
│       ├── ui/                        ← **shared UI primitive layer (2026-08-10)** — `useDismiss` (the one dismiss hook), `AnchoredPopover`, `Button`, `PaidLock` (merges the old PaidFeatureLock + LockedPanel), barrel `index.ts` (also re-exports the generic Ledger primitives). See the Shared UI layer row in "Where to Start".
│       ├── supabaseClient.ts          ← Supabase JS client init
│       ├── queryClient.ts             ← TanStack Query client + IDB persister
│       └── theme.ts                   ← light/dark theme helpers
├── public-pages/                      ← POST-03 public SEO price pages — thin Astro satellite (see its README.md); hosted on Cloudflare Workers (`@astrojs/cloudflare`, since 2026-12-13) — see docs/DEPLOYMENT.md
│   └── src/
│       ├── pages/card/[id]/[slug].astro ← server-rendered card price page (canonical slug 301, JSON-LD, CDN cache headers)
│       ├── pages/sitemap.xml.ts       ← hot movers + top-5k priced cards
│       ├── pages/terms.astro + privacy.astro ← legal docs rendered at build time from `docs/legal/*.md` (single source of truth; audit #4, 2026-07-15) — linked from AuthPage's ToS checkbox
│       ├── lib/supabaseServer.ts      ← service-role server-only reads: card identity + TCG prices + sold comps ONLY
│       └── middleware.ts              ← best-effort per-IP rate limit on /card/
├── listing-pipeline/                  ← Node tsx CLI scripts
│   └── cli/                          ← operator scripts (ingest, enqueue, verify)
├── __tests__/                         ← Jest tests for shared pipeline logic
│   └── integration/                  ← DB-backed Jest tests (opt-in via RUN_DB_INTEGRATION_TESTS=1, own jest.integration.config.js, never runs under plain `npm test`/CI)
├── docs/                              ← the reference docs this file links to
│   ├── DATA_FLOWS.md · DATABASE.md · BACKEND.md · FRONTEND.md · OPERATIONS.md · DEPLOYMENT.md
│   ├── BRAND_GUIDE.md                ← **the brand guide (2026-08-10)** — canonical identity is the dark `--cg-*` / Space Grotesk + Space Mono theme; light Inter/Nunito is documented as legacy, not co-equal. Every value cited to `file:line` in styles.css/fonts.css/SiteHeader.tsx/AdminPage.tsx. Update it in the same change as any token/font/wordmark change.
│   ├── DESIGN_HANDOFF.md             ← paste-into-a-fresh-chat context for Artifact design work (moved from repo root 2026-07-25)
│   ├── COLLECTION_DETAIL_TEST_PLAN.md ← **live work queue** — the manual/browser QA pass for the rebuilt `/collection`; unchecked boxes are outstanding. Retire it (delete, or move to `decisions/` if something ends up citing it) once the pass is done.
│   ├── DATA_AUDIT_FIX_PLAN.md        ← **live work queue (2026-09-27)** — 7 PRs fixing the prod data-trust audit findings (deal gate vs TCG market, PPT cheap-card bias, PriceCharting wrong matches, digest false positive, sold-refresh capacity, eBay quota). Every PR must ask the operator (a) Agent-Teams or (b) direct before starting; tracked in the `data-audit-09-27` block of `AGENT_STATUS.md`. Retire once the boxes are closed.
│   ├── NEW_RELEASE_PRICE_DISCOVERY_PLAN.md ← **live work queue (2026-12-01)** — 8 PRs: show new-set prices live as "price discovery" (singles 60 d / sealed 45 d, provisional) and quarantine launch week (days 0–7 + presale) from Hot 24 deltas, alerts, observed comps, corroboration, deals and the digest. Every PR must ask the operator (a) Agent-Teams or (b) direct; tracked in the `new-release-cooling-off` block of `AGENT_STATUS.md`. Retire once the boxes are closed.
│   ├── COMPLETED_FEATURES.md         ← running record of shipped features: what each does, when it landed, how it was verified, and **what is not verified**. Newest first; add an entry in the same change that ships a feature. "Completed" means built/merged/tested, NOT live — entries link to the pre-launch items still open.
│   ├── MAGIC_LINK_PASSWORD_TEST_PLAN.md ← **live work queue** — browser QA pass for magic-link password setup; §1 run 2026-07-27 (26/28, zero defects), §3 is now launch blockers tracked in `legal/PRE_LAUNCH_TODO.md`. Retire once the two open boxes are closed.
│   ├── DATA_RULES_INVENTORY.md · catalog-and-market-spine-sketch.sql ← older reference material; neither is cited by code or migrations
│   ├── design/                       ← `COLLECTION_DETAIL_HANDOFF.md` (the "Ledger" direction the `/collection` rebuild was built to — cited by docs/FRONTEND.md), `DESIGN_TOKENS.md`, `collection-detail-bundle/` + `sealed-handoff/` + `collection-widget-snapshot.html` (extracted design exports). **Keep bundles extracted — do not commit `.zip` archives here** (one was removed 2026-07-27; a root-level one the same week).
│   ├── brand-guidelines-extracted/   ← brand + card-detail design handoff exports (HTML)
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
| CI | GitHub Actions (`.github/workflows/`) — build/test + Edge Function deploy on main (`ci.yml` `deploy-functions` job, added 2026-07-15 after prod ran pre-remediation function code for four days; needs the `SUPABASE_ACCESS_TOKEN` repo secret; migrations stay a manual `supabase db push`; the deploy step retries 3× with backoff since bundling resolves every remote import over the network; it bundles server-side with `--use-api` since 2026-10-26, because Docker bundling pulls the edge-runtime image from ECR Public, whose anonymous per-IP quota failed two deploys on GitHub's shared runner IPs), not scheduling |
| Hosting / deploys | **Cloudflare Workers** (since 2026-12-13; Vercel deleted), deployed by Workers Builds on push to main: `card-garage-app` → `app.cardgarage.io` (`listing-admin/wrangler.jsonc`, static SPA) and `card-garage-public` → `www.cardgarage.io` (`public-pages/wrangler.jsonc`, `@astrojs/cloudflare`; settings are runtime secrets read via `astro:env`, edge cache in `middleware.ts`); apex → www via a Cloudflare Redirect Rule. Setup, secrets matrix and gotchas in `docs/DEPLOYMENT.md` |

---

## Data Flows

The three core pipelines are documented in full in **[`docs/DATA_FLOWS.md`](docs/DATA_FLOWS.md)** — read it before touching ingest, the sold-comp queue worker, observed sales, or BIN fetch paths:

1. **TCGplayer Catalog** (nightly) — tcgcsv → `pokemon-card-images-ingest` → snapshots + hot-mover/sealed dashboards + series/set summaries; finalize + safety nets.
2. **eBay Sold Comps** (queue-based, hot-movers + newest-release sets only) — `market_sold_finish_queue` → `market-sold-comps-queue-worker` → observed qty-delta sales → **PriceCharting** (see the PriceCharting row in Where to Start) → Browse BIN estimate; write-guard/plausibility gates, dead-letter recovery, graded via PPT (graded-only since 2026-11-30; never a sold comp).
3. **eBay BIN / Active Comps** (demand-triggered) — card-detail view → `market-comps-card-fetch` (cooldown + per-user rate limit) → `market_rss_cards`; weekly full-catalog crawl.

---
## Key Database Tables

The full table-by-table reference — roles, RLS posture, single-writer invariants, and the retention policy — lives in **[`docs/DATABASE.md`](docs/DATABASE.md)**. Read it before schema work or any query against the market / catalog / billing / collection / alert tables.

---

## Key Shared Modules (`supabase/functions/_shared/listing/`)

The Deno Edge shared-module reference (sold/BIN ingest, write/plausibility guards, low-value guard, PPT graded source, tcgcsv contract validation, eBay/market helpers) lives in **[`docs/BACKEND.md`](docs/BACKEND.md)**. Read it before editing anything under `supabase/functions/_shared/listing/` or the queue worker's fetch logic.

---

## Frontend: `listing-admin/src/`

The full file-by-file reference (`App.tsx` routing shell, pages, panels, hooks, pure helpers) and the **TanStack cache-key list** live in **[`docs/FRONTEND.md`](docs/FRONTEND.md)**. Read it before frontend work — especially anything touching routing/auth gating, the dashboard grid, `CardDetailPage` and its panels, collection/lot mutations, or query-cache keys.

---

## Non-Negotiable Invariants

1. **Single writer:** `market-sold-comps-queue-worker` is the ONLY code that writes `market_sold_comps`, `market_sold_comp_snapshots`, and `pokemon_card_market_refresh` (sold path). Enforced by the `market_sold_worker_lock` claim table (`claim_sold_comps_worker_lock()` / `release_sold_comps_worker_lock()`, TTL 240 s).

2. **No user-triggered sold refresh:** The React app is read-only for sold comps. No buttons, no on-mount fetches, no refresh. Realtime only. **ONE narrow, deliberate exception (2026-08-04, "Mark sold"):** the `market-listing-mark-sold` Edge Function lets a signed-in user assert a deal listing sold; it corroborates with a Browse getItem call, records a `user_confirmed` `market_observed_sales` event, and `market_sold_force_enqueue`s the card so the **worker still does the only comp write** (#1 holds). This is NOT a licence to add app-side comp writes or on-demand sold fetches generally — it is JWT-gated, rate-limited (shared eBay-Browse budget via `consume_card_fetch_call`), and human-initiated, and it is expressly distinct from the automated disappearance inference removed in `20260928000000` (which inferred sales from machine-observed absence at <1% precision — do not rebuild that).

3. **pg_cron scheduling only:** Never add `.github/workflows/*.yml` cron files for ingest or scheduling. All recurring work runs in pg_cron via migrations. Secrets in Vault; `private.cron_post()` handles HTTP calls.

4. **Finish tri-sync:** `tcgplayerActiveFinishes()` logic exists in three places that must always agree:
   - SQL: `public.tcgplayer_active_finishes()` in migrations
   - Edge: `supabase/functions/_shared/listing/tcg_finish_scope.ts`
   - Frontend: `listing-admin/src/tcgFinishScope.ts`

5. **Hot 24 gate:** Only cards in `dashboard_hot_movers` (top-24) are auto-enqueued for sold refresh, plus (since 2026-07-17) every singles card in the 5 most-recently-released real-expansion `card_set`s (top-5 since `20260818000000`; code-prefix filter since `20260817000000`) via `market_sold_enqueue_newest_release_sets()` — see Data Flow §2. That enqueuer honours empty-dormancy (`20260909000000`): a sub-$50 card parked in the `dormant` tier after 3 straight verified-empty results (`next_sold_refresh_at` ~365 d out) is skipped instead of re-enqueued every 12/24 h — it was the bulk of the sold worker's ~74% empty-result churn. **High-value uncomped singles are auto-backfilled as of 2026-08-30** (`20261031000000`) via `market_sold_enqueue_high_value_backfill(min_price_cents=5000, limit=100)` (pg_cron `sold-comps-enqueue-high-value-backfill`, every 6 h, **priority 45** — above the sealed 40 sweep, below every demand band): the movement-driven paths never reach a high-value but non-volatile old-promo/vintage/staff card, so this walks the ~527-card ≥$50 uncomped backlog top-down by value. **Churn-safety is the load-bearing point:** ≥$50 cards are exempt from dormancy (never parked 365 d out), so the enqueuer instead gates on `next_sold_refresh_at <= now()` — a verified-empty non-mover lands in the cold tier (~30 d) and is skipped until due, reusing the existing refresh cadence rather than inventing one (do NOT drop that gate — it is what stops the exact empty-result churn dormancy exists to kill). **Honest yield is low** (measured 388/24: mostly asking `browse_estimate` + working sold link + verified-empty, real comps only for a vendor-covered minority) — it automates the manual `market_sold_force_enqueue()` toil and stops the backlog rebuilding; it is NOT a real-sold fix (that is a second sold source, `docs/decisions/PRICECHARTING_FEASIBILITY_SPIKE.md`). Arbitrary one-off backfill still uses `market_sold_force_enqueue()` via psql (service_role only). **Sealed products ARE sold-queued as of 2026-07-25** (`20260923010000`, reversing `20260919000000`): Browse now serves sealed via `ebaySealedSearchQuery()` — the query the sealed BIN crawl always used; the old refusal cited match quality "vs the Finding sold query", and Finding is dead — and the observed leg always could; PPT is graded-only. Coverage is **catalog-wide** via `market_sold_enqueue_sealed()` (pg_cron hourly, 500/tick, priority **40** — deliberately below the hot-mover 76–99 and newest-set 76 bands so a ~10–20k-product sweep fills idle capacity instead of starving demand-driven singles). Guard baseline is `sealedSoldBaselineCents()` (TCG price, else `retail_price_cents` MSRP). **The bounding mechanism is dormancy, not enqueue selection**: sealed is excluded from the `>= $50` high-value dormancy exemption (most sealed is over $50, so exempting it would recreate `20260919000000`'s unbounded churn under a new name) — do not "fix" that by restoring the exemption. The `before insert` trigger from `20260919000000` **stays** and still enforces `market_sold_source_available()` by construction; only the predicate changed (now: has a searchable name). Per-enqueuer filters failed twice — do not add one, and do not assume an enqueuer's body is authoritative about what actually lands in the queue.

6. **Do not recreate deleted paths:** `market-sold-comps-ingest`, `market-sold-comps-card-fetch` (sold variant), `market-sold-comps-hot-refresh` are permanently deleted. The queue worker replaced them. The entire legacy listing-tool surface was also removed on 2026-07-03 (migration `20260703051553`): `lp_*` tables (zero lifetime rows), `listing-batch-bundles` / `ebay-oauth-start` / `ebay-oauth-callback` and the deployed-only orphans `listing-draft-create` / `listing-publish` / `listing-batch-pricing` / `listing-pipeline-job` / `rss-market-ingest`, the `listing-card-images` bucket, and the folder-ingest/bundling CLI. If listing features return (e.g. scanner → eBay export), design fresh — per-user eBay OAuth included.

7. **CLAUDE.md stays current:** Update this file in the same change as any feature addition or subsystem modification (see `.cursor/rules/claude-md-maintenance.mdc`).

8. **Operator-only ops surfaces:** any new admin view/table must be gated with `(select public.is_operator())` (view predicate or RLS policy), never a blanket `grant ... to authenticated`. `is_operator()` stays SECURITY INVOKER — the role fallback for pg_cron/service-role callers depends on it.

9. **Internal SECURITY DEFINER functions are not API endpoints:** the legacy grant posture + Postgres's implicit EXECUTE-to-PUBLIC made every `public` SECURITY DEFINER function callable via PostgREST `/rpc/` by anon+authenticated — migration `20260822000000_revoke_definer_function_execute.sql` revoked EXECUTE (from public/anon/authenticated; explicit service_role grant kept) on all 32 cron/worker-only definer functions (queue enqueue/dequeue, worker lock, ingest state, budget counters, pruners, trigger functions). Any NEW SECURITY DEFINER function must ship with the same `revoke execute ... from public, anon, authenticated;` in its migration unless it is deliberately a client surface with an internal auth check (current keeps: `market_sold_finish_servable` — evaluated as the querying role inside anon-readable `card_price_history`; `pricecharting_mapping_trusted` — same reason, inside anon-readable `market_deal_finder` (`20261079000000`); `current_user_tier`; `review_sold_comp`; `review_sold_comps_bulk` + `mark_pricecharting_wrong_match_bulk` (`20261080000000`, operator-only via a direct `profiles.is_operator` check, EXECUTE revoked from public/anon and granted to authenticated + service_role, same posture as `review_sold_comp`); `admin_sealed_msrp_bulk` (`20261122000000`, same posture)). The Supabase security advisor's `anon/authenticated_security_definer_function_executable` WARNs flag regressions.

10. **No mechanical/condensed display face (retired 2026-07-25); brand faces updated 2026-09-14:** the app has exactly three font tokens — `--font-display` (**Bricolage Grotesque**), `--font-body` (**Public Sans**), and `--font-mono` (**IBM Plex Mono**), self-hosted in `public/fonts/` (400/500, latin + latin-ext, `font-display:swap`) and declared in `fonts.css`. These replaced Space Grotesk / Space Mono (dark) and Inter / Nunito (light) in the UI overhaul (Phase 1, `docs/decisions/UI_OVERHAUL_PLAN.md`); they are now set once in the base `:root` and apply in both themes. The old Space/Inter/Nunito `@font-face` blocks + woff2 files are retained until a later phase's cleanup (nothing references them). Numeric/price readouts keep `font-variant-numeric: tabular-nums`. **The "no condensed mechanical face" spirit still holds:** `--font-mechanical` (Big Shoulders Display) stays **gone**: the token, its three usages (`.hot-mover-set`/`.hot-mover-meta`/`.cd-art-number` dark-mode rule, `.garage-certified-stamp`, `.cd-brand-subtitle` — all now `--font-display`), its four `@font-face` blocks in `fonts.css`, and the `public/fonts/big-shoulders-display-*.woff2` files were all removed by operator decision ("it's just hard to read"). Do not reintroduce a condensed display face; it read worse than its measured contrast ratio suggested at every size it shipped at. The related dark-mode fix stands: `--neutral-500`/`--neutral-600` alias `--cg-text-muted` (~4.9–6.2:1) rather than their old ~3.2:1 values — small muted copy must use the *lightest/most legible* text-muted token, never a dimmer one.

---

## pg_cron Schedules & Environment Variables

The full pg_cron job table (schedule · target · migration) and the environment-variable reference (Edge Functions, listing-admin, public-pages) live in **[`docs/OPERATIONS.md`](docs/OPERATIONS.md)**, alongside the Ops Runbook. Read it before scheduling work, wiring secrets/env vars, or debugging cron delivery. (Invariant #3: pg_cron only — never GitHub Actions cron.)

---

## Where to Start for Different Work

One line per area. Full details, history and gotchas live in `docs/where-to-start.md`; read only the entry for your task.

| Task | Start here |
|------|-----------|
| In-app feedback button → GitHub issue | `listing-admin/src/FeedbackButton.tsx` |
| Agent Issue Resolver (auto-fix labeled issues) | `.github/workflows/agent-issue-resolver.yml`, `.github/agent-resolver-prompt.md`, `.claude/agents/ci-*.md` |
| Auth / sign-up / public browsing | `listing-admin/src/App.tsx`, `AuthPage.tsx`, `authRedirect.ts`, `authErrors.ts` |
| Global site header / top nav | `listing-admin/src/SiteHeader.tsx` (mounted once in `App.tsx`) |
| Shared UI primitives | `listing-admin/src/ui/` (import from `./ui`) |
| Settings page (`/settings`) | `listing-admin/src/SettingsPage.tsx` |
| Billing / subscription | Plan & billing section of `SettingsPage.tsx` (`/billing` route removed) |
| Tier gating | `listing-admin/src/tierConfig.ts`, `useSubscriptionTier.ts`, migration `20260807000000_tier_gating.sql` |
| Observed sales | `market-observed-qty-poll` (only writer of `market_observed_sales`; `qty_delta` only) |
| Sold comps / queue / budget | `supabase/functions/market-sold-comps-queue-worker/`, `.cursor/rules/ebay-sold-comps.mdc` |
| PriceCharting sold source | `_shared/listing/pokemon_price_charting.ts` |
| Admin page (`/admin`) | `listing-admin/src/AdminPage.tsx`, `listing-admin/src/admin/` |
| Write-guard rejection analytics (Admin) | migration `20260921000000_admin_guard_rejection_stats.sql`, `20261107000000_digest_launch_week_baselines.sql` |
| Bulk outlier review (Admin) | migration `20261080000000_bulk_outlier_review.sql`, `20261104000000_corroboration_launch_week.sql`, `listing-admin/src/SoldCompOutlierPanel.tsx` |
| Outlier condition-gap label / any-condition display | migration `20261109000000_outlier_condition_gap.sql`, `listing-admin/src/soldCompSource.ts` (`soldCompConditionGapHeadlinesTcg`) |
| Sold-comp TCG corroboration | `listing-admin/src/soldCompSource.ts` (`soldCompCorroboration`), migration `20261086000000_sold_comp_corroboration.sql` |
| Low-value card exclusion (< $0.99) | `_shared/listing/low_value_guard.ts` |
| BIN / active comps | `supabase/functions/market-comps-ingest/`, `market-comps-card-fetch/` |
| TCGplayer catalog sync | `supabase/functions/pokemon-card-images-ingest/`; price gate in `_shared/listing/tcgcsv_product.ts` |
| Catalog freeze recovery / delta guard | migrations `20261070000000_catalog_freeze_recovery_delta_guard.sql`, `20261100000000_price_discovery_phase_and_delta_gate.sql` |
| Catalog results grid | `listing-admin/src/CatalogGrid.tsx` |
| Catalog search page (`/search`) | `listing-admin/src/SearchPage.tsx` |
| Search + sort bar | `listing-admin/src/CatalogSearchSortBar.tsx` |
| Set completion page (`/set`) | `listing-admin/src/SetCompletionPage.tsx` |
| Dashboard filters / Hot 24 widget | `listing-admin/src/PokemonDashboard.tsx`, `pokemonDashboardGridFetch.ts` |
| Catalog membership (singles vs sealed) | migrations `20261003000000_sealed_exclude_code_cards.sql`, `20261003020000_sealed_exclude_singles.sql`, `20261115000000_sealed_include_displays.sql`, `20261116000000_catalog_singles_unnumbered.sql`; `listing-admin/src/catalogKind.ts`, `_shared/listing/catalog_kind.ts` |
| Search omnibox (card-in-hand lookup) | `listing-admin/src/cardSearchQuery.ts` |
| Fuzzy search (overview, start here) | `docs/where-to-start.md` → "Fuzzy / tokenized name matching" |
| ↳ Rarity filter | migration `20261068000000_list_card_rarities.sql` |
| ↳ Sealed aliases | migration `20261067000000_card_search_alias.sql`, `listing-admin/src/searchAliases.ts` |
| ↳ Relaxation ladder | `listing-admin/src/cardNameSearch.ts` |
| ↳ Typo correction | `listing-admin/src/searchSuggest.ts`, `SearchSuggestionNotice.tsx` |
| Header name suggestions (Cards / Sealed) | migration `20261113000000_search_suggest_split.sql`, `listing-admin/src/nameSuggestions.ts`, `SiteHeader.tsx`, `searchScroll.ts` |
| Series grouping | migration `20260929000000_series_groups.sql` |
| Release-date overrides | migration `20261024000000_set_release_date_override.sql` |
| Price overrides | migration `20261028000000_price_override_suppress_implausible.sql` |
| Sealed MSRP defaults / `retail_price_source` | migrations `20261120000000_sealed_retail_price_defaults.sql`, `20261121000000_sealed_display_msrp.sql` |
| Sealed MSRP editing (Admin) | migration `20261122000000_admin_sealed_msrp.sql`, `listing-admin/src/SealedMsrpPanel.tsx`, `sealedMsrpAdmin.ts` |
| Set images / logos | migration `20261055000000_pokemon_set_images.sql` |
| Zero-result search log | migration `20261002000000_search_zero_result_log.sql`, `listing-admin/src/searchTelemetry.ts` |
| Card detail page | `listing-admin/src/CardDetailPage.tsx` + its panel components |
| iOS app / TestFlight upload | `docs/IOS.md`, `.claude/skills/deploy-testflight/` |
| New-release price discovery | `listing-admin/src/priceDiscovery.ts`, `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md` |
| Database schema | `supabase/migrations/` (newest first) |
| Disk / storage | Supabase Pro, 8 GB (old 500 MB limit no longer applies); details in docs |
| Finish logic (Normal/Holo/RH) | `listing-admin/src/tcgFinishScope.ts` + `_shared/listing/tcg_finish_scope.ts` + SQL `tcgplayer_active_finishes`; update all three together |
| eBay sold-search query builder | `_shared/listing/market_comps.ts` |
| Collections (owned quantities) | `listing-admin/src/useCollection.ts`, `useGradedCollection.ts` |
| Collection cost-basis lots | `listing-admin/src/useCollectionLots.ts` |
| Bulk CSV import | `listing-admin/src/CollectionCsvImportModal.tsx`, `csvImport/` |
| Collaborative binders | migrations `20261033000000`–`20261040000000`, `20261117000000` (graded binder writes); details in docs |
| Price alerts | `listing-admin/src/useAlerts.ts`, `AlertsPage.tsx`, `supabase/functions/alert-dispatcher/` |
| Deal finder (`/deals`) | `listing-admin/src/DealsPage.tsx`, `useDealFinder.ts`, migration `20261105000000_deal_finder_launch_week.sql` |
| Deal listing identity | `_shared/listing/deal_listing_identity.ts`, migration `20261108000000_deal_listing_identity.sql` |
| Sold/observed listing identity | `_shared/listing/browse_identity_estimate.ts`, `browse_item_qty.ts`, migration `20261110000000_sold_listing_identity.sql`, `listing-pipeline/cli/backfill-observed-identity.ts` |
| Sealed unit identity (case / display / set-of-N) | `_shared/listing/sealed_unit_class.ts`, `deal_listing_identity.ts`, migrations `20261111000000_sealed_unit_identity_schema.sql` + `20261112000000_sealed_unit_identity_cleanup.sql` |
| Grading ROI | `listing-admin/src/gradingRoi.ts`, `GradingRoiPanel.tsx` |
| "Owned by Collectors" stat | `listing-admin/src/useCardOwnerCount.ts` |
| Collection page (`/collection`) | `listing-admin/src/CollectionPage.tsx`, `collection/` |
| Portfolio valuation | `listing-admin/src/usePortfolioValuation.ts` |
| Market value at add | migrations `20260923000000_lot_market_value_at_add.sql`, `20261003010000_value_at_add_is_not_cost_basis.sql` |
| Portfolio history / gain-loss | `listing-admin/src/usePortfolioHistory.ts` (collection-scoped snapshots) |
| Public SEO price pages | `public-pages/` (see its README), `listing-admin/src/CardPricingPanel.tsx` |
| Graded card prices | `_shared/listing/pokemon_price_tracker.ts`, `market_sold_comps_ingest_card.ts` |
| Scanner | `market-research/user-stories/` first |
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

**Update docs in the same PR/commit as:** a new Edge Function touching market/catalog data, a migration changing a table/view/RPC/pg_cron schedule, a change to a non-negotiable invariant, a new Edge Function env var, a new route or major component, a finish tri-sync change, or a subsystem going from "not built" to "shipped".

**Where updates go:**
- Detail, history, gotchas and dated notes → `docs/where-to-start.md` (or the relevant subsystem doc).
- CLAUDE.md gets at most **one short table row** per area: task + starting files. Never append explanations to an existing row.
- Keep CLAUDE.md under ~50 KB. If it grows past that, move content into `docs/`.

See `.cursor/rules/claude-md-maintenance.mdc`.
