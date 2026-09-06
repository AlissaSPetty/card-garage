# Collaborative Binders — manual test plan (2026-09-05)

Companion to `docs/decisions/COLLABORATIVE_BINDERS.md`. All shipped sections (§1–§8, §10) are
covered; §7 downgrade enforcement and §9 account-deletion auto-transfer are outstanding and have
their own placeholder sections at the end.

Run the automated suite first — all must be green before opening a browser:

```bash
cd listing-admin && npx tsc --noEmit && npx vitest run
npm test
RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration
```

---

## 0. Pass log

_Record results here as each section is completed._

---

## 0. Setup

You need **four accounts** to cover all surfaces:

| Account | Role | Notes |
|---------|------|-------|
| **Owner** | Pro tier, primary tester | Creates binders, sends invites, does management |
| **Collaborator** | Any tier | Accepts invite, exercises write paths |
| **Viewer** | Logged-out / anon | Visits `/b/:token` public binder page |
| **Free-tier owner** | Free tier | Exercises tier-gate paths |

All accounts should be signed in to separate browsers or incognito windows. Seed the Owner account
with ≥ 10 cards in their personal collection before starting.

---

## 1. BinderSwitcher — header My Collection dropdown

### 1.1 Basic render

- [ ] Personal collection appears at the top of the dropdown as "My Collection" (or whatever the
      personal name is). No binders listed yet.
- [ ] "New binder" form is present: a text input and a Private / Public toggle, defaulting to
      **Private**.
- [ ] No pending-transfer banners visible on a fresh account.

### 1.2 Create a binder

- [ ] Enter a name and submit. Expected: the new binder appears in the list immediately (optimistic
      update or fast invalidation). No page reload.
- [ ] The binder starts as the active collection; the My Collection link in the nav reflects the
      binder name.
- [ ] Creating a second binder with the **same name** is allowed (binders are not uniquely keyed
      by name).
- [ ] Submitting an empty name is rejected — the form does not call the RPC with a blank string.

### 1.3 Switching active collection

- [ ] Clicking a binder in the dropdown switches the active collection. The catalog grid's stepper
      state, holdings page title, and quick-view widget all reflect the switch.
- [ ] **Cross-tab sync:** open a second tab to `/collection`, switch the active binder in tab 1,
      and confirm tab 2 updates without a page reload (via `cg:active-collection` CustomEvent /
      `storage` event).
- [ ] Switching back to "My Collection" (the personal entry) restores personal-scope reads/writes.

### 1.4 Binder cap — free tier

- [ ] Sign in as **Free-tier owner**. Free tier cap = 5 active binders.
- [ ] Create 5 binders. Creating a 6th is rejected with an error (ZB021 or mapped copy "You've
      reached your binder limit"). The UI surfaces the error; no partial binder is created.
- [ ] Archived binders do NOT count toward the cap. Archive one; the 6th create now succeeds.

---

## 2. Binder Management Panel (`/collection` when a binder is active)

### 2.1 Panel visibility

- [ ] Switch to a binder (not the personal collection). Navigate to `/collection`. The
      `BinderManagePanel` appears above the collection modules.
- [ ] Switch to the **personal** collection. The panel is gone — no `BinderManagePanel` for the
      personal collection.
- [ ] Panel is absent for a **collaborator** who does not own the binder (they see the Leave button
      in the member list instead).

### 2.2 Rename

- [ ] Click rename, enter a new name, submit. Expected: binder name updates in the panel header,
      the BinderSwitcher dropdown, and the page title.
- [ ] Submitting an empty name is blocked at the form level.

### 2.3 Visibility toggle

- [ ] Toggle from **Private → Public**. Expected: the share URL field appears (or a copy-link
      button). Toggling back to **Private** removes it.
- [ ] Visibility change is reflected in the BinderSwitcher label/icon (if any).

### 2.4 Archive / Unarchive

- [ ] Click **Archive**. Expected: a confirmation prompt ("Archive this binder?"). Confirm.
      - The binder moves to an archived section (or disappears from the active list) in
        BinderSwitcher.
      - The active collection reverts to the personal collection.
      - Collaborators can no longer add cards (write gate: `isArchived` true → all writes blocked).
- [ ] Unarchive from the panel: binder returns to the active list.
- [ ] Archived binder does NOT count toward the 5-binder free-tier cap.

### 2.5 Delete

- [ ] Click **Delete binder**. Expected: a confirmation prompt that names the binder. Confirm.
      - Binder disappears from BinderSwitcher immediately.
      - Active collection reverts to personal.
      - All item rows (cards, lots, graded) are gone (cascade).
- [ ] Deleting the **personal collection** is not offered. The delete button must not appear when
      `isPersonal` is true.

---

## 3. Invitations

### 3.1 Send invite

- [ ] In the Manage panel (Owner account), enter the Collaborator's email and submit.
      - Success: an invite row appears in the pending-invites list.
      - The rate limit is 5 invites per hour per binder. Sending 6 in quick succession is rejected
        with an error after the 5th (or the UI pre-blocks and shows remaining quota).
- [ ] Re-inviting an email that already has a pending invite returns a distinct error (or is
      silently ignored — check which behaviour ships and document it).
- [ ] Inviting yourself (the owner's own email) is rejected.

### 3.2 Accept invite — `/accept-invite?token=`

- [ ] Open the invite URL in the **Collaborator** browser (signed out). Expected: redirected to
      `/auth?next=/accept-invite?token=<token>` and the token is preserved through the sign-in
      flow.
- [ ] After signing in, the invite is redeemed: the Collaborator lands on the binder. The binder
      appears in their BinderSwitcher dropdown.
- [ ] Clicking the invite URL a **second time** (replay): the token is single-use; expected error
      or "already a member" message. No duplicate member row.
- [ ] A **revoked** invite token (owner revoked it in the panel before it was used) returns an
      appropriate error, not a blank page.
- [ ] An **expired** invite token (> 7 days, after `expire_old_invites()` has run) returns an
      error.

### 3.3 Revoke invite (before acceptance)

- [ ] Owner revokes a pending invite from the panel. The invite row disappears. The token is now
      dead (confirm with step 3.2 replay test).

---

## 4. Collaborator write experience

Switch to the **Collaborator** account on a binder they've joined.

### 4.1 Can write (allowed operations)

- [ ] **Stepper + / −** on any card in the catalog grid: quantity updates in the binder scope.
      The optimistic update shows immediately; a second tab or the owner's session sees the change.
- [ ] **Add a lot** (card detail → My Collection panel → add lot): lot appears in the holdings
      list.
- [ ] **CSV import** — the Import button (if the collaborator has `canImport` = true) works. If
      they are a collaborator (not owner), verify whether import is intentionally gated:
      `canImport` is true for members, not just owners (check `useCollectionCapabilities`).
- [ ] **Quick-add** on `/collection` adds a card to the binder, not the personal collection.

### 4.2 Cannot do (blocked operations)

- [ ] **Rename / archive / delete** controls are absent for a non-owner collaborator.
- [ ] **Invite** form is absent (only owners can invite).
- [ ] **Transfer ownership** is absent.
- [ ] **Remove other members** is absent (collaborators can only leave, not remove others).
- [ ] **Write to an archived binder**: switch to an archived binder (owner archives it mid-session).
      All steppers and add-lot paths must be blocked. The "cg-write-gate-note" message is visible
      explaining why.

### 4.3 `added_by_user_id` audit trail

- [ ] Add a card as the Collaborator, then inspect the row via the owner's admin psql or the
      Holdings list attribution (if shown). `added_by_user_id` should be the Collaborator's uid,
      not the owner's.

---

## 5. Ownership transfer

### 5.1 Initiate transfer

- [ ] In the Manage panel (Owner), find the Collaborator in the member list and click
      **Transfer ownership**.
- [ ] A confirmation prompt names the binder and the recipient. Confirm.
- [ ] In the Owner's BinderSwitcher: the binder now appears without the manage controls (they are
      no longer owner) — or it may appear as a collaborator row.

### 5.2 Accept transfer — pending-transfer banner

- [ ] Switch to the **Collaborator** browser. A pending-transfer banner appears in the
      BinderSwitcher dropdown naming the binder and offering **Accept** / **Decline**.
- [ ] Click **Accept**:
      - The Collaborator is now listed as owner in the Manage panel.
      - The binder appears with full owner controls in the Collaborator's browser.
      - The active collection switches to the transferred binder.
      - The pending-transfer banner disappears.
- [ ] Click **Decline** (test with a separate transfer):
      - The banner disappears.
      - The binder ownership is unchanged (original owner retains it).
      - The transfer row is gone from `collection_ownership_transfers`.

### 5.3 Transfer to a capped recipient

- [ ] If the Collaborator already has 5 active binders (free tier cap), confirm whether accepting
      the transfer is blocked (ZB066 / collaborator cap error) or succeeds because a transfer is
      grandfathered. Per the decisions doc, grandfathering applies — verify the transfer succeeds
      even over cap.

---

## 6. Public binder page (`/b/:token`)

### 6.1 Private binder — access denied

- [ ] Visit `/b/<share_token>` for a **Private** binder as **Viewer** (anon). Expected: a "binder
      not found" or access-denied state — **not** the binder contents. No card data leaks.
- [ ] Visit as a signed-in non-member. Same result.
- [ ] The owner can visit their own private binder at the share URL (their session satisfies the
      member check, not the public check — confirm the page renders for the owner).

### 6.2 Public binder — anon read

- [ ] Set the binder to **Public**. Visit `/b/<share_token>` as **Viewer** (logged out).
- [ ] Expected: the binder name, card grid with quantities and TCGplayer prices.
- [ ] **Cost-basis lots are NOT visible** — no lot detail, no price-paid column. This is
      enforced by RLS on `user_collection_card_lots` (anon has no SELECT policy there).
- [ ] Sign-in CTA is present for logged-out visitors who might want to create their own binder.

### 6.3 Signed-in experience on a public binder

- [ ] Owner visiting `/b/<token>`: a **Manage binder** link or button is present, taking them to
      `/collection` with the binder active.
- [ ] A **non-owner member** visiting `/b/<token>`: a **Go to my collection** (or similar) link
      to `/collection`.
- [ ] A **non-member signed-in user**: no Manage link; the page renders read-only like anon.

### 6.4 Share URL copy

- [ ] When visibility is Public, the share URL (`/b/<share_token>`) is present in the Manage panel
      and copyable. The token is the `share_token` column value, not the `id` UUID.

---

## 7. Sub-cap DB enforcement

### 7.1 Private binder cap

- [ ] Free tier: the first binder created is private by default. Creating a second **private**
      binder is blocked (ZB066). Creating a **public** binder is allowed.
- [ ] Verify the trigger fires at the DB level: attempt the insert via psql as the service role —
      same error code.
- [ ] Pro tier: multiple private binders are allowed (up to some limit — check `private_binder_cap_for_tier()`).

### 7.2 Collaborator cap

- [ ] On a binder where the owner is free tier: only 1 collaborator is allowed. Inviting a 2nd
      collaborator is blocked (ZB067).
- [ ] On a binder where one member is Pro tier: `effective_collaborator_cap` upgrades to the Pro
      cap. Inviting more collaborators is allowed up to that cap.
- [ ] Verify the cap updates when a Pro member leaves or is removed: re-invite should now fail if
      the cap drops back to free.

---

## 8. Import / duplicate between collections (§8)

### 8.1 Import into a binder

- [ ] In the Manage panel (owner only), the **Import** section is visible.
- [ ] Select a source collection (personal or another binder the user owns), confirm.
      - Cards are summed (`ON CONFLICT … DO UPDATE`): a card owned ×2 in source and ×3 in target
        becomes ×5. Verify one specific card.
      - Lots are **appended** (no dedup): all lots from the source appear in the target's lot list
        alongside the existing ones.
      - `market_value_at_add_*` on imported lots is **unchanged** (copied verbatim from source).
- [ ] Importing the **same source twice** doubles the quantities again (import is additive, not
      idempotent). The UI disclaimer says so. Confirm the second import actually adds again.
- [ ] Importing a binder into itself is blocked (ZB071).
- [ ] A collaborator (non-owner) does not see the Import section.

### 8.2 Source / target ownership rules

- [ ] Attempting to import from a binder the user does NOT own is blocked (ZB068).
- [ ] A collaborator as **target member** can accept an import from a binder the owner also owns —
      verify the RPC logic (caller owns source AND is member of non-archived target).
- [ ] Importing into an **archived** binder is blocked (ZB070).

### 8.3 `duplicate_personal_to_binder` (no UI yet)

- [ ] This RPC has no UI — skip browser testing. Verify it exists via psql:
      `select duplicate_personal_to_binder('Test Duplicate', 'private');`
      Returns a new binder id; the personal collection's contents appear in it.

---

## 9. Collection-scope consistency

These checks confirm that switching active collections re-scopes ALL reads and writes — no module
bleeds across collections.

- [ ] **Catalog grid steppers**: with Binder A active, adjust a card quantity. Switch to Binder B.
      The same card shows the Binder B quantity (or 0 if not added to B). Switch back to A —
      quantity is still what was set.
- [ ] **CardDetailPage**: navigate to a card's detail while Binder A is active. Quantity shows the
      binder-A count. The lot editor writes to Binder A.
- [ ] **Holdings list on `/collection`**: switching active collection changes the holdings list
      entirely.
- [ ] **Portfolio hero**: the value shown is for the active collection only, not the sum of all
      binders.
- [ ] **CollectionQuickViewWidget** (homepage): reflects the active binder's total, not the
      personal collection.
- [ ] **Set completion**: set counts are binder-scoped. A card owned in Binder A but not in Binder
      B does not appear in Binder B's completion bar.
- [ ] **Alert creation** on `/collection` or card detail: the alert is created in the context of
      the active collection's ownership. (Alert creation is currently gated on `canWriteAlerts` —
      verify write gate fires correctly for a collaborator per `useCollectionCapabilities`.)

---

## 10. Write-gate — pessimism rule

The pessimism rule: a write gate only blocks when `isMember` is **resolved** AND `capability` is
**false**. During loading or on error, the gate stays open.

- [ ] Load the catalog grid while `useActiveCollection` is still resolving (slow network, or
      throttle in DevTools). Steppers should be interactive (open) — no premature lock.
- [ ] For an archived binder (resolved `isMember: true, canWriteCards: false`): steppers are
      blocked and the `cg-write-gate-note` reason is shown.
- [ ] Sign out while a binder is active, sign back in. Write gates re-resolve correctly.

---

## 11. Downgrade enforcement — §7 (in-progress, not yet fully shipped)

_§7 is the `collab-binders-downgrade` workstream. Test this section only after that branch lands
in main and migrations are applied._

### 11.1 Countdown banner

- [ ] A Pro user with >5 binders or >1 private binder or >N collaborators on any binder sees the
      `DowngradeCountdownBanner` before their subscription ends.
- [ ] The banner lists specifics: "N binders will archive, N private → public, N alerts will
      pause" — not a generic "your limits will change."
- [ ] Binders targeted for archival are the least-recently-active ones (by `last_activity_at ASC`,
      personal exempt).

### 11.2 Enforce on downgrade

- [ ] Cancel a Pro subscription (or trigger `customer.subscription.deleted` via Stripe test-mode
      event). After the webhook fires:
      - Excess active binders are archived (count drops to ≤ 5).
      - Excess private binders are flipped to public (most-active-1 stays private).
      - Alert subscriptions are archived (free cap = 0).
      - Binders with collaborator count > max-member-tier cap are archived.
- [ ] A nightly catch-all cron re-runs the pass for any subscriptions the webhook missed.

---

## 12. Account deletion — §9 (not yet shipped)

_§9 (auto-transfer on owner delete) has not shipped. Once it does, add a test here:_

- [ ] Owner deletes their account while owning a binder with ≥ 1 collaborator.
      - Each owned binder has its ownership transferred to the oldest-`added_at` remaining member.
      - If a binder is solo (no collaborators), it cascades and is deleted.
      - `added_by_user_id` on item rows is unchanged after transfer.
- [ ] After the deletion and transfer, the new owner sees the binder in their BinderSwitcher with
      full manage controls.

---

## 13. Edge cases

- [ ] **Empty binder**: create a binder, add no cards. Public binder page renders an empty state,
      not a broken grid.
- [ ] **Binder with 1 member (owner only)**: Leave option is absent for the owner (they must
      delete or transfer, not leave). Confirm no "Leave" button when owner is the sole member.
- [ ] **Removing the last collaborator** on a private binder: binder stays private; the
      `effective_collaborator_cap` re-evaluates to the owner's tier alone.
- [ ] **Invite to an archived binder**: the invite endpoint should return an error (owner validates
      binder is not archived before inserting the invite). Confirm the error surfaces in the UI.
- [ ] **Two collaborators accept the same invite token simultaneously**: the second acceptance
      should fail gracefully (token is single-use). No duplicate member row.
- [ ] **Visibility race**: owner sets binder Public, anon visitor loads `/b/<token>`, owner
      immediately sets Private. Next anon page load (after cache) returns access-denied. No data
      leaks during the window.
- [ ] **Cross-binder search**: on `/search`, quantities shown in the grid are for the **active**
      binder, not a union of all binders.

---

## 14. Tiers summary

| Surface | Free | Paid | Operator |
|---------|------|------|----------|
| Active binders | 5 | 10 | Unlimited |
| Private binders | 1 | Multiple (see `private_binder_cap_for_tier()`) | Unlimited |
| Collaborators per binder | 1 (if all free members) | More (max-member-tier) | Unlimited |
| Invite emails | Rate-limited 5/hr | Same | Same |
| Can send invites | Yes (owner) | Yes (owner) | Yes |
| Alert creation inside binder | 0 (free cap) | 25 | Unlimited |

- [ ] Spot-check each free-tier row with the **Free-tier owner** account.
- [ ] Confirm tier-gate copy is accurate for each blocked surface — no "upgrade to Pro" where the
      user is already Pro.
