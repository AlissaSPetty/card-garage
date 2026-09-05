-- ---------------------------------------------------------------------------
-- Collaborative Binders M3 — membership-based RLS on the collection tables.
-- ---------------------------------------------------------------------------
--
-- Replaces the four owner-only `for all using (auth.uid() = user_id)` policies
-- that have gated collections since 20260611090000 / 20260628032403 /
-- 20260726000000 with split per-command policies:
--
--   * SELECT widens from "the owner" to "any member, plus anyone at all when
--     the collection is public" — including anon, which is what makes a shared
--     public binder link work for a logged-out visitor (same posture as the
--     rest of the product surface, 20260810000000).
--   * INSERT / UPDATE / DELETE widen from "the owner" to "any member of a
--     collection that is not archived". Archival is read-only by construction:
--     every write policy consults is_collection_archived().
--
-- Two structural points that the policies rest on and a later change must not
-- undo:
--
--   1. An item row's user_id is the collection OWNER, enforced by the composite
--      FK (collection_id, user_id) -> user_collections (id, user_id) that all
--      three item tables now carry (lots gained theirs in M2). That is why the
--      item write policies check membership of collection_id and NOT
--      `user_id = auth.uid()`: a collaborator legitimately writes rows carrying
--      the owner's user_id, and the FK — which bypasses RLS — is what stops
--      anyone pointing a row at a collection whose owner does not match.
--
--   2. The SELECT policies lead with the plain `user_id = (select auth.uid())`
--      column test before the two helper calls. It is a deliberate belt-and-
--      braces: user_id IS the owner, so it can only ever grant an owner access
--      to their own collection, and it keeps a collection readable by its owner
--      even if the collection_members row seeded by
--      seed_collection_owner_member() were ever missing. It is also the cheap
--      disjunct, which lets the planner skip the per-row function call on the
--      overwhelmingly common "reading my own stuff" path.
--
-- Grant posture is untouched: 20260717000000 already grants anon /
-- authenticated ALL on every table in public, so RLS is the only gate and no
-- new GRANT is required for the anon read paths below.
--
-- Function availability constrains which policies may name anon:
-- is_collection_member() and is_collection_public() are granted to anon (M1);
-- is_collection_owner() and is_collection_archived() are NOT. Every policy
-- naming those two is therefore `to authenticated` only.
--
-- Note the write policies are not the app's main write path — the collection
-- RPCs are, and SECURITY DEFINER ones bypass RLS entirely. They exist so the
-- direct PostgREST path cannot do more than the RPCs do, and so the rules are
-- stated once in the database rather than only in TypeScript.
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. user_collections
-- ===========================================================================

drop policy if exists user_collections_own on public.user_collections;

create policy user_collections_select on public.user_collections
  for select to anon, authenticated
  using (
    user_id = (select auth.uid())
    or public.is_collection_member(id)
    or public.is_collection_public(id)
  );

-- Creating a collection means owning it. The per-tier count limit is the
-- enforce_collection_cap() trigger (M4, 20261037000000), not this policy —
-- a policy cannot produce the actionable error message a cap needs.
create policy user_collections_insert on public.user_collections
  for insert to authenticated
  with check (user_id = (select auth.uid()));

-- Rename / visibility / archive-state changes are the owner's alone, and an
-- archived binder is read-only.
--
-- CONSEQUENCE, flagged deliberately: this makes UN-archiving impossible
-- through PostgREST, because USING sees the pre-update (archived) row. Restore
-- must be a SECURITY DEFINER RPC in the milestone that ships the archive UI —
-- do not "fix" it by dropping the archived test from USING, which would make
-- every archived binder writable again.
create policy user_collections_update on public.user_collections
  for update to authenticated
  using (
    public.is_collection_owner(id)
    and not public.is_collection_archived(id)
  )
  with check (
    public.is_collection_owner(id)
    and not public.is_collection_archived(id)
  );

-- Deletion stays available on an archived binder: archival is how a downgrade
-- parks data, and the owner must still be able to clear it out.
create policy user_collections_delete on public.user_collections
  for delete to authenticated
  using (public.is_collection_owner(id));

-- ===========================================================================
-- 2. user_collection_cards
-- ===========================================================================

drop policy if exists user_collection_cards_own on public.user_collection_cards;

create policy user_collection_cards_select on public.user_collection_cards
  for select to anon, authenticated
  using (
    user_id = (select auth.uid())
    or public.is_collection_member(collection_id)
    or public.is_collection_public(collection_id)
  );

create policy user_collection_cards_insert on public.user_collection_cards
  for insert to authenticated
  with check (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  );

create policy user_collection_cards_update on public.user_collection_cards
  for update to authenticated
  using (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  )
  with check (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  );

create policy user_collection_cards_delete on public.user_collection_cards
  for delete to authenticated
  using (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  );

-- ===========================================================================
-- 3. user_graded_cards
-- ===========================================================================

drop policy if exists user_graded_cards_own on public.user_graded_cards;

create policy user_graded_cards_select on public.user_graded_cards
  for select to anon, authenticated
  using (
    user_id = (select auth.uid())
    or public.is_collection_member(collection_id)
    or public.is_collection_public(collection_id)
  );

create policy user_graded_cards_insert on public.user_graded_cards
  for insert to authenticated
  with check (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  );

create policy user_graded_cards_update on public.user_graded_cards
  for update to authenticated
  using (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  )
  with check (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  );

create policy user_graded_cards_delete on public.user_graded_cards
  for delete to authenticated
  using (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  );

-- ===========================================================================
-- 4. user_collection_card_lots
-- ===========================================================================
--
-- Same shape as the other two item tables now that M2 gave lots a
-- collection_id. The anon SELECT branch matters for the public-binder read
-- path: the collection page reads cost-basis/"since added" data from lots
-- alongside the card rows, so gating lots differently would leave a public
-- binder half-readable.
--
-- ⚠️ PRIVACY NOTE, decide before any public-binder UI ships: unlike the other
-- two item tables, this one carries price_cents — what the owner actually PAID
-- — plus acquired_at. The `is_collection_public()` branch therefore publishes
-- a public binder's purchase history to anyone, logged out included. That is
-- the posture asked for so the public read path is whole, but "I shared my
-- cards" and "I shared what I paid for them" are different consents. If the
-- product wants the former only, the narrow fix is to drop the
-- is_collection_public() disjunct from THIS policy (keeping it on cards and
-- graded) and have the public view derive value from catalog prices, not lots.
--
-- Note the ORIGINAL policy name is quoted — it was created as
-- "users manage own lots" (20260628032403), not as an identifier.

drop policy if exists "users manage own lots" on public.user_collection_card_lots;

create policy user_collection_card_lots_select on public.user_collection_card_lots
  for select to anon, authenticated
  using (
    user_id = (select auth.uid())
    or public.is_collection_member(collection_id)
    or public.is_collection_public(collection_id)
  );

create policy user_collection_card_lots_insert on public.user_collection_card_lots
  for insert to authenticated
  with check (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  );

create policy user_collection_card_lots_update on public.user_collection_card_lots
  for update to authenticated
  using (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  )
  with check (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  );

create policy user_collection_card_lots_delete on public.user_collection_card_lots
  for delete to authenticated
  using (
    public.is_collection_member(collection_id)
    and not public.is_collection_archived(collection_id)
  );

commit;
