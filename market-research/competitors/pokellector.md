# Pokellector

## Overview

| Field | Detail |
|-------|--------|
| **Product** | Pokellector — Card Collector |
| **URL** | https://www.pokellector.com |
| **Similarity tier** | **2 — Collection + pricing hybrid** (legacy Pokémon tracker) |
| **Primary user** | Master set collectors; PTCGO players tracking completion |
| **Pricing** | Free base; Pokellector Plus/Pro subscriptions (~£4.49–£17.99/quarter) |
| **Platform** | iOS, Android, Web |

Pokellector is one of the **oldest** Pokémon TCG collection trackers (set-checklist model). It indexes English and Japanese sets and provides basic price estimates aggregated from "around the web." It is widely used for set completion but is not a serious market-research tool for sellers.

---

## What they do well

- **Set-completion checklist UX** — mark owned vs missing per set; variant view for reverse holos; master set tracking is the core loop.
- **Long catalog history** — deep coverage of vintage through modern English and Japanese sets.
- **PTCGO integration** — QR code scanning for PTCGO deck/collection import.
- **Established brand** — long tenure in the Pokémon community; strong SEO for set pages.
- **Basic portfolio estimate** — shows blended TCGplayer + eBay estimate per set (user-reported as rough averages).
- **Special collections** — Trick or Treat, calendar promos, etc.
- **Low subscription cost** — affordable Plus/Pro tiers for power collectors.

---

## Product gaps (opportunity areas)

| # | Gap | Description |
|---|-----|-------------|
| G1 | **Pricing is approximate and blended** | Set-level estimates mix TCGplayer and eBay without finish-level sold comp rigor. |
| G2 | **No per-finish eBay sold averages** | Variant view tracks ownership, not distinct sold prices per finish. |
| G3 | **Dated UI/UX** | Functional but not competitive with Dex or Collectr polish. |
| G4 | **No live hot-movers dashboard** | No market velocity signal for sellers or investors. |
| G5 | **No automated eBay sold refresh** | Prices are not maintained via structured API pipeline. |
| G6 | **Scanner is PTCGO QR-focused** | Not AI visual card ID with market comps at scan time. |
| G7 | **No seller workflow** | Zero bulk export, buylist, or listing prep. |
| G8 | **No realtime price push** | Static/periodic price display. |
| G9 | **No BIN comps** | Active eBay listing floor not structured per finish. |

---

## Feature gap resolution scale (1–10)

| Gap | Feature we build | Difficulty | Rationale |
|-----|------------------|:----------:|-----------|
| G1 | Rigorous per-finish sold + TCGplayer blend | **3** | Built |
| G2 | Finish-level sold rows | **3** | Built |
| G3 | Modern collector UI (Section 14) | **6** | New design system work |
| G4 | Hot 24 dashboard | **3** | Built |
| G5 | Automated queue pipeline | **5** | Built |
| G6 | AI/OCR scanner (Section 15) | **8** | Major build |
| G7 | Seller export/buylist | **5** | Roadmap |
| G8 | Realtime push | **3** | Built |
| G9 | BIN comps | **5** | In progress |

**Weighted opportunity score:** Low-medium (avg ~4.6) — Pokellector users are upgrade candidates for **accurate pricing + modern UX**.

---

## Positioning comparison

| Capability | Pokellector | Our platform (now) | Our platform (roadmap) |
|------------|:-----------:|:--------------------:|:----------------------:|
| Set completion checklist | ✅ Core | ❌ | ⚠️ Could add in collector tier |
| Per-finish ownership tracking | ✅ Variants | ❌ | ✅ Section 14 |
| Accurate eBay sold per finish | ❌ | ✅ | ✅ |
| TCGplayer per finish | ⚠️ Rough | ✅ | ✅ |
| Hot movers | ❌ | ✅ | ✅ + personal |
| PTCGO QR scan | ✅ | ❌ | ❌ Low priority |
| AI card scanner | ❌ | ❌ | ✅ Section 15 |
| Seller tools | ❌ | ✅ | ✅ |

---

## Strategic takeaway

**Position against Pokellector as:** *"Pokellector tells you which cards you're missing. We tell you what they're actually worth on eBay — by finish — and which ones in your collection moved the most today."*

- **Migration path:** import Pokellector/TCGplayer CSV into our collector tier (Section 14 bulk import).
- **Set-completion gap:** consider a checklist view in collector tier to retain master set collectors — otherwise they keep Pokellector for completion and us for pricing only.
- **Low threat:** Pokellector is unlikely to build eBay sold aggregation infrastructure; acquisition/partnership unlikely but user base is real.

---

*Similarity: ★★★☆☆ (3/5) · Legacy checklist app; weak pricing engine*
