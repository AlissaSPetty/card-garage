# MVP-07 — Operator Observability Dashboard

| Field | Value |
|-------|-------|
| **Story ID** | MVP-07 |
| **Status** | ✅ **Shipped (v1 — operator-only, no access gate yet)** |
| **Priority** | P0 — Ops (required before scale) |
| **Estimate** | **M — 1 engineering week** |
| **Depends on** | 00-FOUNDATION (queue, budget, cron tables) |
| **Blocks** | Safe public launch |
| **Displaces** | N/A (internal) — enables SaaS reliability vs ad-hoc tools |

### What shipped (v1)

`/admin` route in `listing-admin/src/AdminPage.tsx`, linked from the account menu as "Admin", in its Health tab. Three panels:
- **Ingest Run Log**: rows from `ingest_run_log` (catalog fetch + finalize, 30s refresh). Since 2026-12-23 it shows failed runs in 7 days and the last good runs, with the paged table behind a toggle. Color-coded: ok / partial (done=false) / warn (items_failed>0) / error (ok=false).
- **Sold Comps Worker**: trailing 24h stats from `market_sold_fetch_health`. Since 2026-12-23 this is a row in the page's Pipeline table, with catalog, sold prices, observed sales, deal coverage and API budgets.
- **Failed Catalog Groups**: entries in `tcgcsv_ingest_failed_groups`. Shown only when there are any.

The Pipeline table's Catalog row shows the catalog generation and `ingest_running` state.

**Not yet built from original spec:** operator access gate (`profiles.is_operator`), Finding budget panel with 7-day chart, queue depth by priority bucket, dead letter panel, card diagnostic lookup tool. These remain valid follow-up scope.

---

## User Story

**As an** operator maintaining the sold comps pipeline at scale,  
**I want** a single admin view of queue depth, eBay Finding budget consumption, cron failures, and dead-letter rows,  
**So that** I can detect budget exhaustion or worker errors before sellers notice stale Hot 24 data.

**As a** support agent answering "why is my card stale?",  
**I want** to see whether a card is in Hot 24 and when it was last enqueued/ingested,  
**So that** I can explain refresh priority without reading SQL.

---

## Competitive Context

Competitors don't expose pipeline health — **internal moat maintenance**. Synthesis P0 lists observability as architecture requirement before public billing.

---

## Existing Repo Assets

| Table / View | Purpose |
|--------------|---------|
| `ebay_finding_budget` | Daily cap + tokens |
| `market_sold_finish_queue` | Pending work |
| `market_sold_finish_dead_letter` | Failed items |
| `cron_http_errors` | Edge HTTP failures |
| `cron_recent_failures` | pg_cron job failures |
| `tcgcsv_ingest_failed_groups` | Catalog retry queue |
| `listing_catalog_meta` | Ingest running flag |
| `pokemon_card_market_refresh` | `last_sold_ingest_at` per card |

Existing CLI: `listing-pipeline/cli/enqueue-due-sold-comps.ts`

---

## Scope

### In scope

- **Operator-only route** `/admin/ops` gated by `profiles.is_operator = true` or email allowlist env
- Panels:
  - Finding budget: `calls_used / daily_cap`, `tokens_available`, chart last 7 days
  - Queue: count due, leased, by priority bucket
  - Dead letter: last 20 rows with error text
  - Cron errors: `cron_http_errors` + link to job name
  - Catalog: generation, ingest_running, failed group count
- Card lookup tool: enter UUID → hot mover rank?, queue row?, last_sold_ingest_at, sold comp updated_at per finish
- Read-only — no buttons that call `market_sold_force_enqueue` from UI (psql/CLI only per invariant)

### Out of scope

- Public status page
- PagerDuty integration (follow-up)
- BIN budget until POST-06
- Automated alerting to Slack

---

## Acceptance Criteria

### AC-1: Access control

- **Given** I am not an operator  
- **When** I visit `/admin/ops`  
- **Then** 404 or redirect to dashboard.

### AC-2: Budget panel

- **Given** today's budget row exists  
- **When** ops page loads  
- **Then** I see usage % and tokens with <60s stale data.

### AC-3: Queue depth

- **Given** 42 due queue rows  
- **When** viewing queue panel  
- **Then** count matches `select count(*) from market_sold_finish_queue where lease_until is null or lease_until < now()`.

### AC-4: Card diagnostic

- **Given** I paste a valid `pokemon_card_image_id`  
- **When** I search  
- **Then** I see hot rank (or null), queue entries per finish, last ingest timestamps.

---

## Business Rules

1. Ops UI **must not** invoke queue worker with user JWT patterns that bypass cron secret.
2. **Do not expose** Vault secrets or Stripe keys on ops page.
3. `market_sold_force_enqueue` remains CLI/psql only — document in ops help text.
4. Operator flag changes require manual DB or admin script — no self-serve "make me admin."

---

## Technical Notes

### Migration

```sql
alter table public.profiles add column is_operator boolean not null default false;
```

RLS on observability tables: currently service_role / authenticated? Verify migrations — may need `security definer` RPCs `ops_queue_stats()` returning jsonb to avoid opening broad SELECT policies.

### RPC example

```sql
create function public.ops_pipeline_summary()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
begin
  if not (select is_operator from profiles where id = auth.uid()) then
    raise exception 'forbidden';
  end if;
  return jsonb_build_object(
    'queue_due', (select count(*) from market_sold_finish_queue where ...),
    'budget', (select row_to_json(b) from ebay_finding_budget b where day_utc = current_date)
  );
end;
$$;
```

Files: `listing-admin/src/OpsDashboard.tsx`, route in `App.tsx`.

---

## Questions & Follow-ups

1. **Grant operator via Supabase dashboard only?** Recommend seed script for team emails.
2. **Expose Supabase Edge Function logs?** Link to Supabase dashboard external — no embed MVP.
3. **Seller-facing "system status" stripped down?** Defer until incidents occur.

---

## Definition of Done

- [ ] Operator gate tested
- [ ] All panels match SQL ground truth on staging
- [ ] Runbook links in UI to `.cursor/rules/ebay-sold-comps.mdc` ops section
- [ ] No write actions to sold comps from UI

---

## Time Breakdown

| Task | Days |
|------|------|
| RPCs + RLS/security definer | 2 |
| Ops dashboard UI | 2 |
| Card diagnostic tool | 1 |
| **Total** | **~5d (1w)** |
