-- ---------------------------------------------------------------------------
-- Phase 4 follow-up: protect the PokemonPriceTracker budget.
--
-- Day-one live data showed two leaks:
--   1. Cards PPT has never heard of burned 2 credits per retry, repeatedly —
--      ppt_lookup_misses caches the negative result for 7 days.
--   2. Part B of the sweep at 48 cards/day (96 credits) left nothing for
--      hot movers. Move the PPT tranche to its own hourly cron (24 cards/day,
--      48 credits) and keep the free observed-sales sweep at every 30 min.
-- ---------------------------------------------------------------------------

create table public.ppt_lookup_misses (
  pokemon_card_image_id uuid primary key references public.pokemon_card_images (id) on delete cascade,
  last_miss_at          timestamptz not null default now(),
  misses                int         not null default 1
);

alter table public.ppt_lookup_misses enable row level security;
create policy "service_role full access" on public.ppt_lookup_misses
  using (auth.role() = 'service_role');
create policy "authenticated read" on public.ppt_lookup_misses
  for select using (auth.role() = 'authenticated');
grant all    on public.ppt_lookup_misses to service_role;
grant select on public.ppt_lookup_misses to authenticated;

-- Split the sweep crons: observed part stays 30-min, PPT tranche hourly.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'sold-comps-background-sweep') then
    perform cron.unschedule('sold-comps-background-sweep');
  end if;
end $$;

select cron.schedule(
  'sold-comps-background-sweep',
  '*/30 * * * *',
  $$ select public.market_sold_sweep_background(10, 0) $$
);

select cron.schedule(
  'sold-comps-ppt-tranche',
  '45 * * * *',
  $$ select public.market_sold_sweep_background(0, 1) $$
);
