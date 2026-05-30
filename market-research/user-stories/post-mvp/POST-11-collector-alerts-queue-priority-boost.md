# POST-11 — Collector Alerts & Queue Priority Boost (C5)

| Field | Value |
|-------|-------|
| **Story ID** | POST-11 |
| **Priority** | Post-MVP #11 |
| **Estimate** | **M — 2–3 engineering weeks** |
| **Difficulty** | 5.0 / 10 |
| **Depends on** | POST-07, POST-04 |
| **Displaces** | TCGDex alerts; improves data freshness for held cards |

---

## User Story

**As a** Collector Pro user,  
**I want** price alerts on my collection items and fresher sold comps for cards I hold,  
**So that** my tracked cards aren't stuck with stale sold data when they're not in global Hot 24.

---

## Scope

**In:** Collection-scoped alert creation UI (extends POST-04); on insert/update collection item → `market_sold_enqueue(card_id, finish, priority_boost)` with rate limits; max N collection-boost enqueues per user per day; extend POST-04 to default alert targets from collection rows.

**Out:** Violating global eBay budget — must cap boosts.

---

## Acceptance Criteria

1. Adding card to collection enqueues sold refresh if `last_sold_ingest_at > 24h` (same window as SQL enqueue rules) OR uses `market_sold_force_enqueue` logic with lower priority than hot movers.
2. User receives sold threshold alerts on collection items (POST-04).
3. Boost respects `ebay_finding_budget` — if exhausted, queue row waits without error to user.
4. Max 10 collection boost enqueues/user/day (configurable).

---

## Business Rules

1. **Hot movers always outrank** collection boosts (priority 99 vs e.g. 60).
2. Do not call Finding API from collection API — enqueue only.
3. Removing from collection does not delete historical sold comps.
4. Single-writer invariant preserved.

---

## Technical Notes

Extend `market_sold_enqueue` or new `market_sold_enqueue_collection_boost()` that bypasses hot-mover gate but NOT 24h window? Business plan says held cards get priority — may need **separate gate**: allow enqueue if in any user's collection with cap.

**Critical:** Document interaction with `dashboard_hot_movers` gate in migration comments — may require SQL change to enqueue function.

Update `.cursor/rules/ebay-sold-comps.mdc` if enqueue rules change.

---

## Questions

1. Bypass hot-mover gate for collection boosts? (Business plan implies yes)
2. Shared boost for popular card held by 1000 users — dedupe queue rows (already PK on card+finish).

---

## Time: 10–15d (2–3w)
