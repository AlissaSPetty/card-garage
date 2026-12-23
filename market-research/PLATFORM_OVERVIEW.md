# Platform Overview — Product, Technology & Market Position

> **Audience:** New AI agents, contributors, and stakeholders joining the project.  
> **Last updated:** May 2026  
> **Status:** Private research MVP → public **Seller Pro** SaaS in active planning  
> **Cursor rules:** [`.cursor/rules/platform-agent-onboarding.mdc`](../.cursor/rules/platform-agent-onboarding.mdc) (always on) · [`.cursor/rules/market-research-docs.mdc`](../.cursor/rules/market-research-docs.mdc) (when editing this folder)

---

## What this product is

A **Pokémon TCG market-intelligence platform** that unifies three data planes sellers and collectors today stitch together manually:

1. **TCGplayer** — listed/market prices by finish (via nightly tcgcsv catalog sync)
2. **eBay sold** — completed-sale averages by finish (via Finding API + automated queue)
3. **eBay BIN** — active listing floor by finish (via Browse API; partial today)

The product adds a **velocity layer** — the **Hot 24** dashboard strip showing the 24 cards with the largest TCGplayer price movement each catalog cycle — so users see *what is moving*, not just *what it last sold for*.

**One-line positioning:** *Terapeak is a search box. We're a Pokémon dashboard with finish-aware sold truth, TCGplayer context, and live movers.*

**Target users (in order of near-term revenue):**

| Segment | Pain | Planned tier |
|---------|------|--------------|
| Semi-pro eBay sellers (10–500 listings/week) | Finish blindness, tab switching, stale comps | **Seller Pro** $12/mo |
| Serious collectors / flippers | Portfolio valued on TCGplayer, not eBay sold | **Collector Pro** $8/mo |
| Card shops | Sortly + spreadsheet + manual 130point at counter | **Shop** $25/mo |

**12-month goal:** 500 paying subscribers, $75k–$150k ARR, ~85% gross margin (infra costs are largely fixed vs user count).

---

## The white space (why this can win)

The market is **fragmented by channel and blind to finish**. No incumbent sits in the upper-right quadrant of **deep multi-source research + personal collection/inventory with finish-level eBay sold truth**.

```mermaid
quadrantChart
    title Research depth vs Collection / Inventory
    x-axis Low Collection --> High Collection
    y-axis Low Research --> High Research
    quadrant-1 Target white space
    quadrant-2 Research-only tools
    quadrant-3 Commerce / generic
    quadrant-4 Collection apps
    130point: [0.15, 0.72]
    Terapeak: [0.20, 0.68]
    PriceCharting: [0.35, 0.55]
    Our Platform Target: [0.78, 0.88]
    Collectr: [0.82, 0.42]
    Dex TCG: [0.75, 0.40]
    DittoDex: [0.70, 0.45]
```

**Core insight:** Competitors can copy UI faster than they can copy **catalog linkage + finish heuristics + automated eBay sold ops at scale**. The moat is the pipeline, not the React grid.

---

## What exists today (private MVP)

The **research engine is built**. The app is a Supabase-backed operator UI (`listing-admin/`) with public magic-link sign-up live as of June 2026. There is **no Stripe billing and no scanner** yet.

### Shipped capabilities

| Capability | Status | Why it matters vs competitors |
|------------|--------|--------------------------------|
| Per-finish eBay **sold** averages (Normal / Holo / RH) | ✅ | **18/18 competitors lack this** |
| TCGplayer per-finish + eBay sold in one card view | ✅ | 16/18 lack unified view |
| **Hot 24** global movers dashboard | ✅ | 17/18 lack velocity signal |
| Automated sold refresh (queue + pg_cron) | ✅ | 15/18 require manual search |
| **Realtime** sold comp push (Supabase Realtime) | ✅ | 14/18 have no live push |
| Catalog-linked research (32k+ cards, not keyword-only) | ✅ | Beats 130point/Terapeak search UX |
| TCGplayer catalog sync (tcgcsv, 2×/day) | ✅ | Foundation for all pricing |
| Price history charts | ✅ | Recharts line chart of daily TCGplayer price per finish |
| Collection / owned quantities | ✅ | Per-finish stepper on grid + card detail |
| Operator observability dashboard (`/admin`) | ✅ | Daily health digest, pipeline table, ingest run log, failed groups |
| eBay BIN comps per finish | ⚠️ Partial | On-demand + weekly batch; queue parity planned |
| Price alerts | ❌ | Roadmap P3 |
| Card scanner | ❌ | Roadmap P6 |

### The sold-comps moat (do not rebuild)

Sold comps are aggregated by `(pokemon_card_image_id, card_type)` into `market_sold_comps` from eBay Finding API (`findCompletedItems`, `SoldItemsOnly=true`).

**Architecture highlights:**

- **Single writer:** `market-sold-comps-queue-worker` is the **only** edge function that writes sold comps, snapshots, and sold refresh timestamps.
- **Hot-mover gating:** Only cards in `dashboard_hot_movers` (top 24) auto-enqueue for sold refresh every 24h via `market_sold_enqueue_due()`.
- **Finish scope:** SQL `tcgplayer_active_finishes()` + TypeScript `tcgFinishScope.ts` — only finishes TCGplayer actually prices are tracked; Normal dropped when identical to Holo.
- **Budget:** `ebay_finding_budget` token bucket caps daily Finding API calls.
- **History:** `market_sold_comp_snapshots` append-only when `(average_price_cents, sample_size)` changes; `updated_at` always bumps on check.
- **Scheduling:** pg_cron only — **no GitHub Actions cron** for ingest.

**Authoritative spec:** [`.cursor/rules/ebay-sold-comps.mdc`](../.cursor/rules/ebay-sold-comps.mdc)  
**Foundation reference:** [`user-stories/00-FOUNDATION-ALREADY-BUILT.md`](./user-stories/00-FOUNDATION-ALREADY-BUILT.md)

### Frontend (what users see today)

| Surface | Path | Behavior |
|---------|------|----------|
| Dashboard | `listing-admin/src/PokemonDashboard.tsx` | Hot 24 strip, paginated catalog grid, filters, sold Realtime merge, hover prefetch, owned-quantity steppers |
| Card detail | `listing-admin/src/CardDetailPage.tsx` | Per-finish TCGplayer + sold + BIN; price history chart; sold read-only with Realtime; no refresh button |
| Admin | `listing-admin/src/AdminPage.tsx` | Daily health digest, pipeline table, review panels, ingest run log, failed catalog groups |
| Auth | `listing-admin/src/App.tsx` + `AuthPage.tsx` | Public magic-link sign-up + sign-in; ToS checkbox; email confirmation required |

**Stack:** React 19, Vite 6, React Router 7, TanStack Query 5, Supabase JS 2.49.

---

## What is being built (roadmap)

Detailed user stories with acceptance criteria, estimates, and business rules live in [`user-stories/`](./user-stories/README.md). Summary by strategic priority:

### Phase 0 — MVP: Seller Pro SaaS (~6–7 weeks)

**Goal:** Monetize the existing research MVP. Displace **130point** and **eBay Terapeak** for daily Pokémon pricers.

| Story | Deliverable | Estimate |
|-------|-------------|----------|
| MVP-01 | Public auth & sign-up | ✅ Shipped (magic link, email confirmation, ToS — June 2026) |
| MVP-02 | Stripe billing (Free / Seller Pro) | 1–2w |
| MVP-03 | Tier feature gating | 3–5d |
| MVP-04 | Landing page + onboarding | 1w |
| MVP-05 | Finish spread conversion demo UX | 2–4d |
| MVP-06 | Data freshness & trust signals | 2–3d |
| MVP-07 | Operator observability dashboard | ✅ Shipped (`/admin` page) |
| MVP-08 | Free tier catalog limits | 3–5d |

**MVP does not rebuild the pipeline** — it wraps it in self-serve auth, billing, and GTM UX.

### Phase 1+ — Post-MVP (easiest → hardest)

| Priority | Feature | Displaces | Estimate |
|:--------:|---------|-----------|----------|
| P1 | Public SEO price pages | PriceCharting long-tail traffic | 3–4w |
| P2 | Collector portfolio (C1–C5) | Collectr, Dex, Pokellector | 8–12w phased |
| P3 | Sold alerts + history charts | TCGDex, Card Hedge | 2–4w each |
| P4 | BIN comps queue parity | Tier-1 BIN gap | 4–6w |
| P5 | Shop export + buylist calculator | Sortly, COMC prep | 4–8w |
| P6 | Scanner with **sold at scan confirm** | DittoDex, CollX, TCGDex | 3–6+ mo |

**Unique future feature:** At scan confirm, show **read-only eBay sold average by finish** from DB — no competitor offers this; DittoDex/CollX show TCGplayer only.

### Explicit non-goals (v1)

- Marketplace checkout (not competing with TCGplayer)
- Live streaming (not competing with Whatnot)
- Multi-TCG (Pokémon depth first; defer 2027+)
- EU Cardmarket, auction-house sold (130point premium niche)
- Sports TCG (CollX territory)

---

## How we bridge competitor gaps

Cross-competitor analysis of **18 tools** ([`competitors/COMPETITIVE_MARKET_SYNTHESIS.md`](./competitors/COMPETITIVE_MARKET_SYNTHESIS.md)) surfaces universal weaknesses we already address or are planned to address.

### Gaps we fill today (≥14/18 competitors weak)

| Gap | Our answer | Competitor pain |
|-----|------------|-----------------|
| Finish-blind sold comps | Separate rows per Normal / Holo / RH | RH listed at Normal price → $3–$30+ loss per card |
| TCGplayer + eBay in one screen | `CardDetailPage` unified view | 3–5 browser tabs per pricing decision |
| No velocity signal | Hot 24 movers strip | Miss intraday spikes after set releases |
| Manual search tools | Catalog-linked card pages | 130point keyword crafting every session |
| Stale or non-aggregated sold | Automated queue + Realtime push | PriceCharting daily; 130point one-off searches |

### Gaps on the roadmap

| Gap | Phase | Differentiation |
|-----|-------|-----------------|
| Portfolio valued on eBay sold, not TCGplayer alone | P2 §14 | Collectr has users; wrong price truth |
| Sold-delta alerts (not listed-price alerts) | P3 | "Alert when eBay **proves** a shift — by finish" |
| BIN floor + sold ceiling arbitrage story | P4 | Complete three-row pricing per finish |
| Shop buylist at counter speed | P5 | Replace Sortly + spreadsheet + 130point stack |
| Sold comp at scan confirm | P6 | Uncontested in Pokémon scanner space |

### Hot 24 — future refinement considered

**Time-windowed movers filter (Day / Week / Month toggle).**
Currently the Hot 24 ranks cards by the absolute dollar delta between each card's two most recent distinct price change events, with no time constraint. This means a card that spiked once in May can hold a top slot indefinitely until something else moves more — it reflects "biggest single price event on record" more than "what's moving right now."

A Day/Week/Month toggle would recalculate the delta within the selected window, making the widget behave as a genuine trending feed. Week is likely the right default: daily is too thin/noisy (few cards reprice in any 24-hour window), and monthly smooths over intraday spikes that are most actionable.

**Implementation note:** requires `refresh_tcgplayer_price_deltas()` and `finalize_listing_catalog_generation_bump()` to accept a lookback window parameter, or a live per-window query path bypassing the materialized columns. The Hot 24 widget UI would need window toggle buttons and a cache key per window.

### Tier-1 displacement map

| Competitor | Price | Our win message | Easiest gap-fill score |
|------------|-------|-----------------|:----------------------:|
| **130point** | Free web / $10–40 mobile | "Stop crafting searches. Open the card." | **3.4** (easiest) |
| **eBay Terapeak** | ~$28/mo Store bundle | Pokémon dashboard; no seller account; $12 research-only | **3.7** |
| **PriceCharting** | ~$6/mo Pro | Freshness + finish + TCGplayer side-by-side | 4.2 |
| **TCGplayer** | Marketplace fees | Complement: "asking vs sold by finish" | 4.6 (partner) |

**Conversion demo:** One card where keyword search blends Holo and Reverse Holo; our per-finish rows show a visible spread. See MVP-05.

---

## Market disruption thesis

### Why now

1. **Terapeak awareness** — eBay bundled sold comps into Store subscriptions, training sellers to expect comp data — but Terapeak still lacks finish granularity and TCGplayer integration.
2. **Volatility tailwind** — Multiple Pokémon set releases per year create pricing spikes where Hot 24 and Realtime matter most.
3. **Pipeline already built** — Fastest path to revenue is SaaS wrapper (avg difficulty 3.4–3.7 for tier-1 gaps), not greenfield data engineering.
4. **Collection apps stuck on TCGplayer** — Collectr/Dex have distribution but cannot easily replicate finish-aware eBay sold ops; we add portfolio **after** research moat is paid.

### How we disrupt (mechanism, not slogans)

| Mechanism | Impact |
|-----------|--------|
| **Finish truth** | Eliminates the most common pricing error in Pokémon singles (RH vs Holo vs Normal) |
| **Time savings** | One dashboard replaces Terapeak + TCGplayer + 130point session for daily pricers |
| **Price undercut** | Seller Pro $12/mo vs Terapeak ~$28 Store bundle for research-only users |
| **Automation** | Users don't refresh; queue worker + Hot 24 prioritization keeps actionable cards fresh |
| **SEO funnel (P1)** | 32k+ public price pages capture PriceCharting long-tail; upsell to Collector/Seller tiers |
| **Second engine (P2)** | 35–40M collector TAM with eBay-sold-based portfolio — organic sharing of "my biggest mover" |
| **Scanner killer (P6)** | Sold at scan confirm — physical card → catalog match → eBay sold proof in seconds |

### Durable moat (encode in every architecture review)

| Moat | Maintenance |
|------|-------------|
| Finish-aware sold pipeline | Keep SQL / TS / `tcgFinishScope.ts` in sync |
| Hot-mover-prioritized queue | Monitor budget, dead letter, cron health |
| Snapshot semantics | Don't over-insert; cheap history + honest "last checked" |
| Single-writer sold comps | CI grep: only queue worker writes `market_sold_comps` |
| Catalog scale | tcgcsv retry + failed-group tracking |

### Top risks

| Risk | Mitigation |
|------|------------|
| Collectr adds eBay sold | Depth: finish + automation + seller dashboard |
| eBay Finding API quota/cost | Budget table, batch tuning, hot-only enqueue |
| tcgcsv/TCGplayer format change | Abstraction layer, ingest failure alerts |
| UX vs Dex | Design pass before collector UI; don't ship ugly portfolio |
| Scanner never ships | P0–P2 revenue does not depend on scanner |

---

## Technology brief

### Repository layout

```
tcgcard-research-price-app/
├── supabase/           # Postgres migrations, Edge Functions, config
├── listing-admin/      # React operator UI (becoming customer-facing app)
├── listing-pipeline/   # Node tsx CLIs for ingest orchestration
├── __tests__/          # Jest tests for shared pipeline logic
├── Market Research/    # Business plan, competitors, user stories (this folder)
├── .cursor/rules/      # Agent-facing subsystem specs (e.g. ebay-sold-comps.mdc)
└── AGENTS.md           # Repo entry point for AI agents
```

### Stack

| Layer | Technology |
|-------|------------|
| Database | PostgreSQL (Supabase managed) |
| Backend | Deno Edge Functions (Supabase) |
| Auth | Supabase Auth (email/password; OAuth expandable) |
| Realtime | Supabase Realtime (WebSocket on `market_sold_comps`, `listing_catalog_meta`) |
| Scheduling | **pg_cron + pg_net** (in-database); secrets in Vault |
| Frontend | React 19, Vite 6, React Router 7, TanStack Query 5 |
| External APIs | eBay Finding (sold), eBay Browse (BIN), tcgcsv → TCGplayer catalog |
| Billing (planned) | Stripe Billing + Customer Portal |
| Tests | Jest (`__tests__/listingPipeline/`), Vitest in listing-admin |

### Key edge functions

| Function | Role |
|----------|------|
| `market-sold-comps-queue-worker` | **Single writer** for sold comps |
| `pokemon-card-images-ingest` | Nightly tcgcsv catalog sync |
| `tcgcsv-catalog-scheduled-ingest` | Catalog orchestrator |
| `tcgcsv-catalog-retry-failed` | Retry failed catalog groups |
| `market-comps-card-fetch` | On-demand BIN read (card detail) |
| `market-comps-scheduled-ingest` | Weekly BIN batch orchestrator |

**Deleted / do not recreate:** `market-sold-comps-ingest`, `market-sold-comps-card-fetch`, `market-sold-comps-hot-refresh` — replaced by queue worker + enqueue cron.

### Data model (core tables)

| Table | Purpose |
|-------|---------|
| `pokemon_card_images` | 32k+ card catalog + TCGplayer prices by finish |
| `market_sold_comps` | eBay sold average per (card, finish) |
| `market_sold_comp_snapshots` | Append-only sold price history |
| `dashboard_hot_movers` | Top 24 cards by TCGplayer delta |
| `market_sold_finish_queue` | Sold refresh work queue |
| `ebay_finding_budget` | Daily Finding API token bucket |
| `ppt_api_budget` | Daily PPT credits — split into `hot_mover` (48/day) and `sweep` (48/day) buckets |
| `ingest_run_log` | Unified ingest observability — one row per function invocation (`pokemon-card-images-ingest`, `catalog-finalize`, etc.) |
| `listing_catalog_meta` | Catalog generation + ingest status |
| `market_rss_*` | BIN comp tables (partial) |
| `user_collections` / `user_collection_cards` | Per-user owned quantities (RLS, per-finish stepper) |

**Planned tables:** `alert_subscriptions`, `billing_subscriptions`, `organizations` — see user stories.

### Architecture diagram

```mermaid
flowchart TB
  subgraph ingest [Scheduled Ingest]
    tcgcsv[tcgcsv catalog sync]
    soldQ[sold comps queue worker]
    binQ[BIN comps - partial]
    hot[hot movers recompute]
  end
  subgraph store [Postgres / Supabase]
    catalog[pokemon_card_images]
    sold[market_sold_comps]
    snap[market_sold_comp_snapshots]
    dash[dashboard_hot_movers]
    queue[market_sold_finish_queue]
    budget[ebay_finding_budget]
  end
  subgraph app [Client]
    admin[listing-admin React]
    public[public SEO - planned]
    mobile[scanner PWA/RN - planned]
  end
  tcgcsv --> catalog
  soldQ --> sold
  soldQ --> snap
  queue --> soldQ
  dash --> queue
  budget --> soldQ
  catalog --> admin
  sold --> admin
```

### Domain boundaries (keep separated)

1. **Ingest** — cron-driven, service_role, no user JWT
2. **Global read data** — catalog, sold, BIN: authenticated read (tier-gated fields later)
3. **User data** — collection, alerts, billing: RLS on `auth.uid()`
4. **Client** — read-only for sold comps; never triggers Finding API

---

## Agent onboarding checklist

Read these **before writing code**, in order:

| # | Document | Why |
|---|----------|-----|
| 1 | [`AGENTS.md`](../AGENTS.md) | Repo map and scheduling policy |
| 2 | **This file** | Product + market context |
| 3 | [`.cursor/rules/ebay-sold-comps.mdc`](../.cursor/rules/ebay-sold-comps.mdc) | Sold pipeline invariants (if touching comps) |
| 4 | [`user-stories/00-FOUNDATION-ALREADY-BUILT.md`](./user-stories/00-FOUNDATION-ALREADY-BUILT.md) | What not to rebuild |
| 5 | [`user-stories/README.md`](./user-stories/README.md) | Build sequence for your assigned story |
| 6 | [`competitors/COMPETITIVE_MARKET_SYNTHESIS.md`](./competitors/COMPETITIVE_MARKET_SYNTHESIS.md) | Full competitive context |
| 7 | [`BUSINESS_PLAN.md`](./BUSINESS_PLAN.md) | Business model, §14 portfolio, §15 scanner |

### Non-negotiable rules for agents

1. **`market-sold-comps-queue-worker` is the only sold comps writer.** Grep guard: `from("market_sold_comps")` writes only in queue worker.
2. **No user-triggered sold refresh** from React — read-only + Realtime.
3. **pg_cron only** for scheduling — never add `.github/workflows/*.yml` cron jobs.
4. **Finish logic tri-sync:** SQL `tcgplayer_active_finishes()` ↔ `_shared/listing/tcg_finish_scope.ts` ↔ `listing-admin/src/tcgFinishScope.ts`.
5. **Hot 24 gates auto sold enqueue** — collection boost (POST-11) must respect budget caps.
6. **Scanner confirm (future)** reads sold comps from DB — never per-scan Finding API calls.
7. **Update `.cursor/rules/*.mdc`** when changing subsystem behavior (maintenance policy in AGENTS.md).

### Where to implement what

| If your story is… | Start in… |
|-------------------|-----------|
| MVP auth/billing/UI | `listing-admin/src/`, `supabase/migrations/` |
| Sold comps / queue | `supabase/functions/market-sold-comps-queue-worker/`, migrations, `.cursor/rules/` |
| Catalog ingest | `supabase/functions/pokemon-card-images-ingest/` |
| BIN parity | `docs/DATA_FLOWS.md` §3 + `supabase/functions/market-comps-card-fetch/` — see POST-06; the old `bin-comps-streamlining` plan was deleted 2026-07-25 (never started, and BIN is deliberately not queue-ified) |
| Collection / alerts | New migrations + `listing-admin/` routes per user story |
| Ops / cron | `supabase/migrations/*_pg_cron_setup.sql`, Vault secrets |

### Proposed pricing (reference)

| Tier | Price | Key value |
|------|-------|-----------|
| Free | $0 | Hot 24 + limited catalog |
| Collector Pro | $8/mo | Portfolio + alerts + history |
| Seller Pro | $12/mo | Full research + BIN |
| Collector + Seller | $18/mo | Bundle |
| Shop | $25/mo | Buylist + batch scan |

**Value proof:** One avoided mis-price per month (RH vs Normal) pays for Pro.

---

## Market Research folder index

| Path | Contents |
|------|----------|
| **`PLATFORM_OVERVIEW.md`** | This document — start here |
| [`BUSINESS_PLAN.md`](./BUSINESS_PLAN.md) | Full business plan v1.1, §14 portfolio, §15 scanner |
| [`competitors/`](./competitors/README.md) | 18 competitor analyses + synthesis |
| [`competitors/COMPETITIVE_MARKET_SYNTHESIS.md`](./competitors/COMPETITIVE_MARKET_SYNTHESIS.md) | Consolidated strategy + architecture input |
| [`user-stories/`](./user-stories/README.md) | Agent-ready implementation briefs (MVP → post-MVP → deferred) |

---

## Messaging quick reference (GTM)

| Audience | Lead | Proof point |
|----------|------|-------------|
| eBay seller | Terapeak is a search box; we're a Pokémon dashboard | Finish rows + Hot 24 |
| 130point user | Stop crafting searches; open the card | Catalog + auto refresh |
| Collectr/Dex collector | Portfolio value with eBay sold proof | Sold vs market blend |
| Card shop | Replace Sortly + spreadsheet pricing | Buylist + scan (later) |
| PriceCharting user | Where it was vs where it is — by finish | Snapshots + Realtime |

---

*For implementation details on any feature, open the corresponding file in `user-stories/`. For competitive deep-dives, open `competitors/{name}.md`. For sold comps behavior, treat `.cursor/rules/ebay-sold-comps.mdc` as law.*
