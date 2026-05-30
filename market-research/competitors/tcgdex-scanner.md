# TCGDex (Scanner App)

## Overview

| Field | Detail |
|-------|--------|
| **Product** | TCGDex — TCG Card Value Scanner |
| **URL** | Google Play (com.jegulabs.tcg.pokemon.scanner) |
| **Similarity tier** | **2 — Collection + scanner hybrid** |
| **Primary user** | Pokémon collectors/traders wanting scan + alerts + portfolio |
| **Pricing** | Freemium with in-app purchases |
| **Platform** | Android primary (iOS availability varies) |

TCGDex is an **AI scanner + collection manager** with real-time TCGplayer value tracking, price alerts, set completion, and graded card support. It competes in the same space as DittoDex and Dex but with heavier emphasis on "investment insights" messaging.

---

## What they do well

- **AI card scanner** — trained on thousands of real card photos; works in poor lighting and angled shots.
- **Real-time value tracking** — TCGplayer-synced price changes with alert notifications.
- **Collection organization** — tags, quantities, sort by set/condition/value.
- **Set completion checklist** — progress toward 100% set completion.
- **Graded card support** — PSA, BGS, CGC entry with grade and serial.
- **Investment framing** — portfolio trend charts, top performers, market predictions messaging.
- **Fair trade comparison** — scan cards at trade time for TCGplayer value check.
- **Wishlist + duplicate tracking** — hunting list and trade stock separation.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **TCGplayer-only valuation source** | No eBay sold comp integration; alerts fire on listed/market price, not sold truth. |
| G2 | **No per-finish eBay sold averages** | Finish may be tracked in collection but sold comps not aggregated per finish from eBay. |
| G3 | **No eBay BIN comps** | Active eBay floor absent. |
| G4 | **No market-wide hot movers for sellers** | Investment trends are portfolio/card level, not top-24 market velocity dashboard. |
| G5 | **Alerts lack eBay sold triggers** | "Value changed" based on TCGplayer, not "eBay sold average moved X%". |
| G6 | **No seller bulk workflow** | No export, buylist, or listing prep for volume sellers. |
| G7 | **Scan confirm lacks dual-market comps** | Scanner → TCGplayer value; no eBay sold row on same screen. |
| G8 | **Pokémon-only but no deep finish sold pipeline** | Same category as us but without Finding API infrastructure. |
| G9 | **Smaller brand than Collectr/Dex** | Lower discoverability; less community momentum. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | eBay sold in valuation + alerts | **5** | Wire sold comps to alert engine |
| G2 | Per-finish sold rows | **3** | Built |
| G3 | BIN comps | **5** | In progress |
| G4 | Hot 24 dashboard | **3** | Built |
| G5 | Sold-based price alerts | **4** | Roadmap alerts on sold delta |
| G6 | Seller export/buylist | **6** | Roadmap |
| G7 | Scan + dual comps | **8** | Section 15 |
| G8 | Finish sold pipeline | **4** | Built |
| G9 | App Store marketing | **7** | GTM, not product engineering |

**Weighted opportunity score:** Medium (avg ~5.0) — feature gaps align with roadmap; TCGDex is a smaller competitor.

---

## Positioning comparison

| Capability | TCGDex | Our platform (now) | Our platform (roadmap) |
|------------|:------:|:--------------------:|:----------------------:|
| AI scanner | ✅ | ❌ | ✅ Section 15 |
| TCGplayer tracking | ✅ | ✅ | ✅ |
| eBay sold per finish | ❌ | ✅ | ✅ |
| Price alerts | ✅ TCGplayer | ❌ | ✅ Sold + TCGplayer |
| Set completion | ✅ | ❌ | ⚠️ Collector tier |
| Graded tracking | ✅ | ❌ | ⚠️ Condition tags |
| Hot movers (market) | ❌ | ✅ | ✅ |
| Investment charts | ✅ | ⚠️ Snapshots | ✅ Section 14 C4 |
| Seller tools | ❌ | ✅ | ✅ |

---

## Strategic takeaway

**Position against TCGDex as:** *"TCGDex alerts you when TCGplayer moves. We alert you when eBay *proves* a sale price shift — by finish — and show you the whole market's hottest cards."*

- **Alert differentiation:** sold-comp-based alerts (our roadmap) are more trustworthy for sell decisions than market price alerts.
- **Low competitive urgency:** smaller user base than Collectr/Dex; monitor but don't over-index.

---

*Similarity: ★★★☆☆ (3/5) · Scanner + alerts; TCGplayer-only pricing*
