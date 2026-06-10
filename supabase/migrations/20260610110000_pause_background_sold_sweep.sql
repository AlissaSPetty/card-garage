-- ---------------------------------------------------------------------------
-- Phase 0 of SOLD_COMPS_RELIABILITY_PLAN.md — pause the background sold sweep.
--
-- The catalog-wide sweep (added 20260610010000) generates Finding API calls
-- far beyond worker throughput, and the Finding API itself is decommissioned —
-- the sweep mostly burns budget into 503s and (before the parser fix) wrote
-- corrupting empty results. It will be re-enabled in plan Phase 4, repurposed
-- to schedule Browse observation polling once PriceCharting covers catalog
-- breadth. market_sold_sweep_background() is kept; only the schedule stops.
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from cron.job where jobname = 'sold-comps-background-sweep') then
    perform cron.unschedule('sold-comps-background-sweep');
  end if;
end $$;
