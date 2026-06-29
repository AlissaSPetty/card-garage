-- Admin health dashboard helper views.
-- These aggregate from existing tables so the frontend can read summaries
-- without pulling all rows. Granted to authenticated (admin page is auth-gated).

-- ---------------------------------------------------------------------------
-- catalog_ingest_anomalies — grant authenticated access (view was created in
-- 20260628100000 without a grant; ingest_run_log already has authenticated read
-- so the underlying table is accessible).
-- ---------------------------------------------------------------------------
grant select on public.catalog_ingest_anomalies to authenticated;

-- ---------------------------------------------------------------------------
-- admin_sold_source_summary — sold comp freshness by source
-- ---------------------------------------------------------------------------
create or replace view public.admin_sold_source_summary as
select
  coalesce(source, 'legacy')                                              as source,
  count(*)::int                                                           as total,
  count(*) filter (where updated_at > now() - interval '7 days')::int    as fresh_7d,
  count(*) filter (
    where updated_at between now() - interval '21 days'
                         and now() - interval '7 days'
  )::int                                                                  as aging_21d,
  count(*) filter (where updated_at < now() - interval '21 days')::int   as stale_21d,
  max(updated_at)                                                         as most_recent_updated_at
from public.market_sold_comps
group by coalesce(source, 'legacy')
order by total desc;

grant select on public.admin_sold_source_summary to authenticated;

-- ---------------------------------------------------------------------------
-- admin_observed_coverage — observed sale event counts for the last 30 days
-- ---------------------------------------------------------------------------
create or replace view public.admin_observed_coverage as
select
  count(*)::int                                                         as events_30d,
  count(*) filter (where method = 'qty_delta')::int                    as qty_delta_30d,
  count(*) filter (where method = 'disappearance')::int                as disappearance_30d,
  count(distinct pokemon_card_image_id)::int                           as cards_with_events_30d
from public.market_observed_sales
where observed_at > now() - interval '30 days';

grant select on public.admin_observed_coverage to authenticated;
