-- ---------------------------------------------------------------------------
-- Collaborative Binders — portfolio_value_snapshots becomes collection-scoped.
-- ---------------------------------------------------------------------------
--
-- portfolio_value_snapshots has been keyed (user_id, snapshot_date) since
-- 20260713000000, when a user had exactly one collection and the two keys were
-- interchangeable. They no longer are. The history is a property of the
-- COLLECTION whose holdings produced it, not of whoever happens to own that
-- collection today:
--
--   * accept_ownership_transfer() (20261038000000) re-points
--     user_collections.user_id at the new owner. Under the old key the binder's
--     entire value history would stay filed under the OUTGOING owner — visible
--     to a person who no longer has the binder, invisible to the person who
--     does.
--   * delete-account cascades off auth.users. A binder that survives a
--     transfer out of a deleted account would lose its history to that
--     account's cascade.
--   * A user with a personal collection AND three binders produced ONE row per
--     day summing all four, so /collection's chart described a different
--     population than the total rendered above it the moment the page became
--     collection-scoped (§1 of this feature).
--
-- After this migration the row follows the collection: the FK cascades from
-- user_collections (which itself cascades from auth.users), so deleting a
-- binder still clears its history, deleting an account still clears everything
-- that account still owns, and a transferred binder keeps its own past.
--
-- SHAPE CHANGE — the sole writer (supabase/functions/portfolio-snapshot) and
-- the sole reader (listing-admin/src/usePortfolioHistory.ts) are updated in the
-- same change. Invariant #1 still holds: nothing else writes this table.
--
-- On a database that ran 20261033000000 the table is EMPTY, so the backfill
-- below is a no-op; it exists for a database where the wipe was skipped. Note
-- the backfill can only ever produce the PERSONAL collection's id — before
-- binders existed, that is the only collection any write path could reach, and
-- the aggregate a pre-binder row holds is exactly that collection's contents.
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. collection_id — added nullable, backfilled, then pinned NOT NULL
-- ===========================================================================

alter table public.portfolio_value_snapshots
  add column collection_id uuid references public.user_collections (id) on delete cascade;

-- The personal collection is `is_default` (20260611090000). NOTE: there is no
-- `is_personal` column anywhere in this schema — `is_default` is the personal
-- flag the whole feature keys on (see the M1 vocabulary header,
-- 20261034000000).
update public.portfolio_value_snapshots pvs
   set collection_id = uc.id
  from public.user_collections uc
 where uc.user_id = pvs.user_id
   and uc.is_default
   and pvs.collection_id is null;

-- A row whose user has no personal collection cannot be attributed to any
-- collection, and there is nothing to migrate it to: the 20261033000000 seed
-- gives every auth user one, so this can only be a row whose owning user is
-- gone (impossible — the old FK cascaded) or a database where that seed did not
-- run. Deleting is correct rather than merely convenient: an unattributable
-- daily aggregate is not recoverable data, and it would block the NOT NULL
-- below.
--
-- Unlike 20261035000000's equivalent step (which raises), this DELETES: a lot
-- carries a user's own cost basis and losing one silently is real data loss,
-- whereas a snapshot row is a derived daily aggregate the Edge Function
-- recomputes from scratch every night.
delete from public.portfolio_value_snapshots where collection_id is null;

alter table public.portfolio_value_snapshots
  alter column collection_id set not null;

comment on column public.portfolio_value_snapshots.collection_id is
  'The collection this day''s aggregate describes. Replaced user_id as the key half in 20261040000000 — history follows the collection through an ownership transfer, and a user with several binders now gets one row per binder per day instead of one blended row.';

-- ===========================================================================
-- 2. Re-key: (user_id, snapshot_date) -> (collection_id, snapshot_date)
-- ===========================================================================
--
-- Dropping user_id would drop the PK on its own (a column cannot leave a
-- primary key), but the constraint is dropped explicitly so the re-key is
-- visible in the diff rather than being a side effect. Dropping the column also
-- takes its auth.users FK with it.
--
-- The old RLS policy references user_id and must be dropped BEFORE the column
-- can be removed; see section 3 for the replacement policy.

drop policy if exists "portfolio_value_snapshots_select_own"
  on public.portfolio_value_snapshots;

alter table public.portfolio_value_snapshots
  drop constraint portfolio_value_snapshots_pkey;

alter table public.portfolio_value_snapshots
  drop column user_id;

alter table public.portfolio_value_snapshots
  add primary key (collection_id, snapshot_date);

-- No separate index is added: the new PK leads with collection_id, which is
-- exactly the shape of the only read (usePortfolioHistory: collection_id = ?
-- and snapshot_date >= ?). prune_portfolio_value_snapshots() scans on
-- snapshot_date alone and always did — the old PK led with user_id, so its
-- access path is unchanged by this migration.

-- ===========================================================================
-- 3. RLS — membership, not ownership
-- ===========================================================================
--
-- Deliberately NARROWER than the item tables' M3 policies (20261036000000),
-- which carry an `is_collection_public()` disjunct so a shared public binder is
-- readable logged-out. A public binder publishes WHICH CARDS are in it; its
-- day-by-day total portfolio value is a different claim (a wealth curve for the
-- collection, and by implication for its owner), and nothing in the product
-- reads this table anonymously today. Members only until a public-binder UI
-- asks for otherwise — widening later is one policy edit, un-publishing a value
-- history is not.
--
-- `to authenticated` for the same reason: with no anon-true disjunct there is
-- nothing for an anon session to gain by evaluating the policy.
--
-- The old policy's `user_id = auth.uid()` belt-and-braces disjunct (kept on the
-- item tables in M3) has no analogue here — the column is gone, and unlike an
-- item row this table has no owner pointer to fall back on. Membership is
-- seeded for every owner by seed_collection_owner_member() (M1), including via
-- the AFTER INSERT trigger on user_collections, so an owner always has a row.
--
-- (The drop of the old policy was moved to section 2 so it precedes the
-- drop column user_id that the policy depends on.)

create policy "portfolio_value_snapshots_select_member"
  on public.portfolio_value_snapshots
  for select
  to authenticated
  using (public.is_collection_member(collection_id));

-- Still no insert/update/delete policy: the portfolio-snapshot Edge Function
-- writes under the service role (bypasses RLS) and is the single writer
-- (invariant #1), exactly as before.

-- ===========================================================================
-- 4. Functions that touch this table — verified, unchanged
-- ===========================================================================
--
-- * prune_portfolio_value_snapshots(integer) (20260713000000, retention raised
--   to 36500 days by 20261016000000) deletes on snapshot_date only and never
--   mentions user_id, so it is correct as-is. Its invariant-#9 revoke
--   (20260822000000) is untouched — this migration does not CREATE OR REPLACE
--   it, so the existing ACL stands.
--
-- * run_data_health_digest()'s portfolio-snapshot sentinel (20260803000000,
--   timing fixed by 20260809000000, currently restated by 20261030000000)
--   counts rows by snapshot_date only — no user_id reference — so the
--   `portfolio_snapshot_stalled` WARN keeps working unmodified. Its meaning
--   widens slightly: "rows written yesterday" now counts collections rather
--   than users, which is the same sentinel (did the cron tick write anything at
--   all) over a larger population.

commit;
