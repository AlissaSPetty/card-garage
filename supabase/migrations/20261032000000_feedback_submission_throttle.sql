-- Rate limit for the in-app "Send feedback" feature (report-issue Edge Function).
--
-- The report-issue function accepts a feedback submission from the browser and
-- files a GitHub issue. It works for BOTH anonymous and signed-in callers, so
-- the throttle key is TEXT rather than a uuid:
--   * signed-in  → "user:<opaque auth uuid>"
--   * anonymous  → "ip:<hex sha256(first-xff-ip + salt)>"
--
-- We deliberately NEVER store a raw IP address. The anon key is a salted hash
-- computed in the Edge Function; this table only ever sees the opaque digest,
-- so the throttle can bound per-IP abuse without the table becoming a log of
-- who visited from where. The salt is a server-only secret (FEEDBACK_IP_SALT,
-- falling back to the service-role key), so the hashes are not reversible by
-- anyone reading this table.
--
-- Modeled directly on public.card_fetch_throttle / consume_card_fetch_call
-- (20260802000000): a fixed-window counter, aligned to the epoch, that returns
-- false once a window's count exceeds the limit. The abuse case here is burst
-- spam of GitHub issue creation (and outbound API cost) from a single caller,
-- not a shared daily cap.

create table public.feedback_submission_throttle (
  throttle_key text        not null,
  window_start timestamptz not null,
  call_count   int         not null default 0,
  primary key (throttle_key, window_start)
);

alter table public.feedback_submission_throttle enable row level security;

-- Server-side throttle bookkeeping only — the report-issue Edge Function
-- (service role) is the sole reader/writer. No anon/authenticated policy: no
-- client has a legitimate reason to read or write these counters directly.
create policy "service_role full access" on public.feedback_submission_throttle
  using (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- consume_feedback_submission(p_key, p_window_minutes default 60, p_limit default 5)
--   → boolean
--
-- Fixed-window counter: buckets now() into p_window_minutes-wide windows
-- aligned to the epoch, increments that window's count for the key, and
-- returns false once the count exceeds p_limit. A window boundary can allow a
-- short double-rate burst (fixed-window tradeoff, same class as the existing
-- consume_card_fetch_call) — acceptable for an abuse backstop, not a precision
-- rate limiter. SECURITY DEFINER with search_path = '' so the table reference
-- must be schema-qualified (below); built-ins resolve from pg_catalog.
-- ---------------------------------------------------------------------------
create or replace function public.consume_feedback_submission(
  p_key text,
  p_window_minutes int default 60,
  p_limit int default 5
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window_seconds int := greatest(60, p_window_minutes * 60);
  v_window_start timestamptz :=
    to_timestamp(floor(extract(epoch from now()) / v_window_seconds) * v_window_seconds);
  v_count int;
begin
  insert into public.feedback_submission_throttle (throttle_key, window_start, call_count)
  values (p_key, v_window_start, 0)
  on conflict (throttle_key, window_start) do nothing;

  update public.feedback_submission_throttle
    set call_count = call_count + 1
    where throttle_key = p_key and window_start = v_window_start
    returning call_count into v_count;

  return v_count <= p_limit;
end;
$$;

-- Invariant #9: internal SECURITY DEFINER functions are not API endpoints.
revoke execute on function public.consume_feedback_submission(text, int, int) from public, anon, authenticated;
grant  execute on function public.consume_feedback_submission(text, int, int) to service_role;

-- ---------------------------------------------------------------------------
-- prune_feedback_submission_throttle(p_days default 7) → bigint
--
-- Windows are only ever relevant for p_window_minutes at a time; keeping a week
-- is generous headroom and enough to inspect a recent spam episode.
-- ---------------------------------------------------------------------------
create or replace function public.prune_feedback_submission_throttle(p_days int default 7)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted bigint;
begin
  delete from public.feedback_submission_throttle
  where window_start < now() - (p_days || ' days')::interval;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.prune_feedback_submission_throttle(int) from public, anon, authenticated;
grant  execute on function public.prune_feedback_submission_throttle(int) to service_role;

-- pg_cron (invariant #3): prune daily. cron.schedule upserts by jobname, so
-- this is safe to re-run.
select cron.schedule(
  'prune-feedback-submission-throttle',
  '20 3 * * *',
  $$ select public.prune_feedback_submission_throttle(7) $$
);
