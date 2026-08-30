-- 20261031000000_high_value_backfill_enqueuer.sql
--
-- WHY
-- ---
-- High-value uncomped singles are permanently starved of sold comps by design:
-- the sold-comp enqueue paths are movement-driven (Hot 24 = price movement,
-- newest-release sets, sealed), so a high-value but non-volatile card in an old
-- promo/special set (Professor Program, McDonald's, Prize Pack, Jumbo, POP,
-- Championship/Worlds staff promos, vintage chase) is reached by NO enqueuer and
-- so never gets a pass through the sold pipeline. This session hand-ran
-- market_sold_force_enqueue() TWICE (388 qualifier-fixed cards + 24 clean-name)
-- to patch this manually — this function automates that toil.
--
-- Measured population (prod 2026-08-30): ~527 uncomped cards >= $50 (395 already
-- graded-covered — "no raw comp" is honest there; 132 genuinely bare). It is a
-- BOUNDED backlog, not a runaway.
--
-- HONEST YIELD (do not oversell this): the 388/24 measurements showed enqueuing
-- this tail mostly produces asking `browse_estimate` estimates + a working
-- "View sold on eBay" link + verified-empty, with real sold comps ONLY for the
-- PPT-covered minority (12/388, 0/24). Real-sold depth is a STRUCTURAL data floor
-- (PPT is our only real-sold vendor and misses vintage/promo/staff/oversized) —
-- the codeable fix for THAT is a second sold source (see
-- docs/PRICECHARTING_FEASIBILITY_SPIKE.md), which this does NOT replace. This
-- function's value is: automate the manual force-enqueues, stop the backlog
-- rebuilding, give high-value cards an honest asking estimate + working sold link,
-- and catch the PPT-covered minority automatically.
--
-- CHURN SAFETY (the load-bearing design point)
-- --------------------------------------------
-- Dormancy (20260909000000) parks a sub-$50 card ~365 d out after 3 clean empties
-- so the worker stops re-confirming "still empty" forever. But high-value (>= $50)
-- cards are DELIBERATELY EXEMPT from dormancy (their price matters most, keep them
-- fresh), so a naive repeating sweep of this tail would reintroduce exactly the
-- empty-result churn dormancy exists to kill. The fix reuses the EXISTING refresh
-- cadence instead of inventing a new one: a verified-empty non-mover lands in the
-- `cold` tier (next_sold_refresh_at = now + 30 d; active tiers hot 1 / normal 3 /
-- warm 7 / cold 30 are all <= 30 d). Gating on `next_sold_refresh_at <= now()`
-- therefore re-checks each empty high-value card only every ~30 d, not every run.
-- Never-processed cards (next_sold_refresh_at null / 'epoch', or no refresh row —
-- LEFT JOIN) are past/NULL and stay eligible. No new interval, no dormancy change.
--
-- PRIORITY: 45 — above the bulk sealed sweep (40) since these are high-value
-- singles with NO comp at all, but below every demand-driven band (hot-mover
-- 76-99, newest-set 76) so it fills idle worker capacity without starving demand.
-- Mirrors the manual force_enqueue's ~50 without jumping the demand bands.
--
-- Structurally copied from market_sold_enqueue_newest_release_sets
-- (20260909000000): CTE selection -> cross join lateral tcgplayer_active_finishes
-- -> distinct -> bump_leased -> INSERT .. ON CONFLICT DO UPDATE (idempotent, no
-- duplicate queue rows). Invariants: #1 single-writer untouched (this only
-- enqueues; the worker stays the sole comp writer), #3 pg_cron via migration,
-- #9 internal definer function (service_role only). Pure SQL, zero TS.

create or replace function public.market_sold_enqueue_high_value_backfill(
  p_min_price_cents int default 5000,   -- >= $50 (the dormancy-exemption boundary)
  p_limit           int default 100     -- bounded per run; walks the backlog top-down by value
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  with due_cards as (
    select p.id
      from public.pokemon_card_images p
      left join public.pokemon_card_market_refresh r
        on r.pokemon_card_image_id = p.id
      where p.card_number is not null
        and btrim(p.card_number) <> ''
        and p.tcgplayer_price_cents >= p_min_price_cents
        and r.low_value_excluded_at is null
        -- Churn-safe throttle (see header): only cards that are DUE. A
        -- verified-empty high-value card sits in the cold tier (~30 d out) and
        -- is skipped until then; never-processed cards (NULL / 'epoch' / no
        -- refresh row) are eligible.
        and (r.next_sold_refresh_at is null
             or r.next_sold_refresh_at <= now())
        -- Only cards with NO real sold comp yet. An asking-only / empty
        -- placeholder does NOT count as a real comp, so those stay eligible
        -- (re-checked when due, in case real data appears). is_real_sold_source()
        -- mirrors REAL_SOLD_SOURCES in soldCompSource.ts.
        and not exists (
          select 1
            from public.market_sold_comps m
           where m.pokemon_card_image_id = p.id
             and public.is_real_sold_source(m.source)
             and coalesce(m.sample_size, 0) > 0
             and m.average_price_cents is not null
        )
      order by p.tcgplayer_price_cents desc
      limit greatest(1, p_limit)
  ),
  due as (
    -- distinct: tcgplayer_active_finishes() can emit a finish twice; a single
    -- INSERT .. ON CONFLICT DO UPDATE errors on duplicate keys otherwise.
    select distinct c.id as pokemon_card_image_id, f.finish as card_type
      from due_cards c
      cross join lateral public.tcgplayer_active_finishes(c.id) as f(finish)
  ),
  bump_leased as (
    -- Active-lease rows are skipped by the ON CONFLICT WHERE; still lift their
    -- priority so a mid-flight card isn't left below its backfill priority.
    update public.market_sold_finish_queue q
       set priority = greatest(q.priority, 45)
      from due d
      where q.pokemon_card_image_id = d.pokemon_card_image_id
        and q.card_type = d.card_type
        and q.lease_until is not null
        and q.lease_until >= now()
      returning q.pokemon_card_image_id
  )
  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  )
  select d.pokemon_card_image_id, d.card_type, 45, now()
    from due d
  on conflict (pokemon_card_image_id, card_type) do update
    set priority = greatest(
          public.market_sold_finish_queue.priority,
          excluded.priority
        )
    where public.market_sold_finish_queue.lease_until is null
       or public.market_sold_finish_queue.lease_until < now();
end;
$$;

-- Invariant #9: internal definer function, not a client surface.
revoke execute on function public.market_sold_enqueue_high_value_backfill(int, int)
  from public, anon, authenticated;
grant execute on function public.market_sold_enqueue_high_value_backfill(int, int)
  to service_role;

-- pg_cron (invariant #3): every 6 h. Self-throttling (see header), so once the
-- ~527-card backlog drains (~1-2 days at limit 100/run) this goes mostly idle,
-- re-checking only cards whose cold-tier window came due + newly-uncomped cards.
-- cron.schedule upserts by jobname, so this is safe to re-run.
select cron.schedule(
  'sold-comps-enqueue-high-value-backfill',
  '0 */6 * * *',
  $$ select public.market_sold_enqueue_high_value_backfill() $$
);
