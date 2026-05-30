# POST-21 — Scanner S6: eBay Listing Export

| Field | Value |
|-------|-------|
| **Story ID** | POST-21 |
| **Priority** | Post-MVP #21 |
| **Estimate** | **L — 4 engineering weeks** |
| **Difficulty** | 7.0 / 10 |
| **Depends on** | POST-16 inventory, existing eBay OAuth patterns in repo (`SHOW_EBAY_CONNECTION`) |
| **Displaces** | Manual listing prep; complements COMC workflow |

---

## User Story

**As a** Seller Pro user with scanned inventory,  
**I want to** export selected items to eBay draft listings pre-filled with title, condition, and comp-based price,  
**So that** I list faster without retyping card metadata.

---

## Scope

**In:** eBay OAuth (reuse existing connection flow); bulk draft create via Inventory API or Trading API (research current eBay policy); price suggestion from sold avg + markup setting; CSV fallback if API scope limited; Shop tier.

**Out:** Auto-publish listings; TCGplayer sync.

---

## Acceptance Criteria

1. User connects eBay once via OAuth.
2. Export 10 drafts from inventory in <60s.
3. Draft price defaults to sold_avg × 1.1 per finish (configurable).
4. Failures per-row with eBay error message.

---

## Business Rules

1. User must comply with eBay listing policies — no automated misleading titles.
2. OAuth tokens stored encrypted; refresh handled.
3. Rate limit eBay API calls per eBay developer limits.

---

## Technical Notes

Review existing eBay OAuth in listing-admin and edge functions.

Edge `ebay-create-drafts-batch` with user refresh token from `ebay_user_tokens` table (may exist — grep repo).

Business plan item #6 medium-term listing prep.

---

## Questions

1. Inventory API vs legacy Trading API for 2026?
2. Include photos from `pokemon_card_images.image_url`?

---

## Time: 15–20d (~4w)
