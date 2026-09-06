# Collaborative Binders — Decision Record & Handoff

**Status:** V1 shipped 2026-09-05. Follow-on work shipped 2026-09-05 (§1 collection-scope, §2 portfolio history, §4 capabilities matrix, §5 cross-tab sync). Six items outstanding.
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

- `listing-admin/src/activeCollection.ts` — localStorage active-collection id + `cg:active-collection` CustomEvent broadcast (same-tab) + cross-tab `storage` event listener. `CollectionTarget` / `ActiveCollection` types, `useActiveCollection()` resolver, `collectionKeyPart()`. (Cross-tab sync shipped in follow-on §5.)
- `listing-admin/src/useMyCollections.ts` — `useMyCollections(userId)` via `my_collections` RPC; `my-collections` query key excluded from IDB persistence
- `listing-admin/src/useCollectionCapabilities.ts` — full `{ isMember, isOwner, isArchived, isPublic, isPersonal, canWriteCards, canWriteLots, canWriteAlerts, canInvite, canManage, canTransfer, canImport, tierGates }` matrix; `computeCollectionCapabilities()` + `publicViewerCapabilities()` exported. (Expanded to full matrix in follow-on §4.)
- `listing-admin/src/collectionWriteGate.ts` — pessimistic write-gate helper consumed by all mutation leaves. (Added in follow-on §4.)
- `listing-admin/src/useBinder.ts` — all mutation hooks + `useBinderMembers` + `BINDER_ERROR_CODES` + `binderErrorMessage`; `binder-members` query key excluded from IDB persistence
- `listing-admin/src/BinderSwitcher.tsx` — header dropdown: personal + non-archived binder list + inline "New binder" form (name + private/public toggle)
- `listing-admin/src/BinderManagePanel.tsx` — mounted on `/collection` via `BinderPanelGate` when active collection is a non-personal binder; owner controls (rename, visibility, archive/unarchive, delete) + invite form + member list (remove, transfer ownership); collaborator controls (leave)
- `listing-admin/src/AcceptInvitePage.tsx` — public `/accept-invite?token=` route; signed-out → `/auth?next=`; signed-in → one-shot `accept_invite` RPC call
- `listing-admin/src/App.tsx` — lazy `/accept-invite` route added outside `RequireSession`
- `listing-admin/src/SiteHeader.tsx` — `BinderSwitcher` mounted in My Collection desktop dropdown + mobile drawer (session-gated)
- `listing-admin/src/CollectionPage.tsx` — `BinderPanelGate` renders `BinderManagePanel` when active collection is a non-personal binder
- `listing-admin/src/main.tsx` — `my-collections` + `binder-members` query keys excluded from IndexedDB persistence

### Follow-on work shipped 2026-09-05

| Item | What shipped |
|------|-------------|
| **§10** Pending transfer banner | `usePendingTransfers(userId)` hook; pending-transfer banners in `BinderSwitcher` (Accept → lands on newly-owned binder, Decline → dismisses). `useAcceptTransfer`/`useRejectTransfer` both now take `userId` and invalidate the pending-transfers cache on success. No new route needed — the banner is always reachable via the header's My Collection dropdown. |

| Item | What shipped |
|------|-------------|
| **§1 + §5** Collection-scope hooks + cross-tab sync | `activeCollection.ts` rewritten: `CollectionTarget` / `ActiveCollection` types; `useActiveCollection()` resolver with pessimism rule; `collectionKeyPart()`; cross-tab `storage` event listener. `useCollection.ts` collection-scoped reads/writes (dual-RPC: `binder_adjust_quantity` + ZB042 recovery). `useGradedCollection.ts`, `useCollectionLots.ts`, `usePortfolioValuation.ts`, `useCollectionQuickView.ts` all collection-scoped. Call sites updated: `CatalogGrid`, `CardDetailPage`, `MyCollectionPanel`, `CollectionPage`, `CollectionCsvImportModal`, `csvImport/importCollectionRows.ts`, `collection/useQuickAddSearch.ts`, `HoldingsList`, `SealedHoldingsList`, `SearchPage`, `SetCompletionPage`, `CollectionQuickViewWidget`. |
| **§4** `useCollectionCapabilities` full matrix | `useCollectionCapabilities.ts` expanded to full `{ isMember, isOwner, isArchived, isPublic, isPersonal, canWriteCards, canWriteLots, canWriteAlerts, canInvite, canManage, canTransfer, canImport, tierGates }` matrix. New `collectionWriteGate.ts` with pessimism rule (only block when `isMember` is resolved + capability false). All mutation-bearing leaves updated: steppers, lot editor, quick-add, CSV import, alert add. `cg-write-gate-note` style. |
| **§2** Per-collection portfolio history | Migration `20261040000000`: `portfolio_value_snapshots` PK `(user_id, snapshot_date)` → `(collection_id, snapshot_date)`, `user_id` dropped, RLS updated to `is_collection_member(collection_id)`. `portfolio-snapshot` Edge Fn buckets by `collection_id`. `usePortfolioHistory` collection-scoped. Both applied to prod (`supabase db push` + `supabase functions deploy`). |

### What was intentionally simplified vs the plan (and still is)

- **Sub-caps not enforced:** `private_binder_cap_for_tier` and `collaborator_cap_for_tier` are in `tierConfig.ts` as constants but the DB triggers for them were NOT written. Free users can currently create more than 1 private binder and add more than 1 collaborator — these are UX-only enforcement TODOs. See Outstanding §6.

---

## Outstanding work (5 items remaining)

### 3. Public binder page — `/b/:token` (plan §9)

**Problem:** The plan specified a public binder page reachable by share token, viewable fully logged-out. Not built.

**What needs to happen:**
- New route in `App.tsx`: `/b/:token` → `PublicBinderPage.tsx` (public, outside `RequireSession`)
- `PublicBinderPage` reads the binder header by `share_token` (anon SELECT on `user_collections` where `is_collection_public`), renders card holdings and quantities
- Must NEVER query `user_collection_card_lots` (cost basis is member-only regardless of visibility — enforced by the existing RLS: lots have no anon SELECT policy)
- Should use the full `useCollectionCapabilities` matrix (Outstanding §4) to render read-only for non-members

**Reference:** Plan §9, existing anon RLS posture from `20260810000000_public_anon_browse.sql`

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

1. **Outstanding §6** (sub-cap DB enforcement) — correctness; free users over-entitled until this ships
2. **Outstanding §3** (public binder page) — new surface; `useCollectionCapabilities` is now complete (§4 shipped)
3. **Outstanding §8** (import/duplicate) — utility feature
4. **Outstanding §7** (downgrade enforcement) — complex; needs §6 first
5. **Outstanding §9** (account deletion auto-transfer) — correctness for the delete flow

§6 is the most impactful near-term. §7 and §9 are the largest and least urgent.
