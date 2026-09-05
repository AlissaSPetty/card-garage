# Collaborative Binders — Decision Record & Handoff

**Status:** V1 shipped 2026-09-05. Significant portions of the original plan are outstanding.
**Original plan:** `~/.claude/plans/i-want-the-ability-foamy-honey.md` (preserved for reference)
**CLAUDE.md entry:** "Collaborative binders (collect-with-friends, 2026-09-05)" row in Where to Start

---

## What shipped (V1 — 2026-09-05)

### Migrations applied to prod

| Migration | What it does |
|-----------|-------------|
| `20261033000000` | Pre-launch wipe of user-owned tables + re-seed one personal `user_collections` + owner `collection_members` row per existing `auth.users` |
| `20261034000000` | Additive schema: `visibility`/`share_token`/`archived_at`/`last_activity_at` on `user_collections`; new tables `collection_members`, `collection_invites`, `collection_ownership_transfers`, `collection_invite_throttle`; helper functions (`is_collection_member`, `is_collection_owner`, `is_collection_public`, `is_collection_archived`); triggers (owner-member sync, personal-solo guard, member-update guard, activity touch) |
| `20261035000000` | `collection_id` + composite FK + `added_by_user_id` on `user_collection_card_lots`, `user_collection_cards`, `user_graded_cards`; `stamp_added_by()` BEFORE INSERT trigger |
| `20261036000000` | RLS swap: owner-only FOR ALL → split SELECT/INSERT/UPDATE/DELETE policies; anon SELECT on public binders |
| `20261037000000` | `collection_cap_for_tier()` (5 active free / 10 paid); `enforce_collection_cap()` trigger; `create_binder()` SECURITY INVOKER RPC |
| `20261038000000` | All management/membership/transfer RPCs: `binder_adjust_quantity`, `rename_binder`, `set_binder_visibility`, `archive_binder`, `unarchive_binder`, `delete_binder`, `accept_invite`, `revoke_collaborator`, `leave_binder`, `revoke_invite`, `initiate_ownership_transfer`, `accept_ownership_transfer`, `reject_ownership_transfer`, `set_favorite_binder`, `binder_members()`. Error codes ZB021–ZB065. |
| `20261039000000` | Prune RPCs + pg_cron: `expire_old_invites()` (03:00 UTC), `prune_collection_ownership_transfers()` (04:10 UTC), `prune_collection_invite_throttle()` (04:30 UTC) |

### Edge Function deployed

- `supabase/functions/collection-invite/index.ts` — JWT-verified; validates owner + not-archived; rate-limits via `consume_collection_invite()` (5/hr); inserts token into `collection_invites`; sends invite email via Resend. Fail-soft stub until `RESEND_API_KEY` + `INVITE_EMAIL_FROM` + `PUBLIC_APP_URL` are set. All three secrets are now set in prod.

### Frontend shipped

- `listing-admin/src/activeCollection.ts` — localStorage active-collection id + `cg:active-collection` CustomEvent broadcast (same-tab); cross-tab `storage` event propagation is NOT wired (see Outstanding §5)
- `listing-admin/src/useMyCollections.ts` — `useMyCollections(userId)` via `my_collections` RPC; `my-collections` query key excluded from IDB persistence
- `listing-admin/src/useCollectionCapabilities.ts` — tier-gated binder cap + active/total counts (simplified — does NOT implement the full (member × archive × visibility × tier) matrix from the plan; see Outstanding §4)
- `listing-admin/src/useBinder.ts` — all mutation hooks + `useBinderMembers` + `BINDER_ERROR_CODES` + `binderErrorMessage`; `binder-members` query key excluded from IDB persistence
- `listing-admin/src/BinderSwitcher.tsx` — header dropdown: personal + non-archived binder list + inline "New binder" form (name + private/public toggle)
- `listing-admin/src/BinderManagePanel.tsx` — mounted on `/collection` via `BinderPanelGate` when active collection is a non-personal binder; owner controls (rename, visibility, archive/unarchive, delete) + invite form + member list (remove, transfer ownership); collaborator controls (leave)
- `listing-admin/src/AcceptInvitePage.tsx` — public `/accept-invite?token=` route; signed-out → `/auth?next=`; signed-in → one-shot `accept_invite` RPC call
- `listing-admin/src/App.tsx` — lazy `/accept-invite` route added outside `RequireSession`
- `listing-admin/src/SiteHeader.tsx` — `BinderSwitcher` mounted in My Collection desktop dropdown + mobile drawer (session-gated)
- `listing-admin/src/CollectionPage.tsx` — `BinderPanelGate` renders `BinderManagePanel` when active collection is a non-personal binder
- `listing-admin/src/main.tsx` — `my-collections` + `binder-members` query keys excluded from IndexedDB persistence

### What was intentionally simplified vs the plan

- **Sub-caps not enforced:** `private_binder_cap_for_tier` and `collaborator_cap_for_tier` are in `tierConfig.ts` as constants but the DB triggers for them were NOT written. The plan specified BEFORE INSERT triggers on `user_collections` (private check) and `collection_members` (collab check). Free users can currently create more than 1 private binder and add more than 1 collaborator — these are UX-only enforcement TODOs.
- **`useCollectionCapabilities`** is a simplified hook (returns cap counts for the switcher UI) rather than the full `{ canWriteCards, canWriteLots, canInvite, canManage, ... }` matrix the plan envisioned for gating every mutation-bearing leaf.

---

## Outstanding work (not built in V1)

### 1. Collection-scope the existing write hooks (HIGH PRIORITY — correctness risk)

**Problem:** The existing hooks (`useCollection.ts`, `useGradedCollection.ts`, `useCollectionLots.ts`, `usePortfolioValuation.ts`, `useCollectionQuickView.ts`, `collection/useCollectionInsights.ts`, `collection/useSealedInsights.ts`, `useHeaderBadges.ts`) still filter by `user_id = auth.uid()` and query keys don't include `collectionId`. This means:

- A user switching to a collaborator's binder still sees THEIR OWN cards, not the binder's cards
- Writing a card via the stepper on a binder writes to the user's personal collection (the RPC defaults to personal when `p_collection_id` is null)
- The collection page is effectively broken for non-personal binders

**What needs to happen:**
- Add `collectionId` param to `useCollection`, `useGradedCollection`, `useCollectionLots` and include it in query keys
- Pass `p_collection_id` through to all write RPCs (`collection_add_lot`, `collection_adjust_quantity`, etc.) — the RPCs already accept it (added in M2), the hooks just don't pass it
- Update call sites: `CatalogGrid.tsx`, `CardDetailPage.tsx`, `MyCollectionPanel.tsx`, `CollectionCsvImportModal.tsx`, `csvImport/importCollectionRows.ts`, `collection/useQuickAddSearch.ts`
- Read active collection id via `useActiveCollectionId()` at each call site and thread it through

**Files:** `useCollection.ts`, `useGradedCollection.ts`, `useCollectionLots.ts`, `usePortfolioValuation.ts`, `activeCollection.ts`, every call site listed above

**Reference:** Plan §4 ("collection-scope the data hooks"), §9 ("Catalog/import call sites")

---

### 2. Per-collection portfolio history (plan §10)

**Problem:** `portfolio_value_snapshots` still has `user_id` as part of its design. The plan specified dropping `user_id` and making the PK `(collection_id, snapshot_date)` so history follows the binder (survives ownership transfer + owner account deletion).

**What needs to happen:**
- Migration: drop `user_id` from `portfolio_value_snapshots`, change PK to `(collection_id, snapshot_date)`, remove the `auth.users` cascade dependency, add membership SELECT RLS (`is_collection_member(collection_id)`)
- Update `supabase/functions/portfolio-snapshot/index.ts` to iterate **collections** (via `user_collections` join `collection_members`) instead of users
- Update `listing-admin/src/usePortfolioHistory.ts` to be collection-scoped (query key + `.eq("collection_id")`)
- Deploy the Edge Function and migration together (schema must match writer)

**Note:** This is load-bearing for the "binder history survives transfer" invariant. Until this ships, a transferred binder loses its value history.

**Files:** new migration (after `20261039000000`), `supabase/functions/portfolio-snapshot/index.ts`, `usePortfolioHistory.ts`

**Reference:** Plan §10, `supabase/migrations/20260713000000_portfolio_value_snapshots.sql`

---

### 3. Public binder page — `/b/:token` (plan §9)

**Problem:** The plan specified a public binder page reachable by share token, viewable fully logged-out. Not built.

**What needs to happen:**
- New route in `App.tsx`: `/b/:token` → `PublicBinderPage.tsx` (public, outside `RequireSession`)
- `PublicBinderPage` reads the binder header by `share_token` (anon SELECT on `user_collections` where `is_collection_public`), renders card holdings and quantities
- Must NEVER query `user_collection_card_lots` (cost basis is member-only regardless of visibility — enforced by the existing RLS: lots have no anon SELECT policy)
- Should use the full `useCollectionCapabilities` matrix (Outstanding §4) to render read-only for non-members

**Reference:** Plan §9, existing anon RLS posture from `20260810000000_public_anon_browse.sql`

---

### 4. `useCollectionCapabilities` full matrix (plan §9)

**Problem:** The current `useCollectionCapabilities` hook only returns cap counts for the switcher UI. The plan envisioned a full `{ canWriteCards, canWriteLots, canInvite, canManage, canTransfer, ... }` matrix that every mutation-bearing leaf consumes, replacing ad-hoc `session`/`tier`/RLS-refusal signals.

**What needs to happen:**
- Expand `useCollectionCapabilities` to return the full gate set derived from: membership role (owner/collaborator/non-member), archive state, visibility, calling user's tier
- Refactor every mutation-bearing leaf (steppers, add-card, quick-add, CSV import, invite panel, transfer button, archive/unarchive, delete-lot, edit-lot, alert-add) to consume this hook
- This is a prerequisite for `PublicBinderPage` (Outstanding §3) working correctly

**Files:** `listing-admin/src/useCollectionCapabilities.ts` + every mutation leaf

**Reference:** Plan §9 (`useCollectionCapabilities` description)

---

### 5. Cross-tab active binder sync (plan §9)

**Problem:** `activeCollection.ts` broadcasts via a same-tab `CustomEvent` but does NOT listen to the `storage` event. If a user switches binders in tab A, tab B still shows the old binder.

**What needs to happen:**
- In `useActiveCollectionId()`, add a `window.addEventListener("storage", handler)` that reads `localStorage.getItem(ACTIVE_COLLECTION_KEY)` on the `storage` event and updates the local React state
- Clean up the listener in the effect's return

**Files:** `listing-admin/src/activeCollection.ts`

**Reference:** Plan §9 ("extends the `collectionScope.ts` pattern … `storage` event listener")

---

### 6. Sub-cap DB enforcement (plan §3)

**Problem:** `private_binder_cap_for_tier` (free: 1 additional private beyond personal) and `collaborator_cap_for_tier` (free: 1 additional collaborator) have UX-only constants in `tierConfig.ts` but no DB triggers enforcing them. Free users can create unlimited private binders and add unlimited collaborators.

**What needs to happen:**
- BEFORE INSERT trigger on `user_collections`: if `visibility='private'`, check the caller's non-archived private count vs `private_binder_cap_for_tier`
- BEFORE UPDATE trigger on `user_collections`: same private check on `visibility` transition → private; must NOT fire on owner-reassignment `user_id` UPDATE (ownership transfer)
- BEFORE INSERT trigger on `collection_members` (collaborator inserts): check collab count vs `effective_collaborator_cap(binder_id)` (= `max(collaborator_cap_for_tier(member_tier))` across all current members)
- The max-member-tier rule means the cap must re-evaluate on any member's tier change AND on any `collection_members` DELETE

**Files:** new migration, `listing-admin/src/tierConfig.ts` (already has the constants)

**Reference:** Plan §3

---

### 7. Downgrade enforcement (plan §6)

**Problem:** When a Pro user drops to free, there is no enforcement pass. They keep all their binders, collaborators, and alerts past the free-tier limits.

**What needs to happen:**
- `enforce_downgrade_for_user(p_user_id uuid)` — service-role-only SECURITY DEFINER RPC:
  1. Archive excess collections (by `last_activity_at ASC`, personal exempt) to bring count to ≤ 5
  2. Flip excess private binders to `visibility='public'` (most-active-N stays private, where N=1 for free)
  3. Archive all the user's `alert_subscriptions` (free cap = 0)
  4. Re-evaluate `effective_collaborator_cap` on every binder the user is a member of; archive binders whose collab count now exceeds the max-member-tier cap
- `preview_downgrade_effects(p_user_id uuid)` — readable by the calling user; dry-run of the above, returns specifics for the countdown banner
- Wire into `supabase/functions/stripe-webhook/index.ts` on `customer.subscription.deleted`
- Nightly cron catch-all scanning `billing_subscriptions.current_period_end < now() AND tier still elevated`
- `DowngradeCountdownBanner.tsx` (new) — reads `preview_downgrade_effects`, renders specifics ("N binders will archive, N private → public, N alerts will pause, binder X has too many collaborators")

**Files:** new migration, `supabase/functions/stripe-webhook/index.ts`, new `DowngradeCountdownBanner.tsx`

**Reference:** Plan §6

---

### 8. Import / duplicate between collections (plan §8)

**Problem:** No way to copy cards from one collection to another. The plan specified both a general primitive and a "duplicate personal → new binder" shortcut.

**What needs to happen:**
- `import_collection_contents(p_source_collection_id, p_target_collection_id)` — SECURITY DEFINER RPC: caller must be **owner** of source and **member** of target; upserts cards (quantity summed), inserts lots (preserved verbatim); `added_by_user_id = auth.uid()`; the `20260923000000` capture trigger must NOT overwrite `market_value_at_add_cents` when columns are already set (guard needed — check `NEW.market_value_at_add_cents IS NOT NULL` in trigger)
- Duplicate personal → new binder: wraps `create_binder` + `import_collection_contents` + copy of `portfolio_value_snapshots` rows (up to fork date)
- `ImportCollectionModal.tsx` and `DuplicatePersonalModal.tsx` frontend components

**Reference:** Plan §8, `supabase/migrations/20260923000000_lot_market_value_at_add.sql` (the capture trigger that needs guarding)

---

### 9. Account deletion auto-transfer (plan §11)

**Problem:** `delete-account` Edge Function currently cascades the owner's `user_collections` rows off `auth.users` ON DELETE CASCADE. A binder with collaborators is silently deleted when its owner deletes their account. The plan specified auto-transferring to the oldest remaining member before deletion.

**What needs to happen:**
- `transfer_binders_on_owner_delete(p_leaving_user uuid)` — service-role-only SECURITY DEFINER RPC; for every owned non-personal binder: pick oldest-`added_at` remaining member as new owner; rewrite `user_collections.user_id`, member roles, and owner-pointer `user_id` on all item/lot rows; solo binders cascade naturally; grandfathered if recipient is over cap (can't refuse a deletion)
- Call this RPC from `supabase/functions/delete-account/index.ts` BEFORE `admin.deleteUser()`
- `added_by_user_id` must remain UNCHANGED (audit trail)

**Files:** new migration, `supabase/functions/delete-account/index.ts`

**Reference:** Plan §11

---

### 10. `AcceptTransferPage` (plan §9)

**Problem:** The `initiate_ownership_transfer` RPC exists and works, but there is no frontend page for the recipient to accept or reject. The `accept_ownership_transfer` and `reject_ownership_transfer` RPCs are built (`useBinder.ts` hooks exist) but there's no UI wired to them.

**What needs to happen:**
- `AcceptTransferPage.tsx` — mounted at a route like `/accept-transfer` (or surfaces as a banner in `BinderSwitcher`/`BinderManagePanel`); reads pending transfers for `auth.uid()` (query `collection_ownership_transfers where to_user = auth.uid() and status = 'pending'`); calls `preview_transfer_accept` (to be written — dry-run of cap impact) then `useAcceptTransfer` / `useRejectTransfer`
- Show pending incoming transfers as a banner in `BinderSwitcher` or `BinderManagePanel`

**Files:** new `AcceptTransferPage.tsx` or inline in `BinderManagePanel`, `App.tsx`

**Reference:** Plan §7, §9

---

### 11. `docs/decisions/` paper trail (plan convention)

The plan specified landing a decisions doc alongside M1 (this file) AND moving the plan's "Notes on decisions" section here permanently. The plan file at `~/.claude/plans/i-want-the-ability-foamy-honey.md` should be annotated or archived once the outstanding work ships.

The decisions notes (from the plan's "Notes on decisions" section) that are now settled truth:

- **Public binders are indexable, not link-only** — share URL is convenience, not access boundary
- **`portfolio_value_snapshots.user_id` to be dropped** — pure membership RLS; column can't lie after transfer/delete (Outstanding §2)
- **Strict invite email match, no self-serve rebind** — dead-end error with owner-reissue copy
- **Idempotent AFTER INSERT trigger seeds owner member row** for both signup and `create_binder` — structural invariant
- **`added_by_user_id` distinct from owner-pointer `user_id`** — audit trail survives ownership rewrites
- **`card_owner_count` = distinct collections** (not users) — "In N Collections" label. **Not yet implemented in the UI** — still shows "Owned by N Collectors"
- **Personal-solo trigger** on `collection_members` — structural, not RPC-only
- **Strict downgrade enforcement** — auto-archive uniform; private → public flip keeps most-active-N private; countdown banner shows specifics (Outstanding §7)
- **Max-member-tier collab cap** — any Pro member unlocks; re-fires on any tier change + any member DELETE (Outstanding §6)
- **Cross-tab `storage` event listener** on active binder (Outstanding §5)
- **`useCollectionCapabilities` hook as single source of truth** (Outstanding §4)

---

## Recommended build order for the next agent

1. **Outstanding §1** (collection-scope write hooks) — correctness risk; the switcher works but adding/viewing cards in a non-personal binder is broken until this ships
2. **Outstanding §5** (cross-tab storage event) — one-liner, high UX value
3. **Outstanding §4** (full `useCollectionCapabilities` matrix) — prerequisite for §3
4. **Outstanding §2** (per-collection portfolio history) — migration + Edge Fn deploy; load-bearing for transfer correctness
5. **Outstanding §10** (AcceptTransferPage) — completes the ownership transfer UX
6. **Outstanding §6** (sub-cap DB enforcement) — correctness; free users over-entitled until this ships
7. **Outstanding §3** (public binder page) — new surface, needs §4 first
8. **Outstanding §8** (import/duplicate) — utility feature
9. **Outstanding §7** (downgrade enforcement) — complex; needs §6 first
10. **Outstanding §9** (account deletion auto-transfer) — correctness for the delete flow

Items 1 and 5 are the most impactful and smallest. Items 7, 8, 9 are the largest and least urgent for a functional v1.
