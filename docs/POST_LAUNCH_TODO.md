# Post-Launch To-Do

**Work that is deliberately deferred until at/after public launch** — items that need real users, real engagement, or elapsed live time to be worth doing. This is the counterpart to `docs/legal/PRE_LAUNCH_TODO.md` (which is strictly pre-launch).

Created 2026-08-28. Add an item here when a change's payoff depends on being live, rather than blocking it in the pre-launch checklist. Move an item to "Done" (with a date + how it was verified) when it ships; delete the file once the list is empty.

---

## OPEN ITEMS

### 2. Apply for eBay Marketplace Insights API · effort: external (business/ops)
*(Migrated from `TEMP_PROD_READINESS_HANDOFF.md` item #5 — "menu item #3".)*

The **structural fix for real-sold depth**: first-party eBay last-sold data at scale, replacing the dead Finding API and reducing single-vendor dependence on PokemonPriceTracker (PPT). Now that the throughput work is done, this is the *real* remaining readiness gap — the residual uncomped tail is largely genuine data absence + PPT single-vendor risk, and this is the only lever that removes the PPT dependency.

Access is gated by **eBay approval** — a business/ops action (apply through the eBay developer program), not code. Flag it in planning because it's the only structural lever. If granted, there's a `marketplace_insights` source already stubbed in `soldCompSource.ts` (legacy variant) to build on. Long lead time — worth starting the application now even though payoff is post-launch.

---

## DONE

### 1. Make "Mark sold" visible · done 2026-08-30
The `MarkSoldControl` already rendered on `DealCard` (`/deals` + the alerts "25% off" tab) and on
`AlertsTable` ALL-tab rows with a live BIN deal. The one gap — the card detail page's "Active eBay
Listings" panel — was closed 2026-08-29 (commit `18a063e`): `binListing.ts`'s `LinkedBinSample` now
carries `ebay_item_id` (previously dropped by `allLinkedBinSamples`), and `ActiveListingsPanel.tsx`
renders `<MarkSoldControl variant="inline">` per BIN row with `session` + `cardId` + finish threaded
from `CardDetailPage.tsx`. Frontend-only — no migration/Edge change; it routes through the existing
`market-listing-mark-sold` function, so the sold-comp single-writer invariant is unchanged.
**Verified:** tsc clean, new `binListing.test.ts` + `ActiveListingsPanel.test.tsx` green, and a
browser pass on prod 2026-08-30 (Umbreon ex 161/131 — MARK SOLD renders on all 5 listings). Real
end-to-end "mark sold → comp appears" remains post-launch (needs a real ended listing + a real user).
See `docs/COMPLETED_FEATURES.md` "Mark sold on the card-detail Active eBay Listings panel."
