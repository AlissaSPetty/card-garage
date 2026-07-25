-- Capture a card's market value at the moment it enters a collection when the
-- user logs no purchase price, so every owned copy has *some* basis for P&L
-- instead of rendering "—" forever.
--
-- Design decisions worth keeping:
--
-- 1. price_cents keeps its exact meaning: "what the user actually paid".
--    The captured market value lands in a SEPARATE column so the two can never
--    be confused, and so the UI can label an estimated basis as estimated.
--    Never write a market price into price_cents.
--
-- 2. Capture happens in a BEFORE INSERT TRIGGER on the table, not in each of
--    the four RPCs that insert lots (collection_add_lot,
--    collection_quick_adjust_lot, collection_backfill_unlotted_lots, plus the
--    CSV importer's path through collection_add_lot). Per-writer hooks have
--    already failed twice in this repo for the sold queue (invariant #5) —
--    enforce at the table so a future insert path can't silently skip it.
--
-- 3. The value function is SECURITY INVOKER, so a free-tier caller inserting a
--    GRADED lot cannot read graded_card_sold_summaries (paid-or-operator RLS,
--    20260811000000) and falls through to the raw blend recorded as
--    'raw_estimate' — the same floor estimate gradedUnitValueCents() uses in
--    the client. This is intentional: the capture must not become a side
--    channel that leaks paid graded prices to free users.

-- ----- 1. Columns -------------------------------------------------------------

alter table public.user_collection_card_lots
  add column market_value_at_add_cents integer
    check (market_value_at_add_cents is null or market_value_at_add_cents >= 0),
  add column market_value_at_add_source text
    check (market_value_at_add_source is null
           or market_value_at_add_source in ('blend', 'graded', 'raw_estimate')),
  add column market_value_at_add_captured_at timestamptz;

comment on column public.user_collection_card_lots.market_value_at_add_cents is
  'Market value of this holding when the lot was created, captured automatically only when price_cents is null (no purchase price logged). Used as an ESTIMATED cost basis for portfolio P&L; never a substitute for price_cents.';

comment on column public.user_collection_card_lots.market_value_at_add_source is
  'How market_value_at_add_cents was derived: blend = max(TCGplayer, eBay sold avg) for a raw finish; graded = the grade summary display price; raw_estimate = a graded holding valued off the raw blend because no grade summary was readable (no data, or a free-tier caller under the graded RLS gate).';

comment on column public.user_collection_card_lots.market_value_at_add_captured_at is
  'When the value was measured. Equal to the add time for lots created after 20260923000000; later than acquired_at for rows stamped by this migration''s one-time backfill of pre-existing unpriced lots, which could only measure TODAY''s price.';

-- ----- 2. Finish-aware TCGplayer primary price (SQL mirror) -------------------
--
-- Mirrors primaryPriceCentsForFinish() in listing-admin/src/tcgFinishScope.ts
-- and _shared/listing/tcg_finish_scope.ts: pick the finish's price detail by
-- key alias, primary = market → low → direct, and Normal alone falls back to
-- the legacy scalar tcgplayer_price_cents. Keep the three in sync alongside
-- the tri-synced tcgplayer_active_finishes() (invariant #4).

create or replace function public.tcgplayer_primary_price_cents(
  p_prices jsonb,
  p_legacy_cents integer,
  p_finish text
) returns integer
language plpgsql
immutable
set search_path = public
as $$
declare
  v_keys text[];
  v_key text;
  v_detail jsonb;
  v_primary integer;
begin
  v_keys := case p_finish
    when 'Normal' then array['Normal', 'normal']
    when 'Holo' then array['Holofoil', 'Holo', 'holofoil']
    when 'Reverse Holo' then array['Reverse Holofoil', 'Reverse Holo', 'reverse holofoil']
    else array[]::text[]
  end;

  foreach v_key in array v_keys loop
    v_detail := p_prices -> v_key;
    -- Same "has a price detail" test as the TS: ANY of the four subkeys.
    if v_detail is not null and jsonb_typeof(v_detail) = 'object' and (
         (v_detail ->> 'market_cents') is not null
      or (v_detail ->> 'low_cents') is not null
      or (v_detail ->> 'high_cents') is not null
      or (v_detail ->> 'direct_cents') is not null
    ) then
      v_primary := coalesce(
        (v_detail ->> 'market_cents')::numeric,
        (v_detail ->> 'low_cents')::numeric,
        (v_detail ->> 'direct_cents')::numeric
      )::integer;
      exit;
    end if;
  end loop;

  -- high_cents-only details yield a null primary; Normal then falls back to
  -- the legacy scalar, other finishes stay null (exactly as the TS does).
  if v_primary is null and p_finish = 'Normal' then
    v_primary := p_legacy_cents;
  end if;

  return v_primary;
end;
$$;

-- ----- 3. Current market value for a holding ---------------------------------
--
-- Mirrors combineUnitValueCents() / gradedUnitValueCents() /
-- gradedDisplayPriceCents() in listing-admin/src/usePortfolioValuation.ts and
-- gradedSummaries.ts — the same blend the portfolio total and the daily
-- portfolio-snapshot Edge Function use, so a captured basis is directly
-- comparable to the value it will later be measured against.

create or replace function public.card_market_value_cents(
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
  p_grading_company text default null,
  p_grade text default null,
  out cents integer,
  out source text
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_card record;
  v_is_sealed boolean;
  v_tcg integer;
  v_sold integer;
  v_graded integer;
begin
  select card_number, tcgplayer_price_cents, tcgplayer_prices_by_finish
    into v_card
    from public.pokemon_card_images
   where id = p_card_id;

  if not found then
    return;
  end if;

  -- Sealed products (no card number) have no per-finish breakdown — same test
  -- and same price source as usePortfolioValuation.ts.
  v_is_sealed := v_card.card_number is null or btrim(v_card.card_number) = '';
  v_tcg := case
    when v_is_sealed then v_card.tcgplayer_price_cents
    else public.tcgplayer_primary_price_cents(
      v_card.tcgplayer_prices_by_finish, v_card.tcgplayer_price_cents, p_card_type::text)
  end;

  if p_grading_company is not null and p_grade is not null then
    select coalesce(smart_price_cents, median_price_cents, average_price_cents)
      into v_graded
      from public.graded_card_sold_summaries
     where pokemon_card_image_id = p_card_id
       and grading_company = p_grading_company
       and grade = p_grade;

    if v_graded is not null then
      cents := v_graded;
      source := 'graded';
      return;
    end if;

    -- No readable grade summary: fall back to the raw blend as a floor (a
    -- graded copy is worth at least its raw counterpart, and must not value at
    -- $0). Graded lines take the card's HIGHEST finish sold average and the
    -- LEGACY scalar TCG price — not the finish-aware one — because a graded
    -- lot's card_type is only the 'Normal' placeholder graded lots carry, not a
    -- real finish. Mirrors the graded branch of usePortfolioValuation.ts
    -- (maxSoldByCard + card.tcgplayer_price_cents).
    select max(average_price_cents) into v_sold
      from public.market_sold_comps
     where pokemon_card_image_id = p_card_id;

    -- Postgres GREATEST skips nulls and yields null only when both are null —
    -- exactly combineUnitValueCents()'s max-with-fallback contract.
    cents := greatest(v_card.tcgplayer_price_cents, v_sold);
    source := case when cents is null then null else 'raw_estimate' end;
    return;
  end if;

  select average_price_cents into v_sold
    from public.market_sold_comps
   where pokemon_card_image_id = p_card_id
     and card_type = p_card_type;

  cents := greatest(v_tcg, v_sold);
  source := case when cents is null then null else 'blend' end;
end;
$$;

revoke execute on function
  public.card_market_value_cents(uuid, public.market_rss_card_type, text, text)
  from public, anon;
grant execute on function
  public.card_market_value_cents(uuid, public.market_rss_card_type, text, text)
  to authenticated;

-- ----- 4. Capture trigger -----------------------------------------------------

create or replace function public.capture_lot_market_value_at_add()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v record;
begin
  -- Only unpriced lots need an estimated basis; a lot with a real purchase
  -- price already has one. An explicitly supplied value is never overwritten.
  if new.price_cents is not null or new.market_value_at_add_cents is not null then
    return new;
  end if;

  select * into v from public.card_market_value_cents(
    new.pokemon_card_image_id, new.card_type, new.grading_company, new.grade);

  -- A card with no price data anywhere leaves the columns null — the lot still
  -- inserts, it just has no basis, exactly as before this migration.
  if v.cents is null then
    return new;
  end if;

  new.market_value_at_add_cents := v.cents;
  new.market_value_at_add_source := v.source;
  new.market_value_at_add_captured_at := now();
  return new;
end;
$$;

drop trigger if exists trg_capture_lot_market_value_at_add
  on public.user_collection_card_lots;

create trigger trg_capture_lot_market_value_at_add
  before insert on public.user_collection_card_lots
  for each row
  execute function public.capture_lot_market_value_at_add();

-- ----- 5. collection_add_lot accepts "no price logged" ------------------------
--
-- Previously it raised on a null p_price_cents, so the CSV importer routed
-- priceless rows to collection_adjust_quantity() — a bare quantity bump with
-- NO lot row, which is the same divergence collection_backfill_unlotted_lots
-- (20260903000000) exists to repair. Allowing null here lets every add path
-- write a real, dated, editable lot and pick up the capture trigger.

create or replace function public.collection_add_lot(
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
  p_quantity integer,
  p_price_cents integer,
  p_acquired_at date,
  p_grading_company text default null,
  p_grade text default null
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_lot_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'p_quantity must be a positive integer';
  end if;
  -- Null is now legal and means "no purchase price logged" — the before-insert
  -- trigger stamps market_value_at_add_cents for those. Negative is still not.
  if p_price_cents is not null and p_price_cents < 0 then
    raise exception 'p_price_cents must be null or a non-negative integer';
  end if;
  if (p_grading_company is null) <> (p_grade is null) then
    raise exception 'p_grading_company and p_grade must both be set or both be null';
  end if;

  insert into public.user_collection_card_lots
      (user_id, pokemon_card_image_id, card_type, quantity, price_cents,
       acquired_at, grading_company, grade)
    values ((select auth.uid()), p_card_id, p_card_type, p_quantity, p_price_cents,
       coalesce(p_acquired_at, current_date), p_grading_company, p_grade)
    returning id into v_lot_id;

  if p_grading_company is not null then
    perform public.graded_collection_adjust_quantity(p_card_id, p_grading_company, p_grade, p_quantity);
  else
    perform public.collection_adjust_quantity(p_card_id, p_card_type, p_quantity);
  end if;

  return v_lot_id;
end;
$$;

-- ----- 6. One-time backfill of pre-existing unpriced lots ---------------------
--
-- Stamps every existing price-less lot with TODAY's market value. Deliberately
-- honest about that: market_value_at_add_captured_at is now(), which is later
-- than acquired_at on these rows, and the UI reads that gap to label the basis
-- as backfilled rather than measured at acquisition. Runs as the migration
-- role (RLS bypassed), so graded holdings get their real grade summary here
-- regardless of the owner's tier.

with valued as (
  select l.id, v.cents, v.source
    from public.user_collection_card_lots l
    cross join lateral public.card_market_value_cents(
      l.pokemon_card_image_id, l.card_type, l.grading_company, l.grade) v
   where l.price_cents is null
     and l.market_value_at_add_cents is null
     and v.cents is not null
)
update public.user_collection_card_lots l
   set market_value_at_add_cents = valued.cents,
       market_value_at_add_source = valued.source,
       market_value_at_add_captured_at = now()
  from valued
 where valued.id = l.id;
