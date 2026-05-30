# POST-08 — Collector Portfolio Valuation (C2)

| Field | Value |
|-------|-------|
| **Story ID** | POST-08 |
| **Priority** | Post-MVP #8 |
| **Estimate** | **S — 1–2 engineering weeks** |
| **Difficulty** | 4.5 / 10 |
| **Depends on** | POST-07 |
| **Displaces** | Collectr portfolio value (TCGplayer-led) |

---

## User Story

**As a** collector,  
**I want** each collection row to show current market value and my total portfolio value,  
**So that** I see worth based on **eBay sold + TCGplayer** blend, not TCGplayer alone.

---

## Existing Repo Assets

- Join collection → `market_sold_comps` + `pokemon_card_images.tcgplayer_prices_by_finish`
- View `pokemon_card_images_with_market_activity`
- Business plan §14 valuation formula

---

## Scope

**In:** Per-line `unit_value_cents` and `line_total_cents`; portfolio header total; valuation mode setting `max(tcg_market, sold_avg)` default; fallback when sold missing (TCG only); Realtime update on `market_sold_comps` for visible collection page.

**Out:** Daily portfolio snapshots (POST-10); tax reporting.

---

## Acceptance Criteria

1. Total portfolio = sum(quantity × unit_value) across items.
2. Unit value uses user-selected blend stored in `profiles.valuation_mode` enum.
3. When sold comp updates via Realtime, collection row re-renders within 1s (debounced).
4. Missing sold: show TCG value with badge "Sold N/A".

---

## Business Rules

1. Valuation uses **same finish** as collection row — never Normal price for RH row.
2. Default blend: `max(tcgplayer_market_cents, ebay_sold_avg_cents)` when both present.
3. Do not multiply by condition premium for raw MVP — PSA multiplier later.
4. Display disclaimer: "Estimates for informational purposes."

---

## Technical Notes

RPC `portfolio_valuation(p_user_id)` returns jsonb summary + lines — `security invoker` with RLS on underlying joins.

Or TanStack Query: fetch collection + batch fetch sold comps `in.(ids)`.

---

## Questions

1. User-configurable blend in settings UI this phase or default only?
2. Show separate TCG and sold columns vs single blended column?

---

## Time: 5–10d (1–2w)
