# Sortly

## Overview

| Field | Detail |
|-------|--------|
| **Product** | Sortly — general-purpose inventory management |
| **URL** | https://www.sortly.com |
| **Similarity tier** | **5 — Tangential** (generic inventory, no TCG intelligence) |
| **Primary user** | Small businesses tracking physical inventory (retail, warehouses, card shops using generic tools) |
| **Pricing** | Freemium; paid tiers by item count and users |
| **Platform** | Web + iOS + Android |

Sortly is **category-agnostic inventory software** — barcode scan, photos, folders, custom fields. Some card shops use Sortly (or Excel) for intake before pricing manually elsewhere. It has zero Pokémon or TCG market intelligence.

---

## What they do well

- **Generic inventory UX** — folders, tags, photos, barcodes, quantity, locations.
- **Multi-user / multi-location** — shop teams with role access.
- **Barcode scanning** — any product barcode, not TCG-specific.
- **Export and reporting** — CSV export for accounting.
- **Low learning curve** — not hobby-specific; works for any SKU.
- **Mobile app** — warehouse and shop floor friendly.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **No TCG catalog** | User creates items from scratch; no link to Pokémon card database. |
| G2 | **No market pricing of any kind** | Inventory counts only; no TCGplayer, no eBay, no comps. |
| G3 | **No per-finish awareness** | Custom fields could hack it; no native Normal/Holo/RH. |
| G4 | **No hot-movers or market velocity** | Zero market intelligence layer. |
| G5 | **No eBay sold / BIN comps** | Not a pricing product. |
| G6 | **Card scan identifies generic item, not card identity** | Barcode on sealed product yes; Pokémon card OCR no. |
| G7 | **Shop buylist pricing requires manual lookup** | Every item priced outside Sortly. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | Pokémon catalog | **4** | Built |
| G2 | Live market pricing on every item | **3** | Built |
| G3 | Finish taxonomy | **3** | Built |
| G4 | Hot movers | **3** | Built |
| G5 | eBay sold + BIN | **5** | Partial |
| G6 | TCG card OCR scanner | **8** | Section 15 |
| G7 | Buylist calculator | **6** | Shop tier roadmap |
| G8 | Multi-user shop accounts | **7** | Auth + team billing new |

**Weighted opportunity score:** Easy win for shops (avg ~4.9) — replace Sortly + spreadsheet + 130point with one Shop tier.

---

## Positioning comparison

| Capability | Sortly | Our platform (now) | Our platform (roadmap) |
|------------|:------:|:--------------------:|:----------------------:|
| Generic inventory | ✅ | ❌ | ⚠️ TCG-only |
| TCG catalog | ❌ | ✅ | ✅ |
| Market pricing | ❌ | ✅ | ✅ |
| eBay sold per finish | ❌ | ✅ | ✅ |
| Card OCR scan | ❌ | ❌ | ✅ Section 15 |
| Buylist at counter | ❌ | ❌ | ✅ Shop tier |
| Multi-location teams | ✅ | ❌ | ⚠️ Enterprise |

---

## Strategic takeaway

**Position against Sortly (card shops):** *"Sortly counts what you have. We count it, price it by finish, show eBay sold comps, and tell you what's moving — in one scan."*

- **Shop tier ($25/mo)** directly targets shops using Sortly + manual pricing.
- **Enterprise gap:** multi-user shop accounts (difficulty 7) needed to fully displace Sortly — roadmap for Shop/Enterprise tier.

---

*Similarity: ★☆☆☆☆ (1/5) · Generic inventory; no TCG intelligence*
