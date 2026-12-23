-- Sealed display MSRPs: a "Display" (the retail box of N units) gets
-- unit MSRP x N as a type_default (workstream `sealed-display-msrp`).
-- Extends 20261120000000_sealed_retail_price_defaults.sql.
--
-- WHY: displays have been in the sealed catalog since 20261115000000, but
-- sealed_msrp_product_type() rejects them, so none had an MSRP (94 display
-- rows on prod 2026-12-22, 0 with one).
--
-- WHAT
--   1. sealed_msrp_display_unit_count(unit_type) -> units per display.
--   2. sealed_msrp_display_unit_type(name): the unit type inside a display, or
--      NULL. sealed_msrp_product_type() is unchanged and still returns NULL
--      for a display: a display is not a unit.
--   3. refresh_sealed_retail_price_defaults() prices a display as its unit
--      type's default for the display's own release era x units. Everything
--      else (unit pricing, manual > override > feed > type_default,
--      change-only writes, return shape) is unchanged.
--   4. Runs the refresh once. The existing cron job calls the same function.
--
-- The unit price always comes from sealed_retail_price_default, never from the
-- single product's own row: the Chaos Rising Build & Battle Box is a manual
-- $49.99, but its display is 10 x the $21.99 type default.
--
-- Expected on prod (2026-12-22): 23 displays gain a value (15 Build & Battle
-- 21990, 7 Booster Bundle 26940, 1 3-pack blister 17988). SWSH and older
-- displays stay blank because their unit price is unknown; mini tin, deck, pin
-- and Poke Ball tin displays because their unit has no product type.

-- ---------------------------------------------------------------------------
-- 1. Units per display
-- ---------------------------------------------------------------------------
create table if not exists public.sealed_msrp_display_unit_count (
  unit_type  text        primary key,
  units      integer     not null check (units > 1),
  note       text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.sealed_msrp_display_unit_count is
  'Units per sealed Display, by unit product type (sealed_retail_price_default.product_type). A display''s default MSRP = its unit type''s default for the display''s release era x units; no row = displays of that type get no default. Edit + run refresh_sealed_retail_price_defaults() (or wait for the 01:55/07:55 UTC cron). Operator-curated; see 20261121000000.';

alter table public.sealed_msrp_display_unit_count enable row level security;

drop policy if exists sealed_msrp_display_unit_count_operator_read on public.sealed_msrp_display_unit_count;
create policy sealed_msrp_display_unit_count_operator_read
  on public.sealed_msrp_display_unit_count
  for select
  to authenticated
  using ((select public.is_operator()));

revoke all on public.sealed_msrp_display_unit_count from anon, authenticated;
grant select on public.sealed_msrp_display_unit_count to authenticated;
grant all    on public.sealed_msrp_display_unit_count to service_role;

-- No official source publishes these counts. Add a type only with a sourced,
-- operator-approved N.
insert into public.sealed_msrp_display_unit_count (unit_type, units, note) values
  ('build_battle_box',   10, 'From retailer listings; operator-approved 2026-12-22'),
  ('booster_bundle',     10, 'From retailer listings; operator-approved 2026-12-22'),
  ('three_pack_blister', 12, 'From retailer listings; operator-approved 2026-12-22')
on conflict (unit_type) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Display classifier
-- ---------------------------------------------------------------------------
-- The name must END in the word "display" ("... Display Case" and "... Display
-- (Q4 2025)" do not). That one word is stripped and the rest goes through
-- sealed_msrp_product_type(), so all its disqualifiers still apply. Build &
-- Battle displays are also listed without "Box" ("Chaos Rising Build & Battle
-- Display"); the word is added back before classifying.
create or replace function public.sealed_msrp_display_unit_type(p_name text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  with n as (
    select lower(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'))) as n
  )
  select case
    when n ~ '\sdisplay$' then
      public.sealed_msrp_product_type(
        regexp_replace(
          regexp_replace(n, '\sdisplay$', ''),
          '(^|\s)build (&|and) battle$', '\& box'))
  end
  from n
$$;

comment on function public.sealed_msrp_display_unit_type(text) is
  'Unit product type (sealed_msrp_product_type()) inside a tight-sealed "<unit> Display" name, NULL for anything else including "... Display Case". Caller checks blank card_number + rarity. A non-NULL result still needs a sealed_msrp_display_unit_count row to be priced. See 20261121000000.';

revoke execute on function public.sealed_msrp_display_unit_type(text) from public, anon, authenticated;
grant execute on function public.sealed_msrp_display_unit_type(text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Refresh (body from 20261120000000 + the display branch)
-- ---------------------------------------------------------------------------
create or replace function public.refresh_sealed_retail_price_defaults()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_by_source jsonb;
  v_changed   integer;
begin
  perform set_config('cardgarage.retail_price_writer', 'refresh', true);

  with cand as (
    select p.id,
           p.retail_price_cents  as cur_cents,
           p.retail_price_source as cur_source,
           o.tcgplayer_product_id is not null as has_override,
           o.retail_price_cents  as ov_cents,
           case
             when coalesce(btrim(p.card_number), '') = ''
              and coalesce(btrim(p.rarity), '') = ''
             then public.sealed_msrp_product_type(p.name)
           end as ptype,
           -- Disjoint from ptype: a display never classifies as a unit.
           case
             when coalesce(btrim(p.card_number), '') = ''
              and coalesce(btrim(p.rarity), '') = ''
             then public.sealed_msrp_display_unit_type(p.name)
           end as display_unit_type,
           p.set_release_date
      from public.pokemon_card_images p
      left join public.sealed_retail_price_override o
        on o.tcgplayer_product_id = p.tcgplayer_product_id
     -- manual rows are never touched (a NULL source with a value is treated as
     -- manual too — cannot exist under the CHECK, but cheap to be safe).
     where p.retail_price_source is distinct from 'manual'
       and not (p.retail_price_source is null and p.retail_price_cents is not null)
       -- only rows that could end up with a value or currently hold a derived one
       and (o.tcgplayer_product_id is not null
            or p.retail_price_source is not null
            or (coalesce(btrim(p.card_number), '') = '' and coalesce(btrim(p.rarity), '') = ''))
  ),
  resolved as (
    select c.id, c.cur_cents, c.cur_source,
           case
             when c.has_override                 then c.ov_cents
             when c.cur_source like 'feed:%'     then c.cur_cents
             else d.msrp_cents
           end as new_cents,
           case
             when c.has_override                 then 'override'
             when c.cur_source like 'feed:%'     then c.cur_source
             when d.msrp_cents is not null       then 'type_default'
           end as new_source
      from cand c
      left join public.sealed_msrp_display_unit_count u
        on u.unit_type = c.display_unit_type
      left join lateral (
        -- A unit is priced as itself; a display is its unit's price for the
        -- display's own era x units. No count row or a NULL unit price makes
        -- the product NULL, i.e. no default.
        select x.msrp_cents * case when c.ptype is not null then 1 else u.units end as msrp_cents
          from public.sealed_retail_price_default x
         where c.set_release_date is not null
           and x.product_type = coalesce(c.ptype, c.display_unit_type)
           and x.effective_from <= c.set_release_date
         order by x.effective_from desc
         limit 1
      ) d on true
  ),
  upd as (
    update public.pokemon_card_images p
       set retail_price_cents  = r.new_cents,
           retail_price_source = r.new_source
      from resolved r
     where p.id = r.id
       and (r.cur_cents, r.cur_source) is distinct from (r.new_cents, r.new_source)
    returning 1
  )
  select count(*) into v_changed from upd;

  -- Clear the writer flag: set_config(..., true) lasts to end of TRANSACTION,
  -- so without this a hand edit later in the same transaction (e.g. a psql
  -- session that ran the refresh, then an UPDATE) would escape 'manual' tagging.
  perform set_config('cardgarage.retail_price_writer', '', true);

  select coalesce(jsonb_object_agg(src, n), '{}'::jsonb)
    into v_by_source
    from (select coalesce(retail_price_source, 'none') as src, count(*) as n
            from public.pokemon_card_images
           where retail_price_source is not null
           group by 1) t;

  return jsonb_build_object('changed', v_changed, 'by_source', v_by_source);
end;
$$;

comment on function public.refresh_sealed_retail_price_defaults() is
  'Re-derives retail_price_cents/retail_price_source for every non-manual row: override row > existing feed:* value > sealed_retail_price_default (tight-sealed + sealed_msrp_product_type + latest effective_from <= set_release_date; a display uses its sealed_msrp_display_unit_type price x sealed_msrp_display_unit_count.units) > NULL. Idempotent; writes only rows that change. Cron-only (refresh-sealed-retail-price-defaults, 01:55 + 07:55 UTC). See 20261120000000, 20261121000000.';

revoke execute on function public.refresh_sealed_retail_price_defaults() from public, anon, authenticated;
grant execute on function public.refresh_sealed_retail_price_defaults() to service_role;

-- ---------------------------------------------------------------------------
-- 4. Populate on apply
-- ---------------------------------------------------------------------------
select public.refresh_sealed_retail_price_defaults();
