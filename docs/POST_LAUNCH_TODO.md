# Post-Launch To-Do

**Work that is deliberately deferred until at/after public launch** — items that need real users, real engagement, or elapsed live time to be worth doing. This is the counterpart to `docs/legal/PRE_LAUNCH_TODO.md` (which is strictly pre-launch).

Created 2026-08-28. Add an item here when a change's payoff depends on being live, rather than blocking it in the pre-launch checklist. Move an item to "Done" (with a date + how it was verified) when it ships; delete the file once the list is empty.

---

## OPEN ITEMS

### 1. Make "Mark sold" visible · effort: M · product call
*(Migrated from `TEMP_PROD_READINESS_HANDOFF.md` item #4 — "menu item #2".)*

The backend and UI control already exist and work: `market-listing-mark-sold` (Edge Function) + `MarkSoldControl.tsx` / `useMarkSold.ts`. A signed-in user asserting a listing sold feeds a `user_confirmed` `market_observed_sales` event that seeds a real sold comp (the worker still does the only comp write — invariant #1/#2 hold). It contributes ~0 today because the app is pre-launch — ground-truth value scales with engagement, so this only pays off once there are real users.

**This is a UI-visibility + product decision, not a backend task.** The control **already renders** on:
- `DealCard` — the `/deals` page and the alerts "25% off" tab, and
- `AlertsTable` — alerts ALL-tab rows whose card currently has a live BIN deal.

**The known gap:** the card detail page's "Active eBay Listings" panel (`ActiveListingsPanel.tsx`) lists BIN listings with "View on eBay →" but no "Mark sold" — even though the underlying rows already carry `ebay_item_id` (it's dropped by `allLinkedBinSamples` in `binListing.ts`, which keeps only price/href/title). Wiring it needs only a small pure-function change (thread `ebay_item_id` + `card_type` through `LinkedBinSample`) plus rendering the existing control — no backend/data work.

**To do:**
- Owner decides placement/prominence (where the control should appear, how prominent).
- Then wire/verify the control shows on the chosen surfaces (audit that it's actually discoverable — it already renders on the deal card + alert rows).
- Add the card-detail "Active eBay Listings" surface if that's part of the decision.

**Ground truth:** `docs/MARK_SOLD_TEST_PLAN.md` (the manual pass, not yet run). Files: `MarkSoldControl.tsx`, `useMarkSold.ts`, `DealCard.tsx`, `alerts/AlertsTable.tsx`, `ActiveListingsPanel.tsx`, `binListing.ts`, Edge fn `market-listing-mark-sold`.

### 2. Apply for eBay Marketplace Insights API · effort: external (business/ops)
*(Migrated from `TEMP_PROD_READINESS_HANDOFF.md` item #5 — "menu item #3".)*

The **structural fix for real-sold depth**: first-party eBay last-sold data at scale, replacing the dead Finding API and reducing single-vendor dependence on PokemonPriceTracker (PPT). Now that the throughput work is done, this is the *real* remaining readiness gap — the residual uncomped tail is largely genuine data absence + PPT single-vendor risk, and this is the only lever that removes the PPT dependency.

Access is gated by **eBay approval** — a business/ops action (apply through the eBay developer program), not code. Flag it in planning because it's the only structural lever. If granted, there's a `marketplace_insights` source already stubbed in `soldCompSource.ts` (legacy variant) to build on. Long lead time — worth starting the application now even though payoff is post-launch.

---

## DONE

*(none yet)*
