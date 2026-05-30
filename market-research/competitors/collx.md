# CollX

## Overview

| Field | Detail |
|-------|--------|
| **Product** | CollX — Sports Card Scanner + Portfolio |
| **URL** | https://www.collx.app |
| **Similarity tier** | **4 — Cross-category scanner** (sports-first, TCG secondary) |
| **Primary user** | Sports card collectors; growing Pokémon crossover users |
| **Pricing** | Free tier; CollX Pro subscription for advanced features |
| **Platform** | iOS + Android native app |

CollX is the **category leader for sports card scanning** — photograph a card, get ID + market value. It has expanded to Pokémon but remains sports-first in data depth, graded comp coverage, and brand positioning.

---

## What they do well

- **Best-in-class sports card OCR/ML** — fast scan → match → price for major sports sets.
- **Graded + raw pricing** — comp data for slabs and raw across sports.
- **Portfolio tracking** — collection value, gains/losses, biggest movers.
- **Marketplace integrations** — links to eBay, MySlabs, etc.
- **Large user base in sports** — strong App Store presence for "card scanner".
- **Pro subscription** — advanced comps, exports, dealer features.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **Pokémon finish taxonomy is shallow** | Sports-first ID models; Normal/Holo/Reverse Holo sold splits not first-class. |
| G2 | **No Pokémon-specific eBay sold aggregation** | Generic eBay comp display vs maintained per-finish averages with sample size. |
| G3 | **No TCGplayer per-finish integration depth** | TCGplayer shown but not with Pokémon finish scope logic (`tcgplayer_active_finishes`). |
| G4 | **No Pokémon hot-movers dashboard** | Portfolio movers yes; Pokémon market velocity strip no. |
| G5 | **Sports comp models don't transfer** | Player/variant logic ≠ Pokémon finish logic. |
| G6 | **No TCGplayer + eBay sold side-by-side per finish** | Unified detail page absent for Pokémon. |
| G7 | **Dealer features sports-oriented** | Card show POS tuned for sports, not Pokémon shop buylist. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | Pokémon finish scope | **4** | Built; ongoing sync with tcgcsv |
| G2 | eBay sold per finish pipeline | **4** | Built |
| G3 | TCGplayer per-finish depth | **3** | Built |
| G4 | Hot 24 Pokémon dashboard | **3** | Built |
| G5 | Pokémon-specific search heuristics | **4** | Built in `ebay_market.ts` |
| G6 | Unified detail page | **2** | Built |
| G7 | Pokémon shop buylist | **6** | Roadmap |
| G8 | Match CollX scan UX | **8** | Section 15 native app |

**Weighted opportunity score:** Medium (avg ~4.25) — CollX validates scanner + portfolio model; we win on **Pokémon depth**.

---

## Positioning comparison

| Capability | CollX | Our platform (now) | Our platform (roadmap) |
|------------|:-----:|:--------------------:|:----------------------:|
| Sports card scanning | ✅ Leader | ❌ | ❌ |
| Pokémon scanning | ⚠️ Secondary | ❌ | ✅ Section 15 |
| Pokémon per-finish sold | ❌ | ✅ | ✅ |
| TCGplayer per-finish | ⚠️ | ✅ | ✅ |
| Hot movers (Pokémon) | ❌ | ✅ | ✅ |
| Portfolio tracking | ✅ | ❌ | ✅ Section 14 |
| Dealer/show tools | ✅ Sports | ❌ | ⚠️ Shop tier |

---

## Strategic takeaway

**Position against CollX (Pokémon users):** *"CollX is built for sports. We're built for Pokémon — every finish, every set, eBay sold truth included."*

- **Don't compete on sports** — Pokémon-only focus is a feature, not a limitation.
- **Scanner bar:** CollX sets UX expectations — Section 15 must feel as fast on Pokémon as CollX on sports (difficulty 8).

---

*Similarity: ★★★☆☆ (3/5) · Scanner analog; sports-first, Pokémon weak*
