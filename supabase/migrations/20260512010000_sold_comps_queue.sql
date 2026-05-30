-- ---------------------------------------------------------------------------
-- Phase 2: single-writer sold-comps queue gated by dashboard_hot_movers
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- market_sold_finish_queue
-- Per-finish work item. PK = (pokemon_card_image_id, card_type) so the
-- enqueue path is a simple upsert and there are never duplicate rows per finish.
-- ---------------------------------------------------------------------------
create table public.market_sold_finish_queue (
  pokemon_card_image_id uuid                        not null,
  card_type             public.market_rss_card_type not null,
  priority              int                         not null default 50,
  enqueued_at           timestamptz                 not null default now(),
  lease_until           timestamptz,
  attempts              int                         not null default 0,
  last_error            text,
  primary key (pokemon_card_image_id, card_type)
);

-- Dequeue scan: due rows only (no active lease), highest priority first.
create index idx_market_sold_finish_queue_due
  on public.market_sold_finish_queue (priority desc, enqueued_at asc)
  where (lease_until is null or lease_until < now());

alter table public.market_sold_finish_queue enable row level security;

create policy "service_role full access" on public.market_sold_finish_queue
  using (auth.role() = 'service_role');

create policy "authenticated read" on public.market_sold_finish_queue
  for select using (auth.role() = 'authenticated');

grant all    on public.market_sold_finish_queue to service_role;
grant select on public.market_sold_finish_queue to authenticated;

-- ---------------------------------------------------------------------------
-- market_sold_finish_dead_letter
-- Append-only; populated when a queue row exhausts all retry attempts.
-- ---------------------------------------------------------------------------
create table public.market_sold_finish_dead_letter (
  id                    uuid                        primary key default gen_random_uuid(),
  pokemon_card_image_id uuid                        not null,
  card_type             public.market_rss_card_type not null,
  attempts              int                         not null,
  last_error            text,
  search_query          text,
  retry_after           timestamptz,
  original_enqueued_at  timestamptz                 not null,
  failed_at             timestamptz                 not null default now()
);

create index idx_market_sold_dead_letter_card
  on public.market_sold_finish_dead_letter (pokemon_card_image_id);

alter table public.market_sold_finish_dead_letter enable row level security;

create policy "service_role full access" on public.market_sold_finish_dead_letter
  using (auth.role() = 'service_role');

create policy "authenticated read" on public.market_sold_finish_dead_letter
  for select using (auth.role() = 'authenticated');

grant all    on public.market_sold_finish_dead_letter to service_role;
grant select on public.market_sold_finish_dead_letter to authenticated;

-- ---------------------------------------------------------------------------
-- tcgplayer_active_finishes(p_card_id uuid)
--   SQL mirror of tcgplayerActiveFinishes() in TypeScript (_shared/listing/tcg_finish_scope.ts
--   and listing-admin/src/tcgFinishScope.ts). All three must stay in sync.
--
-- Returns the set of market_rss_card_type values (Normal / Holo / Reverse Holo)
-- for which the card has any TCGplayer price signal.
-- Falls back to the full three-finish set when tcgplayer_prices_by_finish IS NULL
-- (TCGPlayer data not yet arrived — do not delete anything in that case).
-- Drops Normal when Normal and Holo share the same primary cents
-- (market_cents ?? low_cents ?? direct_cents).
-- ---------------------------------------------------------------------------
create or replace function public.tcgplayer_active_finishes(p_card_id uuid)
returns setof public.market_rss_card_type
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_raw    jsonb;
  v_legacy numeric;

  -- finish key variant arrays
  normal_keys      text[] := array['Normal',          'normal'];
  holo_keys        text[] := array['Holofoil',        'Holo',          'holofoil'];
  rev_holo_keys    text[] := array['Reverse Holofoil','Reverse Holo',  'reverse holofoil'];

  price_subkeys    text[] := array['market_cents','low_cents','high_cents','direct_cents'];

  v_normal_active  boolean := false;
  v_holo_active    boolean := false;
  v_rev_active     boolean := false;

  v_normal_primary numeric := null;
  v_holo_primary   numeric := null;

  v_key   text;
  v_sub   text;
  v_val   numeric;

  -- primary-cents helpers
  function_primary numeric;
begin
  select tcgplayer_prices_by_finish, tcgplayer_price_cents
    into v_raw, v_legacy
    from public.pokemon_card_images
    where id = p_card_id;

  -- No TCGplayer data at all → full fallback, no deletes.
  if v_raw is null then
    if coalesce(v_legacy, 0) != 0 then
      -- legacy Normal-only signal
      return next 'Normal';
      return next 'Holo';
      return next 'Reverse Holo';
    end if;
    return next 'Normal';
    return next 'Holo';
    return next 'Reverse Holo';
    return;
  end if;

  -- Check Normal
  foreach v_key in array normal_keys loop
    foreach v_sub in array price_subkeys loop
      if (v_raw -> v_key ->> v_sub) is not null then
        v_normal_active := true;
      end if;
    end loop;
  end loop;
  -- Legacy tcgplayer_price_cents also counts as Normal signal.
  if coalesce(v_legacy, 0) != 0 then v_normal_active := true; end if;

  -- Check Holo
  foreach v_key in array holo_keys loop
    foreach v_sub in array price_subkeys loop
      if (v_raw -> v_key ->> v_sub) is not null then
        v_holo_active := true;
      end if;
    end loop;
  end loop;

  -- Check Reverse Holo
  foreach v_key in array rev_holo_keys loop
    foreach v_sub in array price_subkeys loop
      if (v_raw -> v_key ->> v_sub) is not null then
        v_rev_active := true;
      end if;
    end loop;
  end loop;

  -- Drop Normal when it shares primary cents (market→low→direct) with Holo.
  if v_normal_active and v_holo_active then
    -- Compute Normal primary cents
    foreach v_key in array normal_keys loop
      if v_normal_primary is null then
        v_normal_primary := coalesce(
          (v_raw -> v_key ->> 'market_cents')::numeric,
          (v_raw -> v_key ->> 'low_cents')::numeric,
          (v_raw -> v_key ->> 'direct_cents')::numeric
        );
      end if;
    end loop;
    if v_normal_primary is null then
      v_normal_primary := v_legacy;
    end if;
    -- Compute Holo primary cents
    foreach v_key in array holo_keys loop
      if v_holo_primary is null then
        v_holo_primary := coalesce(
          (v_raw -> v_key ->> 'market_cents')::numeric,
          (v_raw -> v_key ->> 'low_cents')::numeric,
          (v_raw -> v_key ->> 'direct_cents')::numeric
        );
      end if;
    end loop;
    -- Drop Normal if both primaries are equal and non-null.
    if v_normal_primary is not null
       and v_holo_primary is not null
       and v_normal_primary = v_holo_primary then
      v_normal_active := false;
    end if;
  end if;

  if v_normal_active   then return next 'Normal'; end if;
  if v_holo_active     then return next 'Holo'; end if;
  if v_rev_active      then return next 'Reverse Holo'; end if;
end;
$$;

grant execute on function public.tcgplayer_active_finishes(uuid) to service_role;
grant execute on function public.tcgplayer_active_finishes(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Finish-sync trigger: on first TCGplayer data arrival for a card, delete
-- market_sold_comps rows for finishes that TCGplayer does not recognise.
-- Fires ONCE per card (OLD IS NULL → non-NULL transition only).
-- ---------------------------------------------------------------------------
create or replace function private.sync_market_sold_comps_finishes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active  public.market_rss_card_type[];
begin
  -- One-time operation: only when TCGPlayer data first arrives.
  if old.tcgplayer_prices_by_finish is not null then
    return new;
  end if;
  if new.tcgplayer_prices_by_finish is null then
    return new;
  end if;

  select array_agg(f) into v_active
    from public.tcgplayer_active_finishes(new.id) as f;

  if v_active is null or array_length(v_active, 1) = 0 then
    return new;
  end if;

  delete from public.market_sold_comps
    where pokemon_card_image_id = new.id
      and card_type != all(v_active);

  return new;
end;
$$;

create trigger trg_sync_market_sold_comps_finishes
  after update of tcgplayer_prices_by_finish on public.pokemon_card_images
  for each row execute function private.sync_market_sold_comps_finishes();

-- ---------------------------------------------------------------------------
-- market_sold_enqueue(p_card_id, p_card_type, p_priority)
--
-- Refuses non-hot-movers and cards ingested within the last 24 h.
-- Lease preservation: when a row has an active lease, only priority is updated.
-- ---------------------------------------------------------------------------
create or replace function public.market_sold_enqueue(
  p_card_id   uuid,
  p_card_type public.market_rss_card_type,
  p_priority  int default 50
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last_ingest timestamptz;
begin
  -- Gate: card must be in dashboard_hot_movers.
  if not exists (
    select 1 from public.dashboard_hot_movers
    where pokemon_card_image_id = p_card_id
  ) then
    return;
  end if;

  -- Gate: no same-day duplicate (24 h window on last_sold_ingest_at).
  select last_sold_ingest_at into v_last_ingest
    from public.pokemon_card_market_refresh
    where pokemon_card_image_id = p_card_id;

  if v_last_ingest is not null and now() - v_last_ingest < interval '1 day' then
    return;
  end if;

  -- Upsert with lease preservation: when an active lease exists, only priority
  -- is updated so mid-flight worker leases are not broken.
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

  -- When a row had an active lease the DO UPDATE WHERE was skipped; still
  -- bump priority outside the conditional for active-lease rows.
  update public.market_sold_finish_queue
    set priority = greatest(priority, p_priority)
    where pokemon_card_image_id = p_card_id
      and card_type = p_card_type
      and lease_until is not null
      and lease_until >= now();
end;
$$;

grant execute on function public.market_sold_enqueue(uuid, public.market_rss_card_type, int)
  to service_role;

-- ---------------------------------------------------------------------------
-- market_sold_enqueue_due()
--
-- Iterates dashboard_hot_movers ordered by rank, derives active finishes via
-- tcgplayer_active_finishes(), and enqueues each due (card, finish) pair.
-- Priority = 100 - rank (rank 1 → priority 99, rank 24 → priority 76).
-- Returns the number of new rows added to the queue.
-- Called by the sold-comps-enqueue-due pg_cron job (Phase 3).
-- ---------------------------------------------------------------------------
create or replace function public.market_sold_enqueue_due()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_card    record;
  v_finish  public.market_rss_card_type;
  v_before  bigint;
  v_after   bigint;
begin
  select count(*) into v_before from public.market_sold_finish_queue;

  for v_card in
    select pokemon_card_image_id, rank
      from public.dashboard_hot_movers
      order by rank asc
  loop
    for v_finish in
      select f from public.tcgplayer_active_finishes(v_card.pokemon_card_image_id) as f
    loop
      perform public.market_sold_enqueue(
        v_card.pokemon_card_image_id,
        v_finish,
        100 - v_card.rank  -- rank 1 → priority 99, rank 24 → priority 76
      );
    end loop;
  end loop;

  select count(*) into v_after from public.market_sold_finish_queue;
  return (v_after - v_before)::int;
end;
$$;

grant execute on function public.market_sold_enqueue_due() to service_role;

-- ---------------------------------------------------------------------------
-- market_sold_dequeue(p_n, p_max_per_card)
--
-- Selects up to p_n due rows ordered by priority desc, enqueued_at asc.
-- Applies p_max_per_card cap per (pokemon_card_image_id) in the result set
-- to avoid starving lower-priority cards when one card has many finishes.
-- Marks selected rows with a 5-minute lease.
-- ---------------------------------------------------------------------------
create or replace function public.market_sold_dequeue(
  p_n            int,
  p_max_per_card int default 2
)
returns setof public.market_sold_finish_queue
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids   record[];
  v_row   public.market_sold_finish_queue%rowtype;
  v_card  uuid;
  v_card_counts jsonb := '{}'::jsonb;
  v_selected    record[];
  v_count       int;
begin
  -- Collect candidates respecting p_max_per_card with a single pass.
  v_selected := array[]::record[];
  for v_row in
    select *
      from public.market_sold_finish_queue
      where lease_until is null or lease_until < now()
      order by priority desc, enqueued_at asc
      for update skip locked
  loop
    exit when array_length(v_selected, 1) >= p_n;
    v_count := coalesce((v_card_counts ->> v_row.pokemon_card_image_id::text)::int, 0);
    if v_count >= p_max_per_card then continue; end if;
    v_card_counts := jsonb_set(
      v_card_counts,
      array[v_row.pokemon_card_image_id::text],
      to_jsonb(v_count + 1)
    );
    v_selected := v_selected || v_row;
  end loop;

  -- Set lease and return.
  foreach v_row in array v_selected loop
    update public.market_sold_finish_queue
      set lease_until = now() + interval '5 minutes'
      where pokemon_card_image_id = v_row.pokemon_card_image_id
        and card_type             = v_row.card_type;
    return next v_row;
  end loop;
end;
$$;

grant execute on function public.market_sold_dequeue(int, int) to service_role;

-- ---------------------------------------------------------------------------
-- market_sold_force_enqueue(p_card_id, p_card_type)
--
-- Privileged operator escape hatch: bypasses both the hot-mover gate and the
-- 24-hour window check. service_role only. Not callable from the React app.
-- Operators invoke this via psql for one-off backfills of non-hot-movers.
-- ---------------------------------------------------------------------------
create or replace function public.market_sold_force_enqueue(
  p_card_id   uuid,
  p_card_type public.market_rss_card_type
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  ) values (
    p_card_id, p_card_type, 50, now()
  )
  on conflict (pokemon_card_image_id, card_type) do update
    set priority    = greatest(public.market_sold_finish_queue.priority, 50),
        enqueued_at = excluded.enqueued_at,
        attempts    = 0,
        last_error  = null,
        lease_until = null
    where public.market_sold_finish_queue.lease_until is null
       or public.market_sold_finish_queue.lease_until < now();
end;
$$;

-- Intentionally NOT granted to authenticated — service_role only.
grant execute on function public.market_sold_force_enqueue(uuid, public.market_rss_card_type)
  to service_role;

-- ---------------------------------------------------------------------------
-- try_sold_comps_advisory_lock() → boolean
--
-- Thin wrapper around pg_try_advisory_xact_lock so the queue worker can call
-- it via Supabase .rpc() (PostgREST only exposes public-schema functions).
-- The lock key 8675309 is a stable constant — do not change without updating
-- the queue worker.
-- ---------------------------------------------------------------------------
create or replace function public.try_sold_comps_advisory_lock()
returns boolean
language sql
security definer
set search_path = public
as $$
  select pg_try_advisory_xact_lock(8675309);
$$;

grant execute on function public.try_sold_comps_advisory_lock() to service_role;
