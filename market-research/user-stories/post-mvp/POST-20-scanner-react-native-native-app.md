# POST-20 — Scanner S5: React Native Native App

| Field | Value |
|-------|-------|
| **Story ID** | POST-20 |
| **Priority** | Post-MVP #20 |
| **Estimate** | **XXL — 8–12 engineering weeks** |
| **Difficulty** | 8.5 / 10 |
| **Depends on** | POST-18/19 PWA proves UX; shared API layer |
| **Displaces** | Native polish gap vs Collectr/DittoDex |

---

## User Story

**As a** power seller at conventions with poor Wi-Fi,  
**I want** a native app with fast camera, offline catalog cache, and sync-when-online inventory,  
**So that** scanning isn't limited by mobile browser camera latency or connectivity drops.

---

## Scope

**In:** React Native app (Expo or bare); shared Supabase auth; offline SQLite catalog subset (top sets + user favorites); queue scans offline → sync; push notifications for POST-04 alerts; App Store / Play Store deploy.

**Out:** Full ~32,500 offline catalog day one — phased download.

---

## Acceptance Criteria

1. Cold start camera <500ms on iPhone 12+.
2. Offline scan queues ≥100 items; syncs without dupes on reconnect.
3. Auth token refresh works after 7d offline.
4. Feature parity with PWA scan confirm including sold readout.

---

## Business Rules

1. Offline catalog cache encrypted at rest.
2. Sold prices shown offline with `updated_at` stale badge if >7d.
3. App Store guidelines for TCG not gambling — age rating 4+.

---

## Technical Notes

Monorepo `apps/mobile/` with shared types from `packages/shared/`.

Evaluate Expo Camera vs vision-camera.

Deep link to card detail web views for heavy research.

---

## Questions

1. Expo vs bare RN for eBay OAuth later (POST-21)?
2. iOS-only first?

---

## Time: 40–60d (8–12w)
