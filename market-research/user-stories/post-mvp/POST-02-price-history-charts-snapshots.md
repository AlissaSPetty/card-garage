# POST-02 — Price History Charts (Snapshots)

| Field | Value |
|-------|-------|
| **Story ID** | POST-02 |
| **Priority** | Post-MVP #2 |
| **Estimate** | **M — 1.5–2 engineering weeks** |
| **Difficulty** | 4.5 / 10 |
| **Depends on** | MVP-03 (price history gated to Pro; Free sees current price only) |
| **Displaces** | **PriceCharting** historical charts (win on daily decisions + finish) |

---

## User Story

**As a** Seller Pro user researching whether to hold or sell,  
**I want** interactive sparklines of eBay sold average and TCGplayer market price per finish over time,  
**So that** I see velocity and trend without exporting to a spreadsheet or opening PriceCharting.

**As a** Free user,  
**I want** to see the current price on the card detail page without history charts,  
**So that** I understand charts exist but need to upgrade to see trends over time.

---

## Existing Repo Assets

| Table | Columns |
|-------|---------|
| `market_sold_comp_snapshots` | `pokemon_card_image_id`, `card_type`, `average_price_cents`, `sample_size`, `ingested_at` |
| `tcgplayer_price_snapshots` | price history per card/finish |
| Card detail | `CardDetailPage.tsx` — add chart section |
| View deltas | `pokemon_card_images_with_market_activity` — current delta fields |

**No new ingest** — read-only UI on existing append-only snapshots.

---

## Scope

**In:** Per-finish dual-series chart (sold + TCGplayer); tier-based date range; empty state when <2 snapshots; mobile-responsive sparkline or line chart; legend + tooltips with `ingested_at`.

**Out:** Portfolio-level charts (POST-10); public SEO chart indexing (POST-03); graded price history.

---

## Acceptance Criteria

1. **Given** ≥2 sold snapshots for RH finish **When** opening card detail **Then** chart renders with correct cents axis.
2. **Given** Free tier **When** viewing card detail **Then** chart section is hidden with an upgrade CTA; no snapshot data is fetched.
3. **Given** Seller Pro **When** viewing **Then** 90 UTC days (configurable).
4. **Given** snapshot inserted on value change only **When** flat period **Then** chart shows flat line (no fake daily points — use actual snapshot timestamps).
5. Chart loads in <500ms p95 for cards with ≤200 snapshot rows (index verified).

---

## Business Rules

1. Do not backfill synthetic daily points — plot actual snapshot timestamps only.
2. Show disclaimer: "Sold chart updates when eBay average changes, not every check."
3. Tier limits enforced in query `where ingested_at > now() - interval '...'`.
4. Only finishes in `tcgplayerActiveFinishes()` get charts.

---

## Technical Notes

### Query

```typescript
supabase.from('market_sold_comp_snapshots')
  .select('average_price_cents, sample_size, ingested_at')
  .eq('pokemon_card_image_id', cardId)
  .eq('card_type', finish)
  .gte('ingested_at', sinceIso)
  .order('ingested_at');
```

Index: verify `(pokemon_card_image_id, card_type, ingested_at desc)` exists from migration `20260429120000`.

### Chart library

Prefer lightweight: `recharts` or pure SVG sparkline to avoid bundle bloat — add to `listing-admin/package.json`.

Files: `CardDetailPage.tsx`, new `PriceHistoryChart.tsx`.

---

## Questions & Follow-ups

1. Overlay BIN history when POST-06 ships?
2. Download chart as PNG for social (C6)?
3. Show sample_size as secondary axis or tooltip only?

---

## Time Breakdown

| Task | Days |
|------|------|
| Queries + tier clip | 2 |
| Chart component + finishes loop | 3 |
| Mobile + empty states | 1 |
| QA + perf | 1 |
| **Total** | **7–10d** |
