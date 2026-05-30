# DEFER-01 — Multi-TCG Expansion

| Field | Value |
|-------|-------|
| **Status** | **Deferred — 2027+** |
| **Difficulty** | 8.5+ / 10 |
| **Estimate** | **XXL — 6+ months** |

---

## Summary

Expand beyond Pokémon to MTG, One Piece, Lorcana using generic catalog architecture. Synthesis and business plan explicitly defer — Pokémon finish-aware depth is the moat.

---

## Why deferred

- 7/18 competitors already multi-TCG (Collectr, Dex).
- Requires new catalog ingest pipelines per game, finish taxonomy per game, and eBay query heuristics rebuild.
- MVP revenue not blocked — seller SAM is Pokémon-heavy.

---

## Preconditions to revisit

1. 500+ paying Pokémon subscribers.
2. Abstract `catalog_cards` game dimension in schema.
3. tcgcsv or equivalent feeds for target games.

---

## Questions when picked up

1. Single app vs per-game brands?
2. Shared eBay budget across games?

---

## Agent instruction

**Do not implement** unless product owner explicitly removes defer status.
