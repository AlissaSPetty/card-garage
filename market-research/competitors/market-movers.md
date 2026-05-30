# Market Movers

## Overview

| Field | Detail |
|-------|--------|
| **Product** | Market Movers (marketmoversapp.com) |
| **URL** | https://www.marketmoversapp.com |
| **Similarity tier** | **5 — Tangential** (sports-first price charts + movers) |
| **Primary user** | Sports card investors and sellers tracking price trends |
| **Pricing** | Subscription tiers; limited free access |
| **Platform** | Web + app |

Market Movers is a **price chart and mover tracking** product primarily for sports cards. It is conceptually similar to our Hot 24 movers idea but sports-focused, without Pokémon finish taxonomy or eBay sold aggregation per finish.

---

## What they do well

- **Price charts** — visual historical trends for tracked cards.
- **Biggest movers lists** — daily/weekly gainers and losers (sports SKUs).
- **Watchlists** — track cards of interest with alert potential.
- **Clean chart UX** — investor-friendly presentation.
- **Established in sports** — known in sports card Twitter/Discord circles.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **Pokémon not first-class** | Sports-centric catalog and comp sources. |
| G2 | **No per-finish Normal/Holo/RH model** | Sports parallels ≠ Pokémon finishes. |
| G3 | **No TCGplayer integration** | US Pokémon anchor price absent. |
| G4 | **No structured eBay sold averages per finish** | Charts from their data sources, not our `market_sold_comps` model. |
| G5 | **No eBay BIN comps** | Active floor not paired. |
| G6 | **No collection + scanner** | Charts/watchlists only. |
| G7 | **No automated pg_cron refresh queue** | Different data pipeline architecture. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | Pokémon-only catalog | **4** | Built |
| G2 | Finish scope model | **4** | Built |
| G3 | TCGplayer sync | **4** | Built via tcgcsv |
| G4 | eBay sold per finish | **4** | Built |
| G5 | BIN comps | **5** | In progress |
| G6 | Collection + scanner | **7** | Sections 14–15 |
| G7 | Queue + budget pipeline | **5** | Built |

**Weighted opportunity score:** Low direct competition (avg ~4.7) — Market Movers is a **conceptual analog**, not a Pokémon threat.

---

## Positioning comparison

| Capability | Market Movers | Our platform (now) | Our platform (roadmap) |
|------------|:-------------:|:--------------------:|:----------------------:|
| Price charts | ✅ Sports | ⚠️ Snapshots | ✅ Full charts |
| Biggest movers | ✅ Sports | ✅ Pokémon Hot 24 | ✅ + personal |
| Pokémon per-finish | ❌ | ✅ | ✅ |
| TCGplayer | ❌ | ✅ | ✅ |
| eBay sold per finish | ❌ | ✅ | ✅ |
| Collection | ❌ | ❌ | ✅ Section 14 |

---

## Strategic takeaway

**Position relative to Market Movers:** *"Market Movers for sports. We're Market Movers for Pokémon — with finish-level eBay sold truth and TCGplayer in one view."*

- **Feature inspiration:** their mover UX is a reference for Section 14 personal movers dashboard.
- **No direct user overlap** in v1 — sports collectors are a different GTM channel.

---

*Similarity: ★★☆☆☘ (2/5) · Conceptual analog; sports-only*
