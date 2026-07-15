-- ---------------------------------------------------------------------------
-- Guard profiles.is_operator against self-service privilege escalation
-- (production-readiness audit 2026-07-15, finding #1).
-- ---------------------------------------------------------------------------
-- profiles has `grant select, update ... to authenticated` (20260624041814)
-- and a row-scoped "Users update own profile" UPDATE policy — but Postgres
-- RLS has no column granularity, so any signed-up user could
-- `PATCH /rest/v1/profiles?id=eq.<their-uid>` with {"is_operator": true} and
-- self-promote to operator. That unlocks every ops surface gated by
-- public.is_operator() (budgets, dead letters, ingest logs, cron errors,
-- digests) AND review_sold_comp()'s direct profile-row check — whose
-- 'bad_data' verdict deletes sold comps + snapshots, the permanent moat data.
--
-- Fix: a BEFORE INSERT OR UPDATE trigger that rejects any is_operator change
-- from a non-privileged role. A trigger, not column-level grants, because
-- 20260717000000 deliberately codifies blanket `grant all` to the API roles
-- (prod's legacy posture — "RLS is the access gate"), and default privileges
-- re-grant ALL on future tables: a column revoke would contradict that
-- documented posture and silently reopen if the blanket grant were ever
-- re-run. The trigger survives grant drift.
--
-- The function is SECURITY INVOKER **on purpose** (same reasoning as
-- is_operator(), 20260702120000): inside an invoker trigger, current_user is
-- the caller's role — 'authenticated' for PostgREST user requests (blocked),
-- 'service_role' / 'postgres' for internal writes (allowed). The privileged
-- role list mirrors is_operator()'s fallback exactly; keep the two in sync.
--
-- Writers verified unaffected:
--   * handle_new_user() (sign-up trigger, 20260624120001) — SECURITY DEFINER
--     owned by postgres, and it never sets is_operator (column default false,
--     so the INSERT branch passes even for unprivileged callers).
--   * Operator seeding (e.g. 20260702120000's UPDATE) — migrations run as
--     postgres.
--   * Ops promotion via psql/service role — runs as a privileged role.
-- ---------------------------------------------------------------------------

begin;

create or replace function public.profiles_guard_is_operator()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.is_operator then
      raise exception 'profiles.is_operator can only be set by a privileged role';
    end if;
  elsif new.is_operator is distinct from old.is_operator then
    raise exception 'profiles.is_operator can only be changed by a privileged role';
  end if;
  return new;
end;
$$;

comment on function public.profiles_guard_is_operator() is
  'Rejects is_operator changes from non-privileged roles (privilege-escalation '
  'guard, 2026-07-15 audit finding #1). SECURITY INVOKER by design so '
  'current_user reflects the caller; role list mirrors is_operator() — keep '
  'them in sync. See migration 20260805000000.';

-- Trigger functions cannot be invoked directly, but match the repo convention
-- (handle_new_user) of revoking execute anyway.
revoke execute on function public.profiles_guard_is_operator() from public, anon, authenticated;

drop trigger if exists trg_profiles_guard_is_operator on public.profiles;
create trigger trg_profiles_guard_is_operator
  before insert or update on public.profiles
  for each row execute function public.profiles_guard_is_operator();

commit;
