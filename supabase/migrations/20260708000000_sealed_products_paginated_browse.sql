-- Paginated browse view for sealed products.
--
-- dashboard_hot_sealed_movers and dashboard_hot_sealed_movers_by_category
-- cap at the top 25 rows by design (rank <= 25 in finalize's insert) — they
-- exist to gate sold-comp enqueue and keep that insert cheap, not to serve
-- a browsable list. The sealed dashboard's tabs now need to page through the
-- *full* sealed catalog per category (25 rows/page), sorted by either price
-- delta ("Hot Movers") or set_release_date ("Newest Release"), so a plain
-- view over pokemon_card_images is added for the frontend to query with
-- .range()/.order() directly — no new pipeline writer, no new table.
--
-- tcgplayer_card_max_abs_price_delta_cents/_sign are read straight off
-- pokemon_card_images: refresh_tcgplayer_price_deltas() materializes them
-- there directly and they are correct at all times, unlike
-- pokemon_card_images_with_market_activity's own delta computation, which
-- goes null for just-changed hot movers (see CLAUDE.md's Hot 24 runbook
-- entry) — so unlike the top-25 tables' existing hooks, no separate deltas
-- join is needed here.
--
-- security_invoker means the view defers to pokemon_card_images' own RLS
-- (authenticated select, true) — no separate grant logic to keep in sync.

create or replace view public.pokemon_sealed_products_browse
with (security_invoker = true) as
select
  pci.*,
  public.sealed_product_category(pci.name) as category
from public.pokemon_card_images pci
where (pci.card_number is null or trim(pci.card_number) = '')
  and not (
    pci.name ~* '\y(case|display)\y'
    and pci.name !~* 'case file|pencil case|on the case'
  );

grant select on public.pokemon_sealed_products_browse to authenticated;

comment on view public.pokemon_sealed_products_browse is
  'Paginated sealed-product browse source for the sealed dashboard tabs (Hot Movers / Newest Release, 25/page). Unlike dashboard_hot_sealed_movers(_by_category), not capped at 25 rows.';

-- Supporting indexes for the two sort modes. The "all" tab sorts across all
-- sealed products with no category filter; the per-category tabs filter on
-- category first (a functional expression, since no category column exists
-- on the base table), so it leads those two composite indexes.

create index if not exists idx_pokemon_card_images_sealed_hot
  on public.pokemon_card_images (tcgplayer_card_max_abs_price_delta_cents desc nulls last, name, id)
  where (card_number is null or trim(card_number) = '')
    and not (
      name ~* '\y(case|display)\y'
      and name !~* 'case file|pencil case|on the case'
    );

create index if not exists idx_pokemon_card_images_sealed_release
  on public.pokemon_card_images (set_release_date desc nulls last, name, id)
  where (card_number is null or trim(card_number) = '')
    and not (
      name ~* '\y(case|display)\y'
      and name !~* 'case file|pencil case|on the case'
    );

create index if not exists idx_pokemon_card_images_sealed_category_hot
  on public.pokemon_card_images (
    public.sealed_product_category(name),
    tcgplayer_card_max_abs_price_delta_cents desc nulls last,
    name,
    id
  )
  where (card_number is null or trim(card_number) = '')
    and not (
      name ~* '\y(case|display)\y'
      and name !~* 'case file|pencil case|on the case'
    );

create index if not exists idx_pokemon_card_images_sealed_category_release
  on public.pokemon_card_images (
    public.sealed_product_category(name),
    set_release_date desc nulls last,
    name,
    id
  )
  where (card_number is null or trim(card_number) = '')
    and not (
      name ~* '\y(case|display)\y'
      and name !~* 'case file|pencil case|on the case'
    );
