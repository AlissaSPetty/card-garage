# POST-09 — Collector Personal Movers Dashboard (C3)

| Field | Value |
|-------|-------|
| **Story ID** | POST-09 |
| **Priority** | Post-MVP #9 |
| **Estimate** | **M — 2 engineering weeks** |
| **Difficulty** | 5.0 / 10 |
| **Depends on** | POST-08 |
| **Displaces** | Collectr/Dex personal movers (TCGplayer deltas only) |

---

## User Story

**As a** collector,  
**I want** a "My biggest movers today" strip on my collection page showing which **of my cards** moved most in 24h by sold and TCGplayer deltas,  
**So that** I get the Hot 24 experience scoped to my holdings.

---

## Existing Repo Assets

- `market_sold_comp_snapshots` + `tcgplayer_price_snapshots` deltas
- `dashboard_hot_movers` UX pattern in `PokemonDashboard.tsx`
- View delta columns on `pokemon_card_images_with_market_activity`

---

## Scope

**In:** Top N=10 personal movers by abs delta cents (sold preferred, tcg fallback); $ and % change; link to card detail; empty state; nightly recompute or rolling 24h from snapshots.

**Out:** Social sharing (C6); push notifications (POST-11).

---

## Acceptance Criteria

1. Only cards in user's collection eligible.
2. Rank by `max(abs(sold_delta), abs(tcg_delta))` per business rules.
3. Finish-aware: RH row uses RH deltas only.
4. Updates after catalog generation + snapshot inserts (document latency).

---

## Business Rules

1. Reuse global delta computation logic where possible — don't fork SQL.
2. Cards with single snapshot show "insufficient history" not fake 0% delta.
3. Personal movers **independent** of global Hot 24 membership.

---

## Technical Notes

SQL: `personal_collection_movers(p_user_id, p_limit)` joining collection items to latest two snapshots per finish.

UI: strip component on `CollectionPage.tsx` mirroring Hot 24 CSS.

---

## Questions

1. Include cards with tcg delta only when sold flat?
2. Show global hot badge if also in Hot 24?

---

## Time: 8–10d (~2w)
