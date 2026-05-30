# TCGplayer

## Overview

| Field | Detail |
|-------|--------|
| **Product** | TCGplayer.com marketplace + Seller Portal + collection tools |
| **URL** | https://www.tcgplayer.com |
| **Similarity tier** | **1 — Direct competitor** (primary US price reference + catalog) |
| **Primary user** | US Pokémon singles buyers and sellers; LGS inventory managers |
| **Pricing** | Free to browse; sellers pay ~10–15% commission; TCGplayer Pro subscription for sellers |
| **Platform** | Web + mobile app |

TCGplayer is the **price anchor** for US Pokémon singles. Nearly every competitor sources TCGplayer data (directly or via tcgcsv). TCGplayer itself is a **marketplace**, not a research aggregator — it shows listed/ market prices, not eBay sold truth, and it does not surface cross-market velocity signals.

---

## What they do well

- **Largest US singles liquidity** — deepest buyer pool for Pokémon; market price reflects real listing pressure.
- **Per-finish SKU structure** — Normal, Holo, Reverse Holo as separate product variants with distinct prices (when tcgcsv/sync captures them).
- **Seller tooling** — inventory sync, pricing rules, shipping presets, direct integration with storefronts.
- **Catalog completeness** — comprehensive product database with images, set info, and rarity.
- **Price Trends reports** — periodic seller blog posts + CSV downloads of top movers (manual, not live dashboard).
- **My Collection** — basic collection tracking tied to marketplace account.
- **Market Price algorithm** — considers recent sales on TCGplayer itself (not eBay).

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **No eBay sold comps** | Market Price reflects TCGplayer sales/listings only; eBay sold reality is invisible in-product. |
| G2 | **No eBay BIN comps** | Active eBay floor not shown alongside TCGplayer listed prices. |
| G3 | **Listed price ≠ sold price** | Market Price can diverge significantly from eBay completed sales on hot or illiquid cards. |
| G4 | **No cross-market hot-movers dashboard** | Price Trends is a periodic CSV/blog, not a live top-24 strip with eBay sold context. |
| G5 | **Seller-centric UX** | Research features are secondary to listing/buying; collectors hit friction. |
| G6 | **No finish-aware eBay aggregation** | Even if user checks eBay manually, TCGplayer doesn't aggregate sold data per finish. |
| G7 | **No scan-to-inventory with dual-market comps** | No native camera workflow showing TCGplayer + eBay sold at scan time. |
| G8 | **No personal portfolio movers** | My Collection shows value but not "biggest movers in *your* collection today" with eBay sold deltas. |
| G9 | **No realtime push on external market shifts** | Notifications are order/shipping focused, not market-intelligence focused. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | eBay sold comps per finish | **4** | Built; ongoing eBay API cost/ops |
| G2 | eBay BIN comps | **5** | Partial |
| G3 | Side-by-side TCGplayer vs eBay sold | **2** | Core MVP value prop |
| G4 | Live Hot 24 dashboard | **3** | Built from TCGplayer delta + sold context |
| G5 | Collector-first UX (Section 14) | **6** | New product surface |
| G6 | Finish-aware eBay search heuristics | **4** | Built in `ebay_market.ts` + finish scope |
| G7 | Scanner with dual-market price (Section 15) | **8** | ML + mobile |
| G8 | Personal collection movers | **5** | Aggregation on existing snapshots |
| G9 | Realtime + price alerts | **4** | Realtime built; alerts roadmap |

**Weighted opportunity score:** Medium (avg ~4.6) — we **complement** TCGplayer rather than replace it; our data layer sits on top of their catalog via tcgcsv.

---

## Positioning comparison

| Capability | TCGplayer | Our platform (now) | Our platform (roadmap) |
|------------|:---------:|:--------------------:|:----------------------:|
| US singles marketplace | ✅ Leader | ❌ | ❌ (not a marketplace) |
| TCGplayer market prices | ✅ Native | ✅ Via tcgcsv sync | ✅ |
| Per-finish pricing | ✅ | ✅ | ✅ |
| eBay sold comps | ❌ | ✅ | ✅ |
| eBay BIN comps | ❌ | ✅ | ✅ |
| Live hot movers | ⚠️ Periodic CSV | ✅ | ✅ |
| Sell on TCGplayer | ✅ | ❌ | ❌ |
| Collection + scanner | ⚠️ Basic | ❌ | ✅ Sections 14–15 |
| Realtime market push | ❌ | ✅ | ✅ |

---

## Strategic takeaway

**Position against TCGplayer as:** *"TCGplayer tells you the asking price. We tell you what it actually sells for on eBay — by finish — and what's moving right now."*

- **Critical framing:** We are **not** a marketplace competitor. We are the **research layer TCGplayer doesn't build**.
- **Data dependency:** tcgcsv sync is a strategic dependency — abstract parsing, monitor format changes, document fallback plan (see business plan risks).
- **Seller workflow:** future listing prep (2027) could pre-fill eBay drafts using our comps while TCGplayer remains the listing venue for US singles.
- **Partnership angle (long-term):** API/data licensing to LGS inventory tools that already integrate TCGplayer.

---

*Similarity: ★★★★★ (5/5) · Price anchor we integrate, not displace*
