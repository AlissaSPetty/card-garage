-- ---------------------------------------------------------------------------
-- Sealed product sold comps support
--
-- Sealed products (booster boxes, cases, bundles) have card_number IS NULL.
-- Previously market_sold_enqueue_due() enqueued them for all 3 finishes, then
-- the queue worker silently skipped them (no card number → no search query),
-- never writing last_sold_ingest_at, causing infinite re-enqueue every 30 min.
--
-- Fix: enqueue sealed products with only the "Normal" finish. The TypeScript
-- worker now routes them through a name-only eBay search path.
-- ---------------------------------------------------------------------------

-- Remove any Holo / Reverse Holo queue entries for sealed products (card_number IS NULL).
delete from public.market_sold_finish_queue q
  using public.pokemon_card_images pci
  where q.pokemon_card_image_id = pci.id
    and pci.card_number is null
    and q.card_type in ('Holo', 'Reverse Holo');

-- Recreate market_sold_enqueue_due() with sealed product routing.
drop function if exists public.market_sold_enqueue_due();

create function public.market_sold_enqueue_due()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_card    record;
  v_finish  public.market_rss_card_type;
  v_sealed  boolean;
begin
  for v_card in
    select dhm.pokemon_card_image_id, dhm.rank, pci.card_number
      from public.dashboard_hot_movers dhm
      join public.pokemon_card_images pci on pci.id = dhm.pokemon_card_image_id
      order by dhm.rank asc
  loop
    v_sealed := (v_card.card_number is null or trim(v_card.card_number) = '');

    if v_sealed then
      -- Sealed product: single name-only search stored as "Normal".
      perform public.market_sold_enqueue(
        v_card.pokemon_card_image_id,
        'Normal'::public.market_rss_card_type,
        100 - v_card.rank
      );
    else
      -- Regular card: one queue entry per active TCGplayer finish.
      for v_finish in
        select f from public.tcgplayer_active_finishes(v_card.pokemon_card_image_id) as f
      loop
        perform public.market_sold_enqueue(
          v_card.pokemon_card_image_id,
          v_finish,
          100 - v_card.rank
        );
      end loop;
    end if;
  end loop;
end;
$$;

grant execute on function public.market_sold_enqueue_due() to service_role;
