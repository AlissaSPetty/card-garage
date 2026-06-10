-- ---------------------------------------------------------------------------
-- Phase 1 of SOLD_COMPS_RELIABILITY_PLAN.md — real single-writer lock.
--
-- try_sold_comps_advisory_lock() used pg_try_advisory_xact_lock inside its own
-- RPC transaction, so the lock released the instant the RPC returned — it
-- protected nothing across the worker's multi-minute run. Replace it with an
-- explicit single-row claim table with a TTL, claimed and released by the
-- queue worker via RPCs.
-- ---------------------------------------------------------------------------

create table public.market_sold_worker_lock (
  id           int primary key check (id = 1),
  holder       uuid,
  locked_until timestamptz
);

insert into public.market_sold_worker_lock (id, holder, locked_until)
values (1, null, null);

alter table public.market_sold_worker_lock enable row level security;

create policy "service_role full access" on public.market_sold_worker_lock
  using (auth.role() = 'service_role');

create policy "authenticated read" on public.market_sold_worker_lock
  for select using (auth.role() = 'authenticated');

grant all    on public.market_sold_worker_lock to service_role;
grant select on public.market_sold_worker_lock to authenticated;

-- ---------------------------------------------------------------------------
-- claim_sold_comps_worker_lock(p_holder, p_ttl_seconds) → boolean
--
-- Atomically claims the lock when it is free, expired, or already held by
-- p_holder (re-claim renews the TTL). Returns false when another live holder
-- has it. TTL must comfortably exceed the worker's wall-clock budget so a
-- crashed run cannot block the queue past one cron tick.
-- ---------------------------------------------------------------------------
create or replace function public.claim_sold_comps_worker_lock(
  p_holder      uuid,
  p_ttl_seconds int default 240
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.market_sold_worker_lock
    set holder       = p_holder,
        locked_until = now() + make_interval(secs => p_ttl_seconds)
    where id = 1
      and (locked_until is null or locked_until < now() or holder = p_holder);
  return found;
end;
$$;

grant execute on function public.claim_sold_comps_worker_lock(uuid, int) to service_role;

-- ---------------------------------------------------------------------------
-- release_sold_comps_worker_lock(p_holder)
--
-- Releases only when p_holder still owns the lock (a crashed run whose TTL
-- expired cannot release a successor's claim).
-- ---------------------------------------------------------------------------
create or replace function public.release_sold_comps_worker_lock(p_holder uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.market_sold_worker_lock
    set holder = null, locked_until = null
    where id = 1 and holder = p_holder;
end;
$$;

grant execute on function public.release_sold_comps_worker_lock(uuid) to service_role;

-- The advisory-lock wrapper is misleading and unused after this migration.
drop function if exists public.try_sold_comps_advisory_lock();
