-- Database cleanup (2026-07-03), three parts:
--
-- 1. Suppress no-op UPDATEs on pokemon_card_images.
--    The catalog ingest upserts all ~32k rows every 6 h and bumped updated_at
--    on every one, rewriting the whole heap 4x/day — measured 82 MB heap vs
--    ~31 MB live data. The trigger skips the heap write when nothing but
--    updated_at would change, and owns the updated_at bump for material
--    changes (the ingest no longer sends updated_at). Side effects, both
--    intended: suppressed rows skip AFTER UPDATE triggers (their finish JSON
--    is unchanged, so sync_market_sold_comps_finishes has nothing to do) and
--    are absent from upsert RETURNING (the ingest backfills the card ids it
--    needs for snapshot rows). Also covers refresh_tcgplayer_price_deltas(),
--    whose delta writes are mostly no-ops between price moves.
--    updated_at semantics change: "last material change", no longer "last
--    ingest touch". Nothing queries it (idx_pokemon_card_images_updated had
--    zero lifetime scans and is dropped below); ingest recency comes from
--    list_recent_tcgplayer_ingest_dates(), which reads snapshots.

create or replace function public.pokemon_card_images_suppress_noop_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return null;  -- identical row: skip the heap write entirely
  end if;
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_pokemon_card_images_noop_suppress on public.pokemon_card_images;
create trigger trg_pokemon_card_images_noop_suppress
  before update on public.pokemon_card_images
  for each row
  execute function public.pokemon_card_images_suppress_noop_update();

-- 2. Drop never-used indexes. idx_scan = 0 since database creation (stats
--    never reset), except card_set at 4 lifetime scans:
--    - idx_pokemon_card_images_name_lower: the dashboard name filter is a
--      '%…%' ilike, which a btree on lower(name) cannot serve
--    - idx_market_rss_cards_updated / idx_pokemon_card_images_updated: no reader
--    - idx_market_rss_cards_ebay_item: non-unique, not a conflict target, no reader
--    - idx_pokemon_card_images_card_set: filters always arrive series-first and
--      use idx_pokemon_card_images_series_card_set

drop index if exists public.idx_market_rss_cards_updated;
drop index if exists public.idx_pokemon_card_images_name_lower;
drop index if exists public.idx_market_rss_cards_ebay_item;
drop index if exists public.idx_pokemon_card_images_updated;
drop index if exists public.idx_pokemon_card_images_card_set;

-- 3. Drop pokemon_set_display: created as Phase 2 of the series backfill
--    (20260531130000) but never populated and never read — no SQL function,
--    Edge Function, or frontend reference exists.

drop table if exists public.pokemon_set_display;
