-- ---------------------------------------------------------------------------
-- Incremental market_observed_detect_disappearances()
--
-- Problem (2026-07-17, Disk IO budget depletion): the detector accounted for
-- ~60% of ALL database execution time (~11.6 s per run, every 30 min). Its
-- `pairs` CTE was `select distinct (card, finish) from
-- market_rss_active_observations` — the entire 30-day table (~220k rows) —
-- and the downstream CTE chain re-joined that table five more times, so every
-- run re-evaluated every pair ever observed, even though only pairs crawled
-- since the previous run can produce a NEW latest pass (and therefore a new
-- disappearance). The recent newest-set BIN crawl volume increases
-- (20260813/20260816/20260818) grew both the table and the pair count, which
-- is what pushed the Disk IO budget over the edge.
--
-- Fix: a single-row watermark table records the wall-clock time of the last
-- run; each run only considers (card, finish) pairs with an observation newer
-- than (watermark - 10 min overlap). A pair with no new observation since the
-- last run was already evaluated with identical latest/prev passes, and the
-- insert is idempotent (`on conflict (ebay_item_id) ... do nothing`), so the
-- overlap re-processing and the restriction are both correctness-neutral —
-- this changes which pairs are *scanned*, never which sales are detected.
--
-- The watermark is seeded to now(): everything older has already been
-- evaluated by the full-scan version on the current 30-min cadence.
-- ---------------------------------------------------------------------------

create table if not exists public.market_observed_detect_state (
  id int primary key default 1 check (id = 1),
  last_run_at timestamptz not null
);

insert into public.market_observed_detect_state (id, last_run_at)
values (1, now())
on conflict (id) do nothing;

-- Internal bookkeeping only: no grants, RLS on with no policies. The detector
-- is SECURITY DEFINER (owner: postgres) and pg_cron runs as postgres, so
-- neither needs a policy; PostgREST roles can't touch it.
alter table public.market_observed_detect_state enable row level security;

create or replace function public.market_observed_detect_disappearances()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inserted int := 0;
  v_run_started timestamptz := now();
  v_since timestamptz;
begin
  -- Serialize concurrent runs and read the watermark. The 10-minute lookback
  -- covers observation rows whose observed_at predates their commit (the BIN
  -- ingest stamps observed_at early in a batch that can run for minutes);
  -- re-evaluating an already-processed pair is an idempotent no-op.
  select last_run_at - interval '10 minutes' into v_since
  from public.market_observed_detect_state
  where id = 1
  for update;

  if v_since is null then
    v_since := '-infinity';
  end if;

  -- A "pass" is one BIN ingest of a (card, finish): rows land within seconds
  -- of each other, while passes are >= 10 minutes apart. A 2-minute window
  -- anchored at the newest observation therefore captures exactly one pass.
  --
  -- Incremental gate: only pairs with an observation since the last run can
  -- have a new latest pass; all other pairs were already evaluated with
  -- identical inputs on a previous run.
  with pairs as (
    select distinct pokemon_card_image_id, card_type
    from public.market_rss_active_observations
    where observed_at > v_since
  ),
  latest as (
    select o.pokemon_card_image_id, o.card_type, max(o.observed_at) as latest_obs
    from public.market_rss_active_observations o
    join pairs p
      on p.pokemon_card_image_id = o.pokemon_card_image_id
     and p.card_type = o.card_type
    group by o.pokemon_card_image_id, o.card_type
  ),
  prev as (
    select l.pokemon_card_image_id, l.card_type, l.latest_obs,
           max(o.observed_at) as prev_obs
    from latest l
    join public.market_rss_active_observations o
      on o.pokemon_card_image_id = l.pokemon_card_image_id
     and o.card_type = l.card_type
     and o.observed_at < l.latest_obs - interval '2 minutes'
    group by l.pokemon_card_image_id, l.card_type, l.latest_obs
  ),
  eligible as (
    select *
    from prev
    -- Stale gaps mean the card stopped being crawled; absence proves nothing.
    where latest_obs - prev_obs < interval '14 days'
  ),
  latest_counts as (
    select e.pokemon_card_image_id, e.card_type, count(*) as latest_n
    from eligible e
    join public.market_rss_active_observations o
      on o.pokemon_card_image_id = e.pokemon_card_image_id
     and o.card_type = e.card_type
     and o.observed_at > e.latest_obs - interval '2 minutes'
    group by e.pokemon_card_image_id, e.card_type
  ),
  reference as (
    select
      e.pokemon_card_image_id,
      e.card_type,
      coalesce(
        nullif(pci.tcgplayer_price_cents, 0),
        (select percentile_cont(0.5) within group (order by o.price_cents)
         from public.market_rss_active_observations o
         where o.pokemon_card_image_id = e.pokemon_card_image_id
           and o.card_type = e.card_type
           and o.observed_at > e.prev_obs - interval '2 minutes'
           and o.observed_at <= e.prev_obs)
      )::int as ref_cents
    from eligible e
    join public.pokemon_card_images pci on pci.id = e.pokemon_card_image_id
  ),
  vanished as (
    select distinct on (prev_o.ebay_item_id)
      prev_o.pokemon_card_image_id,
      prev_o.card_type,
      prev_o.ebay_item_id,
      prev_o.price_cents,
      e.latest_obs,
      r.ref_cents,
      lc.latest_n,
      (select count(*)
       from public.market_rss_active_observations o3
       where o3.ebay_item_id = prev_o.ebay_item_id) as seen_obs
    from eligible e
    join public.market_rss_active_observations prev_o
      on prev_o.pokemon_card_image_id = e.pokemon_card_image_id
     and prev_o.card_type = e.card_type
     and prev_o.observed_at > e.prev_obs - interval '2 minutes'
     and prev_o.observed_at <= e.prev_obs
     and prev_o.ebay_item_id is not null
    join reference r
      on r.pokemon_card_image_id = e.pokemon_card_image_id
     and r.card_type = e.card_type
    left join latest_counts lc
      on lc.pokemon_card_image_id = e.pokemon_card_image_id
     and lc.card_type = e.card_type
    where not exists (
      select 1 from public.market_rss_active_observations cur_o
      where cur_o.ebay_item_id = prev_o.ebay_item_id
        and cur_o.observed_at > e.latest_obs - interval '2 minutes'
    )
    and r.ref_cents is not null
    and prev_o.price_cents between (r.ref_cents * 0.25)::int and (r.ref_cents * 3)::int
  )
  insert into public.market_observed_sales (
    pokemon_card_image_id, card_type, ebay_item_id, price_cents, quantity,
    method, confidence, observed_at
  )
  select
    v.pokemon_card_image_id,
    v.card_type,
    v.ebay_item_id,
    v.price_cents,
    1,
    'disappearance',
    least(0.90,
      0.50
      + case when v.seen_obs >= 2 then 0.20 else 0 end
      + case when v.price_cents <= (v.ref_cents * 1.25)::int then 0.10 else 0 end
      + case when coalesce(v.latest_n, 99) < 20 then 0.10 else 0 end
    ),
    v.latest_obs
  from vanished v
  on conflict (ebay_item_id) where method = 'disappearance' do nothing;

  get diagnostics v_inserted = row_count;

  update public.market_observed_detect_state
  set last_run_at = v_run_started
  where id = 1;

  return v_inserted;
end;
$$;

grant execute on function public.market_observed_detect_disappearances() to service_role;
