# POST-12 — Collector CSV Import

| Field | Value |
|-------|-------|
| **Story ID** | POST-12 |
| **Priority** | Post-MVP #12 |
| **Estimate** | **M — 2 engineering weeks** |
| **Difficulty** | 6.0 / 10 |
| **Depends on** | POST-07 |
| **Displaces** | Pokellector/TCGplayer migration path |

---

## User Story

**As a** collector migrating from Pokellector or a spreadsheet,  
**I want to** upload a CSV and map columns to my collection,  
**So that** I don't manually re-add hundreds of cards.

---

## Scope

**In:** CSV upload UI; parsers for generic columns (name, set, number, finish, qty, purchase price); TCGplayer export format mapping; fuzzy catalog match with manual confirm for low confidence; import report (matched, skipped, errors); Collector Pro tier.

**Out:** Pokellector API (none); automatic OAuth import from Collectr.

---

## Acceptance Criteria

1. 100-row CSV imports in <60s with progress indicator.
2. Match rate ≥90% on well-formed TCGplayer exports in test fixture.
3. Ambiguous matches present picker UI before commit.
4. Idempotent re-import option: skip duplicates or merge quantities (user choice).

---

## Business Rules

1. Import runs as batch insert with RLS user context.
2. Max 5000 rows per import file — Shop tier 20000.
3. Invalid finishes rejected with row-level error.

---

## Technical Notes

Edge function `collection-import-csv` or client-side parse + batched PostgREST inserts.

Reuse catalog search RPC: `match_card_by_set_number(name, set, number)`.

Test fixtures in `__tests__/listingPipeline/collectionImport.test.ts`.

---

## Questions

1. Support Pokellector export format specifically — need sample file?
2. Import sealed products columns?

---

## Time: 8–10d (~2w)
