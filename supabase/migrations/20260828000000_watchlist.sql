-- Watchlist (Card Detail redesign, 2026-07-19 — Card Garage brand handoff).
--
-- Simple owned-rows toggle: one row per user+card means "watching". No RPC
-- needed (unlike collection quantities, there's no delta/atomicity concern —
-- it's a plain insert-if-absent / delete-if-present). Card-level only (not
-- per-finish), same granularity as the hot_mover_enter alert kind.

create table public.watchlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  pokemon_card_image_id uuid not null references public.pokemon_card_images (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, pokemon_card_image_id)
);

create index idx_watchlist_user on public.watchlist (user_id);

comment on table public.watchlist is
  'Card Detail watchlist star toggle. Owner-only RLS; card-level (not per-finish).';

alter table public.watchlist enable row level security;

create policy watchlist_select on public.watchlist
  for select to authenticated using (user_id = (select auth.uid()));

create policy watchlist_insert on public.watchlist
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy watchlist_delete on public.watchlist
  for delete to authenticated using (user_id = (select auth.uid()));
