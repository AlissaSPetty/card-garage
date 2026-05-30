# PriceCharting

## Overview

| Field | Detail |
|-------|--------|
| **Product** | PriceCharting.com |
| **URL** | https://www.pricecharting.com |
| **Similarity tier** | **1 — Direct competitor** (historical pricing + collection tracking) |
| **Primary user** | Collectors and resellers across video games, TCG, and sealed product |
| **Pricing** | Free with ads; PriceCharting Pro ~$6/mo (ad-free, collection features, price history) |
| **Platform** | Web + mobile-friendly site; limited app presence |

PriceCharting is a long-running price guide that aggregates eBay sold data into historical charts. It covers Pokémon alongside many other categories. It is often the second tab collectors open after TCGplayer. Finish granularity for modern Pokémon sets is limited compared to what a purpose-built TCG tool can offer.

---

## What they do well

- **Historical price charts** — years of sold-price history per SKU; excellent for long-term trend analysis.
- **Multi-category coverage** — Pokémon, MTG, Yu-Gi-Oh!, video games, comics, sealed product in one site.
- **Collection tracking** — log owned items, see portfolio value, track gains over time (Pro).
- **Sealed product pricing** — strong sealed SKU coverage; useful for booster box investors.
- **Free tier is generous** — quick price lookups without subscription; strong SEO (ranks for "[card name] price").
- **API access** — developer API for integrations and bulk lookups.
- **Graded price columns** — PSA 8/9/10 price columns for many cards (where data density supports it).

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **Weak modern Pokémon finish split** | Often one price row per card; Reverse Holo vs Holo vs Normal not consistently separated for SV-era sets. |
| G2 | **No live TCGplayer market/low/direct per finish** | PriceCharting is eBay-sold-centric; TCGplayer listed prices are not shown side-by-side. |
| G3 | **Slow update cadence** | Daily or slower aggregation; not suited for intraday spike detection on hot cards. |
| G4 | **No velocity / hot-movers dashboard** | No curated "biggest movers today" for Pokémon; user browses individual charts. |
| G5 | **No eBay BIN (active listing) comps** | Sold-focused; active market floor not paired per finish. |
| G6 | **Generic UX for professional sellers** | Collector-oriented browse; no seller workflow (bulk export, buylist calc, listing prep). |
| G7 | **No card scanner with comp-at-scan** | Manual search only; no camera → catalog → price pipeline. |
| G8 | **No realtime push updates** | Page refresh model; no WebSocket price deltas on watched cards. |
| G9 | **Broad focus dilutes Pokémon depth** | Video game SKUs get equal engineering attention; Pokémon finish taxonomy is not first-class. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | Per-finish sold + TCGplayer finish scope | **3** | Core differentiator; already built |
| G2 | TCGplayer + eBay unified card detail | **2** | MVP |
| G3 | pg_cron queue + hot-mover priority refresh | **5** | Built but ops-sensitive (eBay budget) |
| G4 | Hot 24 movers strip | **3** | Built |
| G5 | BIN comps via Browse API | **5** | Partial; queue plan in progress |
| G6 | Seller Pro tier: CSV export, buylist calc | **5** | Export easy; buylist moderate |
| G7 | Inventory scanner (Section 15) | **8** | ML/OCR + mobile |
| G8 | Supabase Realtime | **3** | Built |
| G9 | Pokémon-only catalog depth (250k+ cards) | **4** | Built; ongoing tcgcsv maintenance |

**Weighted opportunity score:** Medium (avg ~4.2) — beat PriceCharting on freshness and finish depth; they win on history length and multi-category SEO.

---

## Positioning comparison

| Capability | PriceCharting | Our platform (now) | Our platform (roadmap) |
|------------|:-------------:|:--------------------:|:----------------------:|
| eBay sold history (years) | ✅ Strong | ⚠️ Snapshots growing | ✅ Expand snapshot retention |
| Per-finish modern Pokémon | ⚠️ Partial | ✅ | ✅ |
| TCGplayer per-finish | ❌ | ✅ | ✅ |
| Hot movers dashboard | ❌ | ✅ | ✅ + personal |
| Collection tracking | ✅ Pro | ❌ | ✅ Section 14 |
| Sealed product | ✅ | ⚠️ Catalog-dependent | ✅ |
| Card scanner | ❌ | ❌ | ✅ Section 15 |
| Free SEO price pages | ✅ Strong | Planned | ✅ Public card pages |
| Multi-TCG | ✅ Many | ❌ Pokémon only | ⚠️ 2027 expansion |

---

## Strategic takeaway

**Position against PriceCharting as:** *"PriceCharting shows you where a card *was*. We show you where it is *right now* — by finish, across TCGplayer and eBay — and what's moving fastest today."*

- **Coexistence strategy:** collectors may keep PriceCharting for 5-year charts; we win the **daily pricing decision**.
- **SEO play:** public per-card price pages (roadmap) compete directly with PriceCharting's long-tail traffic.
- **Collector tier:** portfolio + personal movers (Section 14) directly targets PriceCharting Pro subscribers who want fresher, finish-aware data.

---

*Similarity: ★★★★☆ (4/5) · Strong on history/collection; weak on Pokémon finish + velocity*
