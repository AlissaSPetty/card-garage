# POST-01 — Catalog UX & Generation Gating

| Field | Value |
|-------|-------|
| **Story ID** | POST-01 |
| **Priority** | Post-MVP #1 (easiest) |
| **Estimate** | **S — 3–5 engineering days** |
| **Difficulty** | 2.5 / 10 |
| **Depends on** | MVP complete |
| **Displaces** | Internal friction; supports seller trust during nightly ingest |

---

## User Story

**As a** seller using the dashboard during the nightly TCGplayer catalog sync (~20:20 UTC),  
**I want** the UI to show ingest progress and avoid showing a half-updated grid mixed across catalog generations,  
**So that** I don't make pricing decisions on inconsistent TCGplayer deltas.

**As a** returning user after catalog bump,  
**I want** my cached grid to invalidate when generation changes,  
**So that** Hot 24 and filters reflect the new catalog without manual hard refresh.

---

## Existing Repo Assets

- `listing_catalog_meta` + RPC `listing_catalog_status()`
- Realtime channel on `listing_catalog_meta` in `PokemonDashboard.tsx`
- Plan: shipped; the `atomic_daily_catalog_ux` plan was deleted 2026-07-25. Living description: `CLAUDE.md` + `docs/FRONTEND.md`.
- TanStack Query persistence in `queryClient.ts`

---

## Scope

**In:** Generation-gated query keys; frozen grid snapshot during ingest; Hot 24 exclusivity toggle UX; ingest-running banner polish; prefetch invalidation on generation change.

**Out:** Changing ingest schedule; sold queue behavior during ingest.

---

## Acceptance Criteria

1. When `tcgcsv_ingest_running=true`, dashboard shows banner and optionally freezes grid updates (existing `frozenGridSnapshot` pattern — complete per plan).
2. TanStack Query key includes `catalogGeneration` — cache miss on bump.
3. Hot 24 strip can filter grid to hot-only mode (existing or new toggle).
4. Realtime meta update clears busy state within 5s of ingest completion.

---

## Business Rules

1. Sold comps pipeline **continues** during catalog ingest (independent).
2. Do not block auth/billing during ingest.
3. Generation is monotonic — never decrement in UI.

---

## Technical Notes

Read `docs/FRONTEND.md` first (the original plan file was deleted 2026-07-25 as shipped). Touch `PokemonDashboard.tsx`, `listingCatalogStatus.ts`, `queryClient.ts`.

---

## Questions & Follow-ups

1. Full-screen blocking overlay vs banner-only during ingest?
2. Show ETA for ingest completion? (requires progress RPC — not built)

---

## Time: 24–40h (~3–5d)
