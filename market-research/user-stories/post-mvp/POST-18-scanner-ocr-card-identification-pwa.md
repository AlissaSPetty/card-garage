# POST-18 — Scanner S3: OCR Card Identification (PWA)

| Field | Value |
|-------|-------|
| **Story ID** | POST-18 |
| **Priority** | Post-MVP #18 |
| **Estimate** | **XL — 4–6 engineering weeks** |
| **Difficulty** | 7.5 / 10 |
| **Depends on** | POST-16 confirm UI; mobile PWA manifest |
| **Displaces** | **DittoDex**, **TCGDex**, **CollX** (Pokémon depth + sold at confirm) |

---

## User Story

**As a** seller at a card show,  
**I want to** photograph a card and get catalog match with **eBay sold average by finish on the confirm screen**,  
**So that** I price trades in seconds with sold proof — something no scanner app offers today.

---

## Scope

**In:** PWA camera capture; cloud OCR edge function (Google Vision / AWS Textract) OR on-device TFLite later; extract set + number + name; fuzzy match top 3 candidates; confirm UI with POST-16 sold readout; scan quota Free 20/mo, Pro unlimited.

**Out:** Batch mode (POST-19); native app performance (POST-20).

---

## Acceptance Criteria

1. p95 identify latency <4s on LTE with cloud OCR.
2. Top-1 match accuracy ≥85% on internal test set of 200 modern cards.
3. Confirm screen shows sold comps from DB only.
4. Low confidence forces manual pick from top 3.

---

## Business Rules

1. **No Finding API on scan** — sold data must be pre-ingested (hot + collection boost).
2. Store scan images optionally 7d for QA — privacy policy required.
3. Vision API keys server-side only.

---

## Technical Notes

Edge `scanner-identify-card`: image upload to Storage → OCR → SQL match.

```sql
-- match heuristic
select id, name, card_set, card_number
from pokemon_card_images
where card_number = $1 and similarity(card_set, $2) > 0.8
order by similarity(name, $3) desc limit 3;
```

PWA: `manifest.json`, service worker for shell cache.

---

## Questions

1. Cloud OCR vendor choice — cost per scan at scale?
2. JP sets support defer?
3. Store photos for model improvement opt-in?

---

## Time: 20–30d (4–6w)
