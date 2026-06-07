-- Prune market_rss_active_observations to prevent unbounded growth.
--
-- Each row records a BIN listing observed at a point in time. eBay BIN listings
-- expire within 30 days, so observations older than 30 days represent listings
-- that are definitively gone and have no operational value.
--
-- The existing idx_market_rss_active_obs_pokemon_observed index covers
-- observed_at DESC, so a plain range delete on observed_at is efficient.

create or replace function public.prune_market_rss_active_observations(
  p_days int default 30
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
begin
  delete from public.market_rss_active_observations
  where observed_at < now() - (p_days || ' days')::interval;

  get diagnostics v_deleted = row_count;

  raise notice
    'prune_market_rss_active_observations: deleted % rows older than % days',
    v_deleted, p_days;

  return v_deleted;
end;
$$;

comment on function public.prune_market_rss_active_observations(int) is
  'Deletes market_rss_active_observations rows older than p_days. '
  'eBay BIN listings expire within 30 days so older rows have no operational value.';

revoke execute on function public.prune_market_rss_active_observations(int) from public, anon, authenticated;
grant  execute on function public.prune_market_rss_active_observations(int) to service_role;

-- Run immediately to clear existing stale observations.
select public.prune_market_rss_active_observations(30);

-- Schedule daily cleanup at 01:15 UTC (offset from other jobs to spread load).
select cron.schedule(
  'market-rss-observations-prune',
  '15 1 * * *',
  $$ select public.prune_market_rss_active_observations(30) $$
);
