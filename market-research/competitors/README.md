# Competitive Landscape — TCG Card Research & Pricing Platform

This directory contains structured competitor analyses for the product described in [`BUSINESS_PLAN.md`](../BUSINESS_PLAN.md). Files are ordered **most similar → least similar** to our platform's core value proposition: **finish-aware, multi-source (TCGplayer + eBay sold + BIN) market intelligence with velocity signals, automated refresh, and future collection/inventory surfaces.**

**Consolidated synthesis (architecture / strategy handoff):** [`COMPETITIVE_MARKET_SYNTHESIS.md`](./COMPETITIVE_MARKET_SYNTHESIS.md) — gap heatmaps, priority plays P0–P6, moat/risk register, and build-sequence checklist for downstream planning.

---

## Methodology

Each competitor file follows the same structure:

1. **Overview** — product, URL, similarity tier, primary user
2. **What they do well** — strengths worth respecting
3. **Product gaps** — unmet needs our platform can address
4. **Feature gap resolution scale (1–10)** — difficulty for **our application** to implement the feature that fills each gap
   - **1–3:** Low — mostly UI, wiring existing data, or config
   - **4–6:** Medium — new product surface on existing infrastructure
   - **7–8:** High — significant engineering (ML, mobile native, integrations)
   - **9–10:** Very high — major platform bet or external dependency risk
5. **Positioning comparison** — side-by-side vs. our roadmap
6. **Strategic takeaway** — how to win against this competitor

---

## Similarity tiers

| Tier | Description | Competitors |
|------|-------------|-------------|
| **1** | Direct market-pricing / sold-comp research tools | 130point, eBay Terapeak, PriceCharting, TCGplayer |
| **2** | Collection + pricing hybrids (Pokémon-focused) | Collectr, Dex TCG, Pokellector, DittoDex, TCGDex |
| **3** | Marketplace platforms (pricing is secondary) | Cardmarket, CardTrader, COMC |
| **4** | Graded/slab or cross-category scanner tools | PSA, CollX, Card Hedge |
| **5** | Tangential (live commerce, sports-first, generic inventory) | Whatnot, Market Movers, Sortly |

---

## Competitor index (most → least similar)

| # | File | Tier | One-line summary |
|---|------|------|------------------|
| 1 | [130point.md](./130point.md) | 1 | Free eBay sold search; no finish split, no TCGplayer |
| 2 | [ebay-terapeak.md](./ebay-terapeak.md) | 1 | Native eBay sold comps; seller-locked, no finish awareness |
| 3 | [pricecharting.md](./pricecharting.md) | 1 | Historical charts + collection; weak eBay finish granularity |
| 4 | [tcgplayer.md](./tcgplayer.md) | 1 | Largest US marketplace; listed prices only, no eBay sold |
| 5 | [collectr.md](./collectr.md) | 2 | Multi-TCG portfolio app; TCGplayer-led, no eBay sold per finish |
| 6 | [dex-tcg.md](./dex-tcg.md) | 2 | Pokémon collector app; multi-marketplace display, no sold aggregation |
| 7 | [pokellector.md](./pokellector.md) | 2 | Set-completion tracker; basic pricing, dated UX |
| 8 | [dittodex.md](./dittodex.md) | 2 | Fast scanner + TCGplayer hourly; no eBay sold at scan |
| 9 | [tcgdex-scanner.md](./tcgdex-scanner.md) | 2 | AI scanner + alerts; TCGplayer-only valuation |
| 10 | [cardmarket.md](./cardmarket.md) | 3 | EU marketplace leader; no US eBay/TCGplayer unified view |
| 11 | [cardtrader.md](./cardtrader.md) | 3 | Global marketplace + blueprint; no research dashboard |
| 12 | [comc.md](./comc.md) | 3 | Consignment marketplace; no open pricing research tool |
| 13 | [psa.md](./psa.md) | 4 | Graded pop + cert verify; no raw/finish market comps |
| 14 | [collx.md](./collx.md) | 4 | Sports-first scanner; Pokémon secondary, no finish sold comps |
| 15 | [card-hedge.md](./card-hedge.md) | 4 | Investment analytics; graded/sports skew, no Pokémon finish model |
| 16 | [whatnot.md](./whatnot.md) | 5 | Live auction commerce; no catalog research layer |
| 17 | [market-movers.md](./market-movers.md) | 5 | Sports price charts; no Pokémon finish or eBay sold queue |
| 18 | [sortly.md](./sortly.md) | 5 | Generic inventory; no TCG pricing intelligence |

---

## Our positioning thesis (cross-competitor)

```text
                    RESEARCH DEPTH
                         ▲
                         │
         130point ●      │      ● Our Platform (target)
         Terapeak ●      │         (finish-aware + velocity +
                         │          TCGplayer + eBay unified)
    PriceCharting ●      │
                         │
    ─────────────────────┼──────────────────────► COLLECTION / INVENTORY
                         │
         TCGplayer ●     │     ● Collectr
                         │     ● Dex / Pokellector
                         │     ● DittoDex / TCGDex
                         │
                         ▼
                    COMMERCE / MARKETPLACE
              Cardmarket ●  CardTrader ●  COMC ●  Whatnot ●
```

**White space:** Upper-right quadrant — deep multi-source pricing research **plus** personal collection/inventory — with **finish-level** eBay sold truth. No incumbent owns this position for Pokémon TCG.

---

## Feature gap difficulty legend (used in all files)

| Score | Meaning | Examples from our roadmap |
|-------|---------|---------------------------|
| 1–2 | Already built or trivial | Per-finish sold comps, hot movers strip, realtime push |
| 3–4 | Small incremental build | Price alerts, CSV export, public price pages |
| 5–6 | Moderate new surface | Collector portfolio, personal movers dashboard, buylist calculator |
| 7–8 | Significant engineering | OCR card scanner, finish inference, offline mobile |
| 9–10 | Major bet / long timeline | Native app at Collectr parity, multi-TCG expansion, listing automation |

---

*Last updated: May 2026 · Aligned with BUSINESS_PLAN.md v1.1*
