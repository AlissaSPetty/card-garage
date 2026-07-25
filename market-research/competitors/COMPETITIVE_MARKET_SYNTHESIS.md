# Competitive Market Synthesis — Architecture & Strategy Input

> **Purpose:** Consolidated findings from all 18 competitor analyses in this directory, aligned with [`BUSINESS_PLAN.md`](../BUSINESS_PLAN.md) v1.1. Intended as the primary handoff document for product, GTM, and **downstream AI architecture planning** (data pipelines, API surfaces, tenancy, mobile, billing).
>
> **Sources:** [`competitors/README.md`](./README.md) and individual `competitors/*.md` files (May 2026).
>
> **Platform state assumed:** Private MVP with finish-aware eBay sold comps (queue worker), TCGplayer catalog sync, Hot 24 movers, BIN comps (partial), Supabase Realtime on sold comps. No public billing, no collection tables, no scanner.

---

## Executive summary

The Pokémon TCG pricing market is **fragmented by channel and blind to finish**. US sellers routinely triangulate TCGplayer (listed/market prices), eBay sold (actual sales), and manual search tools (130point, Terapeak). Collection apps (Collectr, Dex, DittoDex) optimize portfolio UX but value holdings with **TCGplayer-led prices**, not maintained eBay sold averages per finish. No incumbent occupies the **upper-right quadrant**: deep multi-source research **plus** personal collection/inventory with finish-level eBay sold truth.

**Where you can make the highest impact (ordered):**

| Priority | Impact zone | Why now | Primary competitors displaced |
|:--------:|-------------|---------|------------------------------|
| **P0** | Ship **Seller Pro** SaaS on existing research MVP | Gaps vs 130point/Terapeak are largely **already built** (avg difficulty ~3.4–3.7); revenue and validation | 130point, eBay Terapeak |
| **P1** | **Public per-card price pages** (SEO) | PriceCharting owns long-tail "[card] price" traffic but lacks finish + freshness | PriceCharting |
| **P2** | **Collector portfolio (§14)** with eBay-sold-based value | Collectr/Dex/Pokellector have users but wrong price truth; reuses existing snapshots | Collectr, Dex TCG, Pokellector |
| **P3** | **Sold-comp alerts + history charts** | TCGDex/Card Hedge have alerts on listed prices; sold-delta alerts are differentiated | TCGDex, Card Hedge |
| **P4** | **BIN comps queue parity** with sold pipeline | Closes G5 gap across tier-1 competitors; completes "floor + sold" story | All tier-1 |
| **P5** | **Shop tier**: buylist calculator + CSV export | Card shops use Sortly + manual 130point; high willingness to pay | Sortly, shop workflow |
| **P6** | **Scanner (§15)** with sold comp at confirm | DittoDex/CollX prove demand; **sold at scan** is uncontested (difficulty 6–8) | DittoDex, TCGDex, CollX |
| **Defer** | EU Cardmarket, Whatnot realized prices, auction-house sold | Geography, API, or scope creep | Cardmarket, Whatnot, 130point premium |

**Core moat (defend in architecture):** Automated `(pokemon_card_image_id, card_type) → eBay sold average + sample_size` with `tcgplayer_active_finishes()` scope, hot-mover-prioritized refresh (`dashboard_hot_movers` → `market_sold_enqueue_due`), token-budgeted Finding API, append-only snapshots on value change only, single-writer queue worker. Competitors can copy UI faster than they can copy **ops + finish heuristics + catalog linkage**.

---

## Market structure

### Estimated segments (from business plan)

| Segment | Size (order of magnitude) | Willingness to pay | Best product fit |
|---------|---------------------------|--------------------|------------------|
| Casual collectors | Millions | Low ($0–8/mo) | Collector Free + portfolio |
| Serious collectors / flippers | Hundreds of thousands | Medium ($8–18/mo) | Collector Pro + sold alerts |
| Semi-pro eBay sellers | Tens of thousands | High ($12–25/mo) | Seller Pro + export |
| Card shops | Thousands | High ($25+/mo) | Shop tier + buylist + multi-user (later) |
| Live sellers (Whatnot) | Growing niche | Medium | Research prep only (not live commerce) |

### Competitive landscape map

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
    TCGplayer: [0.45, 0.38]
    Our Platform Target: [0.78, 0.88]
    Collectr: [0.82, 0.42]
    Dex TCG: [0.75, 0.40]
    DittoDex: [0.70, 0.45]
    Pokellector: [0.65, 0.28]
    Cardmarket: [0.30, 0.25]
    Whatnot: [0.25, 0.12]
    Sortly: [0.55, 0.08]
```

*Positions are qualitative scores (0–1) for strategy communication, not measured market share.*

### Similarity tiers (recap)

| Tier | Count | Role in your strategy |
|------|-------|------------------------|
| **1** — Direct pricing research | 4 | **Acquire:** displacement + pricing anchor |
| **2** — Collection + pricing hybrid | 5 | **Expand:** portfolio layer on same data plane |
| **3** — Marketplaces | 3 | **Complement:** tcgcsv/TCGplayer dependency, not competitors |
| **4** — Graded / cross-category | 3 | **Adjacent:** raw focus; optional ROI calculator later |
| **5** — Tangential | 3 | **Channel:** prep workflows (Whatnot, shops), not feature parity |

---

## Cross-competitor gap analysis

### Universal gaps (competitors weak → you strong today)

These gaps appear in **≥14 of 18** competitor files. Difficulty scores are the **average** of per-competitor “feature gap resolution” ratings where the gap maps to the same capability.

| Capability | Competitors with gap | Your status | Avg difficulty to fill (for you) | Architecture note |
|------------|---------------------|-------------|-----------------------------------|-------------------|
| Per-finish eBay **sold** averages (Normal/Holo/RH) | 18/18 | ✅ Built | 3.2 | `market_sold_comps`, `tcgplayer_active_finishes()`, finish-sync trigger |
| TCGplayer + eBay **unified card detail** | 16/18 | ✅ Built | 2.1 | `pokemon_card_images_with_market_activity`, `CardDetailPage` |
| **Hot movers** / velocity dashboard | 17/18 | ✅ Built (global) | 3.1 | `dashboard_hot_movers`, TCGplayer delta → enqueue priority |
| **Automated** refresh (not manual search) | 15/18 | ✅ Built | 4.3 | pg_cron + `market-sold-comps-queue-worker` + `ebay_finding_budget` |
| **Realtime** comp updates | 14/18 | ✅ Built (sold) | 3.2 | Supabase Realtime on `market_sold_comps` |
| **Catalog-linked** research (not keyword-only) | 12/18 | ✅ Built | 2.4 | `pokemon_card_images` via tcgcsv nightly |

### Widespread gaps (competitors weak → you partial or roadmap)

| Capability | Competitors with gap | Your status | Avg difficulty | Priority |
|------------|---------------------|-------------|----------------|----------|
| eBay **BIN** comps per finish | 14/18 | ⚠️ Partial | 5.0 | P4 — mirror sold queue for Browse API |
| **Price history charts** | 12/18 | ⚠️ Snapshots exist, UI thin | 4.5 | P3 — expose `market_sold_comp_snapshots` |
| **Price alerts** | 11/18 | ❌ Roadmap | 4.2 | P3 — sold-delta > TCGplayer-delta |
| **Collection / portfolio** | 10/18 | ❌ §14 | 5.8 | P2 — `user_collection_items` + aggregation |
| **Bulk export / buylist** | 10/18 | ❌ Roadmap | 5.6 | P5 — Shop tier |
| **Card scanner** | 9/18 | ❌ §15 | 7.9 | P6 — mobile + vision |
| **Personal movers** (in *my* collection) | 8/18 | ❌ §14 C3 | 5.0 | P2 — reuse snapshot deltas |
| **Multi-TCG** | 7/18 | ❌ Pokémon-only | 8.5+ | Defer 2027 |

### Competitor strengths you should not fight in v1

| Capability | Who wins | Your stance |
|------------|----------|-------------|
| US marketplace / checkout | TCGplayer, Cardmarket, CardTrader | Research layer only; listing prep export later |
| Live commerce | Whatnot | Pre-show research + export |
| Sports scanning / comps | CollX, Market Movers | Pokémon-only depth |
| Grading / pop reports | PSA | Raw comps; optional graded ROI calc |
| Years of historical charts | PriceCharting | Grow snapshots; win **daily** decisions |
| Auction-house sold (Goldin, PWCC) | 130point premium | Out of scope v1 |
| Native app polish / social | Collectr, Dex, DittoDex | PWA first; native §15-S5 later |
| EU marketplace prices | Cardmarket, Dex+ | US-first; Cardmarket API ~7 difficulty |

---

## Competitor-by-tier synthesis

### Tier 1 — Direct research (displacement targets)

| Competitor | Users | Price | Avg gap-fill difficulty | Your win message | Risk |
|------------|-------|-------|-------------------------|------------------|------|
| **130point** | Ad-hoc + mobile subs $10–40/mo | Free web | **3.4** (lowest) | Structured catalog + finish + auto refresh | Premium auction-house niche |
| **eBay Terapeak** | eBay Store sellers ~$28/mo bundle | Bundled | **3.7** | Pokémon dashboard; no seller account required | eBay improves TCG taxonomy |
| **PriceCharting** | Collectors, SEO traffic | ~$6/mo Pro | **4.2** | Freshness + finish + TCGplayer side-by-side | Long history + multi-category SEO |
| **TCGplayer** | All US singles | Marketplace fees | **4.6** (complement) | "Asking vs sold by finish" | tcgcsv dependency |

**Tier-1 strategic conclusion:** The **seller research MVP is the fastest path to revenue**. Marketing should show one card where 130point/Terapeak blend Holo and Reverse Holo and your per-finish rows show a spread (conversion demo in 130point.md).

### Tier 2 — Collection + pricing hybrids (expansion targets)

| Competitor | Moat | Critical gap vs you | Avg difficulty | Bundle opportunity |
|------------|------|---------------------|----------------|------------------|
| **Collectr** | 2M+ users, multi-TCG, slabs, social | No eBay sold per finish | 4.3 | Collector + Seller $18/mo |
| **Dex TCG** | Best Pokémon UX, JP sets, widgets | eBay = links, not aggregates | 4.7 | Study UX for §14; sell Seller Pro to Dex+ users |
| **DittoDex** | Fast scanner, hourly TCGplayer, free | No sold at scan | 4.9 | §15 killer feature: sold on confirm |
| **TCGDex** | Scanner + TCGplayer alerts | Alerts on listed, not sold | 5.0 | Sold-based alerts |
| **Pokellector** | Set checklist, legacy SEO | Blended rough pricing | 4.6 | Checklist in §14 or migration-only |
| **Pokellector / Dex** | Completion UX | — | 6.0 for checklist UI | Import CSV from Pokellector/TCGplayer |

**Tier-2 strategic conclusion:** Do **not** chase Collectr's multi-TCG or social on day one. Win **pricing truth** inside portfolio, then **scanner at scan** (§15).

### Tier 3–5 — Channels and adjacencies

| Competitor | Relationship | Impact action |
|------------|--------------|---------------|
| **Cardmarket / CardTrader** | Non-overlapping US v1 | Optional 2027+ EU price feed |
| **COMC** | Seller segment | "Price before you consign" + CSV export |
| **PSA** | Complementary | Raw comps; future raw→PSA 10 ROI (difficulty 7) |
| **CollX** | Scanner UX benchmark | Pokémon depth positioning |
| **Card Hedge** | Investor alerts | Transparent dual-source rows vs blended ROI |
| **Whatnot** | Sales channel | Hot 24 + export for show prep; no live streaming |
| **Market Movers** | Sports analog | Copy mover UX for personal dashboard |
| **Sortly** | Shop inventory | Shop tier replaces Sortly + 130point stack |

---

## Feature gap heatmap (all competitors)

Rows = strategic capabilities. Columns = competitor tier groups. Cell = **% of competitors in group lacking capability** (approximate from gap tables).

| Capability | Tier 1 (n=4) | Tier 2 (n=5) | Tier 3–5 (n=9) | **Your build priority** |
|------------|:------------:|:------------:|:--------------:|:-------------------------:|
| Per-finish eBay sold aggregates | 100% | 100% | 89% | ✅ Done — **market** |
| TCGplayer per-finish in same view | 75% | 40% | 78% | ✅ Done |
| Hot 24 global movers | 100% | 100% | 89% | ✅ Done |
| Automated catalog refresh | 75% | 100% | 67% | ✅ Done |
| Realtime sold push | 100% | 100% | 78% | ✅ Done |
| eBay BIN per finish | 100% | 100% | 67% | P4 |
| Collection + portfolio | 75% | 80% | 56% | P2 |
| Personal collection movers | 100% | 100% | 67% | P2 |
| Sold-based price alerts | 100% | 100% | 56% | P3 |
| History charts (multi-month) | 50% | 60% | 44% | P3 |
| Card OCR scanner | 75% | 100% | 67% | P6 |
| Sold comp **at scan confirm** | 100% | 100% | 78% | P6 — **unique** |
| Buylist / bulk export | 100% | 100% | 67% | P5 |
| Multi-TCG | 0% | 20% | N/A | Defer |

---

## Weighted opportunity scores (from competitor files)

Each competitor file ends with an average **feature gap resolution difficulty** (1=easy for you, 10=hard). **Lower score = easier for you to beat them.**

| Rank | Competitor | Avg difficulty | Interpretation |
|------|------------|:--------------:|----------------|
| 1 | 130point | 3.4 | **Easiest displacement** — MVP already covers gaps |
| 2 | COMC | 3.3 | Segment play, not product fight |
| 3 | Terapeak | 3.7 | Same as 130point for core comps |
| 4 | PriceCharting | 4.2 | Beat on freshness/finish; coexist on history |
| 5 | Collectr | 4.3 | Needs §14 portfolio |
| 6 | PSA | 4.6 | Complementary |
| 7 | CardTrader | 4.6 | Low overlap |
| 8 | Pokellector | 4.6 | Upgrade path via accuracy + UX |
| 9 | Cardmarket | 4.7 | US-only ignore EU v1 |
| 10 | Dex TCG | 4.7 | UX reference + Seller Pro upsell |
| 11 | Market Movers | 4.7 | Pokémon-only positioning |
| 12 | CollX | 4.25 | Pokémon positioning |
| 13 | Card Hedge | 4.25 | §14 + transparency |
| 14 | TCGplayer | 4.6 | Partner/complement |
| 15 | DittoDex | 4.9 | Needs §15 scanner |
| 16 | Sortly | 4.9 | Shop tier |
| 17 | TCGDex | 5.0 | Alerts differentiation |
| 18 | Whatnot | 5.3 | Prep workflow; hard data ingest (9) |

---

## Where to make market impact — detailed plays

### P0 — Seller Pro launch (0–3 months engineering)

**Problem owned:** Professional sellers pay with **time** (3–5 tabs) and **errors** (finish blindness).

**Evidence:** Terapeak + 130point + TCGplayer called out in every tier-1 file; avg gap difficulty **3.4–3.7** for core research features already implemented.

**Impact mechanics:**

- Replace 130point sessions for **daily** pricers (10–500 listings/week).
- Undercut Terapeak **for research-only** users ($12/mo vs ~$28 Store bundle).
- Side-by-side demo: Reverse Holo premium invisible in keyword search.

**Architecture implications for planning agent:**

| Workstream | Requirements |
|------------|--------------|
| **Auth & billing** | Supabase Auth public sign-up; Stripe tiers (Free/Pro/Shop); feature flags per tier |
| **API cost isolation** | `ebay_finding_budget` is global today — model per-tier caps or fair-use if abuse |
| **Observability** | Expose `cron_http_errors`, queue depth, budget % to admin; seller-facing "last updated" |
| **Rate limits** | No user-triggered sold refresh (single-writer invariant); optional `market_sold_force_enqueue` ops-only |
| **Onboarding** | Default landing: Hot 24 + search; card detail as hero |

**GTM channels:** eBay Pokémon seller forums, TCGplayer seller Discord, YouTube "how I price" creators.

**Success metrics:** Paid conversion from waitlist; DAU on Hot 24; card detail depth; churn vs Terapeak bundle.

---

### P1 — Public SEO price pages (1–2 months)

**Problem owned:** PriceCharting captures **intent traffic** ("charizard 199 price") with stale or finish-blind numbers.

**Evidence:** PriceCharting G9 broad focus; strong SEO in positioning table; your gap difficulty **2–4** for public pages on existing data.

**Impact mechanics:**

- Top-of-funnel **free** users → Collector Free → Pro upgrade.
- Long-tail SEO moat compounds (250k+ card URLs).

**Architecture implications:**

| Workstream | Requirements |
|------------|--------------|
| **SSR/SSG** | Public routes per `(card_id, finish?)` with canonical URLs; avoid leaking operator UI |
| **Caching** | CDN cache card pages; invalidate on Realtime or snapshot version |
| **Schema.org** | Product/Offer structured data where ToS allows |
| **Crawl budget** | Sitemap generation from catalog; prioritize hot movers + high tcgplayer volume |
| **Data freshness UI** | Show `updated_at`, sample_size, source attribution (TCGplayer vs eBay) |

**Do not:** Expose full comp refresh or internal queue controls publicly.

---

### P2 — Collector portfolio (§14, ~8–12 weeks phased)

**Problem owned:** Collectr/Dex users see **portfolio value without eBay sold truth**; personal movers use listed prices.

**Evidence:** Collectr G1–G2, Dex G1/G9, Pokellector G1–G2; business plan §14 maps to existing tables.

**Impact mechanics:**

- Second growth engine (35–40M collectors TAM vs smaller seller SAM).
- Organic sharing ("my biggest mover today") from §14 C6 later.
- **Refresh priority:** user-held cards → queue priority (feeds moat + retention).

**Architecture implications:**

| Component | Spec |
|-----------|------|
| **`user_collection_items`** | `user_id`, `pokemon_card_image_id`, `card_type` (finish enum), `quantity`, `condition`, `purchase_price_cents`, `created_at` |
| **Portfolio valuation** | Configurable blend: default `max(tcgplayer_market, ebay_sold_avg)` or user-selected; per-finish joins only |
| **Personal movers** | Nightly or rolling 24h delta from `market_sold_comp_snapshots` + `tcgplayer_price_snapshots` scoped to user's card IDs |
| **Queue integration** | On add to collection → `market_sold_enqueue(card_id, finish, priority_boost)` with rate limits per user tier |
| **RLS** | Strict `user_id` isolation; collection unreadable cross-tenant |
| **Import** | CSV + TCGplayer export parser (Pokellector migration path) |
| **Realtime** | Extend channels: `market_sold_comps` filtered to user's finishes |

**Phasing (from business plan):** C1 core → C2 value → C3 movers → C4 history/P&L → C5 alerts/priority.

**Competitive note:** Optional **set checklist** (Pokellector parity) is UX-heavy (difficulty ~6) — decide build vs import-only.

---

### P3 — Alerts + history charts (2–4 weeks each)

**Problem owned:** TCGDex/Card Hedge alert on **listed** price changes; sellers need **sold** and **velocity** signals.

**Architecture implications:**

| Feature | Data source | Design |
|---------|-------------|--------|
| **Sold threshold alert** | `market_sold_comp_snapshots` | Compare new snapshot to user threshold; debounce flapping |
| **TCGplayer delta alert** | `tcgplayer_price_snapshots` | Optional secondary channel |
| **Hot mover alert** | `dashboard_hot_movers` membership | "Card entered top 24" |
| **Charts** | Snapshots time-series | Card detail sparklines; retention policy by tier (7d free, 90d Pro) |
| **Delivery** | Email (Resend/Postmark) + web push later | User `alert_subscriptions` table |

**Differentiation:** Market copy: *"Alert when eBay **proves** a sale price shift — by finish."*

---

### P4 — BIN comps queue parity (~4–6 weeks)

**Problem owned:** Tier-1 G5 (BIN) flagged **partial** everywhere; completes arbitrage story (list above sold floor).

**Architecture implications:**

- Mirror sold architecture: queue table, dequeue worker, budget table for Browse API, hot-mover gating (per bin-comps plan in repo).
- **Single-writer** pattern for `market_rss_active_observations` or equivalent BIN table.
- Card detail: three rows per finish — TCGplayer | eBay sold | eBay BIN.

Reference: `docs/DATA_FLOWS.md` §3 (the `bin-comps-streamlining` plan was deleted 2026-07-25).

---

### P5 — Shop tier: export + buylist (4–8 weeks)

**Problem owned:** Sortly + spreadsheet + 130point at counter; COMC sellers pre-price manually.

**Architecture implications:**

| Feature | Spec |
|---------|------|
| **CSV export** | Filtered catalog query + user's collection; columns: identity, finishes, tcgplayer, sold, bin, deltas |
| **Buylist calculator** | Input list (scan/search) → offer % of chosen comp source per shop settings |
| **Multi-user** | Enterprise/Shop — `organization_id`, roles (difficulty ~7) |
| **No COMC API** | CSV bridge only |

**WTP:** $25/mo Shop tier justified if buylist saves **one bad buy-in per month**.

---

### P6 — Scanner §15 (3–6+ months)

**Problem owned:** DittoDex/CollX identify fast but show **TCGplayer only** at confirm; no hot-mover badge.

**Evidence:** DittoDex G1 avg resolution **6** for sold-at-scan; uncontested in market.

**Architecture implications:**

| Phase | Stack decision |
|-------|----------------|
| S1 | Reuse collection tables without vision |
| S2 | Barcode → sealed SKU in catalog |
| S3 | PWA camera → cloud OCR or on-device TFLite |
| S4 | Batch queue + holo heuristics + `dashboard_hot_movers` badge lookup |
| S5 | React Native if PWA latency fails |
| S6 | eBay draft export — OAuth, policy compliance |

**Critical API:** Scan confirm screen calls **read-only** `market_sold_comps` + TCGplayer — no per-scan Finding call (budget death).

---

## Positioning matrix (capabilities × competitors)

| Capability | You (now) | You (target) | 130point | Terapeak | PriceCharting | Collectr | Dex | DittoDex |
|------------|:---------:|:------------:|:--------:|:--------:|:-------------:|:--------:|:---:|:--------:|
| Per-finish eBay sold | ✅ | ✅ | ❌ | ❌ | ⚠️ | ❌ | ❌ | ❌ |
| TCGplayer per-finish | ✅ | ✅ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| eBay BIN per finish | ⚠️ | ✅ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Hot 24 (global) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Personal movers | ❌ | ✅ | ❌ | ❌ | ⚠️ | ✅* | ⚠️ | ❌ |
| Collection | ❌ | ✅ | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| Scanner | ❌ | ✅ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| Sold at scan | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Realtime sold | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Automated refresh | ✅ | ✅ | ❌ | ⚠️ | ⚠️ | ❌ | ❌ | ⚠️ |

*Collectr personal movers use TCGplayer-led pricing, not eBay sold deltas.

---

## Moat and risk register

### Durable advantages (encode in architecture reviews)

| Moat | Why competitors lag | Maintenance |
|------|---------------------|-------------|
| Finish-aware sold pipeline | Requires catalog + `tcgplayer_active_finishes()` + eBay query heuristics | Keep SQL/TS/`tcgFinishScope.ts` in sync |
| Hot-mover-prioritized queue | Ops: budget, leases, dead letter, pg_cron | Monitor `ebay_finding_budget`, `market_sold_finish_dead_letter` |
| Snapshot semantics | Cheaper history + "last checked" vs value change | Don't over-insert snapshots |
| Single-writer sold comps | Prevents duplicate/conflicting writes | CI grep guard per `ebay-sold-comps.mdc` |
| Catalog scale | 250k+ nightly tcgcsv | `tcgcsv_ingest_failed_groups`, retry edge fn |

### Top risks

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Collectr adds eBay sold | Medium | High | Depth: finish + automation + seller dashboard |
| eBay Terapeak improves TCG | Low–medium | Medium | Pokémon-native catalog + TCGplayer |
| tcgcsv/TCGplayer format change | Medium | High | Abstraction layer, alerts on ingest failure |
| eBay Finding API quota/cost | High | Medium | Budget table, batch size env tuning, cap hot enqueue |
| Scanner never ships | Medium | Medium | P0–P2 revenue not scanner-dependent |
| UX vs Dex | High | Medium | Don't launch collector UI without design pass |

---

## Pricing and packaging vs competitors

| Your tier (proposed) | Price | Undercuts / beats |
|----------------------|-------|-------------------|
| Free | $0 | 130point web (limited catalog/history) |
| Collector Pro | $8/mo | Collectr premium, Dex+, PriceCharting Pro |
| Seller Pro | $12/mo | 130point mobile mid-tier; research-only vs eBay Store $28 |
| Collector + Seller | $18/mo | Bundled Collectr + Terapeak mental stack |
| Shop | $25/mo | Sortly + manual tools; COMC prep |

**Value proof:** One avoided mis-price per month (e.g. RH vs Normal $3–$30+) pays for Pro.

---

## Architecture planning checklist (for downstream AI agent)

Use this section as the **non-negotiable input** when drafting system design.

### 1. Domain boundaries (keep separated)

```mermaid
flowchart TB
  subgraph ingest [Scheduled Ingest]
    tcgcsv[tcgcsv catalog sync]
    soldQ[sold comps queue worker]
    binQ[BIN comps queue worker]
    hot[hot movers recompute]
  end
  subgraph store [Postgres Supabase]
    catalog[pokemon_card_images]
    sold[market_sold_comps]
    snap[market_sold_comp_snapshots]
    bin[market BIN tables]
    dash[dashboard_hot_movers]
    queue[market_sold_finish_queue]
    budget[ebay_finding_budget]
  end
  subgraph app [Client Apps]
    admin[listing-admin React]
    public[public SEO pages]
    mobile[future PWA/RN scanner]
  end
  tcgcsv --> catalog
  soldQ --> sold
  soldQ --> snap
  queue --> soldQ
  dash --> queue
  budget --> soldQ
  catalog --> admin
  sold --> admin
  binQ --> bin
```

### 2. Tables likely net-new (roadmap)

| Table / object | Phase | Purpose |
|----------------|-------|---------|
| `user_collection_items` | P2 | Portfolio |
| `portfolio_snapshots` (optional MV) | P2 C4 | Value over time |
| `alert_subscriptions` | P3 | Threshold alerts |
| `organizations`, `organization_members` | P5 | Shop multi-user |
| `scan_sessions`, `scan_queue_items` | P6 | Scanner batch |
| Stripe `customers` mapping | P0 | Billing |

### 3. APIs / edge functions (existing + planned)

| Function | Status | Notes |
|----------|--------|-------|
| `market-sold-comps-queue-worker` | ✅ | Only sold writer |
| `market-comps-scheduled-ingest` | ✅ | BIN batch |
| `pokemon-card-images-ingest` | ✅ | Catalog |
| `tcgcsv-catalog-retry-failed` | ✅ | Resilience |
| `market-comps-card-fetch` | ✅ | On-demand BIN read path |
| Public read API or PostgREST | Planned | SEO + mobile; RLS for collections |
| Alert dispatcher cron | Planned | P3 |
| Scanner identify endpoint | Planned | P6 — vision vendor |

### 4. Tenancy & security model

- **Sold/BIN/catalog data:** global, read-only for authenticated users (tier-gated fields).
- **Collection/alerts:** RLS per `auth.uid()`.
- **Cron:** Vault secrets only; no user JWT on workers.
- **Force enqueue:** service_role ops only.

### 5. Non-goals (explicit)

- Marketplace checkout (TCGplayer competitor)
- Live streaming (Whatnot)
- Sports TCG (CollX)
- Auction-house sold ingest v1 (130point premium)
- Whatnot realized-price API (difficulty 9)

### 6. Suggested build sequence for architecture doc

```mermaid
gantt
    title Recommended product-engineering sequence
    dateFormat YYYY-MM
    section Revenue
    P0 SaaS billing auth           :a1, 2026-06, 2M
    P1 Public SEO pages             :a2, after a1, 2M
    section Expansion
    P4 BIN queue parity             :b1, 2026-06, 2M
    P3 Alerts and charts          :b2, after b1, 2M
    P2 Collector portfolio C1-C3  :c1, after a2, 3M
    section Shop
    P5 Export buylist             :d1, after c1, 2M
    section Differentiation
    P6 Scanner S1-S4              :e1, 2026-09, 6M
```

---

## Messaging cheat sheet (GTM)

| Audience | Lead | Proof point |
|----------|------|-------------|
| eBay seller | "Terapeak is a search box. We're a Pokémon dashboard." | Finish rows + Hot 24 |
| 130point user | "Stop crafting searches. Open the card." | Catalog + auto refresh |
| Collectr/Dex collector | "Portfolio value with eBay **sold** proof." | Sold vs market blend |
| Card shop | "Replace Sortly + spreadsheet pricing." | Buylist + scan (later) |
| Whatnot breaker | "Know what to rip before you go live." | Hot 24 + export |
| PriceCharting user | "Where it was vs where it is — by finish." | Snapshot charts + realtime |

---

## Appendix A — Full competitor index

| # | File | Tier | One-line | Avg gap difficulty |
|---|------|------|----------|:------------------:|
| 1 | [130point.md](./130point.md) | 1 | Free eBay sold search | 3.4 |
| 2 | [ebay-terapeak.md](./ebay-terapeak.md) | 1 | eBay native sold comps | 3.7 |
| 3 | [pricecharting.md](./pricecharting.md) | 1 | Historical charts + collection | 4.2 |
| 4 | [tcgplayer.md](./tcgplayer.md) | 1 | US marketplace anchor | 4.6 |
| 5 | [collectr.md](./collectr.md) | 2 | Multi-TCG portfolio | 4.3 |
| 6 | [dex-tcg.md](./dex-tcg.md) | 2 | Pokémon collector UX | 4.7 |
| 7 | [pokellector.md](./pokellector.md) | 2 | Set completion legacy | 4.6 |
| 8 | [dittodex.md](./dittodex.md) | 2 | Fast scanner + TCGplayer | 4.9 |
| 9 | [tcgdex-scanner.md](./tcgdex-scanner.md) | 2 | Scanner + alerts | 5.0 |
| 10 | [cardmarket.md](./cardmarket.md) | 3 | EU marketplace | 4.7 |
| 11 | [cardtrader.md](./cardtrader.md) | 3 | Global marketplace + API | 4.6 |
| 12 | [comc.md](./comc.md) | 3 | Consignment | 3.3 |
| 13 | [psa.md](./psa.md) | 4 | Graded ecosystem | 4.6 |
| 14 | [collx.md](./collx.md) | 4 | Sports scanner | 4.25 |
| 15 | [card-hedge.md](./card-hedge.md) | 4 | Investment analytics | 4.25 |
| 16 | [whatnot.md](./whatnot.md) | 5 | Live commerce | 5.3 |
| 17 | [market-movers.md](./market-movers.md) | 5 | Sports movers | 4.7 |
| 18 | [sortly.md](./sortly.md) | 5 | Generic inventory | 4.9 |

---

## Appendix B — Cross-reference to existing implementation docs

| Topic | Document |
|-------|----------|
| Sold comps pipeline | [`.cursor/rules/ebay-sold-comps.mdc`](../.cursor/rules/ebay-sold-comps.mdc) |
| Business model & §14–15 | [`BUSINESS_PLAN.md`](../BUSINESS_PLAN.md) |
| Competitor methodology | [`competitors/README.md`](./README.md) |

---

*Generated May 2026 from consolidated competitor analyses. Update this synthesis when adding competitors or shipping roadmap phases that change gap status.*
