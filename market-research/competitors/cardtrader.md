# CardTrader

## Overview

| Field | Detail |
|-------|--------|
| **Product** | CardTrader — global TCG marketplace + Blueprint catalog |
| **URL** | https://www.cardtrader.com |
| **Similarity tier** | **3 — Marketplace platform** |
| **Primary user** | Global TCG sellers; Blueprint API consumers |
| **Pricing** | Free to browse; seller fees; Blueprint API for developers |
| **Platform** | Web + API |

CardTrader operates a global marketplace and **Blueprint** — a canonical card catalog API used by some third-party apps. It is infrastructure-adjacent rather than a pricing research dashboard.

---

## What they do well

- **Blueprint catalog API** — structured card IDs, images, metadata; developer-friendly.
- **Global marketplace** — buy/sell across regions; alternative to TCGplayer in some EU markets.
- **Zero marketplace fee promotions** — periodic seller incentives.
- **Cart optimizer** — finds cheapest combination of sellers for a want list.
- **API ecosystem** — integrations for deck builders and collection apps.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **No eBay sold comp aggregation** | Marketplace prices, not eBay completed sales per finish. |
| G2 | **No TCGplayer + eBay unified research view** | Single-marketplace focus. |
| G3 | **No hot-movers velocity dashboard** | No top-24 market signal product. |
| G4 | **No finish-aware eBay sold pipeline** | Blueprint has card identity; no sold comp engine attached. |
| G5 | **No collector portfolio with sold-based value** | Cart/want list, not portfolio analytics with eBay truth. |
| G6 | **No scan-to-inventory with comps** | Not a scanner product. |
| G7 | **Smaller US Pokémon liquidity than TCGplayer** | US sellers still anchor on TCGplayer + eBay. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | eBay sold per finish | **4** | Built |
| G2 | TCGplayer + eBay detail | **2** | Built |
| G3 | Hot 24 dashboard | **3** | Built |
| G4 | Finish sold pipeline | **3** | Built |
| G5 | Collector portfolio | **6** | Section 14 |
| G6 | Scanner | **8** | Section 15 |
| G7 | Blueprint catalog integration | **6** | Optional alternate catalog source |

**Weighted opportunity score:** Low overlap (avg ~4.6) — CardTrader users who sell on eBay still need our research layer.

---

## Positioning comparison

| Capability | CardTrader | Our platform (now) | Our platform (roadmap) |
|------------|:----------:|:--------------------:|:----------------------:|
| Marketplace | ✅ | ❌ | ❌ |
| Catalog API | ✅ Blueprint | ✅ tcgcsv | ✅ |
| eBay sold per finish | ❌ | ✅ | ✅ |
| TCGplayer prices | ❌ | ✅ | ✅ |
| Research dashboard | ❌ | ✅ | ✅ |

---

## Strategic takeaway

**Position relative to CardTrader:** Non-competing — we could **consume Blueprint** as an alternate catalog source (difficulty 6) but our moat is **eBay sold aggregation**, which CardTrader doesn't offer.

---

*Similarity: ★★☆☆☆ (2/5) · Marketplace + API; not research-focused*
