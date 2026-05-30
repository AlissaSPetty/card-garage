# POST-05 — Hot Mover Membership Alerts

| Field | Value |
|-------|-------|
| **Story ID** | POST-05 |
| **Priority** | Post-MVP #5 |
| **Estimate** | **S — 3–5 engineering days** |
| **Difficulty** | 3.8 / 10 |
| **Depends on** | POST-04 (alert infrastructure) |
| **Displaces** | **Market Movers** (sports); novelty in Pokémon |

---

## User Story

**As a** Seller Pro user,  
**I want** an email when a specific card **enters the global Hot 24** movers list,  
**So that** I catch velocity spikes I would miss if I don't open the dashboard daily.

---

## Existing Repo Assets

- `dashboard_hot_movers` — repopulated after catalog ingest
- `finalize_listing_catalog_generation_bump()` — recomputes hot set
- POST-04 alert dispatcher pattern

---

## Scope

**In:** Alert type `hot_mover_entered` on watchlist/collection cards; daily diff: cards in today's hot 24 not in yesterday's snapshot; email batch after catalog finalize; optional in-app badge.

**Out:** Personal collection movers (POST-09); predicting hot entry before it happens.

---

## Acceptance Criteria

1. User enables hot mover alert on card X.
2. When X appears in `dashboard_hot_movers` after nightly recompute, user receives ≤1 email that UTC day.
3. When X drops off hot 24, no email (unless re-enters later — new alert).
4. Re-entry after 7+ days triggers new email.

---

## Business Rules

1. Hot 24 membership is **global** — not personalized rank threshold.
2. Depend on catalog generation bump — alerts send after hot list stable (~post 20:20 UTC ingest).
3. Debounce with POST-04 infrastructure.

---

## Technical Notes

Store `hot_movers_snapshot_date` + materialized yesterday IDs in `listing_catalog_meta` extension or `hot_movers_history` table:

```sql
create table public.hot_movers_daily_snapshot (
  snapshot_date date not null,
  pokemon_card_image_id uuid not null,
  rank int not null,
  primary key (snapshot_date, pokemon_card_image_id)
);
```

Populate in same transaction as hot movers refresh (migration trigger or extend SQL function).

---

## Questions

1. Alert when card **rises** from rank 20 → 3 vs any hot entry?
2. Include TCGplayer delta % in email body?

---

## Time: 24–40h (~3–5d)
