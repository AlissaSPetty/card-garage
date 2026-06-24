# POST-10 — Collector History & Gain/Loss (C4)

| Field | Value |
|-------|-------|
| **Story ID** | POST-10 |
| **Priority** | Post-MVP #10 |
| **Estimate** | **M — 2–3 engineering weeks** |
| **Difficulty** | 5.5 / 10 |
| **Depends on** | POST-08, POST-02 (chart components) |
| **Displaces** | PriceCharting collection P&L |

---

## User Story

**As a** collector who logs purchase prices,  
**I want** unrealized gain/loss per item and a portfolio value-over-time chart,  
**So that** I track investment performance with the same sold-based valuations I trust for selling.

---

## Scope

**In:** P&L = (current unit value - purchase_price_cents) × qty; portfolio history chart from daily `portfolio_snapshots` job; optional CSV export of P&L; tier: full history Collector Pro only — Free users see current portfolio value (POST-08) but no history chart or P&L view.

**Out:** Realized gains on sold items (need disposal workflow); tax lots.

---

## Acceptance Criteria

1. Items without purchase price show value only, P&L column "—".
2. Daily cron inserts `portfolio_snapshots(user_id, total_cents, snapshot_date)` idempotent.
3. Chart renders 90d for Collector Pro from snapshots table; Free users see an upgrade CTA in place of the chart.
4. Total unrealized P&L sums line P&L.

---

## Business Rules

1. Snapshot job runs post-catalog ingest (~UTC 21:00).
2. Uses same valuation_mode as POST-08.
3. Purchase price optional — never required for collection.

---

## Technical Notes

```sql
create table public.portfolio_snapshots (
  user_id uuid references auth.users(id),
  snapshot_date date not null,
  total_value_cents bigint not null,
  primary key (user_id, snapshot_date)
);
```

pg_cron SQL job or edge function iterating users with collections (batch).

Reuse POST-02 chart component for portfolio-level series.

---

## Questions

1. Include sealed products in portfolio snapshots when supported?
2. Show cost basis in export for taxes — disclaimer only?

---

## Time: 10–15d (2–3w)
