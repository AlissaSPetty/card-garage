-- ---------------------------------------------------------------------------
-- Sold-comp error attribution: per-run reason histogram (2026-07-24)
-- ---------------------------------------------------------------------------
-- market_sold_fetch_log.error_count is an opaque total — an operator seeing
-- "215 errors / 24 h" cannot tell whether those are the benign, dominant
-- "no data for this card" case (all three fetch legs returned null for a
-- sealed / thinly-listed card) or a real DB-write regression, or an
-- unexpected crash. first_error stores only the FIRST error string of each
-- run, so it under-samples and never breaks down by reason.
--
-- The worker now computes a per-run reason histogram via classifySoldError()
-- and writes it here as jsonb, e.g. {"no_data_source": 12, "db_upsert": 1}.
-- Reason codes:
--   no_data_source       — no_sold_data_source_available: observed + PPT +
--                          Browse all returned null. The expected bulk of
--                          errors. IMPORTANT: a transient PPT/eBay outage
--                          (503/429/401) is swallowed to null upstream and
--                          also lands here, so a spike in this code can mean
--                          an outage, not genuinely-absent data — corroborate
--                          with the console logs / source-freshness panel.
--   db_upsert / db_last_checked / db_snapshot / db_snapshot_history /
--   db_refresh           — PostgREST write failures (a real problem if nonzero)
--   exception            — an unexpected throw in processSoldFinish
-- ---------------------------------------------------------------------------

alter table public.market_sold_fetch_log
  add column if not exists error_reasons jsonb;

comment on column public.market_sold_fetch_log.error_reasons is
  'Per-run map of error reason code -> count (classifySoldError in the queue
   worker). Null when the run had no errors. Aggregated by
   market_sold_error_reasons over the trailing 24 h.';

-- Operator-gated 24 h breakdown: reason -> count, biggest first.
-- Unrolls each run''s jsonb histogram and sums per reason. Non-operators get
-- zero rows (the is_operator() predicate is false, so no log rows qualify).
-- SECURITY INVOKER (default) keeps is_operator() evaluated as the caller
-- (invariant #8).
create or replace view public.market_sold_error_reasons as
select
  kv.key                 as reason,
  sum(kv.value::int)::int as count
from public.market_sold_fetch_log l
cross join lateral jsonb_each_text(coalesce(l.error_reasons, '{}'::jsonb)) kv
where l.ran_at > now() - interval '24 hours'
  and (select public.is_operator())
group by kv.key
order by sum(kv.value::int) desc;

grant select on public.market_sold_error_reasons to authenticated;
