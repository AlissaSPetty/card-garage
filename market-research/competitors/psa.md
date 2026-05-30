# PSA (Professional Sports Authenticator)

## Overview

| Field | Detail |
|-------|--------|
| **Product** | PSA — grading service + Cert Verification + Pop Report + PSA App |
| **URL** | https://www.psacard.com |
| **Similarity tier** | **4 — Graded/slab ecosystem** |
| **Primary user** | Graded card collectors and investors; high-value singles |
| **Pricing** | Grading fees per card; app free |
| **Platform** | Web + PSA App |

PSA dominates **graded** Pokémon authentication. eBay Authenticity Guarantee routes high-value slabs through PSA verification. PSA provides population reports and cert lookup — not raw card finish-aware market comps or TCGplayer integration.

---

## What they do well

- **Grading authority** — de facto standard for Pokémon slabs; drives premium pricing.
- **Cert Verification** — scan cert barcode/QR → confirm slab authenticity and grade.
- **Population Report** — how many exist at each grade; scarcity signal for investors.
- **Price Guide (graded)** — PSA-published graded price guides for many cards.
- **eBay integration** — Authenticity Guarantee for $250+ TCG sales.
- **Set Registry** — competitive graded set collecting.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **Raw card finish comps absent** | PSA world is slabs; Normal/Holo/RH raw pricing not in scope. |
| G2 | **No TCGplayer raw market integration** | Graded price guide ≠ TCGplayer listed prices for raw singles. |
| G3 | **No eBay sold aggregates for raw per finish** | Cert verify yes; raw sold comp engine no. |
| G4 | **No hot-movers dashboard for raw market** | Pop Report is scarcity, not velocity. |
| G5 | **Grading cost/time not in pricing workflow** | Sellers can't easily model "raw vs PSA 10 ROI" in one dashboard (Collectr/CollX try; we could too). |
| G6 | **No inventory scanner for raw bulk** | Cert scan only, not raw pile scanning for shop intake. |
| G7 | **Investor focus on slabs** | Underserves high-volume raw singles sellers. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | Raw per-finish sold comps | **3** | Core product |
| G2 | TCGplayer raw prices | **2** | Built |
| G3 | eBay sold aggregates | **4** | Built |
| G4 | Hot 24 raw movers | **3** | Built |
| G5 | Raw → graded ROI calculator | **7** | Needs PSA price guide integration + grade assumptions |
| G6 | Raw bulk scanner | **8** | Section 15 |
| G7 | Raw seller workflow | **5** | Export, buylist |

**Weighted opportunity score:** Complementary (avg ~4.6) — we serve **raw market**; PSA serves **slab market**.

---

## Positioning comparison

| Capability | PSA | Our platform (now) | Our platform (roadmap) |
|------------|:---:|:--------------------:|:----------------------:|
| Slab authentication | ✅ | ❌ | ❌ |
| Pop Report | ✅ | ❌ | ❌ |
| Raw per-finish comps | ❌ | ✅ | ✅ |
| TCGplayer raw prices | ❌ | ✅ | ✅ |
| Graded price guide | ✅ | ❌ | ⚠️ Link out / future ROI calc |
| Hot movers (raw) | ❌ | ✅ | ✅ |
| Condition tags (PSA 10) | ✅ Native | ❌ | ⚠️ Condition field in collection |

---

## Strategic takeaway

**Position relative to PSA:** *"Know whether to submit for grading"* — show raw eBay sold by finish alongside TCGplayer price so sellers model grading ROI before paying PSA fees.

- **Future feature:** raw vs PSA 10 spread calculator (difficulty 7) — high value for flipper segment.
- **Not competing with PSA** on grading; integrating slab **condition tags** in collector tier is sufficient v1.

---

*Similarity: ★★☆☆☆ (2/5) · Graded ecosystem; adjacent to raw pricing*
