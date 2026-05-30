# POST-17 — Scanner S2: Barcode Sealed Products

| Field | Value |
|-------|-------|
| **Story ID** | POST-17 |
| **Priority** | Post-MVP #17 |
| **Estimate** | **M — 2 engineering weeks** |
| **Difficulty** | 6.5 / 10 |
| **Depends on** | POST-16, sealed SKU catalog coverage in `pokemon_card_images` or separate `sealed_products` |
| **Displaces** | Generic barcode inventory tools |

---

## User Story

**As a** shop employee receiving sealed product,  
**I want to** scan a UPC and add booster boxes/ETBs to inventory with TCGplayer market price,  
**So that** sealed intake doesn't require manual catalog search.

---

## Scope

**In:** PWA barcode via `BarcodeDetector` API or `html5-qrcode`; UPC → catalog lookup table; add sealed item to inventory with qty; fallback manual search if unknown UPC.

**Out:** Singles OCR; offline catalog cache (POST-20).

---

## Acceptance Criteria

1. Scan valid UPC adds product in <2s on mid-tier phone.
2. Unknown UPC shows "not in catalog" with report link.
3. Works in mobile Safari/Chrome with camera permission.

---

## Business Rules

1. Sealed pricing from TCGplayer sync — sold comps may not apply; UI shows N/A for eBay sold on sealed unless pipeline extended later.
2. Barcode scan does not call eBay APIs.

---

## Technical Notes

Migration: `sealed_product_barcodes(upc text primary key, product_id uuid)`.

Verify tcgcsv includes sealed UPCs — may need supplemental ingest.

---

## Questions

1. Separate sealed table vs extend pokemon_card_images?
2. Sold comps for sealed out of scope?

---

## Time: 8–10d (~2w)
