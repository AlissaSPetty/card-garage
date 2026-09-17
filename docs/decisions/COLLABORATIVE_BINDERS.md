# Collaborative Binders — Decision Record & Handoff

**Status:** V1 shipped 2026-09-05. All follow-on work shipped 2026-09-05 (§1–§10). Nothing outstanding.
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

### Follow-on work shipped 2026-09-05 (§3, §6, §8, §10)

| Item | What shipped |
|------|-------------|
| **§8** Import / duplicate between collections | Migration `20261042000000`: `import_collection_contents(source, target)` SECURITY DEFINER (owner of source + member of non-archived target; sums card/graded quantities on conflict, appends lots verbatim preserving `market_value_at_add_*`; capture trigger skips already-set lots automatically; ZB068–ZB071); `duplicate_personal_to_binder(name, visibility)` SECURITY INVOKER wrapper. Frontend: `useImportCollection` + `useDuplicatePersonal` hooks in `useBinder.ts`; Import section (owner-only) in `BinderManagePanel` with additive-copy disclaimer. `useDuplicatePersonal` has no UI yet — TODO for a personal-collection surface. |
| **§3** Public binder page | `PublicBinderPage.tsx` at `/b/:token` — anon-accessible for public binders (queries `user_collections` by `share_token` + `visibility='public'`, then `user_collection_cards` via `chunkedIn`). Card grid with quantities + TCGplayer prices. Signed-out → Sign in CTA; owner → Manage binder link; other members → /collection link. Deliberately omits `user_collection_card_lots` (cost basis is private per RLS note in 20261036000000). No migration needed — existing anon SELECT policies cover all reads. |
| **§6** Sub-cap DB enforcement | Migration `20261041000000`: `private_binder_cap_for_tier()` + `collaborator_cap_for_tier()` (immutable, service_role-only); `effective_collaborator_cap(collection_id)` SECURITY DEFINER (max-member-tier across all current members); `enforce_private_binder_cap()` BEFORE INSERT OR UPDATE trigger on `user_collections` (skips personal, public, ownership-transfer UPDATEs, and already-private rows on UPDATE, unlimited tier); `enforce_collaborator_cap()` BEFORE INSERT trigger on `collection_members` (skips owner rows). Error codes ZB066 (private cap) + ZB067 (collaborator cap) added to `BINDER_ERROR_CODES` in `useBinder.ts`. `tierConfig.ts` doc-comments updated. Applied to prod. |
| **§10** Pending transfer banner | `usePendingTransfers(userId)` hook; pending-transfer banners in `BinderSwitcher` (Accept → lands on newly-owned binder, Decline → dismisses). `useAcceptTransfer`/`useRejectTransfer` both now take `userId` and invalidate the pending-transfers cache on success. No new route needed — the banner is always reachable via the header's My Collection dropdown. |

---

## Outstanding work (0 items remaining — all shipped)

### 9. Account deletion auto-transfer (plan §11) — **shipped 2026-09-05**

**Problem it solved:** `user_collections.user_id` is the owner pointer and cascades off `auth.users`, so one member deleting their account silently destroyed every collaborator's cards in the binders they owned.

**What shipped:**

| Item | What shipped |
|------|-------------|
| **§9** Account deletion auto-transfer | Migration `20261071000000`: `transfer_binders_on_owner_delete(p_leaving_user uuid)` — service_role-only SECURITY DEFINER. For every owned non-personal binder that still has a `role = 'collaborator'` member, it picks the longest-standing one (oldest `collection_members.added_at`, `user_id asc` tie-break), rewrites `user_collections.user_id`, promotes that member to `owner` and **demotes** the leaving owner to `collaborator` (their row is then removed by the account cascade), and re-asserts `user_id` on `user_collection_cards` / `user_collection_card_lots` / `user_graded_cards`. `supabase/functions/delete-account/index.ts` calls it best-effort immediately before `admin.deleteUser()` — a failure is logged, never blocking, because leaving a live account behind is the worse outcome. |

**Decisions worth keeping:**

- **`added_by_user_id` is never in a SET list** — audit trail, distinct from the owner pointer by design (`20261035000000`). It is `ON DELETE SET NULL`, so the leaving user's contributions become NULL; the rows stay.
- **The item-table `UPDATE`s are belt-and-braces.** `20261038000000` §0 made all three item FKs `ON UPDATE CASCADE`, so step 1 already moved them. They are guarded with `user_id is distinct from v_new_owner` (zero rows matched in the normal case → no dead tuples, no spurious `last_activity_at` bump) and kept so the function does not silently depend on a cascade a later migration could alter.
- **`portfolio_value_snapshots` is untouched** — keyed by `collection_id` since `20261040000000`, so the value history follows the binder for free. That re-key is what makes this transfer lossless.
- **Cap bypass is intentional.** `enforce_collection_cap()` is BEFORE INSERT only; `enforce_private_binder_cap()` returns early when `new.user_id <> old.user_id`. A deletion cannot be refused because a third party is on the wrong plan — and the overflow is transient: the next billing event or the nightly `enforce_downgrade_catchall()` archives (never deletes) it.
- **Archived binders transfer too** — no `archived_at` filter. Archived is read-only, not abandoned; the new owner can `unarchive_binder()` (which re-checks their cap).
- **Solo binders are left to cascade** — nobody to inherit them; that is the expected outcome of "delete my account".
- **Operators are skipped** via a DIRECT `profiles.is_operator` row check, never `is_operator()` (the `20260721000000` `review_sold_comp` lesson).
- **Known, accepted:** pending `collection_invites` are keyed to `invited_by` (`ON DELETE CASCADE`), so invitations the leaving owner sent die with them and their links go dead. The new owner re-invites.

**Files:** `supabase/migrations/20261071000000_transfer_binders_on_delete.sql`, `supabase/functions/delete-account/index.ts`

**Not yet done:** the migration has **not** been applied (`supabase db push` is a manual operator step) and the Edge Function has not been redeployed. No DB-backed test of the transfer exists yet.

---

### 11. `docs/decisions/` paper trail (plan convention)

The plan specified landing a decisions doc alongside M1 (this file) AND moving the plan's "Notes on decisions" section here permanently. The plan file at `~/.claude/plans/i-want-the-ability-foamy-honey.md` should be annotated or archived once the outstanding work ships.

The decisions notes (from the plan's "Notes on decisions" section) that are now settled truth:

- **Public binders are indexable, not link-only** — share URL is convenience, not access boundary
- **`portfolio_value_snapshots.user_id` to be dropped** — pure membership RLS; column can't lie after transfer/delete (Outstanding §2)
- **Strict invite email match, no self-serve rebind** — dead-end error with owner-reissue copy
- **Idempotent AFTER INSERT trigger seeds owner member row** for both signup and `create_binder` — structural invariant
- **`added_by_user_id` distinct from owner-pointer `user_id`** — audit trail survives ownership rewrites, including the account-deletion handover (shipped §9)
- **`card_owner_count` = distinct collections** (not users) — "In N Collections" label. **Not yet implemented in the UI** — still shows "Owned by N Collectors"
- **Personal-solo trigger** on `collection_members` — structural, not RPC-only
- **Strict downgrade enforcement** — auto-archive uniform; private → public flip keeps most-active-N private; countdown banner shows specifics (shipped §7)
- **Max-member-tier collab cap** — any Pro member unlocks; re-fires on any tier change + any member DELETE (shipped §6)
- **Cross-tab `storage` event listener** on active binder (Outstanding §5)
- **`useCollectionCapabilities` hook as single source of truth** (Outstanding §4)

---

## What is left for the next agent

Nothing is outstanding from the plan. What remains is **verification, not construction**:

1. Apply `20261071000000` (`supabase db push`) and redeploy `delete-account` — both are manual operator steps.
2. No DB-backed test covers the §9 transfer yet. The cases worth pinning: a shared binder lands on the longest-standing collaborator with its cards/lots/graded rows intact after the account cascade; a solo binder still cascades away; `added_by_user_id` is unchanged; the recipient being at their binder cap does not block it.
3. Browser passes are still unrun for the binder surfaces generally (see the CLAUDE.md row).
