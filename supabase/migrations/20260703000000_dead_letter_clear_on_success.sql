-- Dead letters now clear on worker success (2026-07-03).
--
-- The queue worker's success path deletes all market_sold_finish_dead_letter
-- rows (active or retired) for the succeeding (card, finish). Semantics after
-- this change: a row in the table means "this item's most recent outcome is
-- failure". Recovered items therefore stop counting toward the digest's
-- dead_letters_active, stop being resurrected by the daily requeue ladder,
-- and regain sweep Part B eligibility (which excludes any dead-letter row,
-- per 20260702190000).
--
-- One-off backfill: delete rows already contradicted by reality — the
-- (card, finish) has been checked by the worker (any outcome that reached
-- market_sold_comps) more recently than the dead letter was recorded.

delete from public.market_sold_finish_dead_letter dl
using public.market_sold_comps m
where m.pokemon_card_image_id = dl.pokemon_card_image_id
  and m.card_type = dl.card_type
  and coalesce(m.last_checked_at, m.updated_at) > dl.failed_at;
