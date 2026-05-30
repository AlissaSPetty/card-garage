# Collectr

## Overview

| Field | Detail |
|-------|--------|
| **Product** | Collectr — TCG Collector App |
| **URL** | https://www.getcollectr.com |
| **Similarity tier** | **2 — Collection + pricing hybrid** |
| **Primary user** | Multi-TCG collectors tracking portfolio value across Pokémon, MTG, Lorcana, etc. |
| **Pricing** | Free tier; in-app purchases for unlimited scanning, exports, premium filters |
| **Platform** | iOS + Android native apps (2M+ claimed users) |

Collectr is the dominant **portfolio-style** TCG collector app. It values collections using a large product database (~200k–1M SKUs claimed) and shows portfolio gains/losses. It is the closest existing product to our planned Section 14 (Collector Portfolio App) — but it leads with TCGplayer-style valuations, not eBay sold truth per finish.

---

## What they do well

- **Multi-TCG support** — Pokémon, MTG, Yu-Gi-Oh!, Lorcana, One Piece, Funko, and 15+ other categories in one app.
- **Portfolio valuation** — instant total collection value with biggest gainers/losers in the portfolio.
- **Raw + graded + sealed** — tracks slabs (PSA/BGS/CGC) and sealed product alongside raw singles.
- **Market trends in portfolio** — "biggest movers in your collection" is a headline feature (TCGplayer-led pricing).
- **Multi-currency** — display value in fiat and crypto.
- **Social features** — collection sharing, social updates, compare grades view.
- **Scale / brand** — 2M+ users, 4.9 App Store rating, strong App Store SEO for "TCG collection tracker".
- **Card scanning** — premium unlimited scanning for adding cards quickly.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **No eBay sold comps per finish** | Portfolio value driven by marketplace listed/market prices, not eBay completed sales. |
| G2 | **No unified TCGplayer + eBay research view** | No per-card detail showing both sources side-by-side. |
| G3 | **No global hot-movers research dashboard** | Portfolio movers yes; market-wide top-24 velocity strip for sellers no. |
| G4 | **Finish granularity on eBay sold** | Even if eBay links exist, no maintained sold averages split Normal/Holo/RH. |
| G5 | **Seller workflow gaps** | No bulk pricing export, buylist calculator, or listing prep for eBay sellers. |
| G6 | **No eBay BIN comps** | Active eBay floor not integrated per finish. |
| G7 | **No scan-time dual-market comps** | Scanner adds to collection; doesn't show eBay sold vs TCGplayer at confirm screen (our Section 15 vision). |
| G8 | **No realtime push on eBay sold comp changes** | Price updates follow Collectr's data refresh cycle, not live sold-comp deltas. |
| G9 | **Multi-TCG breadth over Pokémon depth** | Pokémon finish logic and eBay search heuristics not as deep as a Pokémon-only tool. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | eBay sold per finish in collection value | **4** | Data exists; wire to portfolio aggregation |
| G2 | Unified card detail page | **2** | Built |
| G3 | Global Hot 24 seller dashboard | **3** | Built |
| G4 | Finish-aware sold comp model | **3** | Built |
| G5 | Seller Pro: export, buylist, listing prep | **6** | Export easy; listing prep hard |
| G6 | BIN comps | **5** | In progress |
| G7 | Scanner with sold+TCGplayer at scan | **8** | Section 15 |
| G8 | Realtime sold comp push to collection view | **5** | Extend Realtime to user portfolio |
| G9 | Pokémon-only finish scope depth | **3** | Already built; maintenance burden |

**Weighted opportunity score:** Medium (avg ~4.3) — beat Collectr on **pricing truth** for sellers; match on portfolio over time.

---

## Positioning comparison

| Capability | Collectr | Our platform (now) | Our platform (roadmap) |
|------------|:--------:|:--------------------:|:----------------------:|
| Collection tracking | ✅ Strong | ❌ | ✅ Section 14 |
| Portfolio value | ✅ | ❌ | ✅ |
| Personal biggest movers | ✅ | ❌ | ✅ Section 14 C3 |
| eBay sold per finish | ❌ | ✅ | ✅ in portfolio |
| TCGplayer per finish | ✅ | ✅ | ✅ |
| Global hot movers (seller) | ❌ | ✅ | ✅ |
| Multi-TCG | ✅ 15+ games | ❌ | ⚠️ 2027 |
| Card scanner | ✅ Premium | ❌ | ✅ Section 15 |
| Graded slab tracking | ✅ | ❌ | ⚠️ Condition tags only initially |
| Social sharing | ✅ | ❌ | ⚠️ Section 14 C6 |

---

## Strategic takeaway

**Position against Collectr as:** *"Collectr tracks what TCGplayer thinks your cards are worth. We track what eBay proves they sell for — by finish — and show you what's moving in the market and in your collection."*

- **Dual-tier strategy:** Collector Pro ($8) undercuts Collectr premium while offering **eBay sold truth** they lack.
- **Bundle:** Collector + Seller ($18) for users who both collect and flip — Collectr has no seller research dashboard.
- **Long-term risk:** Collectr adds eBay sold integration — our moat is finish-aware aggregation + automated queue, not the collection UI alone.
- **Where Collectr wins:** multi-TCG, graded slabs, social, native app maturity — don't compete on day one.

---

*Similarity: ★★★★☆ (4/5) · Closest collector-app analog; weaker on eBay sold research*
