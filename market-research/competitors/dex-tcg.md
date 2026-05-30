# Dex TCG (Dex)

## Overview

| Field | Detail |
|-------|--------|
| **Product** | Dex — for TCG Collectors |
| **URL** | https://dextcg.app |
| **Similarity tier** | **2 — Collection + pricing hybrid** (Pokémon-first) |
| **Primary user** | Pokémon TCG collectors; Pokédex-style set completion |
| **Pricing** | Free core; Dex+ ~$3.99/mo or similar (all marketplaces, scanner, widgets) |
| **Platform** | iOS, Android, Web |

Dex is a **Pokémon-native** collector app with a polished Pokédex UX. It displays prices from multiple marketplaces (TCGplayer, Cardmarket, eBay links, Yuyutei, etc.) but does not aggregate eBay **sold** comps into finish-level averages. It is a strong reference for collector UX patterns.

---

## What they do well

- **Pokémon-first design** — Pokédex metaphor, set completion, beautiful card presentation; best-in-class collector UX for Pokémon.
- **Multi-marketplace price display** — TCGplayer, Cardmarket, eBay, Yuyutei, Clabo, Fullcomp in Dex+ tier.
- **International + Japanese sets** — English, Japanese, and Chinese expansions; broader regional coverage than US-only tools.
- **Camera scanner (iOS)** — scan cards into collection; premium feature in Dex+.
- **Collection analytics** — estimated value, completion %, most expensive cards, distribution stats.
- **Affordable premium** — ~$4/mo undercuts Collectr and 130point mobile tiers.
- **Widgets** — iOS home screen / lock screen widgets for collection stats.
- **Free tier is generous** — unlimited cards, 2 marketplaces on free tier.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **eBay prices are links/display, not sold aggregates** | Shows eBay marketplace references, not computed sold averages per finish from completed listings. |
| G2 | **No per-finish eBay sold comp table** | Normal/Holo/RH not maintained as separate sold-comp rows with sample size. |
| G3 | **No seller research dashboard** | No hot-movers strip, no bulk pricing workflow for professional sellers. |
| G4 | **No eBay BIN structured comps** | Active listing floor not aggregated per finish alongside sold. |
| G5 | **No automated price refresh queue** | Prices pulled from partner sources on their cadence; no hot-mover-prioritized eBay Finding pipeline. |
| G6 | **Scanner lacks comp-at-scan for eBay sold** | Scanner identifies card; doesn't show finish-specific eBay sold average on confirm screen. |
| G7 | **No realtime sold-comp push** | Standard app refresh model. |
| G8 | **No buylist / shop / bulk export tools** | Collector-focused; card shops underserved. |
| G9 | **Personal movers lack eBay sold delta** | Collection stats use marketplace estimates, not sold-comp snapshot deltas. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | `market_sold_comps` aggregated sold averages | **4** | Built |
| G2 | Per-finish sold rows | **3** | Built |
| G3 | Hot 24 seller dashboard | **3** | Built |
| G4 | BIN comps | **5** | In progress |
| G5 | pg_cron queue + budget | **5** | Built; ops |
| G6 | Scanner + sold at scan | **8** | Section 15 |
| G7 | Realtime push | **3** | Built |
| G8 | Shop tier buylist/export | **6** | Roadmap |
| G9 | Personal movers with sold deltas | **5** | Section 14 C3 |

**Weighted opportunity score:** Medium (avg ~4.7) — Dex wins UX; we win **sold-price truth + seller workflow**.

---

## Positioning comparison

| Capability | Dex TCG | Our platform (now) | Our platform (roadmap) |
|------------|:-------:|:--------------------:|:----------------------:|
| Pokémon-native UX | ✅ Excellent | ⚠️ Operator UI | ✅ Collector polish needed |
| Multi-marketplace display | ✅ Dex+ | ⚠️ US-focused | ⚠️ EU later |
| eBay sold aggregates per finish | ❌ | ✅ | ✅ |
| TCGplayer per finish | ✅ | ✅ | ✅ |
| Hot movers (market) | ❌ | ✅ | ✅ |
| Collection + scanner | ✅ | ❌ | ✅ Sections 14–15 |
| Japanese sets | ✅ | ⚠️ Catalog-dependent | ⚠️ Expand catalog |
| Seller tools | ❌ | ✅ Research | ✅ + export/listing |
| Realtime sold updates | ❌ | ✅ | ✅ |

---

## Strategic takeaway

**Position against Dex as:** *"Dex is the beautiful Pokédex. We're the pricing engine — eBay sold truth by finish, live movers, and seller-grade research behind the same collection."*

- **UX lesson:** Study Dex's set-completion and scanner flows when building Section 14–15; don't reinvent collector UX from scratch.
- **Pricing wedge:** Dex+ users who sell cards need our Seller Pro tier for eBay sold comps.
- **Regional gap:** Dex covers JP/EU marketplaces; we are US-first (TCGplayer + eBay US) — document roadmap for Cardmarket integration if expanding EU.

---

*Similarity: ★★★★☆ (4/5) · Best Pokémon collector UX; no sold-comp engine*
