-- ---------------------------------------------------------------------------
-- Newest-release-sets enqueuer: honour the empty-dormancy tier (2026-07-23)
-- ---------------------------------------------------------------------------
-- Sold-comp worker telemetry (last 24 h) showed 73.6% of processed finishes
-- returning a *verified clean empty* (1609 of 2185 processed), while the daily
-- API-call budget sat at ~49% used and 0 budget hits — i.e. the worker's
-- binding constraint is wall-clock time, and three-quarters of that time is
-- spent re-confirming "still no sold sales" for the same finishes.
--
-- Root cause: the dormancy machinery already exists. After
-- DORMANT_EMPTY_STREAK (3) consecutive clean empties, processSoldFinish()
-- parks a sub-$50 card in the `dormant` refresh tier — next_sold_refresh_at =
-- now + 365 days (market_refresh.ts TIER_DAYS_SOLD.dormant). But the
-- highest-volume enqueue path, market_sold_enqueue_newest_release_sets()
-- (~2,850 newest-set singles every 30 min), gates ONLY on last_sold_ingest_at
-- (12 h / 24 h launch-window dedupe) and never looks at next_sold_refresh_at.
-- So a dormant newest-set card is re-enqueued every 24 h, re-verified empty,
-- and re-parked — forever. Dormancy is effectively dead for exactly the cards
-- that produce the bulk of the empties.
--
-- Fix: skip cards whose next_sold_refresh_at is far in the future. The active
-- tiers (hot 1 / normal 3 / warm 7 / cold 30 days) are all <= 30 days, and the
-- only tier beyond that is dormant (365). A 60-day cutoff therefore isolates
-- dormant precisely — data-bearing newest-set cards keep their intentional
-- 12/24 h launch-window cadence, and cards still accumulating empties
-- (streak 1-2, not yet dormant) stay in. The high-value exception is honoured
-- for free: processSoldFinish() never assigns the dormant tier to cards with
-- TCGplayer market >= $50, so their next_sold_refresh_at is never 365 d out.
--
-- next_sold_refresh_at defaults to 'epoch' (never-processed cards) and r is a
-- LEFT JOIN (no refresh row yet) — both are far in the PAST / NULL, so neither
-- is skipped. Only genuinely-dormant cards drop out.
--
-- Body otherwise copied verbatim from 20260905000000_low_value_card_exclusion.sql
-- (the prior live definition); only the due_cards predicate gained one line.
-- ---------------------------------------------------------------------------

create or replace function public.market_sold_enqueue_newest_release_sets(p_n int default 3)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  with sets as (
    select ns.card_set,
           case
             when (select max(p.set_release_date)
                     from public.pokemon_card_images p
                     where p.card_set = ns.card_set) >= current_date - 30
               then 12
             else 24
           end as dedupe_hours
      from public.newest_release_card_sets(p_n) ns
  ),
  due_cards as (
    select p.id
      from sets s
      join public.pokemon_card_images p
        on p.card_set = s.card_set
      left join public.pokemon_card_market_refresh r
        on r.pokemon_card_image_id = p.id
      where p.card_number is not null
        and btrim(p.card_number) <> ''
        and r.low_value_excluded_at is null
        -- Dormancy guard (20260909000000): skip cards parked in the dormant
        -- tier (next_sold_refresh_at ~365 d out after 3 straight clean empties).
        -- 60-day cutoff isolates dormant from every active tier (<= 30 d);
        -- NULL / 'epoch' (never processed) stay eligible.
        and (r.next_sold_refresh_at is null
             or r.next_sold_refresh_at <= now() + interval '60 days')
        and (r.last_sold_ingest_at is null
             or now() - r.last_sold_ingest_at
                  >= make_interval(hours => greatest(1, s.dedupe_hours)))
  ),
  due as (
    -- distinct: tcgplayer_active_finishes() can emit a finish twice; the old
    -- loop version absorbed that as two idempotent enqueue calls, but a
    -- single INSERT .. ON CONFLICT DO UPDATE errors on duplicate keys.
    select distinct c.id as pokemon_card_image_id, f.finish as card_type
      from due_cards c
      cross join lateral public.tcgplayer_active_finishes(c.id) as f(finish)
  ),
  bump_leased as (
    update public.market_sold_finish_queue q
       set priority = greatest(q.priority, 76)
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
  select d.pokemon_card_image_id, d.card_type, 76, now()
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
revoke execute on function public.market_sold_enqueue_newest_release_sets(int)
  from public, anon, authenticated;
grant execute on function public.market_sold_enqueue_newest_release_sets(int)
  to service_role;
