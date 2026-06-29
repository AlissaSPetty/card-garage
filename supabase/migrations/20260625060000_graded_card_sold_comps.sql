-- Stores graded card sold prices extracted from eBay Finding API results.
-- These are excluded from market_sold_comps averages (which are ungraded-only)
-- but preserved here for future grading-aware insights.
create table if not exists public.graded_card_sold_comps (
  id                     uuid        primary key default gen_random_uuid(),
  pokemon_card_image_id  uuid        not null references public.pokemon_card_images(id) on delete cascade,
  card_type              text        not null,
  grading_company        text        not null,
  grade                  text        not null,
  price_cents            integer     not null check (price_cents > 0),
  sold_at                timestamptz,
  source                 text        not null default 'finding_api',
  created_at             timestamptz not null default now()
);

create index if not exists idx_graded_card_sold_comps_card
  on public.graded_card_sold_comps (pokemon_card_image_id, card_type);

alter table public.graded_card_sold_comps enable row level security;

do $$ begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'graded_card_sold_comps'
      and policyname = 'authenticated can select graded comps'
  ) then
    create policy "authenticated can select graded comps"
      on public.graded_card_sold_comps
      for select to authenticated using (true);
  end if;
end $$;
