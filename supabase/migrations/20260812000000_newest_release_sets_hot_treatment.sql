-- ---------------------------------------------------------------------------
-- Give the N most-recently-released card_sets (default 3) the same sold-comps
-- queue treatment as dashboard_hot_movers (Hot 24): auto-enqueued on a cron
-- cadence, and — because they land in the same priority >= 76 band the queue
-- worker already treats as "hot" — never dead-lettered (plateau-leased
-- instead, exactly like a hot mover that exhausts its attempts).
--
-- This is purely additive: it does not touch dashboard_hot_movers or its
-- 24-slot ranking. A same-day release has no price delta yet and would never
-- earn a Hot 24 slot on its own merits, which is exactly the gap this closes
-- (e.g. "Pitch Black" release, 2026-07-17).
--
-- Budgets, plausibility guards (browseEstimateAcceptable/pptSoldAcceptable),
-- and the PPT hot_mover credit bucket all still apply unchanged — this only
-- changes queue priority and cron enqueue cadence, not correctness gates.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- newest_release_card_sets(p_n)
--   The p_n most recently released card_sets, by max(set_release_date).
--   Same aggregate as list_distinct_pokemon_card_sets(), scoped to singles
--   only (card_number not blank) to mirror dashboard_hot_movers' own scope —
--   sealed products have no PPT/Finding sold-comp source (observed-only).
-- ---------------------------------------------------------------------------
create or replace function public.newest_release_card_sets(p_n int default 3)
returns table (card_set text)
language sql
stable
security invoker
set search_path = public
as $$
  select t.card_set
  from (
    select
      p.card_set,
      max(p.set_release_date) as newest
    from public.pokemon_card_images p
    where p.card_set is not null and btrim(p.card_set) <> ''
      and p.card_number is not null and btrim(p.card_number) <> ''
      and p.set_release_date is not null
      and p.set_release_date <= current_date
    group by p.card_set
  ) t
  order by t.newest desc, t.card_set
  limit greatest(p_n, 0);
$$;

comment on function public.newest_release_card_sets(int) is
  'The p_n most recently released singles card_sets by set_release_date. Backs the newest-set sold-comps hot treatment.';

grant execute on function public.newest_release_card_sets(int) to service_role;

-- ---------------------------------------------------------------------------
-- market_sold_enqueue_protected(p_card_id, p_card_type, p_priority)
--   Same body as market_sold_enqueue(), minus the dashboard_hot_movers gate —
--   for callers that have already decided a card deserves hot-tier treatment
--   by some other rule (here: newest-release-set membership). Keeps the same
--   24h same-day dedupe and lease-preserving upsert semantics.
-- ---------------------------------------------------------------------------
create or replace function public.market_sold_enqueue_protected(
  p_card_id   uuid,
  p_card_type public.market_rss_card_type,
  p_priority  int
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last_ingest timestamptz;
begin
  select last_sold_ingest_at into v_last_ingest
    from public.pokemon_card_market_refresh
    where pokemon_card_image_id = p_card_id;

  if v_last_ingest is not null and now() - v_last_ingest < interval '1 day' then
    return;
  end if;

  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  ) values (
    p_card_id, p_card_type, p_priority, now()
  )
  on conflict (pokemon_card_image_id, card_type) do update
    set priority = greatest(
          public.market_sold_finish_queue.priority,
          excluded.priority
        )
    where public.market_sold_finish_queue.lease_until is null
       or public.market_sold_finish_queue.lease_until < now();

  update public.market_sold_finish_queue
    set priority = greatest(priority, p_priority)
    where pokemon_card_image_id = p_card_id
      and card_type = p_card_type
      and lease_until is not null
      and lease_until >= now();
end;
$$;

grant execute on function public.market_sold_enqueue_protected(uuid, public.market_rss_card_type, int)
  to service_role;

-- ---------------------------------------------------------------------------
-- market_sold_enqueue_newest_release_sets(p_n)
--   Iterates every singles card in the p_n newest-released card_sets, derives
--   active finishes via tcgplayer_active_finishes(), and enqueues each at
--   priority 76 — the same floor dashboard_hot_movers' rank-24 slot gets, so
--   the queue worker's `priority >= 76` hot-tier check (never dead-letter,
--   6h plateau lease instead) covers these cards automatically.
--   Called by the sold-comps-enqueue-newest-sets pg_cron job.
-- ---------------------------------------------------------------------------
create or replace function public.market_sold_enqueue_newest_release_sets(p_n int default 3)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_card   record;
  v_finish public.market_rss_card_type;
begin
  for v_card in
    select p.id as pokemon_card_image_id
      from public.pokemon_card_images p
      where p.card_set in (select card_set from public.newest_release_card_sets(p_n))
  loop
    for v_finish in
      select f from public.tcgplayer_active_finishes(v_card.pokemon_card_image_id) as f
    loop
      perform public.market_sold_enqueue_protected(
        v_card.pokemon_card_image_id,
        v_finish,
        76
      );
    end loop;
  end loop;
end;
$$;

grant execute on function public.market_sold_enqueue_newest_release_sets(int) to service_role;

-- ---------------------------------------------------------------------------
-- pg_cron: same 30-minute cadence as sold-comps-enqueue-due.
-- ---------------------------------------------------------------------------
select cron.schedule(
  'sold-comps-enqueue-newest-sets',
  '*/30 * * * *',
  $$ select public.market_sold_enqueue_newest_release_sets(3) $$
);
