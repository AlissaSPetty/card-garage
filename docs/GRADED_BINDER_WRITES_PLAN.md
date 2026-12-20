# Graded cards in shared binders — plan

**Status:** approved, 2026-12-20 (Agent-Teams mode, workstream `graded-binder-writes`), branch `graded-cards-group-binder`. Live work queue; retire once the boxes are closed.

## Problem

Binder members can add raw cards to a shared binder but not graded slabs. Every graded write in a binder throws `GRADED_BINDER_UNSUPPORTED`:

| Entry point | Path today | Where it is refused |
|---|---|---|
| Card detail, "Save Graded Card" with no price | `useQuickAdjustLot` → (binder) | `useCollectionLots.ts:300` |
| Card detail, graded "reduce / delete unlogged" | `useGradedCollectionAdjust` | `useGradedCollection.ts:141` |
| `/collection` holdings ± on a graded line | `useGradedCollectionAdjust` | `useGradedCollection.ts:141` |
| Card detail, "Save Graded Card" **with a price** | `collection_add_lot` → ZB030 | server; shows `LOT_BINDER_UNSUPPORTED` (same as raw) |

**Root cause:** the only graded write RPC, `graded_collection_adjust_quantity` (`20260726000000`), always writes to the caller's personal collection. Raw cards got a binder version, `binder_adjust_quantity` (`20261038000000`), but graded cards never got one.

**Already in place, so no change needed:**
- `user_graded_cards.collection_id`
- Member-scoped RLS (`20261036000000` §3)
- The `stamp_added_by` and `touch_collection_activity` triggers on `user_graded_cards`
- Owner-count aggregation
- `import_collection_contents` / `duplicate_personal_to_binder` already copy graded rows into binders
- The graded read hook is already collection-scoped

So graded rows can already *exist* in a binder (via import). They just can't be edited there.

## Scope decision (recommended)

**PR 1: graded quantity parity with raw.** Binder graded writes are quantity-only, exactly like raw binder writes today. A graded add with a price keeps the existing `LOT_BINDER_UNSUPPORTED` message, same as raw.

**Out of scope (possible PR 2):** binder cost-basis lots for raw *and* graded, i.e. lifting ZB030 from `collection_add_lot` / `collection_quick_adjust_lot`. That is a separate, pre-existing limitation that affects both kinds of card equally. It also needs its own design for who owns or edits a collaborator's lot (`collection_delete_lot` etc. key on `user_id = auth.uid()`, which is the owner). → **Operator decision 2026-12-20: PR 2 stays out.**

**Public binder view does not show graded cards at all.** `PublicBinderPage.tsx` reads only `user_collection_cards` (`:82`), never `user_graded_cards`, whether the binder is public or not. This gap already exists (imported slabs are invisible there too), but it becomes more visible once collaborators can add slabs. RLS already allows anon reads of a public binder's graded rows (`20261036000000` §3), so the fix is frontend-only. → **Operator decision 2026-12-20: deferred to its own PR.** It is a separate read-path feature, and its design (graded section layout, whether to show values given graded price data is paid-only) needs its own decision.

## PR 1: tasks

### Migration `20261117000000_binder_graded_adjust_quantity.sql`
- [x] `public.binder_graded_adjust_quantity(p_collection_id uuid, p_card_id uuid, p_company text, p_grade text, p_delta integer) returns integer`
  - `security definer`, `set search_path = public`. The item row's `user_id` must be the binder **owner** (composite FK), which a collaborator's `auth.uid()` is not.
  - Body mirrors `binder_adjust_quantity` line for line, with the key swapped to `(company, grade)`:
    - Error checks:
      - ZB021: not authenticated
      - non-zero delta
      - company and grade non-blank, same as `graded_collection_adjust_quantity`
      - ZB040: not a member
      - ZB041: binder archived
      - ZB042: target is the personal collection
    - Write logic:
      - Positive delta: upsert on `(collection_id, pokemon_card_image_id, grading_company, grade)`.
      - Negative delta: update while the quantity stays above 0, otherwise delete and return 0.
  - Leave `added_by_user_id` to the existing BEFORE INSERT trigger. Don't write it in the function.
- [x] `comment on function …`
- [x] Invariant #9: `revoke execute … from public, anon;` and `grant execute … to authenticated, service_role;`. This is a deliberate client surface with in-body auth checks.

### Frontend (`listing-admin/src/`)
- [x] `useGradedCollection.ts`: when `binderId` is set, call `binder_graded_adjust_quantity`. On ZB042, fall back to the personal RPC, using the same recovery as `useCollectionAdjust` (binderId can briefly name the personal collection while the membership list loads). Delete `GRADED_BINDER_UNSUPPORTED` and its header comment.
- [x] `useCollectionLots.ts` `useQuickAdjustLot`: when `binderId` is set and `gradingCompany` is present, route to `binder_graded_adjust_quantity` (quantity-only, no lot, no optimistic lot row), mirroring the raw branch. Update the header doc ("Graded is refused outright" → no longer true). **Same change as the hook edit above:** this file imports and throws `GRADED_BINDER_UNSUPPORTED` (`:15`, `:300`), so deleting the constant without rewiring this branch breaks the build.
- [x] Remove the stale "no binder graded RPC" comments: `CardDetailPage.tsx:609`, `MyCollectionPanel.tsx:392-395`, `collection/HoldingsList.tsx:330`.
- [x] Check that the write-gate (`canWriteCards`, archived) already disables graded controls the same way it does raw. No new capability is needed, and graded *holdings* are not tier-gated (only graded *price data* is).

### Tests
- [x] DB integration test (`__tests__/integration/binderGradedAdjust.integration.test.ts`; none exists for binders yet). Cover:
  - A member adds a graded card: the row lands in the binder with `user_id` set to the owner and `added_by` set to the member.
  - Increment and decrement to zero deletes the row.
  - A non-member gets ZB040.
  - An archived binder gives ZB041.
  - The personal collection gives ZB042.
  - anon cannot EXECUTE.
- [x] Vitest: graded adjust and quick-adjust in binder mode call the new RPC with `p_collection_id`, and fall back to the personal RPC on ZB042. Two targets, neither of which has a test file today:
  - `useGradedCollectionAdjust`: add `useGradedCollection.test.tsx`.
  - `useQuickAdjustLot` graded-binder branch: add `useCollectionLots.test.tsx`. Also assert that a binder graded quick-add paints no optimistic lot row, and that the raw binder branch is unchanged.

### Docs (invariant #7)
- [x] `docs/DATABASE.md` / `docs/where-to-start.md` collaborative-binders entry: add the new RPC.
- [x] `docs/FRONTEND.md`: graded binder writes.
- [x] `docs/COMPLETED_FEATURES.md` entry.
- [x] CLAUDE.md: at most extend the "Collaborative binders" row's migration range.

### Verification
- [x] `npm test` (root), `listing-admin` vitest + `tsc`, and the integration test against local Supabase.
- [x] Browser pass as a binder **collaborator** (not the owner), done 2026-12-20 (headless Chromium against a local stack, free-tier collaborator; all steps passed, no console errors). Not checked: narrow width, keyboard. Steps:
  - Add a slab with no price. It shows in the binder, not in My Collection.
  - Try a priced add. It shows the lot message.
  - Use ± on the `/collection` holdings line.
  - Archive the binder: graded controls should be disabled.
- [ ] Prod: `supabase db push` only with operator approval.

## Risks / notes
- If the new RPC were SECURITY INVOKER it would fail the composite FK for collaborators. It must be DEFINER, with the auth checks restated in the body (same rationale as `binder_adjust_quantity`).
- Graded binder adds stay "unlogged" (no lot row). The owner can still materialise lots later via `collection_backfill_unlotted_lots`, which already works per collection.
