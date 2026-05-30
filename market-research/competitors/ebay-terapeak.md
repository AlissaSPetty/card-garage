# eBay Terapeak

## Overview

| Field | Detail |
|-------|--------|
| **Product** | Terapeak Product Research (eBay Seller Hub) |
| **URL** | https://www.ebay.com/sh/research |
| **Similarity tier** | **1 — Direct competitor** (eBay-native sold comp research) |
| **Primary user** | eBay sellers optimizing listings, pricing, and sourcing |
| **Pricing** | Bundled with eBay Store subscription (~$27.95/mo Starter Store and up) or standalone Terapeak access depending on region/plan |
| **Platform** | Web (eBay Seller Hub); limited mobile |

Terapeak is eBay's first-party sold-listings research tool. It is the incumbent comp source for millions of eBay sellers. For Pokémon TCG, it suffers from the same structural limitation as all keyword-based sold search: holos, reverse holos, and normals are not first-class data dimensions.

---

## What they do well

- **Authoritative eBay sold data** — direct access to eBay's completed listings database; no third-party scraping risk.
- **Seller workflow integration** — research → list on eBay without leaving the ecosystem.
- **Search filters** — category, condition, format, date range, price range; good for broad comp sweeps.
- **Listing performance metrics** — sell-through rate, average sold price, total sellers (category-level).
- **Trusted by eBay sellers** — default comp tool; low adoption friction for existing Store subscribers.
- **No separate API quota concerns** — included in seller subscription.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **No Pokémon finish taxonomy** | Searches return mixed finishes; user must add keywords ("reverse holo", "holo") manually per query. |
| G2 | **No TCGplayer market context** | Terapeak shows eBay only; TCGplayer listed/market prices — the US baseline for singles — require a separate tool. |
| G3 | **No card-level catalog** | No concept of "this specific Charizard ex #199"; research is keyword-driven, not catalog-driven. |
| G4 | **No pre-aggregated sold averages** | User interprets raw sold listings; no maintained `(card, finish) → average + sample size` table. |
| G5 | **No market velocity dashboard** | No "top 24 movers today" across the Pokémon catalog. |
| G6 | **eBay seller lock-in** | Requires eBay seller account; useless for collectors, shop buyers, or TCGplayer-only sellers. |
| G7 | **No realtime price push** | Static research sessions; no live updates when comps change on a watched card. |
| G8 | **Clunky UX for high-volume singles pricing** | Pricing 100 cards = 100 Terapeak searches; no batch or inventory-linked workflow. |
| G9 | **No collection / inventory / scanner** | Pure research; no portfolio or scan-to-price workflow. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | Finish-aware sold comps + `tcgplayer_active_finishes()` | **3** | Built; ongoing finish-sync trigger maintenance |
| G2 | Unified TCGplayer + eBay detail page | **2** | MVP complete |
| G3 | 250k+ card catalog with set/number/rarity | **2** | Built via tcgcsv nightly sync |
| G4 | `market_sold_comps` aggregated averages | **4** | Built; queue worker + budget management is ops-heavy |
| G5 | `dashboard_hot_movers` strip | **3** | Built; tied to TCGplayer delta |
| G6 | Standalone SaaS (no eBay seller account required) | **4** | Auth + Stripe launch work |
| G7 | Supabase Realtime on `market_sold_comps` | **3** | Built on dashboard + card detail |
| G8 | Bulk export + future buylist calculator | **5** | CSV export moderate; buylist calc new |
| G9 | Collector + scanner (Sections 14–15) | **7** | Scanner is highest-effort gap fill |

**Weighted opportunity score:** Medium-low (avg ~3.7) — core research gaps already solved; Terapeak's moat is eBay distribution, not product depth.

---

## Positioning comparison

| Capability | Terapeak | Our platform (now) | Our platform (roadmap) |
|------------|:--------:|:--------------------:|:----------------------:|
| eBay sold data | ✅ Native | ✅ Finding API | ✅ + priority queue |
| Pre-aggregated sold averages | ❌ | ✅ | ✅ |
| Per-finish comps | ❌ | ✅ | ✅ |
| TCGplayer integration | ❌ | ✅ | ✅ |
| Hot movers | ❌ | ✅ | ✅ + personal |
| Requires eBay seller account | ✅ | ❌ | ❌ |
| List directly on eBay | ✅ | ❌ | ⚠️ Listing prep (2027) |
| Realtime comp updates | ❌ | ✅ | ✅ |
| Collection / scanner | ❌ | ❌ | ✅ |

---

## Strategic takeaway

**Position against Terapeak as:** *"Terapeak is eBay's search box. We're the Pokémon pricing dashboard — finish-aware, TCGplayer-aware, always fresh."*

- **Target users:** sellers who already pay for eBay Store but still open TCGplayer + 130point daily (paying twice for incomplete data).
- **Pricing wedge:** $12/mo Pro undercuts the effective cost of a Store subscription for users who only need research, not eBay storefront features.
- **Risk:** eBay could improve Terapeak's TCG taxonomy or bundle deeper TCGplayer data — monitor eBay seller product releases.
- **Do not claim:** "more eBay data than Terapeak" — claim **better structured Pokémon data from the same source**.

---

*Similarity: ★★★★★ (5/5) · Incumbent for eBay seller comp workflow*
