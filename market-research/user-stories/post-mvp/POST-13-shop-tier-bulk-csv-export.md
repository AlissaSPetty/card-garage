# POST-13 — Shop Tier Bulk CSV Export

| Field | Value |
|-------|-------|
| **Story ID** | POST-13 |
| **Priority** | Post-MVP #13 (P5) |
| **Estimate** | **M — 2 engineering weeks** |
| **Difficulty** | 5.6 / 10 |
| **Depends on** | MVP-03 (Seller Pro basic export), POST-07 optional (collection export) |
| **Displaces** | **Sortly** + spreadsheet workflows, **COMC** prep |

---

## User Story

**As a** card shop owner on Shop tier ($25/mo),  
**I want to** export a filtered set of cards or my full collection to CSV with TCGplayer, sold, BIN, and deltas per finish,  
**So that** I can price buylists and inventory in Excel without copying from the browser.

---

## Scope

**In:** Export edge function or RPC generating CSV stream; columns: identity (name, set, number), finishes as rows or wide format (document choice), tcgplayer market, ebay sold avg, sample_size, bin avg, deltas, updated_at; filters: set, rarity, collection subset, hot-only; Seller Pro basic export (limited 500 rows); Shop unlimited; async generation for large exports with signed URL in Storage.

**Out:** Direct COMC API upload; eBay bulk listing file (POST-21).

---

## Acceptance Criteria

1. Shop user exports 5000 rows in <2 min via async job + download link.
2. Seller Pro export capped at 500 rows/run.
3. CSV opens correctly in Excel/Google Sheets UTF-8 with BOM.
4. Export respects tier gate server-side.

---

## Business Rules

1. No export of other users' collection data.
2. Rate limit: 10 exports/user/day Shop, 3/day Pro.
3. Include data attribution footer row in CSV comments.

---

## Technical Notes

Edge `export-pricing-csv` with service role + user JWT verification; query from materialized join view `export_pricing_rows`.

Store temp files in Supabase Storage bucket `exports` with 24h TTL lifecycle.

---

## Questions

1. Wide vs long format for finishes?
2. Include purchase_price from collection when exporting collection?

---

## Time: 8–10d (~2w)
