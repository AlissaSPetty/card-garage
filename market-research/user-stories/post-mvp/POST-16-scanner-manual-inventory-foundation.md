# POST-16 — Scanner S1: Manual Inventory Foundation

| Field | Value |
|-------|-------|
| **Story ID** | POST-16 |
| **Priority** | Post-MVP #16 (P6-S1) |
| **Estimate** | **M — 2–3 engineering weeks** |
| **Difficulty** | 5.5 / 10 |
| **Depends on** | POST-07 (same `user_collection_items` or `inventory_items`) |
| **Displaces** | DittoDex prep — inventory without vision |

---

## User Story

**As a** seller building inventory before scanner ships,  
**I want** a fast "inventory mode" add flow with running total value and high-value flags,  
**So that** I can log cards at a show using search-only with pricing at confirm time.

---

## Scope

**In:** `/inventory` route (alias or mode of collection); running portfolio total (POST-08); confirm screen showing TCG + **read-only sold** comps per finish; quantity increment on re-add; configurable high-value threshold badge; mobile-first layout.

**Out:** Camera OCR (POST-18); barcode (POST-17).

---

## Acceptance Criteria

1. Add card shows sold comps **without** triggering Finding API (DB read only).
2. Running total updates on each confirm.
3. Cards > threshold show visual flag.
4. Hot 24 badge if card in `dashboard_hot_movers` (read lookup).

---

## Business Rules

1. **Critical:** Scan confirm reads `market_sold_comps` only — no per-add API calls (synthesis P6).
2. Reuse collection table or `inventory_items` — prefer **same table** with `source enum ('manual','scan')`.
3. Free tier: 20 adds/month per business plan scanner limits — apply here for manual too?

---

## Technical Notes

`CardConfirmSheet.tsx` component shared by POST-18/19.

Query hot rank: `select rank from dashboard_hot_movers where pokemon_card_image_id = ?`.

---

## Questions

1. Inventory vs collection — one table or two?
2. Separate Seller inventory from Collector collection views?

---

## Time: 10–15d (2–3w)
