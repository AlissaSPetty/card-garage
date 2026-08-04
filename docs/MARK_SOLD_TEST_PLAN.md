# "Mark sold" on deal cards — manual / browser test plan

**Live work queue.** Unchecked boxes are outstanding. Retire this doc (delete, or
move to `decisions/` if something cites it) once the pass is done.

Feature shipped 2026-08-04. A signed-in user can mark a deal listing sold from
`DealCard` (both `/deals` and the `/alerts` "25% off" tab) and — from the same
day — from the `/alerts` **ALL tab** on any alert row whose card currently has a
live BIN deal (the control is the shared `MarkSoldControl`, `variant="inline"`).
See CLAUDE.md's Deal finder row and invariant #2's exception note for the design.

## What is already covered (do not re-verify here)
- `DealCard.test.tsx` (Vitest, 7): sign-in gate, optimistic flip, verified /
  unverified / error rendering, and no button when `bin_ebay_item_id` is null.
- `markSold.integration.test.ts` (Jest DB, 6): the CHECK, partial-unique cap,
  summary `user_confirmed_count`, deal-view ended-exclusion, anon read of
  `market_listing_qty_ended`, and `market_sold_force_enqueue`.

The gap this plan closes is the **live path** — the Edge Function against real
eBay creds, the optimistic UI in a browser, and the end-to-end "deal disappears
+ comp updates" behaviour, none of which the automated suites exercise.

> Requires `EBAY_APP_ID` + `EBAY_CERT_ID` (or `EBAY_CLIENT_SECRET`) set for the
> local/staging function, and a deployed `market-listing-mark-sold`.
> A running local stack does NOT pick up `supabase/config.toml` edits — restart
> it before auth testing.

## §1 — Button presence & auth gate
- [ ] `/deals` (logged **out**): every deal card shows **View on eBay** and
      **Mark sold**. Clicking Mark sold opens the anchored "Sign in to mark
      listings as sold." popover (does NOT fire a request). The "Sign in →" link
      carries `?next=/deals`.
- [ ] `/alerts` "25% off" tab (logged **in**): same two buttons; Mark sold is
      clickable (no popover).
- [ ] A deal row whose `bin_ebay_item_id` is null shows only View on eBay (no
      Mark sold). (Rare — most deal rows carry an item id.)
- [ ] `/alerts` ALL tab (logged **in**): an alert row whose card is currently a
      deal (in `market_deal_finder`) shows a **Mark sold** button in its actions
      cell, under EDIT. Rows whose card has no live deal show EDIT only.
- [ ] `/alerts` WISHLIST tab: no Mark sold button on any row (deals are not
      fetched there by design).

## §2 — Verified sold (listing genuinely ended)
Pick a deal, open its eBay listing, confirm it has actually ended/sold (or use a
known-ended item id in staging).
- [ ] Click Mark sold → card flips **immediately** to "Marking sold…" (optimistic,
      before the network returns).
- [ ] On response: shows **✓ Sold — verified** + "Recorded as a sale. This deal
      will clear shortly."
- [ ] DB: a `market_observed_sales` row exists for the card+finish with
      `method='user_confirmed'`, `price_cents` = the BIN price, `confidence` 0.97.
- [ ] DB: `market_listing_qty_ended` has the listing's `ebay_item_id`.
- [ ] DB: `market_sold_finish_queue` has a row for the card+finish (force-enqueued).
- [ ] Reload `/deals` (or wait for the 5-min staleTime refetch): the deal is
      **gone** (ended-exclusion in `market_deal_finder`).
- [ ] After the sold-queue worker runs, the card's `market_sold_comps` reflects
      the confirmed sale (source `observed`) — OR, if the price was implausibly
      low vs. the TCG baseline, it was rejected and fell through to PPT/Browse
      (check `sold_comp_guard_rejections`). Either is correct.
- [ ] Click Mark sold again on the same listing (if still visible) → **✓ Sold —
      verified** + "Already recorded." (partial-unique index; no duplicate row,
      no second enqueue).

## §3 — Unverified (listing still live)
Pick a deal whose eBay listing is still active with quantity available.
- [ ] Click Mark sold → optimistic "Marking sold…", then **Marked sold** +
      "Still listed on eBay — we couldn't verify it ended."
- [ ] DB: NO `market_observed_sales` row and NO `market_listing_qty_ended` row
      were written; the deal still shows on reload.

## §4 — Errors & throttle
- [ ] Force an error (e.g. bad creds / offline) → **✕ Couldn't mark sold** with a
      message and a **Try again** link that resets the card to the button.
- [ ] Click Mark sold rapidly across many cards → after the per-user limit
      (shared with card-fetch: default 30 / 10 min) the function returns 429 and
      the card shows the error state; browsing card detail (which shares the
      budget) is likewise throttled. Confirm this is acceptable in practice.

## §5 — Responsive / theme
- [ ] Mobile width (≤640px): the actions column goes full-width; both buttons and
      all SOLD states remain legible in light and dark themes.
- [ ] Verified (green), unverified (amber), and error (red) borders are
      distinguishable in both themes.
