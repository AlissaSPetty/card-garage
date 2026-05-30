# DittoDex

## Overview

| Field | Detail |
|-------|--------|
| **Product** | DittoDex — Card Value Scanner |
| **URL** | Google Play / App Store (com.ptcgtracker) |
| **Similarity tier** | **2 — Collection + scanner hybrid** |
| **Primary user** | Pokémon collectors wanting fast scan + live TCGplayer prices |
| **Pricing** | Free, ad-free (affiliate links to eBay/TCGplayer) |
| **Platform** | iOS + Android |

DittoDex is a **scanner-first** Pokémon app praised for speed and simplicity. It claims 45k+ cards, hourly TCGplayer price updates, and AI scanning that works through sleeves and at angles. It is the closest analog to our Section 15 (Inventory Scanner) vision — but stops at TCGplayer prices without eBay sold comps at scan time.

---

## What they do well

- **Fast AI card scanner** — real-time identification; holos, slabs, sleeves, partial occlusion; strong user reviews.
- **Ad-free free model** — no subscription; monetizes via affiliate buy links.
- **Hourly TCGplayer price updates** — fresher than many competitors' daily cadence.
- **Complete variant database** — reverse holos, first editions, promos, JP cards.
- **Bulk set add** — add entire sets in few taps for large collections.
- **Social features** — share collection links, follow friends' binders.
- **Cloud sync** — cross-device collection backup.
- **eBay/TCGplayer deeplinks** — jump to buy listings from price screen.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **No eBay sold comp at scan time** | Shows TCGplayer price on scan; eBay sold average per finish not computed inline. |
| G2 | **No per-finish eBay sold aggregation** | Deeplink to eBay search, not structured sold comp row with sample size. |
| G3 | **No hot-mover badge at scan** | Doesn't flag if scanned card is in top-24 market movers. |
| G4 | **No seller research dashboard** | App is collection-first; no market-wide velocity strip. |
| G5 | **No eBay BIN structured comps** | Active listing floor not aggregated. |
| G6 | **No inventory export to listing tools** | No CSV → eBay draft or TCGplayer bulk listing pipeline. |
| G7 | **TCGplayer-only valuation** | Portfolio value ignores eBay sold truth where TCGplayer diverges. |
| G8 | **No shop/buylist workflow** | Card shops can't use for trade-in pricing at volume. |
| G9 | **Affiliate model limits depth** | Free product may not invest in expensive eBay API aggregation infrastructure. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | Sold comp on scan confirm screen | **6** | Requires scanner (S3) + sold data wiring |
| G2 | Per-finish sold aggregates | **3** | Built |
| G3 | Hot-mover badge at scan | **4** | Lookup against `dashboard_hot_movers` |
| G4 | Seller dashboard | **3** | Built |
| G5 | BIN comps | **5** | In progress |
| G6 | Listing export (Section 15 S6) | **7** | eBay API integration |
| G7 | Dual-source portfolio value | **5** | Section 14 blend config |
| G8 | Shop buylist calculator | **6** | Roadmap |
| G9 | eBay API pipeline (ongoing cost) | **5** | Built; budget management |

**Weighted opportunity score:** Medium-high (avg ~4.9) — DittoDex validates scanner demand; we differentiate on **sold comp at scan**.

---

## Positioning comparison

| Capability | DittoDex | Our platform (now) | Our platform (roadmap) |
|------------|:--------:|:--------------------:|:----------------------:|
| AI card scanner | ✅ Fast | ❌ | ✅ Section 15 |
| TCGplayer prices | ✅ Hourly | ✅ Nightly+queue | ✅ |
| eBay sold at scan | ❌ | ❌ | ✅ **Key differentiator** |
| Per-finish sold comps | ❌ | ✅ | ✅ |
| Hot-mover badge | ❌ | ❌ | ✅ Section 15 |
| Free/ad-free | ✅ | ❌ Freemium planned | Free tier limited |
| Social/sharing | ✅ | ❌ | ⚠️ Future |
| Seller dashboard | ❌ | ✅ | ✅ |
| Listing export | ❌ | ❌ | ✅ S6 |

---

## Strategic takeaway

**Position against DittoDex as:** *"DittoDex scans your card and shows the TCGplayer ask. We scan your card and show what it actually sold for on eBay — by finish — plus whether it's a hot mover right now."*

- **Section 15 is the direct response** to DittoDex — match scan speed, beat on comp depth.
- **Monetization contrast:** DittoDex is free/affiliate; we charge for unlimited scans + sold comps — justify with seller ROI.
- **Partnership risk:** low — different infrastructure depth; DittoDex unlikely to build eBay Finding pipeline.

---

*Similarity: ★★★★☆ (4/5) · Scanner leader; no sold-comp engine*
