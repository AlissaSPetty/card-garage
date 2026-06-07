-- Materialize last_sold_comp_at and last_market_comp_at onto pokemon_card_images
-- so the view no longer runs two correlated max() subqueries per row.
-- Triggers keep the columns current as comps are written.

begin;

-- 1. Add columns to base table.
alter table public.pokemon_card_images
  add column if not exists last_sold_comp_at   timestamptz,
  add column if not exists last_market_comp_at timestamptz;

-- 2. Backfill from existing data.
update public.pokemon_card_images p
set last_sold_comp_at = (
  select max(updated_at)
  from public.market_sold_comps
  where pokemon_card_image_id = p.id
);

update public.pokemon_card_images p
set last_market_comp_at = (
  select max(updated_at)
  from public.market_rss_cards
  where pokemon_card_image_id = p.id
);

-- 3. Trigger functions.

create or replace function public.update_pci_last_sold_comp_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    update public.pokemon_card_images
    set last_sold_comp_at = (
      select max(updated_at)
      from public.market_sold_comps
      where pokemon_card_image_id = old.pokemon_card_image_id
    )
    where id = old.pokemon_card_image_id;
    return old;
  else
    -- INSERT or UPDATE: only advance the timestamp, never reduce it.
    update public.pokemon_card_images
    set last_sold_comp_at = greatest(last_sold_comp_at, new.updated_at)
    where id = new.pokemon_card_image_id;
    return new;
  end if;
end;
$$;

create or replace function public.update_pci_last_market_comp_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    update public.pokemon_card_images
    set last_market_comp_at = (
      select max(updated_at)
      from public.market_rss_cards
      where pokemon_card_image_id = old.pokemon_card_image_id
    )
    where id = old.pokemon_card_image_id;
    return old;
  else
    update public.pokemon_card_images
    set last_market_comp_at = greatest(last_market_comp_at, new.updated_at)
    where id = new.pokemon_card_image_id;
    return new;
  end if;
end;
$$;

-- 4. Attach triggers.
drop trigger if exists trg_market_sold_comps_last_comp_at on public.market_sold_comps;
create trigger trg_market_sold_comps_last_comp_at
  after insert or update or delete on public.market_sold_comps
  for each row execute function public.update_pci_last_sold_comp_at();

drop trigger if exists trg_market_rss_cards_last_comp_at on public.market_rss_cards;
create trigger trg_market_rss_cards_last_comp_at
  after insert or update or delete on public.market_rss_cards
  for each row execute function public.update_pci_last_market_comp_at();

-- 5. Recreate the view removing the two correlated subqueries.
drop view if exists public.pokemon_card_images_with_market_activity;

create view public.pokemon_card_images_with_market_activity
with (security_invoker = true) as
select
  p.id,
  p.tcgplayer_product_id,
  p.tcgplayer_price_cents,
  p.tcgplayer_prices_by_finish,
  p.name,
  p.image_url,
  p.holo_image_url,
  p.reverse_holo_image_url,
  p.series,
  p.card_set,
  p.details,
  p.rarity,
  p.evolves_from,
  p.artist,
  p.card_number,
  p.set_release_date,
  p.created_at,
  p.updated_at,
  p.last_market_comp_at,
  p.last_sold_comp_at,
  d.card_max_abs_price_delta_cents,
  d.card_price_delta_sign,
  p.tcgplayer_card_max_abs_price_delta_cents,
  p.tcgplayer_card_price_delta_sign,
  p.tcgplayer_delta_normal_cents,
  p.tcgplayer_delta_holo_cents,
  p.tcgplayer_delta_reverse_holo_cents,
  nullif(
    regexp_replace(
      split_part(btrim(coalesce(p.card_number, '')), '/', 1),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  )::bigint as card_number_sort_primary,
  nullif(
    regexp_replace(
      split_part(btrim(coalesce(p.card_number, '')), '/', 2),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  )::bigint as card_number_sort_secondary
from public.pokemon_card_images p
left join lateral (
  select
    t.abs_d as card_max_abs_price_delta_cents,
    case
      when t.signed_d > 0 then 1
      when t.signed_d < 0 then -1
      else 0
    end as card_price_delta_sign
  from (
    select
      abs(
        coalesce(m.average_price_cents, 0) - coalesce(m.previous_average_price_cents, 0)
      ) as abs_d,
      coalesce(m.average_price_cents, 0) - coalesce(m.previous_average_price_cents, 0)
        as signed_d
    from public.market_rss_cards m
    where m.pokemon_card_image_id = p.id
    order by abs_d desc nulls last
    limit 1
  ) t
) d on true;

comment on view public.pokemon_card_images_with_market_activity is
  'pokemon_card_images + market columns. TCGplayer and comp timestamp columns are materialized on the base table. eBay delta (card_max_*) computed live from market_rss_cards.';

grant select on public.pokemon_card_images_with_market_activity to authenticated;

commit;
