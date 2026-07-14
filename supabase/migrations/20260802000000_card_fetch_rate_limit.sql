-- Per-user rate limit for market-comps-card-fetch (production-readiness
-- remediation Phase 8, 2026-07-14).
--
-- Problem: any authenticated user could send `force: true` to bypass the
-- cooldown entirely, and the JWT auth path had no per-user throttle or budget
-- gate at all (unlike the sold-comps path's token buckets) — a scripted free
-- account could hammer the eBay Browse API through the app's shared
-- credentials. `force` is now honored only for cron-secret callers (edge
-- function change, same commit); this migration adds the second half: a
-- per-user fixed-window call counter so a signed-in user viewing many
-- different (never-cached) cards in quick succession still can't run the
-- live eBay fetch unboundedly.
--
-- Modeled on the existing browse_getitem_budget / consume_browse_getitem_call
-- token-bucket pattern (migration 20260610160000), simplified to a fixed
-- window per user instead of a daily refilling bucket — the abuse case here
-- is per-user burst spam, not a shared daily cap.

create table public.card_fetch_throttle (
  user_id      uuid        not null,
  window_start timestamptz not null,
  call_count   int         not null default 0,
  primary key (user_id, window_start)
);

alter table public.card_fetch_throttle enable row level security;

-- Server-side throttle bookkeeping only — the edge function (service role)
-- is the sole reader/writer. No authenticated grant: a user has no legitimate
-- reason to read another user's (or even their own) throttle counter.
create policy "service_role full access" on public.card_fetch_throttle
  using (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- consume_card_fetch_call(p_user_id, p_window_minutes default 10, p_limit default 30)
--   → boolean
--
-- Fixed-window counter: buckets `now()` into p_window_minutes-wide windows
-- aligned to the epoch, increments that window's count for the user, and
-- returns false once the count exceeds p_limit. A window boundary can allow
-- a short double-rate burst (fixed-window tradeoff, same class as the
-- daily-bucket pattern already in this codebase) — acceptable for an abuse
-- backstop, not a precision rate limiter.
-- ---------------------------------------------------------------------------
create or replace function public.consume_card_fetch_call(
  p_user_id uuid,
  p_window_minutes int default 10,
  p_limit int default 30
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window_seconds int := greatest(60, p_window_minutes * 60);
  v_window_start timestamptz :=
    to_timestamp(floor(extract(epoch from now()) / v_window_seconds) * v_window_seconds);
  v_count int;
begin
  insert into public.card_fetch_throttle (user_id, window_start, call_count)
  values (p_user_id, v_window_start, 0)
  on conflict (user_id, window_start) do nothing;

  update public.card_fetch_throttle
    set call_count = call_count + 1
    where user_id = p_user_id and window_start = v_window_start
    returning call_count into v_count;

  return v_count <= p_limit;
end;
$$;

revoke execute on function public.consume_card_fetch_call(uuid, int, int) from public, anon, authenticated;
grant  execute on function public.consume_card_fetch_call(uuid, int, int) to service_role;

-- ---------------------------------------------------------------------------
-- prune_card_fetch_throttle(p_days default 2) → bigint
--
-- Windows are only ever relevant for `p_window_minutes` at a time; keeping a
-- couple of days is generous headroom and enough for any operator to inspect
-- a recent spam episode.
-- ---------------------------------------------------------------------------
create or replace function public.prune_card_fetch_throttle(p_days int default 2)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
begin
  delete from public.card_fetch_throttle
  where window_start < now() - (p_days || ' days')::interval;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.prune_card_fetch_throttle(int) from public, anon, authenticated;
grant  execute on function public.prune_card_fetch_throttle(int) to service_role;

select cron.schedule(
  'card-fetch-throttle-prune',
  '5 2 * * *',
  $$ select public.prune_card_fetch_throttle(2) $$
);
