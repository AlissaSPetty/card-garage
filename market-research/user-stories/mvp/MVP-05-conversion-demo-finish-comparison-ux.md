# MVP-05 — Finish Comparison Conversion UX

| Field | Value |
|-------|-------|
| **Story ID** | MVP-05 |
| **Priority** | P0 — Differentiation demo |
| **Estimate** | **S — 2–4 engineering days** |
| **Depends on** | 00-FOUNDATION (sold comps + finish scope) |
| **Blocks** | GTM creative, MVP-04 hero |
| **Displaces** | **130point** (keyword blending), **Terapeak** (no finish split) |

---

## User Story

**As an** eBay seller pricing a Reverse Holo listing,  
**I want to** see Normal, Holo, and Reverse Holo sold averages **on separate rows** with the spread highlighted,  
**So that** I never list at Normal price when RH commands a premium (often $3–$30+ on mid-tier cards).

**As a** prospect comparing this tool to 130point,  
**I want** a visual that shows "blended search vs per-finish truth" on one card,  
**So that** I immediately understand why catalog-linked finish rows beat manual eBay searches.

---

## Competitive Context

130point.md and synthesis call for a **conversion demo**: one card where keyword search blends finishes and our rows show measurable spread. This is the **#1 sales asset** for tier-1 displacement (avg difficulty 3.4).

---

## Existing Repo Assets

| Asset | Location |
|-------|----------|
| Finish rows on card detail | `CardDetailPage.tsx` — sold + TCGplayer per finish |
| Finish scope | `tcgFinishScope.ts` — only active finishes shown |
| Dashboard grid finish cells | `PokemonDashboard.tsx` — expandable comp breakdown |
| Sold data | `market_sold_comps` via direct read |

---

## Scope

### In scope

- **Spread highlight** on card detail: when `max(sold) - min(sold) > threshold` (e.g. $1.00), show badge "Finish spread: $X.XX"
- **Comparison callout** component: optional educational banner "130point-style search mixes finishes; we split by TCGplayer finish scope"
- **Curated demo card** link from landing/onboarding — config constant `DEMO_CARD_ID` env or hardcoded UUID with known spread
- Dashboard grid: subtle indicator when multiple finishes have sold data with >15% spread
- Tooltip on `sample_size`: "Based on last N eBay sold listings"

### Out of scope

- Live 130point API comparison (no integration)
- Historical spread charts (POST-02)
- Auto-suggest list price (future listing prep)

---

## Acceptance Criteria

### AC-1: Three finish rows

- **Given** a card with `tcgplayer_active_finishes` = Normal, Holo, RH  
- **When** I open card detail  
- **Then** I see up to 3 sold rows (only active finishes), each with avg price + sample_size + updated_at.

### AC-2: Spread badge

- **Given** sold Normal = $2.00 and RH = $8.00  
- **When** detail renders  
- **Then** spread badge shows "$6.00 finish spread" (or equivalent).

### AC-3: Demo deep link

- **Given** landing/onboarding "See example" CTA  
- **When** clicked (authenticated)  
- **Then** navigates to `/card/{DEMO_CARD_ID}` with finishes populated.

### AC-4: Inactive finish omission

- **Given** a card where Normal price equals Holo (Normal dropped from scope)  
- **When** detail renders  
- **Then** Normal row omitted per `tcgplayerActiveFinishes()` rules — no empty rows.

---

## Business Rules

1. Only display finishes from **`tcgplayerActiveFinishes()`** — never invent a fourth finish row on UI.
2. Show `—` when sold comp missing; do not hide entire section.
3. Spread calculation uses **sold averages only** (not TCGplayer) for seller messaging.
4. Demo card must be on Hot 24 or enqueued regularly so data is fresh for sales demos.

---

## Technical Notes

### Implementation sketch

```typescript
function finishSoldSpread(finishes: MarketSoldCompRow[]): number | null {
  const prices = finishes.map(f => f.average_price_cents).filter((c): c is number => c != null);
  if (prices.length < 2) return null;
  return (Math.max(...prices) - Math.min(...prices)) / 100;
}
```

Files: `CardDetailPage.tsx`, new `FinishSpreadBadge.tsx`, `LandingPage.tsx` demo link.

### Demo card selection

Query ops DB for card with:
- 3 active finishes
- `sample_size >= 5` each
- spread > 200 cents
Document chosen UUID in story / env `VITE_DEMO_CARD_ID`.

---

## Questions & Follow-ups

1. **Show TCGplayer spread alongside sold spread?** Useful for arbitrage story — optional secondary badge.
2. **Dashboard grid: show spread on card tile?** May clutter — A/B decision.
3. **Screenshot export for marketing?** One-click "Copy share image" — defer to C6 social.

---

## Definition of Done

- [ ] Spread badge on card detail when applicable
- [ ] Demo card ID documented and fresh
- [ ] Educational callout copy approved
- [ ] Matches tcgFinishScope tests — no regression

---

## Time Breakdown

| Task | Hours |
|------|-------|
| Spread badge + tooltips | 6–8 |
| Dashboard indicators | 4–6 |
| Demo card wiring + landing link | 2–4 |
| **Total** | **12–18h (~2–4d)** |
