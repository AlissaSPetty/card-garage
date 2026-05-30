# POST-19 — Scanner S4: Batch Mode & Finish Detection

| Field | Value |
|-------|-------|
| **Story ID** | POST-19 |
| **Priority** | Post-MVP #19 — **Unique market feature** |
| **Estimate** | **L — 3–4 engineering weeks** |
| **Difficulty** | 7.9 / 10 |
| **Depends on** | POST-18 |
| **Displaces** | DittoDex batch; **sold at scan confirm uncontested** |

---

## User Story

**As a** reseller processing a 300-card collection purchase,  
**I want** continuous scan mode with finish inference and bulk confirm,  
**So that** I build inventory at >1 card/minute with sold comps on every confirm.

---

## Scope

**In:** Scan queue UI (`scan_sessions`, `scan_queue_items`); holo/heuristic finish suggestion (brightness/pattern); user override; bulk confirm all high-confidence; hot-mover badge; session pause/resume; running total + high-value flags.

**Out:** ML finish classifier training pipeline — start heuristics.

---

## Acceptance Criteria

1. Queue holds ≥50 pending scans without UI lag.
2. Finish heuristic correct ≥70% on RH vs Holo test set — user confirms either way.
3. Bulk confirm applies default finish override rules.
4. Each confirmed item triggers collection insert only — no eBay calls.

---

## Business Rules

1. Session expires 24h inactive — cleanup cron.
2. Shop tier required for batch >20 items/session (tier gate).
3. Failed identifications go to manual search without blocking queue.

---

## Technical Notes

Tables from synthesis:

```sql
create table public.scan_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id),
  started_at timestamptz default now(),
  status text default 'active'
);

create table public.scan_queue_items (
  id uuid primary key,
  session_id uuid references scan_sessions(id),
  pokemon_card_image_id uuid,
  suggested_finish public.market_rss_card_type,
  confidence numeric,
  status text -- pending, confirmed, skipped
);
```

---

## Questions

1. On-device finish ML worth investment vs user tap?
2. Audio/haptic confirm for hands-free?

---

## Time: 15–20d (3–4w)
