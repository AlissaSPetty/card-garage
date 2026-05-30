# POST-14 — Shop Tier Buylist Calculator

| Field | Value |
|-------|-------|
| **Story ID** | POST-14 |
| **Priority** | Post-MVP #14 |
| **Estimate** | **L — 3–4 engineering weeks** |
| **Difficulty** | 6.0 / 10 |
| **Depends on** | POST-13, POST-07 or manual entry list |
| **Displaces** | **Sortly** counter workflow + manual 130point |

---

## User Story

**As a** card shop employee pricing a trade-in at the counter,  
**I want to** paste or scan a list of cards and get buylist offer totals at configurable % of comp source per finish,  
**So that** I make consistent offers defensible against current sold/BIN data.

---

## Scope

**In:** Shop settings: default offer % of `sold_avg` or `tcg_market` or `min(sold,bin)`; per-session line items (card+finish+qty); running total; override % per line; print-friendly summary; save session history 30d.

**Out:** Multi-store org settings (POST-15); cash drawer integration.

---

## Acceptance Criteria

1. 50-line buylist calculates in <3s after catalog match.
2. Offer = floor(comp × pct) with explicit rounding to $0.05 or $0.25 (setting).
3. Unmatched lines flagged for manual lookup.
4. Shop tier only — hard gate.

---

## Business Rules

1. Calculator is **read-only** on comps — no API refresh triggers.
2. Display comp source and timestamp per line for customer transparency.
3. Disclaimer: "Shop setting not financial advice."

---

## Technical Notes

`buylist_sessions`, `buylist_session_lines` tables RLS scoped to user.

Reuse POST-12 matching for pasted CSV.

UI: `/shop/buylist` wizard.

---

## Questions

1. Store shop-wide default % in `organizations` (POST-15) or user profile for MVP shop?
2. Support graded offer schedules?

---

## Time: 15–20d (3–4w)
