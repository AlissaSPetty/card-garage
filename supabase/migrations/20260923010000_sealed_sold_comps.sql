-- ---------------------------------------------------------------------------
-- Sealed products become sold-comp-eligible (2026-07-25)
-- ---------------------------------------------------------------------------
-- Reverses the posture of 20260919000000, which made sealed permanently
-- unqueueable via a BEFORE INSERT trigger. That trigger was the right fix for
-- its symptom (53 sealed products retrying ~4x/day forever, the entire
-- 204 errors/24 h in market_sold_fetch_health), but it encoded "sealed has no
-- sold source" into the schema. Two of the three refusals behind that claim no
-- longer hold:
--
--   * tryBrowseSoldFallback() refused sealed because "the BIN query for sealed
--     uses a different search strategy than the Finding sold query, so match
--     quality would be poor". The Finding API is dead, and the sealed BIN
--     crawl has been searching eBay successfully via ebaySealedSearchQuery()
--     the whole time. It now serves sealed with that same query.
--   * tryObservedSoldFallback() always worked for sealed — the code even
--     exempted sealed from its plausibility guard on the grounds that observed
--     is sealed's ONLY source. It just needs sample_size >= 3, which sealed can
--     reach: sealed BIN listings are dense and the disappearance detector runs
--     over them like any other row.
--   * PPT stays singles-only. One leg of three, not the chain.
--
-- So the guard is not removed, it is RE-AIMED: market_sold_source_available()
-- now refuses only rows with no usable eBay search text (blank name), which is
-- the one case where every leg is structurally dead. The BEFORE INSERT trigger
-- from 20260919000000 is left exactly as it is and keeps enforcing the
-- predicate by construction — the lesson of that migration (per-enqueuer
-- filters failed twice; guard at the table) still stands, only the predicate
-- changed.
--
-- Mirrored by soldSourceUnavailableReason() in
-- supabase/functions/_shared/listing/sold_source_coverage.ts — keep in sync.
--
-- COST NOTE (operator decision, 2026-07-25): coverage is ALL sealed products,
-- not the newest-sets/hot-movers gate singles use. The bounding mechanism is
-- therefore dormancy, not enqueue selection — market_sold_enqueue_sealed()
-- below honours next_sold_refresh_at, and processSoldFinish() no longer grants
-- sealed the >= $50 high-value dormancy exemption (most sealed is over $50, so
-- the exemption would have reproduced 20260919000000's unbounded churn under a
-- new name). Expect a large one-time burst of first-look fetches that decays as
-- products with no eBay sold presence park in the dormant tier.
-- ---------------------------------------------------------------------------

-- 1) Re-aimed availability predicate ----------------------------------------

create or replace function public.market_sold_source_available(p_card_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.pokemon_card_images pci
     where pci.id = p_card_id
       and pci.name is not null
       and btrim(pci.name) <> ''
  );
$$;

comment on function public.market_sold_source_available(uuid) is
  'True when at least one sold source (observed sales / PokemonPriceTracker / '
  'Browse BIN estimate) can produce a comp for this card. Sealed products are '
  'INCLUDED as of 20260923010000 (Browse serves them via the sealed search '
  'query; the observed leg always could). False only for rows with no '
  'searchable name, where every leg is structurally dead. Mirrored by '
  'soldSourceUnavailableReason() in '
  'supabase/functions/_shared/listing/sold_source_coverage.ts — keep in sync. '
  'NOT the same thing as market_sold_finish_servable(), which answers whether a '
  'pair may HOLD a comp row.';

revoke execute on function public.market_sold_source_available(uuid)
  from public, anon, authenticated;
grant execute on function public.market_sold_source_available(uuid) to service_role;

-- 2) Sealed enqueuer ---------------------------------------------------------
--
-- Separate from market_sold_enqueue_newest_release_sets() rather than folded
-- into it: that function's dedupe window is tuned to a singles launch window
-- (12 h inside 30 days of release, else 24 h), which is wrong for sealed —
-- sealed sold velocity is slow and its comp barely moves day to day. Sealed
-- gets a plain 7-day dedupe plus the same dormancy skip.
--
-- Priority 40: BELOW the hot-mover band (76-99) and below the newest-set band
-- (76) on purpose. Sealed is a catalog-wide sweep of ~10-20k products; letting
-- it outrank the demand-driven singles work would starve the surfaces users
-- actually watch. It fills the queue's idle capacity instead.
--
-- Sealed has no finish variants — one 'Normal' row per product (CLAUDE.md §3),
-- so no tcgplayer_active_finishes() cross join here.
create or replace function public.market_sold_enqueue_sealed(p_limit int default 500)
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
      where (p.card_number is null or btrim(p.card_number) = '')
        and p.name is not null
        and btrim(p.name) <> ''
        and r.low_value_excluded_at is null
        -- Dormancy guard: skip products parked in the dormant tier
        -- (next_sold_refresh_at ~365 d out after 3 straight clean empties).
        -- 60-day cutoff isolates dormant from every active tier (<= 30 d);
        -- NULL / 'epoch' (never processed) stay eligible. This is the ONLY
        -- thing bounding a catalog-wide sealed sweep — see the cost note.
        and (r.next_sold_refresh_at is null
             or r.next_sold_refresh_at <= now() + interval '60 days')
        and (r.last_sold_ingest_at is null
             or now() - r.last_sold_ingest_at >= interval '7 days')
      -- Never-fetched first, then longest-since-fetched. Deterministic id
      -- tiebreak so the sweep drains in a stable order across ticks.
      order by r.last_sold_ingest_at asc nulls first, p.id asc
      limit greatest(1, p_limit)
  ),
  bump_leased as (
    update public.market_sold_finish_queue q
       set priority = greatest(q.priority, 40)
      from due_cards d
      where q.pokemon_card_image_id = d.id
        and q.card_type = 'Normal'::public.market_rss_card_type
        and q.lease_until is not null
        and q.lease_until >= now()
      returning q.pokemon_card_image_id
  )
  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  )
  select d.id, 'Normal'::public.market_rss_card_type, 40, now()
    from due_cards d
  on conflict (pokemon_card_image_id, card_type) do update
    set priority = greatest(
          public.market_sold_finish_queue.priority,
          excluded.priority
        )
    where public.market_sold_finish_queue.lease_until is null
       or public.market_sold_finish_queue.lease_until < now();
end;
$$;

comment on function public.market_sold_enqueue_sealed(int) is
  'Enqueues up to p_limit sealed products (blank card_number) for sold-comp '
  'refresh at priority 40 — below the hot-mover (76-99) and newest-set (76) '
  'bands so a catalog-wide sealed sweep fills idle queue capacity instead of '
  'starving demand-driven singles work. 7-day dedupe; skips dormant-tier and '
  'low-value-excluded products. Sealed is single-finish, so one Normal row '
  'per product.';

-- Invariant #9: internal definer function, not a client surface.
revoke execute on function public.market_sold_enqueue_sealed(int)
  from public, anon, authenticated;
grant execute on function public.market_sold_enqueue_sealed(int) to service_role;

-- 3) Schedule ----------------------------------------------------------------
-- Hourly, 500/tick: ~12k/day of headroom against a sweep that only needs to
-- touch each product once a week. Runs at :35 to avoid stacking on the
-- enqueue-due (:00/:30) jobs.
select cron.schedule(
  'sold-comps-enqueue-sealed',
  '35 * * * *',
  $cron$ select public.market_sold_enqueue_sealed(500); $cron$
);
