-- market_value_at_add_cents stops being an estimated COST BASIS and becomes
-- what its name always said: the market value when the copy entered the
-- collection, surfaced as "change since added".
--
-- 20260923000000 captured a market value only for lots with no logged purchase
-- price, and the client used it as a fallback cost basis so an unpriced holding
-- still produced a P&L number. Operator call 2026-07-30: that is the wrong
-- claim. Most copies are not acquired at market — they are pulled from packs,
-- traded for, or bought under comp — so treating market-at-add as "what this
-- cost" reports a made-up profit of roughly zero on exactly the holdings whose
-- real cost is unknown. Cost basis now means a logged purchase price and
-- nothing else; a holding without one shows "—" for cost and P&L again.
--
-- The captured value is worth keeping, and is worth MORE than before: measured
-- against today's price it answers "what has this done since I got it", which
-- no other column can answer per holding. So capture widens rather than
-- narrows.
--
-- Two changes:
--
-- 1. Capture on EVERY lot insert, not only unpriced ones. A copy bought for
--    $40 that was worth $52 at the time has a since-added story too, and under
--    the old condition it had no captured value at all. Still in the BEFORE
--    INSERT trigger, still never overwriting an explicitly supplied value
--    (20260923000000 design note 2: per-writer hooks have failed twice in this
--    repo — enforce at the table).
--
-- 2. No backfill. A value measured today is not the value at acquisition, and
--    the client only counts a capture as acquisition-time when
--    market_value_at_add_captured_at <= acquired_at (isBackfilledValueAtAdd()
--    in lotValueAtAdd.ts, which predates this migration). Stamping today's
--    price onto lots acquired last year would claim ~0% growth for an entire
--    existing collection — worse than an honest "—". Existing rows keep the
--    values 20260923000000's backfill gave them; they read as backfilled and
--    are excluded from the change figure by that same test.
--
-- Note the same test also (correctly) excludes a lot added TODAY with a
-- backdated acquired_at: we captured today's market value, not 2023's.
--
-- price_cents keeps its exact meaning — "what the user actually paid" — and
-- nothing may ever write a market estimate into it. The CSV importer reads it
-- back as a real purchase price.

create or replace function public.capture_lot_market_value_at_add()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v record;
begin
  -- Captured for priced and unpriced lots alike: this is the market value at
  -- acquisition, an independent fact from what was paid. An explicitly
  -- supplied value is never overwritten.
  if new.market_value_at_add_cents is not null then
    return new;
  end if;

  select * into v from public.card_market_value_cents(
    new.pokemon_card_image_id, new.card_type, new.grading_company, new.grade);

  -- A card with no price data anywhere leaves the columns null — the lot still
  -- inserts, it just has no since-added figure.
  if v.cents is null then
    return new;
  end if;

  new.market_value_at_add_cents := v.cents;
  new.market_value_at_add_source := v.source;
  new.market_value_at_add_captured_at := now();
  return new;
end;
$$;

comment on column public.user_collection_card_lots.market_value_at_add_cents is
  'Market value of this holding when the lot was created, captured automatically for every lot (priced or not). Surfaced as "change since added" against today''s value. NOT a cost basis and never a substitute for price_cents — a copy is usually not acquired at market.';

comment on column public.user_collection_card_lots.market_value_at_add_captured_at is
  'When the value was measured. A capture only describes acquisition when this is at or before acquired_at; later means the value was recorded after the fact (20260923000000''s one-time backfill, or a lot added with a backdated acquired_at) and the client omits it from the since-added figure rather than claiming ~0% growth.';
