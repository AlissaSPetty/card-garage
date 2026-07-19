-- Disk IO relief for the two hottest recurring cron statements (2026-07-18).
--
-- A pg_stat_statements delta sample (37-min window) after the incremental
-- disappearance detector shipped (20260819000000) showed the Disk IO budget
-- was still being drained by:
--
--   1. market_observed_detect_disappearances(): still ~13s/run. The
--      incremental watermark works, but its driving predicate
--      (observed_at > v_since) has no supporting index —
--      market_rss_active_observations only has composite indexes led by
--      ebay_item_id / market_rss_card_id / pokemon_card_image_id, so every
--      30-min run seq-scans the whole table (~220k rows / ~30 MB) just to
--      find the recently-observed pairs. Under a depleted budget (5 MB/s
--      baseline) that scan alone is seconds of real disk time.
--
--   2. market_sold_enqueue_newest_release_sets(5): ~29s/run, every 30 min —
--      now the single heaviest cron statement. The triple-nested plpgsql
--      loop computed tcgplayer_active_finishes() (per-card price-JSON parse)
--      for every one of ~2,850 newest-set cards BEFORE the per-card
--      12/24h dedupe inside market_sold_enqueue_protected() could skip it,
--      so nearly all of the work repeated every 30 minutes for cards that
--      were already deduped.

-- 1) Index the incremental detector's watermark predicate. ------------------

create index if not exists idx_market_rss_active_obs_observed_at
  on public.market_rss_active_observations (observed_at);

-- 2) Set-based newest-sets enqueuer: dedupe-filter FIRST, then finishes. ----
--
-- Semantics are identical to the 20260818000000 loop version: for each
-- singles card in the p_n newest real-expansion sets, enqueue every active
-- finish at priority 76 unless the card's last_sold_ingest_at is inside the
-- launch-window-tiered dedupe (12h when the set's newest release is < 30
-- days old, 24h beyond); leased queue rows only get a priority bump. The
-- dedupe check is per-card (last_sold_ingest_at), so hoisting it above the
-- per-finish fan-out changes nothing observable — it only stops the finish
-- computation and upsert churn for cards that would have been skipped
-- one call deeper. market_sold_enqueue_protected() is unchanged.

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
