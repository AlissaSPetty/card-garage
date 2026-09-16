-- 20261054000000_pricecharting_daily_enqueuer.sql
--
-- WHY
-- ---
-- Once a card has a confirmed PriceCharting mapping (a non-null pricecharting_id
-- in pokemon_card_pricecharting_id), its price should be refreshed routinely.
-- The existing sold-comp enqueuers — hot-mover (demand-driven), newest-release-sets
-- (recency-driven), high-value-backfill (uncomped ≥$50 tail), and sealed-sweep
-- (catalog-wide sealed) — only incidentally reach PC-mapped cards when they reach
-- those cards for OTHER reasons. Cards that fall outside all four paths
-- (low-volatility singles $5-$50, sealed products not covered by other paths)
-- would never get a price refresh after their first mapping pass.
--
-- This function closes that gap: it enqueues EVERY card with a confirmed PC
-- mapping once per day. Criteria:
--   singles: tcgplayer_price_cents >= $5 (p_min_tcg_cents_singles)
--   sealed:  all confirmed-mapped products (no price gate; sealed MSRP is the
--            guard baseline in the worker, not the enqueue selector)
--
-- ONE FINISH PER CARD
-- PriceCharting publishes one aggregate price (no finish breakdown), so
-- tryPriceChartingSoldFallback() writes to exactly one finish per card and
-- skips all others. Enqueueing multiple finishes would spend API budget on
-- calls that return null immediately. The enqueuer therefore selects the
-- target finish (Holo > Normal > first active) directly, matching
-- priceChartingTargetFinish() in market_sold_comps_ingest_card.ts. Only
-- that one finish row is enqueued per card.
--
-- NO next_sold_refresh_at GATE
-- The goal is a daily price refresh for mapped cards, not a backfill of
-- uncomped cards. The worker's own refresh cadence (next_sold_refresh_at) still
-- governs when a WRITTEN comp is considered stale — that mechanism is untouched.
-- The enqueuer just ensures a queue row exists once a day so the worker can
-- consider doing a PC refresh when it next picks up that card.
--
-- PRIORITY: 30 — below sealed-sweep (40) and high-value-backfill (45) so it
-- fills idle worker capacity without displacing demand-driven paths. Mirrors
-- the lowest non-demand band in the priority ladder.
--
-- BUDGET: at the 15,000/day PC cap (20261052000000), a fully-mapped population
-- of ~7,000 cards costs ~7,000 calls/day, well under the ceiling. The worker's
-- consume_pricecharting_call() is the hard stop; this enqueuer does not check
-- the budget itself.
--
-- Structurally copied from market_sold_enqueue_high_value_backfill
-- (20261031000000): mapped_cards CTE → DISTINCT ON target finish → bump_leased →
-- INSERT .. ON CONFLICT DO UPDATE (idempotent). Invariants: #1 single-writer
-- untouched, #3 pg_cron via migration, #9 REVOKE from public/anon/authenticated.

create or replace function public.market_sold_enqueue_pricecharting_mapped(
  p_min_tcg_cents_singles int default 500,   -- >= $5 singles price gate
  p_priority              int default 30,
  p_limit                 int default 5000   -- covers a large mapped population daily
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  with mapped_cards as (
    select p.id
      from public.pokemon_card_images p
      join public.pokemon_card_pricecharting_id m
        on m.pokemon_card_image_id = p.id
      left join public.pokemon_card_market_refresh r
        on r.pokemon_card_image_id = p.id
      where m.pricecharting_id is not null         -- exclude negative-cache rows
        and r.low_value_excluded_at is null         -- skip excluded products
        and (
          -- sealed (blank card_number): all confirmed-mapped products
          coalesce(btrim(p.card_number), '') = ''
          -- singles: require minimum TCG price
          or p.tcgplayer_price_cents >= p_min_tcg_cents_singles
        )
      order by p.tcgplayer_price_cents desc nulls last
      limit greatest(1, p_limit)
  ),
  due as (
    -- Pick exactly ONE finish per card: Holo > Normal > first active.
    -- DISTINCT ON with ORDER BY c.id, <priority> selects the highest-priority
    -- finish row per card, matching priceChartingTargetFinish() in TypeScript.
    -- Cards with no active finishes produce no rows (CROSS JOIN collapses) and
    -- are skipped — safe because tcgplayer_active_finishes() returns a full
    -- fallback set when pricing data is absent.
    select distinct on (c.id)
      c.id as pokemon_card_image_id,
      t.f  as card_type
      from mapped_cards c
      cross join lateral public.tcgplayer_active_finishes(c.id) as t(f)
      order by c.id,
        case t.f
          when 'Holo'   then 1
          when 'Normal' then 2
          else               3
        end
  ),
  bump_leased as (
    -- Cards already leased to a worker: raise their priority so a mid-flight
    -- card isn't left below the PC enqueuer's band.
    update public.market_sold_finish_queue q
       set priority = greatest(q.priority, p_priority)
      from due d
      where q.pokemon_card_image_id = d.pokemon_card_image_id
        and q.card_type             = d.card_type
        and q.lease_until is not null
        and q.lease_until >= now()
      returning q.pokemon_card_image_id
  )
  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  )
  select d.pokemon_card_image_id, d.card_type, p_priority, now()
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
revoke execute on function public.market_sold_enqueue_pricecharting_mapped(int, int, int)
  from public, anon, authenticated;
grant execute on function public.market_sold_enqueue_pricecharting_mapped(int, int, int)
  to service_role;

-- pg_cron (invariant #3): daily at 05:00 UTC. At a small mapped population
-- this is near-instant; at full scale (~7,000 cards) it is still a bounded
-- single INSERT pass. cron.schedule upserts by jobname, so re-running is safe.
select cron.schedule(
  'sold-comps-enqueue-pricecharting-mapped',
  '0 5 * * *',
  $$ select public.market_sold_enqueue_pricecharting_mapped() $$
);
