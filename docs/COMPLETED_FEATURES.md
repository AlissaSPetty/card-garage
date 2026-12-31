# Completed Features

A running record of shipped features: what each one does, when it landed, and what state its
verification is in. Newest first.

**What "completed" means here.** The feature is built, merged to `main`, and its tests pass. It
does **not** by itself mean the feature is live or production-verified — several things in this
app depend on hosted configuration the repo cannot see or deploy. Each entry states its
verification status plainly, and anything still outstanding is linked to the checklist that
tracks it. If an entry has open pre-launch items, they are the truth; this doc is a record, not
a sign-off.

**Convention.** Add an entry in the same change that ships the feature. Include: what it does
(from the user's point of view, not the implementation's), the completion date, the commits,
the surfaces it touches, how it was verified, and what is *not* verified. Keep the "not
verified" part honest — it is the most useful line in the entry.

Related: `CLAUDE.md` (current architecture and invariants — the authority on how things work
today), `docs/legal/PRE_LAUNCH_TODO.md` (what blocks launch), `docs/decisions/` (settled plan
records kept for the paper trail their migrations cite).

---

## eBay affiliate links (2026-12-31)

**Landed:** 2026-12-31. Web only.

**What it does (user's view).** Nothing looks different. eBay listing links on Home, Deals, card pages, listings and the wishlist carry our eBay Partner Network campaign, plus a Sub ID for the page (`home`, `deals`, `card`, `listings`, `wishlist`). Terms section 5 and Privacy Policy section 8 say so.

**Surfaces.** `ebayAffiliate.ts`, `docs/legal/TERMS_OF_SERVICE.md`. The iPhone app has no tracking until eBay approves it. "See sold on eBay" searches have none either.

**Verified.** Type check and unit tests.

**Not verified.** A click appearing in eBay's reports.

---

## Site footer and eBay disclosure (2026-12-29)

**Landed:** 2026-12-29, web 0.4.0 and iOS 1.2. Frontend only.

**What it does (user's view).** Every page but sign-in ends with a footer: links, legal, the Pettyfolk LLC copyright and the app version (`listing-admin/package.json`). The iPhone app shows only the small print. Every group of eBay links has the eBay Partner Network disclosure beside it.

**Surfaces.** `SiteFooter.tsx`, `footer.css`, `ebayDisclosure.ts`.

**Verified.** Type check, unit tests, and Chrome.

**Not verified.** A real iPhone. eBay Partner Network acceptance is still open (see `docs/legal/PRE_LAUNCH_TODO.md`).

---

## Home about what you own, foil cards, more deals (2026-12-29)

**Landed:** 2026-12-29, web 0.4.0 and iOS 1.2. Frontend only.

**What it does (user's view).** Signed-in Home opens with what your collection (or the open binder, by name) is worth and a carousel of your 25 most valuable items: cards, slabs and boxes. Several copies read "2 at $90 each, $180 total". It replaces the set-progress hero and the value card. On a card page, picking Holo or Reverse Holo sweeps light across the art, and the art shines under the mouse. Home and Deals now include deals whose sold price has no published sale count (PriceCharting), which had hidden nearly all of them. "24 biggest movers" is now "24 biggest card movers".

**Surfaces.** `HomePage.tsx`, `TopItems.tsx`, `collection/HoldingTile.tsx`, `ui/ArtViewer.tsx`, `CardDetailPage.tsx`, `useDealFinder.ts`.

**Verified.** Type check, unit tests, and Chrome with live catalog and deal data at phone and desktop widths.

**Not verified.** Home with a real signed-in collection (sample holdings were used), Safari, a real iPhone.

---

## Sign in with an emailed code (2026-12-29)

**Landed:** 2026-12-29, web 0.4.0 and iOS 1.2. Frontend, plus email templates that must be set by hand on the hosted project.

**What it does (user's view).** Signing in starts with your email: we send a 6-digit code and you type it in. Password is the second tab. The iPhone app, which only had password, now works the same way. The email still has a link that signs you in on the web.

**Surfaces.** `listing-admin/src/AuthPage.tsx`, `supabase/auth-emails/`, `supabase/config.toml` (local only).

**Verified.** Type check, unit tests, and a throwaway local Supabase: a new and a returning address each got a code by email, a wrong code was refused, the right one signed in. Run once in Chrome at phone width, returning to the `?next=` page.

**Not verified.** The hosted email templates (see `docs/legal/PRE_LAUNCH_TODO.md`; do this before deploying), a real inbox, a real iPhone.

---

## Collector redesign (2026-12-29)

**Landed:** 2026-12-29, web 0.3.0 and iOS 1.1. Frontend and iOS assets only.

**What it does (user's view).** A new look and layout for the web and iPhone app, made for collectors and phones first: a colour block the user picks (six colours, light or dark) at the top of each page, new header with a bottom nav on phones, and new Home, Sets, box, search, deals, card, collection, binder, alerts, sign-in and settings pages. Each set has one page for its cards and boxes. One add-a-card flow is used everywhere. The approved design is in `docs/design/collector-redesign/`.

**Surfaces.** `listing-admin/src/` (kit in `ui/`, one stylesheet per section, `addCard/`, `cardPage/`, `collection/`, `binders/`, `settings/`, `alerts/`), `listing-admin/resources/`, iOS icon and splash. New routes are listed in `docs/FRONTEND.md`.

**Removed on purpose.** Grading profit calculator, collectors-who-own-this, filters on Deals, TCGplayer Direct price, page numbers and list view, the Cards/Sealed switch, the floating feedback button.

**Verified.** Type check, unit tests, and browser checks with local sample accounts at phone and desktop widths. Signed-out pages opened in the iPhone simulator with live data. Two independent code reviews, findings fixed.

**Not verified.** A real iPhone, live Stripe, live emails, a screen reader pass, and live eBay refresh (not run locally). Not opened on prod.

---

## Tabs, failed searches and safer outlier review on /admin (admin-panel PR 3)

**Landed:** built 2026-12-23 on branch `admin-panel-pr3`, not yet merged. Frontend only, no migration.

**What it does (user's view).** `/admin`, now called "Admin" in the account menu too, has three tabs: Health, Review and Catalog. Each loads only when opened, and Review shows how many prices are left to review. Catalog adds a list of searches that found nothing in the last 14 days. A PriceCharting outlier now names the product it is matched to and offers "Wrong match", with a confirm, in place of "Bad data", which let the same price come back. Bulk "Bad data" is refused for those rows and says why. Reviews of a single row now say when they fail or are skipped. The MSRP list opens on Sword & Shield onward.

**Surfaces.** `listing-admin/src/AdminPage.tsx`, `listing-admin/src/admin/` (`AdminTabs.tsx`, `ZeroResultSearchesPanel.tsx`, `zeroResultSearches.ts`, `usePricechartingMatches.ts`, small fixes in `PipelineTable.tsx` and `GuardSummary.tsx`), `SoldCompOutlierPanel.tsx`, `outlierReview.ts`, `SealedMsrpPanel.tsx`, `sealedMsrpAdmin.ts`, `SiteHeader.tsx`, `styles.css`.

**Verified.** Vitest for every rule; `tsc`, build and root Jest. 37 scripted browser and API steps on the local stack, as operator, member and signed out, in light and dark, at 1280, 390 and 375 px.

**Not verified.** Not opened on prod.

**Decisions.** D1 to D13 are in the PR 1 entry below. PR 3 handoff answers (operator, 2026-12-23):

- Accept about 1,600 lines in one PR, against 750 planned? Yes.
- Rename the account-menu entry from "Ingest Health" to "Admin", like the page title? Yes.
- Remove the count beside the "Sold Comp Outliers" heading? Yes. The Review tab shows the number left to review.

UX walkthrough answers (operator, 2026-12-24):

- Keep the Review column pinned over "Flags" and "Last updated" at 1280 px? Keep it.
- Put the outlier filter checkboxes beside their labels? Yes.
- Remove the counts from the Review filter menu, which ignored the "Hide" filters and disagreed with the tab? Yes.
- Replace "negative-caches the mapping" in the panel's intro with "stops that card's PriceCharting price for good"? Yes.
- Leave the outlier table scrolling sideways on a phone? Leave it.
- Keep failed searches above the MSRPs? Keep them there.
- Apply the 11 missing migrations to the shared local test stack? Yes.
- New wording for row results, the 50-row limit and the launch-week note? As proposed in the handoff.
- Order in the Catalog tab? Searches that found nothing first, then Sealed MSRPs.

---

## Quieter health sections on /admin (admin-panel PR 2b)

**Landed:** built 2026-12-23, merged as PR #163 (2026-12-24 UTC). Frontend only, no migration.

**What it does (user's view).** The rest of the health part of `/admin` shows only what needs a look. Refused sold prices are one line, with a warning when 2% or more of the last day's checks are refused; the charts and recent rows open on request. Failed scheduled jobs (7 days, one row per job) and failed catalog groups appear only when there are any. The run log is a summary with the full table behind a toggle. In the Pipeline table, Sold worker and Observed sales now say "Check" when Health warns about them. The refused-prices daily chart used mixed scales, which flattened tall bars; it now uses one.

**Surfaces.** `listing-admin/src/admin/` (`GuardSummary.tsx`, `CronErrorsPanel.tsx`, `cronErrors.ts`, `FailedGroupsPanel.tsx`, `IngestRunLog.tsx`, `PipelineTable.tsx`); `guardRejectionNotes.ts`, `AdminPage.tsx` (layout only now), `styles.css`.

**Verified.** Vitest for every rule and each query failing alone; `tsc`, build and root Jest. 45 scripted browser and API steps against the local stack as operator, member and signed out, including phone width, dark mode and keyboard.

**Not verified.** Not opened on prod.

**Decisions.** D1 to D13 are in the PR 1 entry below. PR 2b handoff answers (operator, 2026-12-23):

- Should a pipeline row say "Check" when Health warns about the same stage? Yes, for the dead-letter backlog (Sold worker) and observed sales stopped for 3 days (Observed sales). Replaces the PR 2 walkthrough answer for those two. Sold prices can still say "OK" under some Health warnings.
- Change "Browse getItem calls No calls yet"? Yes, to "Browse getItem calls: none yet". Replaces the PR 2 walkthrough answer.
- Fix the scale of the refused-prices daily chart in this PR? Yes.
- Accept about 3,100 lines, against 2,800 before? Yes, no further split.

PR 2b UX walkthrough (operator, 2026-12-23): approved as shipped, with no changes asked for. So these stay as they are:

- Sold worker can say "Check" beside "0 dead-lettered", without a reason: the status follows the daily health check, the count is live.
- The refused-prices line keeps its full wording, and the section keeps its place on the page when it has a warning.
- The last toggle in the breakdown says "20 most recent rejections", while the section says "refused".
- The failed-jobs and failed-groups sections are hidden when there is nothing to show.

---

## Admin pipeline table on /admin (admin-panel PR 2)

**Landed:** built 2026-12-23, merged as PR #162 (2026-12-23 UTC). Frontend only, no migration.

**What it does (user's view).** Under Health, `/admin` has one Pipeline table in place of five sections. Each stage (catalog, sold worker, sold prices, observed sales, deal coverage, API budgets) is a row that says where it stands and whether to look into it: OK, Check, or Unknown when part of it couldn't load. Sold prices, observed sales and deal coverage show a 30-day trend, with a gap on days the health check didn't run. The Dead Letters and Catalog Ingest Anomalies sections are gone; the dead-letter count is in the Sold worker row.

**Surfaces.** `listing-admin/src/admin/` (`PipelineTable.tsx`, `pipelineRows.ts`, `TrendLine.tsx`, `useApiBudgets.ts`, `useLastOkRun.ts`); `AdminPage.tsx`, `styles.css`.

**Verified.** Vitest for every status rule and for each query failing alone; `tsc`, build and root Jest; 23 scripted steps in a signed-in Chromium on the local stack (light, dark, 1280, 390 and 375 px, failures, loading, empty, permissions).

**Not verified.** Not opened on prod. The stacked phone layout was not tried in Safari or with a screen reader.

**Decisions.** D1 to D13 are in the PR 1 entry below. PR 2 handoff answers (operator, 2026-12-23):

- Split PR 2? Yes. PR 2 is the pipeline table and the panel removals; PR 2b is the guard line, cron errors, failed groups and run log. Sizes of about 1,550 and 2,800 lines accepted.
- When does the Sold worker row say "Check"? When errors are above processed and above 10, when nothing was processed, or when items are stuck at the retry cap. The first two match the digest.
- What does a row say when part of it failed to load? "Unknown", never "OK".
- Row wording? As proposed in the handoff, for example "17,279 priced comps · 10% stale (over 21 days)".

PR 2 UX walkthrough (operator, 2026-12-23): approved as shipped, with no changes asked for. So these stay as they are:

- A row can say "OK" while Health warns about the same stage (dead-letter backlog, observed sales stopped for 3 days).
- A budget turns orange at 70% used while its row says "OK" until 90%.
- An unused budget reads "Browse getItem calls No calls yet".
- Catalog reads "finalized 1d ago" with "Check" past the 26 h limit.

---

## Admin health digest at the top of /admin (admin-panel PR 1)

**Landed:** built 2026-12-23, merged as PR #161 (2026-12-23 UTC). Frontend only, no migration.

**What it does (user's view).** `/admin` opens with a Health section: the latest daily check's verdict and when it ran, a warning if today's check didn't run, 30 days of history with missed days marked, and every issue from the last 7 days in plain English with its dates. API budgets are now right: PPT adds up both of its daily rows (it said "no calls yet"), PriceCharting has a tile, and an open tab moves to the new day at midnight UTC. Sold-price freshness no longer counts about 9,900 rows that never had a price. A section that fails to load says so instead of showing "Loading" or zero, and the good / warning / bad colors on the numbers work in dark mode.

**Surfaces.** New `listing-admin/src/admin/`; `AdminPage.tsx`, `styles.css`.

**Verified.** Vitest for every rule, including each `/admin` query failing alone; `tsc`, build and root Jest. The PPT bug was reproduced in a browser first. Headless Chromium on a local stack, light and dark, at 1280 and 375 px, as an operator; a signed-in non-operator is sent to `/`.

**Not verified.** Not opened on prod signed in as an operator.

**Decisions.** For the whole admin-panel rebuild (4 PRs). Source: epic plan, approved by the operator 2026-12-23.

- **D1** (2026-12-23): The digest leads the page. Source: user review request 2026-12-22 and evidence above.
- **D2** (2026-12-23): Guard rejections shrink to one line. The charts stay, behind a closed details toggle that fetches only when opened.
- **D3** (2026-12-23): The Catalog Ingest Anomalies section is removed. The run log shows the same rows (`items_failed > 0`). The `catalog_ingest_anomalies` view stays in the database.
- **D4** (2026-12-23): The Dead Letters table is removed. The `dead_letter_total` count stays. Retry is already automatic (`sold-comps-requeue-dead-letters`, 04:40 UTC daily).
- **D5** (2026-12-23): Failed catalog groups and cron errors render only when there are rows. Cron errors look back 7 days, not 24 h.
- **D6** (2026-12-23): Worker, freshness, budgets and observed sales merge into one pipeline table, with 30-day trends read from digest metrics.
- **D7** (2026-12-23): Three tabs, `health` (default), `review` and `catalog`, held in `?tab=`. Only the active tab is mounted, so opening `/admin` stops firing every query.
- **D8** (2026-12-23): `outlier_growth` stays as it is. This reverses the suggestion made in the review. Backtest: it fired 17 days in October, 11 in November and 2 so far in December, so it has settled. A "more than 25 per week" rule would have fired on 40 of 87 days, more than today's 35. Changing it also means restating a 1,167-line function.
- **D9** (2026-12-23): No "suggested wrong match" chip. This also reverses a review suggestion. Of the 70 PriceCharting outliers with no likely cause, 64 carry the set-mismatch flag and none carry card-number mismatch, so no current flag separates wrong matches from right ones.
- **D10** (2026-12-23): For PriceCharting rows the Review tab steers from "Bad data" to "Wrong match". "Bad data" leaves the mapping live, and the comp returns: 40 of 41 PriceCharting rows marked on 2026-10-26 have a PriceCharting comp again. Source: `20261080000000` header, `docs/FRONTEND.md` row for `SoldCompOutlierPanel.tsx`.
- **D11** (2026-12-23): Asking-price outliers not updated for 30 days are deleted nightly with their same-source snapshots, matching what `review_sold_comp('bad_data')` does. Their price already fails today's guard, so the worker refuses to refresh it and the stale number stays on the card. Cards worth $50 or more are included.
- **D12** (2026-12-23): Decisions are recorded in `docs/COMPLETED_FEATURES.md` under each PR's entry, since the repo has no decision log.
- **D13** (2026-12-23): Each PR is built directly in its session (CLAUDE.md working mode b), not Agent-Teams. Source: operator, 2026-12-23.

PR 1 handoff answers (operator, 2026-12-23):

- How should digest issue codes read on the page? Plain-English labels for all 29 codes, for example `cron_http_failures` as "Scheduled jobs failed".
- What should the freshness total be called now that empty rows are excluded? "priced comps" (was "total comp rows").
- Keep the caption under the API budgets? No. Its fallback caps were wrong and each tile shows its own cap.

UX walkthrough answers (operator, 2026-12-23), all "keep it":

- Show the digest's technical detail under each issue, or behind a toggle? Shown.
- When today's check didn't run, does the last verdict's badge stay as it was? Yes, with the warning under it.
- Dates on the 30-day strip? On hover only.
- "Warnings" for a day and "Warning" for one issue? Both stay.

---

## Sealed ROI badge: change since retail (sealed-roi-badge)

**Landed:** built 2026-12-22, merged as PR #159 (2026-12-23 UTC). Frontend only, no migration.

**What it does (user's view).** A sealed product with an MSRP shows how far its TCGplayer market price is from retail, in dollars and percent: "+$162.67 (+90%)", green above, red below, neutral within 3%. It replaces the "1.9× MSRP" text on sealed tiles, the list view and card detail. A product with no MSRP shows nothing extra. Estimated MSRPs keep the "Typical MSRP ≈" label.

**Surfaces.** `msrpComparison.ts` (`changeCents`, `changePercent`, `changeLabel` replace `multiple`, `multipleLabel`), `CatalogGrid.tsx`, `CardDetailPage.tsx`, `styles.css`.

**Verified.** Vitest (1,665) and `tsc`; headless Chromium logged out against prod data, light and dark, 1280 and 375 px: card detail, sealed card view, and list view at 1280.

**Not verified.** A below-MSRP product in a browser (unit-tested only). The leaderboard half of POST-22 is not built: it waits on 80% MSRP coverage of Sword & Shield-onward products (37% on 2026-12-22).

---

## Sealed MSRP editing on /admin (sealed-msrp-admin)

**Landed:** built 2026-12-22 on branch `sealed-msrp-admin`: commits `53bfaa4` (migration + integration test), `6a6bb72` (panel + Vitest), plus the docs commit. Migration `20261122000000` applied to prod 2026-12-22; merged as PR #158 (2026-12-23 UTC).

**What it does (operator's view).** A "Sealed MSRPs" section on /admin shows how many sealed products have an MSRP, overall and by release era, and lists the ones that don't, most valuable first. The operator can type a price for one product, or filter (for example Sword & Shield Elite Trainer Boxes), select them all, and set one price after a preview that says how many will change and how many hand-entered prices will be skipped. "Clear" goes back to the automatic price; "No MSRP" keeps a product blank. A price more than 10x, or less than a tenth of, the TCGplayer price gets a warning but can still be saved.

**Surfaces.** Migration `20261122000000_admin_sealed_msrp.sql` (views `admin_sealed_msrp` and `admin_sealed_msrp_counts`, RPC `admin_sealed_msrp_bulk`); `listing-admin/src/SealedMsrpPanel.tsx`, `sealedMsrpAdmin.ts`, `AdminPage.tsx`, `styles.css`. No change to the refresh, its cron job, or any Edge Function.

**Verified.** `__tests__/integration/adminSealedMsrp.integration.test.ts` (19 cases, on two local stacks): each action, hand-entered protection and overwrite, a source-only change, override rows, blank/clear/set round trips for a unit and a display, caps, ineligible ids, idempotence, a later refresh, and access as anon / member / operator / service_role. The two older MSRP suites pass with this migration applied on top. Vitest for the helpers and the panel; `tsc`, the build and root Jest pass. On the real local catalog (32.8k rows, 2,654 sealed): counts about 55 ms, the default list about 85 ms, setting 40 products about 30 ms, clearing 40 (runs the refresh) about 240 ms. The panel was rendered in headless Chrome at 1280 and 375 px in both themes with real catalog rows and a stubbed API.

The lead then drove the panel as a signed-in operator through a real PostgREST on a throwaway copy of the catalog: filter, bulk set, hand-entered protection, Clear / No MSRP / Save round trip, a later refresh keeping the manual value, and a non-operator refused. On prod as anon after the push: both views and the RPC return 42501, and no MSRP changed (371 `type_default`, 32 `manual`).

**Not verified.** Not used on prod signed in as an operator, and not run via `supabase db reset`. Prod timings are unknown. Nothing has been priced yet, so coverage is unchanged.

---

## Default MSRPs for sealed displays (sealed-display-msrp)

**Landed:** built 2026-12-22 on branch `sealed-display-msrp` — commit `18763c1` (migration + integration test) plus the docs commit. Migration `20261121000000` applied to prod 2026-12-22; merged as PR #157 (2026-12-23 UTC).

**What it does (user's view).** A sealed "Display" (the retail box of N units) shows a typical MSRP: the unit's standard price times the number of units. Scarlet & Violet and Mega Evolution Build & Battle displays show $219.90 (10 × $21.99), booster bundle displays $269.40 (10 × $26.94), and the Temporal Forces 3-pack blister display $179.88 (12 × $14.99). They carry the existing "Typical MSRP ≈" label.

**Surfaces.** Migration `20261121000000_sealed_display_msrp.sql`: new table `sealed_msrp_display_unit_count`, new function `sealed_msrp_display_unit_type()`, `refresh_sealed_retail_price_defaults()` redefined. The cron job is unchanged. No frontend or Edge change.

**Verified.** Applied in a rolled-back transaction on a local stack holding the real 32.8k catalog: exactly 22 rows changed, all displays (14 at 21990, 7 at 26940, 1 at 17988); the 32 manual and 336 existing default rows did not move; a second refresh changed 0 rows; ~0.2 s. `__tests__/integration/sealedDisplayMsrp.integration.test.ts` (102 cases): real display names priced and blank, release era, manual > override > feed > type_default including a NULL override, missing count row, idempotence, unit rows unchanged, access as anon / member / operator / service_role. `sealedRetailPriceDefaults` (53) passes against both the old and the new refresh. Root Jest green.

Prod, as anon, after the push: exactly 23 displays priced (15 at 21990, 7 at 26940, 1 at 17988; one more than local because "Flowing Fists Build & Battle Box Display" is newer than the local catalog), `type_default` 348 → 371, 32 manual unchanged, new table 42501, refresh and classifier RPCs 401.

**Not verified.** Not run via `supabase db reset`. Not looked at in a browser. The unit counts come from retailer listings, not an official source. The other displays (SWSH and older Build & Battle, mini tin, deck, pin, Poke Ball tin) stay blank.

---

## Graded cards in shared binders (quantity parity with raw)

**Landed:** 2026-12-20 on branch `graded-cards-group-binder` (workstream `graded-binder-writes`, plan `docs/GRADED_BINDER_WRITES_PLAN.md` PR 1) — commits `01fb470` (migration + DB integration test), `6d90aae` (frontend + Vitest). **Not yet merged to `main`; migration `20261117000000` not yet pushed to prod.**

**What it does (user's view).** A binder member (owner or collaborator) can now add, increment, reduce and remove graded slabs in a shared binder, the same way they already could raw cards. Before, every graded write in a binder failed with "Graded copies can only be tracked in your personal collection for now." Binder graded adds are quantity-only (no purchase-price lot), exactly like raw binder adds; a graded add *with* a price in a binder still shows the existing "Purchase prices can only be logged in your personal collection" message.

**Surfaces.** New RPC `binder_graded_adjust_quantity` (`supabase/migrations/20261117000000_binder_graded_adjust_quantity.sql`, SECURITY DEFINER, EXECUTE revoked from public/anon); `listing-admin/src/useGradedCollection.ts` (`useGradedCollectionAdjust` binder routing + ZB042 fallback; `GRADED_BINDER_UNSUPPORTED` deleted); `listing-admin/src/useCollectionLots.ts` (`useQuickAdjustLot` graded-binder branch); stale comments in `CardDetailPage.tsx`, `MyCollectionPanel.tsx`, `collection/HoldingsList.tsx`.

**How it was verified.** Migration applied cleanly on a fresh local Supabase stack (full migration chain); `has_function_privilege` confirms anon/public cannot execute, authenticated/service_role can. `__tests__/integration/binderGradedAdjust.integration.test.ts` (8 tests: collaborator add → row in binder with `user_id` = owner and `added_by_user_id` = collaborator, increment keeps attribution, decrement-to-zero deletes, blank/zero input rejected, ZB040 non-member, ZB041 archived, ZB042 personal, anon 42501) passes, alongside `gradedCollection`, `atomicLotWrites`, `collectionDetail`, `portfolioValuation` integration suites. Vitest: `useGradedCollection.test.tsx` (4) + `useCollectionLots.test.tsx` (6) — binder routing, ZB042 fallback, no optimistic lot row on binder graded quick-add, raw binder branch unchanged; full listing-admin suite + `tsc` pass; root `npm test` passes.

Browser pass as a free-tier binder collaborator (2026-12-20, headless Chromium against a local stack): an unpriced slab lands in the binder (owner `user_id`, collaborator `added_by_user_id`, no lot row) and not in My Collection; a priced add shows the lot message; ± on the `/collection` holdings line persists 1 → 2 → 1; an archived binder hides the add toggle, disables the ✕, and the RPC returns ZB041; no console errors.

**NOT verified / open:** narrow-width and keyboard-only use of the graded controls in a binder. Not deployed to prod (`supabase db push` needs operator approval). Out of scope by operator decision: binder purchase-price lots (raw and graded) and showing graded rows on the public binder page (`PublicBinderPage.tsx` still reads only `user_collection_cards`).

---

## Hosting moved from Vercel to Cloudflare Workers

**Landed:** 2026-12-13 — commits `cfbb2a7` (both sites build for Workers), the Vercel-removal docs commit; DNS cut over and Vercel projects deleted the same day.

**What it does (user's view).** Nothing visible: `app.cardgarage.io`, `www.cardgarage.io` and the `cardgarage.io` → `www` redirect behave as before. Underneath, one provider (Cloudflare) now does DNS, proxy and hosting, so there's no second CDN cache, the origin sees real visitor IPs, and commercial use no longer needs Vercel Pro.

**Surfaces.** `public-pages/` (`@astrojs/cloudflare` adapter, settings via `astro:env` with whitespace trimming, Workers Cache API edge cache in `src/middleware.ts`, `wrangler.jsonc`); `listing-admin/wrangler.jsonc` (static SPA; `vercel.json` removed); Cloudflare dashboard config (Workers Builds, runtime secrets, custom domains, apex Redirect Rule) — see `docs/DEPLOYMENT.md`.

**Verified.** Locally on the Workers runtime (`wrangler dev`) and then live on `*.workers.dev` and the production domains: every public route (home, methodology, terms, privacy, robots.txt, sitemap with ~1,000 URLs, card page 301 → 200 with correct canonical, made-up id 404), byte-identical card page vs. the old Vercel output, edge-cache hits on repeat views, rate limit still returns 429; app deep links, `/legal/*.md`, and the live bundle's Supabase project and site URL; apex 301 with path and query preserved.

**Not verified.** Sign-in (magic link and password) on `app.cardgarage.io` was left to the operator; preview versions on `*.workers.dev` with a real branch push; behaviour under real traffic (Workers CPU time, cache hit rate). The `/card/*` Cloudflare rate-limiting rule isn't set up yet.

---

## Estimated MSRPs are labelled "Typical MSRP" (sealed-msrp-estimate-label)

**Landed:** built 2026-12-22, merged as PR #156 (2026-12-23 UTC). Frontend only, no migration.

**What it does (user's view).** A sealed product whose MSRP is the standard price for its product type (`retail_price_source = 'type_default'`) shows "Typical MSRP ≈ $161.64" with a tooltip, on card detail and in the sealed grid. Hand-entered and override MSRPs still read "MSRP $179.99". `/collection`'s premium-over-MSRP line says how many of its MSRPs are typical ones.

**Surfaces.** `msrpComparison.ts` (`msrpDisplay`), `retailPriceSource.ts` (new), `CatalogGrid.tsx`, `CardDetailPage.tsx`, `pokemonDashboardGridFetch.ts`, `collection/sealedMetrics.ts`, `collection/useSealedInsights.ts`, `CollectionPage.tsx`, `styles.css` (list-view MSRP chip now wraps inside its column).

**Verified.** Vitest + `tsc`; headless Chromium logged out against prod data, light and dark, 1280 and 375 px: card detail and the sealed grid (card view at both widths, list view at 1280; the list view hides the TCGplayer column, and so MSRP, on phones).

**Not verified.** The `/collection` footer line in a browser (needs a signed-in account with sealed holdings); touch devices have no tooltip, so the visible label carries the meaning there.

---

## Sealed MSRP defaults: product-type MSRPs + per-product overrides with provenance (sealed-msrp-source)

**Landed:** built 2026-12-10 on branch `msrp-check` — commit `21da412` (migration + integration test + comment fixes) plus the docs commit. Merged as PR #153 (2026-12-23 UTC); `20261120000000` applied to prod 2026-12-22 and checked as anon: 348 `type_default`, 32 `manual`, 0 `override`.

**What it does (user's view).** Sealed products of a clean, standard type — booster pack/box/bundle, ETB, Pokemon Center ETB, sleeved pack, 3-pack and premium checklane blister — from Sword & Shield onward now show an MSRP on card detail, the catalog tile multiple, and /collection's premium-over-MSRP row, where before only 32 hand-entered products did. Hand-entered values are untouched and always win.

**Surfaces.** Migration `20261120000000_sealed_retail_price_defaults.sql` (`pokemon_card_images.retail_price_source`, `trg_apply_retail_price_provenance`, `sealed_retail_price_default`, `sealed_retail_price_override`, `sealed_msrp_product_type()`, `refresh_sealed_retail_price_defaults()`, pg_cron `refresh-sealed-retail-price-defaults`); comment-only updates in `listing-admin/src/` and `_shared/listing/`.

**Verified.** Migration applied inside a rolled-back transaction on a local stack holding the real 32.8k catalog: 336 of 2,933 tight-sealed products get a type default (245 before the 2026-12-22 operator price additions), 32 manual rows untouched, second refresh changes 0 rows, ~0.2 s. `__tests__/integration/sealedRetailPriceDefaults.integration.test.ts` (53 cases: classifier positives + conservative negatives on real names, era resolution, manual > override > feed > type_default, idempotence, hand edit tagged manual even in the refresh's transaction, override removal, invariant #8/#9 grants). Root Jest, listing-admin `tsc -b` + Vitest green.

**Not verified.** Not run via `supabase db reset` from scratch (applied on a stack missing `20261112000000`/`20261113000000`, which it does not depend on). Seed MSRPs are from retailer cross-checks, not an official feed — rows marked `!!` need operator review, and the operator's manual ME-era values disagree with them. Sold-guard benefit is small: only 6 products without a TCG price gain an MSRP (the 163 classified no-TCG-price products are mostly pre-SWSH or NULL-priced types).

---

## Header search suggestions: Cards / Sealed sections, case-merged, scroll to results (search-suggest-split)

**Landed:** built 2026-12-09 on branch `bug-search-bugs` — commits `76d3e68` (migration + integration test), `1cc5f87` (frontend), `700bd64` (dropdown height), plus the docs commit; **not merged, not applied to prod.** Land order: `supabase db push` (`20261113000000`, additive — the live frontend keeps working on `suggest_card_names()`) first, then merge. A follow-up cleanup migration owes the drop of `suggest_card_names()` / `pokemon_card_name_suggestions`.

**What it does (user's view).** The top search bar's dropdown now has two parts: **Cards** and **Sealed products**, up to 5 names each, with "View more" under a part that has more. "Charizard ex" and "Charizard EX" are one suggestion and picking it shows both. The suggestions follow the search page's own matching order: names containing what you typed as a phrase come first and alone ("booster bundle" lists the newest real Booster Bundles, not "Booster Pack Art Bundle" sets), and "Did you mean" spellings appear only when nothing in either part matched what you typed. A typed search that finds no cards but does find sealed products (e.g. "booster bundle") opens the search page on the Sealed tab. Picking a sealed product (e.g. "Surging Sparks Elite Trainer Box", or typing "surging sparks etb") opens that exact product. After any pick, or "View more", the search page opens already scrolled to the results — also when you were already on the search page — and on a phone the keyboard closes.

**Surfaces.** Migration `20261113000000_search_suggest_split.sql`; `listing-admin/src/` `nameSuggestions.ts`, `SiteHeader.tsx`, `searchScroll.ts` (new), `SearchPage.tsx`, `pokemonDashboardGridFetch.ts`, `styles.css`.

**Verified** (final run on the phrase-first follow-up tree, 2026-12-10). `tsc --noEmit` clean; full listing-admin Vitest suite, `vite build` and root Jest green; fresh `supabase db reset` applies cleanly (isolated local stack, real 32,828-row catalog loaded after reset). DB integration: `searchSuggestSplit.integration.test.ts` all green — it covers the ex/EX merge and summed count, the full-name sealed vocabulary, per-kind cap + `kind_total`, the phrase-first tier and its word-AND fallback, fuzzy only when neither kind matched literally (both directions), real-catalog `booster bundle` (exact newest-first top 5, `kind_total` = phrase names, rows = the Sealed tab's tier-0 count) and `charzard`, alias expansion at the rescue stage only, the access posture, the legacy RPC still working, and the no-op UPDATE suppressor (an identical update is skipped; a rename recomputes both generated columns). `cardNameSuggestions` / `cardSearchAlias` / `searchTierLadder` still green; the only failure in the whole integration suite is the pre-existing stale `pricechartingPrintingCleanup` assertion noted in an earlier entry. All 6,775 suggestion counts equal the exact `/search` filter. Anon via local REST: `suggest_search_names` callable, `refresh_card_name_suggestions` refused 42501, sealed `name_lc` filter readable. The scroll latch's branches (re-assert on landing, nothing armed when already loaded, a pick from a paged /search being a single navigation, cancel by key/pointer/wheel, 8 s deadline, disarm on other navigation, no scroll on Back/Forward, one touch-device re-assert on viewport growth only) are each pinned by a Vitest case that was mutation-checked to fail when its branch is removed. Headless-Chrome pass (logged out, light theme, 1440 px, 1280×480 and 390 px touch): both sections render; click and keyboard picks and "View more" land with the results just below the sticky header, focus moved to the results region (the input no longer focused), dropdown closed; Back/Forward onto a pick's entry does not scroll (the header focuses the search field, as on any ordinary /search landing); re-picking the same name scrolls again without adding a history entry; in a short viewport the keyboard highlight scrolls only the listbox, hover scrolls nothing.

**Not verified.** Not on prod; prod RPC timing unmeasured (locally ~4–7 ms literal, ~30 ms for the double-fuzzy `charzard`, vs 2–14 ms for the old single-kind RPC). Card suggestions match BASE names, so a phrase found only in a printing qualifier ("cosmos holo", "pikachu stamped") gets no literal card suggestion: the dropdown falls through to a "Did you mean" of similar base names (Cosmog, Pikachu Star) while /search shows the qualified printings at tier 0 — expected, not a bug. No real-device mobile pass (keyboard dismissal on iOS/Android was only inferred from the focus move + the headless check of `document.activeElement`), no dark-theme or screen-reader pass, not exercised signed-in. Smooth-scroll and the re-asserts were checked headless only. The touch-device re-assert on the first `visualViewport` height INCREASE (keyboard closing) is a hypothesis-driven fix: it is unit-tested, but whether iOS/Android actually shift the anchor there was never observed; a rotation or other shrink does not trigger it, but a rotation back to portrait or a browser toolbar collapsing within 8 s of a pick (both grow the viewport, with no touch) would.

## Sealed listings must be the right UNIT: case / display / set-of-N identity (sealed-unit-identity)

**Landed:** built 2026-12-09 on branch `sealed-unit-identity`. Commits: `043ec37` (rarity on every BIN path), `7382405` (`sealed_unit_class.ts` + frozen fixtures), `6434f34` (`accessory` / `unit_mismatch` + lead decisions), `a5b1d38` (set_of_n verified empty), `e8e4f69` (migration A + qty poll `listing_title`), `a989a9f` (backfill CLI), `3690eb9` (migration B + DB integration test), plus this docs commit, review fixes `d77c233`. **Shipped:** PR #139 merged 2026-12-10 (`e6c6d82`); migration `20261111000000` applied BEFORE the merge, Edge functions deployed by main CI (green), migration `20261112000000` applied after the deploy — it deleted exactly the 283 targeted `browse_estimate` comps (prod `browse_estimate` 4,627 → 4,344; PriceCharting and observed unchanged); ~359 older `browse_estimate` snapshots remain on those products by design (current comp from another source). `--sealed-only` backfill: day 1 (2026-12-11) 80 getItem + 7 stored titles → 28 past sales flagged (`unit_mismatch` 23, `accessory` 5); ~58 items left for day 2. Known false reject seen in the backfill: "30th Celebration ex Box Bundle, Sylveon ex and Greninja ex" (a genuine set of 2) flagged under "[Set of 2]" — the multi-recall gap.

**What it does.** For a sealed product, a listing has to be the same UNIT as the catalog product. A single booster box no longer passes as a Booster Box Case. One tin no longer passes as a "[Set of 3]". 24 sleeved packs no longer pass as a 144-pack case. An acrylic protector or an EMPTY box no longer passes as the product. These listings stop feeding the Browse asking-price estimate, the deal finder, the card-detail BIN panel and observed sales. "[Set of N]" products stop being Browse-estimated at all, and park dormant after 3 empty passes. A one-off migration removes the unit-contaminated asking-price estimates already stored for case, display and set-of-N products.

**Surfaces.** Edge: `_shared/listing/sealed_unit_class.ts` (new), `card_rarity.ts` (new), `deal_listing_identity.ts`, `market_sold_comps_ingest_card.ts` (`tryBrowseSoldFallback`), `market-comps-ingest`, `market-comps-card-fetch`, `market-observed-qty-poll`. Migrations `20261111000000` (schema, BEFORE deploy) and `20261112000000` (cleanup, AFTER deploy). CLI: `backfill-observed-identity.ts --sealed-only`.

**Deviations from the plan (v5), agreed with the lead during the build and test-pinned.**
- *Rarity re-read.* The stale/deal crawl RPCs return no rarity, so `market-comps-ingest` re-reads it by id (chunked at 120). A failed read is a 500 before any ingest; no SQL change.
- *"Booster Display Box".* This is the official booster-box name. One observed sale, "Delta Reign Booster Display Box", would have been a false `unit_mismatch`. For the plain Booster Box family the phrase now reads as a single box, and the 36-pack count still applies.
- *Acrylic protectors.* Moving acrylic/magnet out of `fake` alone would have let about 11 protector-only listings pass that are rejected today. An acrylic/magnetic title with a protector signal is now `accessory`. On the 120 tight-sealed acrylic titles in `/tmp/sui/browse_out.json`, passes went 14 → 4: 10 of 11 protectors are caught and the genuine "W/Acrylic Case" listing is kept. This was tuned on that sample; the frozen holdout metric did not move.
- *One v4 port fix* ("Booster Box 36x Packs" was read as 36 boxes) and *two size-table exclusions* (Half Booster Box = 18 packs; "Battle Deck & 2 Booster Bundle").
- *Review fixes.* "Protective" no longer counts as a protector signal, and a "w/ … Protector Case" packaging clause after the product is ignored. Plain "Booster Display" (the EU name) also reads as a booster box. The case and set_of_n lot exemption covers quantity words only, so "pick", "choose" and "select" still mean a lot. "<N> pcs" is no longer an accessory when the title names a sealed unit, says sealed or factory, and has no protector word. That is stricter than the reviewer asked: the unit-noun test alone let 3 protector and gift-box multipacks through. Across the 2,990 tight-sealed browse_out titles, 5 judgements changed: 2 genuine-looking listings now pass, 1 accessory became unit_mismatch, and 2 "Complete Set of 5" listings under a [Set of 3] product are now lot. The 120 acrylic titles still have 4 passes, and the frozen holdout and labelled metrics are unchanged.
- *set_of_n is 264, not 260.* `sealedScope()` also counts the four older "(Set of 2)" names.

**Verified.**
- Root Jest 1028/1028. This includes the frozen fixtures: blind holdout v4 port 55/60 (0.917, multi recall 0.20, identical to the prototype); in catalog context 56/60 = 0.933, with single P 0.92 / R 1.00, multi 1.00 / 0.40, display 1.00 / 1.00, case 0.95 / 1.00, accessory 1.00 / 0.83. The labelled set scores 136/139. Holdout #10 = multi and labelled #13 = case are pinned. 844 frozen pre-change outputs for numberless singles and code cards are reproduced exactly. The browse-estimate and qty-title samples are re-judged with each changed row pinned. The rarity read is fail-closed. set_of_n reaches dormancy, and launch week does not count (mutation-checked).
- listing-admin Vitest 1472/1472 and `tsc -b` clean (no listing-admin change). `deno check` of the queue worker, qty poll, card-fetch, mark-sold and market-comps-ingest: only the pre-existing TS2352 in `market-comps-ingest/index.ts`.
- Isolated local stack (all migrations applied clean): `sealedUnitIdentityCleanup.integration.test.ts` 21/21 (migration B verbatim, run twice and rolled back; predicate ↔ TS parity; mutation-checked). Neighbouring suites (soldListingIdentity, observedLaunchWeek, qtyPollObservedGrowth, pptFrozenCompsCleanup, dealListingIdentity, markSold) all pass. Full integration run: 640/679. The 39 failures are confined to the 6 pre-existing catalog/search suites.
- Prod (read-only, 2026-12-09): the SQL predicate matches `sealedCatalogClass()` on all 4,870 blank-number rows. Migration B would delete 283 comps (case 85, display 17, set_of_n 181) and 3,106 snapshots. Every known-size entry was confirmed by median TCG price ratio.

**Not verified.**
- Nothing is on prod: no migration applied, no function deployed, no browser pass. The backfill (`--sealed-only`) has not been run.
- The per-listing effect on live eBay results has not been re-measured after the change. The impact figures come from the `/tmp/sui` sample (147 searches), not from a post-deploy measurement.
- Known misses and risks: multi recall is low (e.g. "2x <set> Booster Boxes", "5-Pack Mini Tins" read as single), which costs misses only for single-unit products but means a set_of_n BIN title is rarely accepted. Lot words are exempt on a set_of_n product with a multi title, so "Lot of 36 booster packs" passes under a "[Set of 4]" art bundle. That affects BIN and observed only; set_of_n is never Browse-estimated. Remaining acrylic passes: "(magnetic 3 Card display case)" under a UPC Case, and "Booster Box-36 packs_Acrylic Case Included" (the underscore defeats the v4 neutraliser). Product-TYPE mismatch within sealed (ETB case vs Booster Box case) is out of scope (D6). Sellers who call one booster box a "display" without the official phrase are still rejected.
- Migration B also removes any browse_estimate comp the NEW worker writes between the Edge deploy and the migration (it cannot tell them apart). It leaves 266 older browse_estimate snapshots on products of these classes whose current comp is from another source (plan scope). A set_of_n verified empty with no comp row writes a `sample_size = 0` placeholder, which raises the digest's empty-placeholder count. Prod 2026-12-09: 260 of the 264 set_of_n products have no observed or PriceCharting comp, and 73 already have a placeholder, so expect up to ~187 more.
- The 51 deleted comps with no TCG/MSRP baseline turn those portfolio lines into "no value" (plan V1, accepted).

---

## Listing identity on the sold side: Browse estimate + observed sales (sold-listing-identity)

**Landed:** built 2026-12-09 on branch `sold-listing-identity` — commits `103eeaa` (rule fixes), `fbe0ae3` (identity-filtered Browse estimate), `866733c` (re-priced linked listing), `f9441e4` (migration `20261110000000` + DB integration test), `58d7363` (ingest + qty poll write the reason), `aff321a` (app reads), `c428d84` (backfill CLI), plus this docs commit, review fixes `74777a3`. **Shipped:** PR #138 merged 2026-12-09 (`eb89ddf`); migration `20261110000000` applied before the merge; Edge functions deployed by main CI (green). Prod after deploy: qty readings flagged 90/538 (17%), active observations 3,093/9,850 (31%), 19 `browse_identity_insufficient` refusals in the first day. Backfill COMPLETE 2026-12-10 (operator-approved getItem cap 1,200 for two days, then back to 800 from 2026-12-11): 126 past observed sales flagged, touching 30 of ~94 observed comps. One backfill false positive corrected by hand and then reverted on review: a "Booster Bundle Sealed Display … FREE Acrylic" listing recorded against the *Case* product — `fake` was the wrong reason but the right outcome (Display ≠ Case); fixed properly by sealed-unit-identity. Land order (historical): apply `20261110000000` BEFORE the Edge functions deploy — the BIN ingest (all callers incl. the sold worker), the sold worker's guard-rejection insert, and the qty poll all write the new columns, and an insert naming an unknown column fails (for active observations / qty readings that would lose rows, not just a flag).

**What it does.** #132's listing-title check now also guards the sold side. (1) The Browse "asking-price estimate" comp is the P25 of listings that really are this card in a usable condition — played copies, lots, fakes and the wrong variant no longer drag it. When eBay has >= 5 listings but fewer than 5 pass, the card keeps its last good value and is NOT treated as "no sales" (no dormancy, no verified-empty stamp); the refusal is logged and counted separately from ratio-band refusals. (2) Observed sales (our ground truth) record why a listing's title fails; flagged sales are kept but no longer count toward observed comps, the card page's sales velocity / recent sales, the collection's 30-day sales counts, or the digest's ground-truth metrics, and the qty poll stops spending getItem calls revisiting them. (3) A re-priced linked listing now shows its current price. (4) Classic Collection reprints are told apart from the original printing.

**Surfaces.** Edge: `_shared/listing/browse_identity_estimate.ts` (new, pure), `market_sold_comps_ingest_card.ts` (`tryBrowseSoldFallback`, `processSoldFinish`, `soldEmptyDormancy`, `isIdentityInsufficientResult`, guard-rejection reason), `market_comps_ingest_card.ts` (reason on every active observation; same-listing re-price), `browse_item_qty.ts` (`title`, `qtyPollListingMismatch`), `market-observed-qty-poll/index.ts`, `market-sold-comps-queue-worker/index.ts` (response count only), `deal_listing_identity.ts`. Migration `20261110000000_sold_listing_identity.sql`: three `listing_mismatch_reason` columns, `sold_comp_guard_rejections.reason` / `reason_counts`, `market_observed_qty_poll_targets()`, `market_observed_sold_summary`, `market_observed_sold_summary_since()`, `admin_sold_guard_rejection_summary` / `_breakdown` / `_daily`, `run_data_health_digest()` — all restated verbatim from their newest definitions plus the needed predicates/appended columns/metrics (digest diff checked: additions only, plus one predicate appended to an existing `where`). App: `CardDetailPage.tsx`, `collection/useCollectionInsights.ts`. CLI: `listing-pipeline/cli/backfill-observed-identity.ts` (+ `observed-identity-backfill-core.ts`).

**Deliberate deviations from the agreed plan (v3), both agreed by the lead during the build.**
- *Psychic Energy fix is narrower than worded.* The plan said "skip the VARIANT_SETS title requirement when the title contains the catalog name's parenthetical qualifier(s)". Taken literally, that would undo the new Classic Collection row for "Gengar (Prime)" / "Metagross (Delta Species)", because the original printing's title says "Prime" too. It would also admit the plain original of Deck Exclusives cards like "Dark Tyranitar - 20/109 (EX Team Rocket Returns)", whose qualifier names the original set (391 of 550 Deck Exclusives names have parentheticals). Implemented: the skip applies only when (1) the catalog card_number is blank, (2) the title carries EVERY qualifier (word-boundary, punctuation-insensitive), and (3) at least one qualifier is not a bare 4-digit year. All the sampled Wave Foil titles that carry both qualifiers now pass. The Gengar / Dark Tyranitar / "Psychic Energy (2005)" counter-examples are pinned in tests.
- *G1 reason split.* `browse_identity_insufficient` (not a verified empty) applies only when n_all >= 5 and n_pass < 5. With fewer than 5 listings at all, the refusal would have happened without the filter, so it keeps today's verified-empty `browse_estimate_rejected` path. Otherwise every thin-supply card would stop parking dormant and bring back the empty-result churn. Identity refusals are written to `sold_comp_guard_rejections` with a new `reason` column. Every existing ratio stat (admin views + digest `guard_rejections_24h`) excludes them, and an integration test asserts an identity row leaves those stats unchanged.

**Verified.**
- Root Jest (all suites): includes 30 Classic Collection observed titles (23 genuine pass, 7 original-set titles fail), the sampled Psychic Energy titles, 113 live Browse re-searches reproduced by `judgeBrowseListingsForEstimate` (n_all/n_pass/P25 identical bar the intended Wave Foil row), and 148 judged getItem titles.
- listing-admin Vitest (all) + `tsc --noEmit` clean; `deno check` of the queue worker, qty poll, card-fetch, mark-sold.
- DB integration on an isolated local stack: `soldListingIdentity.integration.test.ts` 6/6. It covers target exclusion (latest-row semantics for first look and Tier R, 60% revisit share), view/`_since()` parity with flagged sales excluded, digest lines + guard-stat isolation, and `processSoldFinish` end to end with eBay stubbed. Neighbouring suites (digestLaunchWeek, qtyPollObservedGrowth, observedLaunchWeek, soldSourceSilentDigest, markSold, dealListingIdentity) pass. digestLaunchWeek's pinned column list was updated for the appended columns.
- Backfill CLI: run against the local stack only, as a dry run and with `--apply --free-only` (it flagged the seeded wrong-card sale, and a rerun was idempotent).

**Not verified.**
- Nothing is on prod: no migration applied, no function deployed, no browser pass. No prod before/after comp counts. The 4,630-comp impact estimate comes from the Step 1 sample, not from a post-deploy measurement.
- The backfill has NOT been run. Prod coverage measured 2026-12-09: of 924 distinct observed-sale items in the last 90 d, only **6** have a stored `market_rss_cards.listing_title`, so pass (a) flags almost nothing. Nearly all of the work is pass (b): ~900 getItem calls against an 800/day budget the poll already uses ~720/day of. Expect ~10+ days of `--max-calls`-limited runs, or a temporary budget decision by the operator.
- Live getItem payloads were not exercised by the new code (eBay is stubbed in tests). The title field is the same `title` the Step 1 sample read.
- `ppt_sold_calibration` and `admin_observed_coverage` still read every observed sale (out of scope, flagged).
- Pre-existing, unrelated: `deno check` of `market-comps-ingest/index.ts` fails (TS2352 at L243, untouched file). Integration suites `pricechartingPrintingCleanup` (one "before migration" case), `cardSearch*` / `searchTierLadder` / `searchTokenDictionary` / `cardNameSuggestions` fail on a fresh local stack. They appear to depend on catalog data or an older view version (not investigated further). None of them reads the objects this change touches.

---

## Outlier queue labels the vintage PriceCharting condition gap (outlier-condition-gap)

**Landed:** built 2026-12-05 on branch `outlier-condition-gap` — commits `439a8f8` (migration + DB integration test), `ca75893` (matcher guard), `5e207f6` (admin panel), `d49f607` (card-detail display), `ae2e479` (docs), then review fixes `fe47441` (accent folding in rule F tokens), `9d69d91` (public-page description caveat) and `9a579b6` (UI pass: mobile secondary size, note contrast + keyboard/screen-reader access via `AnyConditionNote`). **Merged 2026-12-07 as PR #136 (`e959273`); migration `20261109000000` applied to prod before the merge; Edge functions deployed by main CI (`deploy-functions` green); both Vercel production deploys succeeded.** Land order (followed): apply the migration before (or with) the listing-admin deploy — the panel selects `likely_cause` and reads the `likely_cause` facet; the Edge matcher change is independent.

**What it does.** PriceCharting's ungraded price covers any raw condition, while TCGplayer's market is near-mint, so a correct PriceCharting match on an older holo can land in the sold-comp outlier queue. (1) The outlier view labels the likely ones `likely_cause = condition_gap` (rule F: PriceCharting, low side, set released <= 2013, self-consistent finish-level TCG baseline, not an exclusive-type set, the mapping looks like the same printing of the same card). The `/admin` panel hides them by default (toggle "Hide condition gaps (N)"), and the daily digest no longer counts them toward `outlier_growth`. They are reported separately and rebased when they leave the label overnight. (2) On card detail, a PriceCharting sold value for a pre-2014 card says "any condition" (an accessible button whose explanation opens in the shared popover, plus a receipt line). When it also sits well under its finish's TCGplayer market, TCGplayer is shown first. The public page's meta description and JSON-LD carry the same caveat. (3) The PriceCharting matcher now refuses foreign-language products and requires cosmos / cracked ice / store-exclusive / Great Ball League / Prize Pack markers (each measured on prod). This applies to new resolutions only.

**Surfaces.** Migration `20261109000000_outlier_condition_gap.sql`: `sold_comp_likely_condition_gap()` (new, IMMUTABLE), `admin_sold_comp_outliers` (+`likely_cause`), `admin_sold_comp_outlier_facets` (+`likely_cause` branch), `run_data_health_digest()` (+`outliers_condition_gap`, `outliers_left_condition_gap`, `outliers_condition_gap_keys`). Edge: `_shared/listing/pokemon_price_charting.ts`. Client: `outlierReview.ts`, `SoldCompOutlierPanel.tsx`, `soldCompSource.ts`, `SoldTrustMeter.tsx`, `CardPricingPanel.tsx`, `AnyConditionNote.tsx`, `styles.css`. Public pages: `src/pages/card/[id]/[slug].astro` (description caveat).

**Verified.**
- Rule F reproduced on prod (read-only SELECT over `admin_sold_comp_outliers` + mapping, 2026-12-05) with the exact function body: labels 56 of 347 rows, all unreviewed. On the lead's 80-row hand-labelled sample: precision 11/13 = 0.85, recall 11/15 = 0.73. The SQL agrees row-for-row with the lead's Python prototype of the rule.
- Digest effect on prod as of 2026-12-05: `outlier_count` 343 → 287 (347 unacknowledged, 4 launch week, 56 condition gap). Exits from the label over 45 days of TCG snapshots: at most 1 per day (8 exits / 11 entries in total) — handled by the keyed rebase.
- View / facets / digest restated verbatim; old vs new diffs are additions only.
- DB integration (isolated local stack): `outlierConditionGap.integration.test.ts` 47/47 — rule F case table incl. HGSS10/11 exemption, view column + facet, digest partition / no-WARN / WARN / keyed rebase. `digestLaunchWeek`, `soldSourceSilentDigest`, `bulkOutlierReview`, `corroborationLaunchWeek`, `soldCompCorroboration` pass.
- Root Jest 873/873 (matcher: refuse + prefer cases per new branch); listing-admin Vitest 1471/1471; `tsc --noEmit` clean; public-pages `astro check` + build; `deno check` of the touched Edge module.
- Review: an independent reviewer agent on a different model ran 2 rounds. Round 1 found 3 minors, all fixed (`fe47441`, `9d69d91`); round 2 was clean and reproduced the 56 labels on prod.
- Security pass: no findings at medium or above. Performance pass (prod EXPLAIN ANALYZE with rule F inlined): the outlier view is 12–46 ms slower, the panel query is ~347 ms against a 15 s timeout, digest headroom is unchanged (18–27 s against 10 min), PriceCharting requests per card are unchanged, and the bundle is ~2 KB larger.
- Browser (Playwright, isolated local stack, both themes, 390 / 1440 px, app + public pages, logged out + operator): v1 passed 490/575 and found 3 UI bugs, fixed in `9a579b6`; v2 passed 1083/1083.
- Prod after apply (2026-12-07, read-only): the migration and function are present; the view labels 57 of 347 rows `condition_gap` (all unreviewed; one more than pre-merge, within the measured daily churn), and the facet agrees.

**Not verified.**
- The browser pass ran against a seeded local stack, not prod. The live production pages were not opened (the Vercel deployment URLs need a Vercel login), and there was no real touch device.
- The first prod digest run after the apply (2026-12-07 13:00 UTC) is unobserved. Expected: `outlier_count` 286 (340 the day before), `outliers_condition_gap` 57, no `outlier_growth` WARN.
- The matcher guard has not run in prod yet: there were no new PriceCharting resolutions between the merge and this note.
- Rule F's false positives (sample: Zoroark BW19, Team Magma's Groudon — clean vintage matches where even NM raw sales run under TCG) are hidden by default; they are still in the view and are a human call.
- The matcher guard affects only new resolutions (mappings are resolve-once). Existing wrong mappings, including foreign-language and missing-marker ones, are untouched; clearing them is the operator's `/admin` job.
- The client swap reads only `source`, release year and corroboration (it cannot see the mapping), so it also fires on a wrong match. That is intended: showing TCGplayer first is right in both cases.
- Deliberately deferred:
  - S-1: the anon EXECUTE grant on the pure helper can be dropped.
  - S-2: the public-page JSON-LD does not escape `</script>`. This predates the PR.
  - A condition-gap card still shows the "under review" flag styling next to the note.
  - The "TCGplayer shown first" copy could explain why instead.
  - P-9: filtering the outlier view on `corroboration` would run the function on ~14k candidates (6.2 s on prod). The panel doesn't do that today.

## Deal finder links the right eBay listing and hides mismatched ones (deal-listing identity)

**Landed:** built 2026-12-04 on branch `deal-listing-identity` (after price-discovery PR 7, #131). Commits `118cc49` (columns), `77765d8` (identity rule + Browse title parsing), `172b408` (ingest linking), `a0083d1` (DealCard pill), `640911c` (view restate), `99bcfce` (integration test), plus this docs commit. **Merged 2026-12-05 as PR #132 (`09c61ee`); migration `20261108000000` applied to prod first, then the Edge functions deployed by CI.** Land order (followed): apply the migration BEFORE deploying the Edge functions — every function that calls `ingestBrowseListingsForFinish` writes the new columns: the BIN crawl (`market-comps-ingest`), `market-comps-card-fetch`, and the sold worker's Browse-fallback BIN side-write (`market-sold-comps-queue-worker`; that write's failure is logged and the comp proceeds, but its BIN rows would not update).

**What it does.** `/deals` (and the alerts deals tab) stops showing listings that are not the matched card or are in worse condition. Before, about half of the deals were a different card, a different printing (Jumbo, Prize Pack, Staff, stamped, Cosmos…), or a played/damaged copy: the ingest linked the LAST eBay search result and stored no listing title. Now every Browse result's title is checked against the catalog card. The best-ranked passing listing is the one linked and priced. If nothing passes, the row is kept fresh but excluded from deals. Until rows are re-ingested with a title, untitled deals on variant cards (Jumbo Cards, or a name qualifier like [Staff] / stamp / prerelease / Master Ball Pattern) are hidden. Deals at least 60% under the headline anchor show a "Verify listing — unusually low" caution.

**Surfaces.** Migration `20261108000000_deal_listing_identity.sql`: `market_rss_cards.listing_title` / `leaf_category_id` / `condition_id` / `listing_mismatch_reason`, and `market_deal_finder` restated verbatim from `20261105000000` plus two added `and` predicates (reason non-null; interim untitled-variant) and one comment sentence. Edge: `_shared/listing/deal_listing_identity.ts` (new), `ebay_market.ts` (parse title / `leafCategoryIds[0]` / `conditionId`), `market_comps_ingest_card.ts` (filter + reverse order + 4 fields in all 3 write branches). This covers the BIN crawl, `market-comps-card-fetch` and the sold worker's Browse fallback. Client: `DealCard.tsx` + `styles.css` (`.deal-card-verify`).

**Verified.**
- Rule on 150 labelled prod deal titles (`__tests__/fixtures/dealListingIdentityLabels.json`): 0 of 65 genuine hidden; 80 of 85 bad caught (the prototype caught 82; the 2 lost are the agreed false-positive fixes: no bare-number match, `display` singles-only). In EX Holon Phantoms a bare "HP" counts as Heavily Played only in the condition-template position (after a collector number or finish word), since "HP" is also that set's abbreviation. There are also synthetic genuine/bad cases.
- Ingest (Jest, in-memory client): the first passing listing is linked and ring-last; zero passing links Best Match #1 with its reason; all three write branches write the 4 fields; the sold-side fallback writes them too; active observations still cover every result.
- View restate: diff vs `20261105000000` is the two added `and` predicates + one comment sentence only. A Jest test asserts the SQL regex/set literals equal the TS output.
- DB integration (isolated local stack): new `dealListingIdentity.integration.test.ts` 9/9; `markSold` 14/14 (incl. the launch-week block); `dealFinderBothAnchors` + `dealRefreshSelector` + `pricechartingCleanup` 34/34; `pricechartingPrintingCleanup` 28/29 (the known pre-existing "before the migration" failure). `admin_pricecharting_suspicious_tail` still selects.
- Prod read-only before apply: 141 of 1,766 live deals would be hidden by the interim rule (<$5 47, $5–20 52, $20–100 32, ≥$100 10), 2 of them sealed.
- Root jest, listing-admin vitest, `tsc -b`, build, `deno check` of touched Edge files.

**Not verified.**
- Browser: the caution pill was screenshotted on `/deals` at 1280px and 375px (local dev against prod anon reads, pre-merge); the alerts deals tab was not opened.
- Prod after apply (2026-12-05, read-only): deals 1,766 → 1,616 (<$5 508, $5–20 586, $20–100 379, ≥$100 143; the drop includes normal listing churn). The first titled rows landed 06:32Z with real eBay titles, `leaf_category_id` 183454 and `condition_id` 4000, so live Browse search results DO carry both fields.
- No mismatch reason observed in prod yet (the first rows all passed). The backfill of `listing_title` depends on the crawl revisiting each deal card (≤ ~14 d); the interim rule covers the gap.
- Recall measured only on 150 labelled rows.
- Known gaps, deliberately deferred: the sold-side `browse_estimate` P25 still uses every Browse result; the same-listing branch never re-appends price; filtered-out listings still seed the qty poll; date-shaped title tokens (e.g. "12/04") can read as a collector-number fraction (review R2-C2).

---

## Data-health digest and Admin guard stats split out launch week (new-release price discovery, PR 8)

**Landed:** built 2026-12-04 on `price-discovery/pr8-digest-baselines` off `main` (post PR 7). Commits `5f40743` (migration), `0909dde` (integration test), `56fcd35` (Admin panel), plus the docs commit. **Not merged; migration `20261107000000` not applied.** Run as Agent-Teams (lead + IC).

**What it does.** A new set no longer makes the daily health digest look unhealthy. Launch-week sold comps (presale + release days 0–7) sit outside the outlier band by nature, so they no longer count toward `outlier_count` and cannot trip the `outlier_growth` WARN (operator gate 8.1, 2026-12-04: exclude and report separately). They are reported as their own metric, `outliers_launch_week`; nothing is dropped. On day 8, when those outliers move back into `outlier_count`, yesterday's count is rebased by them (metric `outliers_left_launch_week`), so the return is not read as growth either (code-review follow-up, operator-approved). Guard rejections get the same split: the digest adds `guard_rejections_24h_launch_week` beside the unchanged total, and the `/admin` guard panel shows "of which N launch week" under its 24 h / 7 d / 30 d tiles and in the daily column tooltips. The `qty_delta_stalled` detail now estimates 12 poll ticks per day (the poll runs 12×/day since #119), not 6.

**Surfaces.** Migration `20261107000000_digest_launch_week_baselines.sql`: `run_data_health_digest()` restated verbatim from `20261091000000` (one extra filter in the existing scan of `admin_sold_comp_outliers`, subtracted from the unacknowledged count; NULL-safe, so undated cards stay in; `outliers_acknowledged` unchanged; one new 24 h guard-rejection count; the deliberate `× 6 → × 12` / "~18 → ~36" line); `admin_sold_guard_rejection_summary` (+ `launch_week_24h/_7d/_30d`) and `admin_sold_guard_rejection_daily` (+ `launch_week_count`) restated verbatim from `20260921000000` with appended columns. Guard-rejection phase is taken on the rejection's UTC date, outliers on today's date (events vs a current population). `admin_sold_guard_rejection_breakdown` unchanged. Frontend: `listing-admin/src/AdminPage.tsx`, `guardRejectionNotes.ts` (`launchWeekSplitLabel`, `guardDailyTitle`), `styles.css` (`.gw-kpi-sub`). The panel reads the new columns via `select("*")` and treats them as optional, so it works before the migration is applied. Docs: `docs/OPERATIONS.md`, `docs/DATABASE.md`, the plan.

**Verified.** Restate diffs generated from the source text (`/tmp/pd/pr8_run_data_health_digest.diff`, `pr8_admin_sold_guard_rejection_summary.diff`, `pr8_admin_sold_guard_rejection_daily.diff`): additions only, except the two `× 12` lines. Applied to an isolated local stack. New opt-in suite `__tests__/integration/digestLaunchWeek.integration.test.ts` (19 tests; the day-8 rebase follow-up added 4 — six day-8 outliers re-enter `outlier_count` with no `outlier_growth` and `outliers_left_launch_week` = 6, six new settled outliers on top still WARN, no previous digest → 0; dropping the rebase line fails the day-8 test): the plan's B.7 test (one settled + three launch-week outliers → `outlier_count` +1, `outliers_launch_week` +3), the acknowledged bucket, the three-bucket partition, NULL-safety, `outlier_growth` silent on a 7-outlier launch-week burst but firing on 6 settled ones, the guard metric and both views (including a rejection made on day 6 of a set now on day 9, which still counts), appended-only column order, the invariant-#9 posture, and the `~48 poll ticks` detail at 4.0 days. Mutation check: five mutants (no exclusion, NULL-unsafe predicate, views keyed on `current_date`, guard metric = total, `× 6`) each failed at least one test. Regression suites green: soldSourceSilentDigest, tcgcsvFailedGroupsAck, qtyPollObservedGrowth, bulkOutlierReview, soldCompCorroboration, corroborationLaunchWeek, observedLaunchWeek, alertsLaunchWeek, dealFinderBothAnchors, markSold, priceDeltaLaunchGate, priceDiscovery. Root jest 23 suites / 687; `tsc -b` clean; vitest 100 files / 1442 (8 new).

**Not verified.** Prod apply and the first prod digest run after it (expect an `outlier_count` drop that day); prod's current `md5(prosrc)` was not re-checked against `20261091000000` in this PR (read-only prod access not used); browser pass of the `/admin` guard panel (light + dark).

---

## Deal finder hides launch week and labels the discovery window (new-release price discovery, PR 7)

**Landed:** built 2026-12-04 on `price-discovery/pr7-deal-finder` off `main` (post PR 6). **Not merged; migration `20261105000000` not applied.** Run directly by the lead (operator chose (b)).

**What it does.** `/deals` (and the alerts page's deals tab) no longer shows deals on cards in presale or their first week after release: both anchors — the TCGplayer market and the sold comp — are hype prices then, so "at least 20% under both" can still be above the settled price, on the affiliate surface. From day 8 the deal shows with a neutral "Price discovery · day N" chip (tooltip: "Prices for this set are still settling — compare against recent sales.") until day 59 (44 for sealed). Both pages gain one sentence: "Sets in their first week aren't shown — launch prices aren't a fair baseline yet." Cards with no release date are unaffected.

**Surfaces.** Migration `20261105000000_deal_finder_launch_week.sql`: `market_deal_finder` restated verbatim from `20261079000000` + one NULL-safe WHERE conjunct + `set_release_date` appended last; grant re-asserted. `useDealFinder.ts` (`DealRow.set_release_date`, select), `DealCard.tsx` (chip, `DEAL_DISCOVERY_TOOLTIP`), `DealsPage.tsx`, `alerts/DealsTab.tsx`. Unchanged on purpose: `market_comps_next_deal_cards()`, `admin_deal_coverage`.

**Verified.** Restate diff (generated from the source text, `/tmp/pd/pr7_view.diff`): the appended column + the predicate, nothing else. Root jest 23 suites / 687; `tsc -b` clean; vitest 100 files / 1,435 (3 new `DealCard` chip cases; chip forced off → 2 fail). DB integration (isolated local stack): new `markSold.integration.test.ts` block — hidden at day 0 / 3 / 7, presale, sealed launch week; shown at day 8 / 10 with `set_release_date`; undated + settled kept; anon reads the column and sees the same hide — 8 of 14 fail against the pre-PR-7 view. `pricechartingPrintingCleanup.integration.test.ts`'s replay harness now drops the view before re-running `20261079000000` (an older body can't drop the appended column); 28/29 pass — the one failure ("listed every low-side PriceCharting deal before the migration") expects the pre-`20261079000000` view and fails on any DB at migration head, independent of this PR. Prod (read-only, 2026-12-04): 0 deals in presale/launch week (nothing hidden today), 2 in discovery (labelled).

**Not verified.** Prod apply; browser pass of the chip on `/deals` and the alerts deals tab; anon REST read against prod.

---

## Sold-comp corroboration reads "can't tell" in launch week; outlier queue phase column + wrong-match skip (new-release price discovery, PR 6)

**Landed:** built 2026-12-04 on branch `price-discovery/pr6-corroboration-launch-week`, stacked on `price-discovery/pr4-alert-pause` (open PR #129). Commits `1247eff` (migration), `ff43ddd` (worker), `47abedc` (trust/TS), `39c0e4c` (outlier panel), `87dfb9e` (integration tests), `6436161` (card-detail note), plus this docs commit. **Not merged, migration `20261104000000` not applied to prod, worker not deployed.** PR 6 of 8 in `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md` (B.3). Uses `20261104000000` (next free above PR 4's `20261103000000`), not the plan's stale `20261103000000`.

**Land order (binding):** PR 4 (#129) first — this branch restates PR 4's `due_sold_threshold_alerts()` body. Then **apply `20261104000000` before the Edge deploy**: the worker's comp upsert names `launch_week_included`, and an upsert naming an unknown column fails every sold item. The frontend's outlier/card-detail selects also name the new columns, so the frontend deploy must follow the migration too.

**What it does (user's / operator's view).** In a card's presale and launch week (release day 0–7), TCG corroboration of its sold comp reads **can't tell** instead of "disagrees": week-1 disagreement runs ~38% vs 1–8% later, so it is hype, not wrong-match evidence (operator decision 6.1 — day 8+ unchanged). The trust meter therefore stops showing "Disagrees with TCGplayer market — possible wrong match" on day-3 cards. In `/admin`'s Sold Comp Outliers panel, launch-week rows are hidden by default ("Hide launch week"), each row shows a phase chip (Presale / Launch week · day N / Discovery · day N), an observed comp that still includes launch-week sales is marked, and **Wrong match** is disabled for any selection containing a launch-week row; the RPC itself also refuses those pairs (decision 6.2), because a wrong match permanently negative-caches the PriceCharting mapping. "Looks right" / "Bad data" are not restricted. The card-detail eBay Sold card shows "Includes launch-week sales" when PR 5's observed fallback fired.

**Surfaces.** Migration `20261104000000_corroboration_launch_week.sql`: `market_sold_comps.launch_week_included` (nullable, no default); `sold_comp_corroboration_dated()` (IMMUTABLE invoker wrapper, the 3-arg functions untouched); restated `admin_sold_comp_outliers` (from `20261086000000`), `due_sold_threshold_alerts()` (from `20261103000000`) and `mark_pricecharting_wrong_match_bulk()` (from `20261080000000`). Worker: `processSoldFinish()` writes the flag. TS: `soldCompSource.ts` (`soldCompCorroboration(..., now)`, `soldTrustFor(..., now?)`), `usePortfolioValuation.ts`, `Top24Carousel.tsx` (select + `set_release_date`), `outlierReview.ts`, `SoldCompOutlierPanel.tsx`, `CardPricingPanel.tsx`, `CardDetailPage.tsx`, `catalogTile.ts`.

**Verified (local only — isolated stack `pdpr3-tcgcard`).**
- Restate proof: `diff -u` of each source body vs its restated body (`/tmp/pd/pr6_*.diff`) shows only the named changes (view: wrapper in place + 3 appended columns + CTE carry-through + comment; alerts: the wrapper call + a 2-line comment; bulk RPC: the skip block, two declares, the `skipped.launch_week` key, the comment). After apply, ACLs / volatility / SECURITY DEFINER flags equal the sources'; the wrapper's ACL equals `sold_comp_corroboration`'s.
- Shared fixture: 13 new dated cases (day −30, −1, 0, 3, 7, 8, 20, NULL release, leap-day day 7/8, corroborated/near at day 3); TS copy (Jest) and SQL copy (wrapper with `p_as_of`) both pass; the wrapper with a NULL release equals the 3-arg rule on all 87 undated cases.
- New DB suite `corroborationLaunchWeek.integration.test.ts` (9): wrapper posture; outlier view columns/values and unchanged row set; the panel's `or` filter keeps undated rows; bulk wrong-match skips presale + launch-week pairs (`skipped.launch_week: 2`, nothing touched) and processes the day-8 pair in the same call; `review_sold_comps_bulk` does not skip; the alert evaluator keeps PR 4's pause, still excludes an uncorroborated day-8 comp, and its definition calls the wrapper.
- `observedLaunchWeek.integration.test.ts` drives the real `processSoldFinish()`: flag `false` → `true` (fallback) → `false` (a later sale restores the post-launch summary); empty placeholders write `false`.
- Mutation checks: wrapper bypassed → 8 SQL tests fail (7 dated fixture cases + the view test) and 7 TS fixture cases fail; RPC skip removed → 2 skip tests fail; worker writing a constant `false` → the end-to-end test fails; UI guard removed → panel + model tests fail.
- `deno check` of the worker entrypoint (isolated copy) passes.

**Not verified / limitations.**
- No prod apply, no deployed worker run, no browser pass of the panel (chip/marker/toggle) or the card-detail note; no prod before/after counts of launch-week outlier rows.
- **Appended `price_discovery_day` too** (not in the plan): the chip's "day N" needs it, and computing it from the server clock keeps it consistent with the phase column.
- `launch_week_included = false` does not mean "no launch-week sales": a PriceCharting/Browse comp, or an observed comp during days 0–7 (where PR 5 makes no cut), is written `false`. It marks only PR 5's day 8–97 fallback.
- Existing comps read NULL until the worker next rewrites them; no backfill.
- The outlier facet counts (source / side / set dropdowns, the header total) still include launch-week rows; only the list and its "N match the filter" count respect the toggle. No phase facet was added.
- The public-pages card page does not select `launch_week_included`, so it shows no note there. Its trust meter IS launch-week aware (it already passed `set_release_date`).
- A run straddling UTC midnight can shift a day in the integration tests (JS clock vs `current_date`).

---

## Price alerts pause during a card's launch week (new-release price discovery, PR 4)

**Landed:** built 2026-12-03 on branch `price-discovery/pr4-alert-pause` (commits `8e91af8`, `faeeeea`, plus this docs commit). **Not merged, migration `20261103000000` not applied to prod.** PR 4 of 8 in `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`. Uses `20261103000000`, not the plan's reserved `20261101000000`, which would sort before the already-applied `20261102000000`.

**What it does (user's view).** A sold-threshold or graded price alert on a card in presale or launch week (release day 0–7) does not fire, because week-1 sales run 2–5× the settled price. Alerts are paused, not dropped (operator decision 4.2): users can still create them, and the card-detail form says "Alerts for this card start after its launch week (day 8)." From day 8 an alert whose condition still holds fires under the normal rules. Graded alerts pause too (decision 4.1). `hot_mover_enter` needed no change: PR 3's delta gate already keeps launch-week cards out of Hot 24 entries.

**Surfaces.** Migration `20261103000000_alerts_launch_week_pause.sql` restates `due_sold_threshold_alerts()` (from `20261086000000`) and `due_graded_sold_alerts()` (from `20260725000000`) verbatim, plus one predicate each: `coalesce(price_discovery_phase(c.set_release_date, <sealed>, current_date), '') not in ('presale', 'launch_week')`. The `coalesce` keeps cards with no release date firing. Same return shapes, SECURITY INVOKER, and grants/revokes as the sources. `PriceAlertsPanel.tsx` takes new `releaseDate`/`isSealed` props from `CardDetailPage` (data already loaded, no new fetch) and shows a `.cd-alert-launch-hint` line.

**Verified (local only).**
- Restate proof: `diff -u` of each source body vs its restated body shows only the added predicate and comment.
- On the local stack, before applying, the live `prosrc` of both functions matched the source files. After applying, `prosecdef`/`provolatile`/`proconfig`/`proacl` and the result types were unchanged.
- New opt-in DB suite `alertsLaunchWeek.integration.test.ts` (14 tests). Sold: day 3, day 0, day 7, presale and sealed launch week return no row; day 8, day 400 and a NULL release date return a row. Graded: launch week and presale return no row; day 8 and NULL return a row. Deferred, both evaluators: an alert created during launch week with its condition true does not fire, then fires once `set_release_date` moves so the card is on day 8.
- Mutation checks: without the migration (the live definitions as they were before), 9 of 14 fail, and every positive case passes, so the fixtures would otherwise fire. With a NULL-unsafe `not (phase in (...))` form, both NULL-date tests fail.
- Regression suites alertSubscriptions, alertsPage, gradedAlerts, soldCompCorroboration, priceDeltaLaunchGate and observedLaunchWeek all pass (170/170 with the new suite). Vitest `PriceAlertsPanel.test.tsx` (7) checks the hint is shown on day 3, day 7, presale and sealed, and hidden on day 8, with no date and before the form opens.

**Not verified / limitations.**
- No prod apply, no deployed `alert-dispatcher` tick, no browser pass of the hint line (desktop or the ≤480px stacked form).
- **Deferred firing needs a value change after creation.** Both re-fire gates need a change-only write newer than `coalesce(last_triggered_at, created_at)`: a `market_sold_comp_snapshots` row (sold) or a `price_changed_at` (graded). A launch-week card's comp usually changes (the worker re-checks the 5 newest sets every 12/24 h, and launch-week prices move), so a day-2 alert normally fires on the first dispatcher tick of day 8 (UTC). If the comp has not changed since the alert was created, the alert waits for the next change. That is the same rule as before this PR. The plan's B.5 wording ("which the worker keeps writing through launch week") holds only in that usual case.
- On day 8 the alert compares against the comp as it stands. A PriceCharting/Browse comp can still reflect launch-week sales then (PR 5 only trims the observed leg), so a day-8 firing is not guaranteed to be launch-free.
- A rolling or bogus `set_release_date` that is not pinned reads as day 0 forever and would pause that set's alerts indefinitely (the same exposure as PR 3's delta gate; caught by `suspicious_release_dates`).
- The `/alerts` page's create form (`alerts/AlertAddForm.tsx`, `NewAlertPopover.tsx`) does not show the hint. Its row model has no release date, and it is out of scope for this PR.
- `due_sold_threshold_alerts()` keeps its existing EXECUTE grants: PUBLIC/anon/authenticated, as `20260710000000` left them. That is harmless (SECURITY INVOKER, owner-only RLS on `alert_subscriptions`), but it differs from the graded evaluator's service_role-only posture. Not changed here.

---

## Observed sold comp drops launch-week sales; launch-week empties don't park cards dormant (new-release price discovery, PR 5)

**Landed:** built 2026-12-02 on branch `price-discovery/pr5-observed-launch-week`, stacked on `price-discovery/pr3-delta-gate`. **Not merged, migration `20261102000000` not applied to prod, worker not deployed.** PR 5 of 8 in `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md` (B.2). **Land order: migration before the Edge deploy.** If the worker ships first, the new RPC errors, the leg logs it and falls back to the old behaviour, so nothing breaks, but it is noisy.

**What it does (user's/operator's view).** Week-1 eBay sales of a new set run 2–5× the settled price. They used to sit in the observed-sales median (90-day window) until day 97. From day 8 of a release, the "eBay Sold" observed comp is computed from post-launch-week sales only, as soon as those meet the leg's usual bar (≥ 3 sales or 1 user-confirmed sale, latest within 30 days). Until they do, the old launch-inclusive median is kept, because no comp is worse than an inflated, labelled one. Separately, a new card that returns no eBay sales during presale or launch week no longer counts toward the 3-empties rule that parks it in the 365-day dormant tier, so fresh cards in the newest sets keep getting re-checked.

**Surfaces.** Migration `20261102000000_observed_sold_summary_since.sql`: `market_observed_sold_summary_since(uuid, market_rss_card_type, timestamptz)`. It has the view's columns and aggregation verbatim from `20261008000000`, is SECURITY INVOKER and stable, and is service_role only. The view is unchanged. `_shared/listing/price_discovery.ts`: `observedSummaryCut()`, `OBSERVED_SUMMARY_WINDOW_DAYS`. `_shared/listing/market_sold_comps_ingest_card.ts`: `tryObservedSoldFallback()` (now exported), `observedSummaryMeetsBar()`, `soldEmptyDormancy()`. `market_comps.ts`: `PokemonCardCompSource.set_release_date`. `market-sold-comps-queue-worker/index.ts`: the card select adds `set_release_date`. Invariant #1 holds: the worker is still the only comp writer.

**Verified (local only).** Restate proof: a `diff -u` of the view body vs the function body differs only in the WHERE clause (card/finish parameters + `greatest(p_since, now() - 90 days)`). Root Jest: new `observedLaunchWeek.test.ts` covers the cut boundaries (day 7 last ms / day 8 first instant / day 97 last ms / day 98), the bar, the dormancy helper, and the leg against a PostgREST stub. That includes post-launch preferred, fallback + flag, no RPC outside days 8–97, RPC error → old behaviour, and the guard judging the chosen summary. DB integration `observedLaunchWeek.integration.test.ts` on a local stack checks:
- column names, types and order equal to the view's;
- view == function row for row with an old or NULL `p_since`;
- 3 launch-week sales at 4× + 3 later at 1× → the post-launch summary is the later median;
- one later sale deleted → below the bar;
- EXECUTE denied to anon/authenticated/PUBLIC and allowed to service_role, also checked through PostgREST.

The same suite drives the **real `processSoldFinish()`** end to end, with eBay HTTP stubbed:
- the stored comp is the post-launch median, then the full median, with `raw.launch_week_included` set on the leg's result;
- a launch-week empty keeps a streak of 2 on the warm cadence;
- a day-8 empty goes 2 → 3 and parks 365 d.

A mutation check confirmed those end-to-end tests fail with the cut or the launch-week dormancy rule disabled. `deno check` of the worker entrypoint passes.

**Not verified / limitations.**
- **`raw.launch_week_included` is not persisted.** `market_sold_comps` has no `raw` column; the plan assumed one. The flag lives on the in-memory fetch result plus a `[observed_sold_fallback] launch_week_included` log line, so no frontend or outlier panel can show it yet. Persisting it is an open operator decision (a column on `market_sold_comps`), likely alongside PR 6's outlier work. *(Resolved by PR 6: `market_sold_comps.launch_week_included`, `20261104000000` — see the entry above.)*
- The flag is set only when the full summary really holds events at or before the cut (its sample exceeds the post-launch one), not on every fallback.
- The plan's sizing queries (`/tmp/pd/b.sql` b2: launch-week observed events; b5: launch-week empties feeding dormancy) were **not run**. This IC had no prod access by instruction, so the measured effect on prod is unknown. Observed volume is small, so it may be ~nil today; it grows with #119.
- No prod apply and no deployed-worker run.
- A launch-week empty also never parks a card whose streak was already ≥ 3 from empties before this change. That is deliberate (those were launch-week empties too), but it goes one step beyond "don't increment".
- An event at exactly `release + 8 d 00:00:00` is excluded from the post-launch window (`>`, as specified, mirroring the view).

---

## New sets stay out of Hot 24 and the delta chips for their first week; phase helpers in SQL + Edge (new-release price discovery, PR 3)

**Landed:** built 2026-12-02 on branch `price-discovery/pr3-delta-gate`, stacked on `price-discovery/pr1-display`. **Not merged, migration `20261100000000` not applied to prod, nothing deployed.** PR 3 of 8 in `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`.

**What it does (user's/operator's view).** A brand-new set's (or presale product's) first-week price moves are launch decay — week-1 prices run 2–5× settled and presale anchors fall by multiples — not market movement. They no longer show as "% change" / delta chips, no longer take over Hot 24 or the hot sealed movers, no longer fire `hot_mover_enter` alerts and no longer jump the sold-refresh queue at priority 99. The delta is withheld (NULL, shown as "—"), never reported as 0. Deltas come back on their own once a card has two price snapshots dated day 8 or later. Settled cards are unchanged, and the 2026-09-22 freeze-recovery guard still works alongside it.

**Surfaces.** Migration `20261100000000_price_discovery_phase_and_delta_gate.sql`: `price_discovery_launch_week_last_day()`, `price_discovery_window_days(boolean)`, `price_discovery_day(date, date)`, `price_discovery_phase(date, boolean, date)` (immutable, SECURITY INVOKER, granted to anon/authenticated/service_role), and `refresh_tcgplayer_price_deltas()` restated verbatim from `20261070000000` plus `old_in_launch_week` (the pair's older snapshot leg ingested before `(set_release_date + 8)::timestamptz`) gating the three per-finish CASE arms. New Edge module `supabase/functions/_shared/listing/price_discovery.ts` (no consumer yet; PR 5). One-line cross-reference on `CATALOG_RELEASE_WINDOW_DAYS` in `tcgcsv_product.ts` (value unchanged). Three-copy fixture `__tests__/fixtures/priceDiscoveryCases.json` (30 hand-derived cases).

**Verified.** Restate proof: a `diff -u` of the function body from `20261070000000` vs the new migration contains only the join, the `old_in_launch_week` column (+ comment) and the three `and not old_in_launch_week` CASE edits. Root Jest 22 suites / 649 tests (new `priceDiscoveryParity.test.ts`: both TS copies over the fixture at three instants per UTC day + constant equality). `listing-admin` `tsc -b` clean, Vitest 96 files / 1,367 tests. Opt-in DB project against a fresh local stack with every migration applied: `priceDiscovery.integration.test.ts` (SQL over the fixture, constants, volatility/invoker/grants, delta refresh still EXECUTE-revoked from anon/authenticated) and `priceDeltaLaunchGate.integration.test.ts` (13 tests: released 3 d ago → NULL incl. clearing a stale delta; day 5 → day 12 → NULL; day 9 → day 12 → real; presale → NULL; freeze-spanning settled → NULL; settled → unchanged; NULL release → ungated; `release + 8` boundary to the second; multi-finish; sealed; real `finalize` ranks the settled controls but no launch-week card in `dashboard_hot_movers`, the sealed movers or `dashboard_hot_mover_entries`) — and the gate test was re-run against the OLD function body, where 8 of its 13 tests fail, so it discriminates. Regression: `finishTriSync`, `priceOverrideSuppression`, `soldCompCorroboration` integration suites pass. Local `explain analyze` on ~32k synthetic cards / 256k snapshots: full refresh ~3.0 s → ~3.25 s, steady-state re-run ~354 ms → ~491 ms.

**Not verified.** Prod apply and the plan's post-landing checks: (a) zero launch-week cards in `dashboard_hot_movers` after the next finalize; (b) the count of NULLed pairs matches the `/tmp/pd/b.sql` b4 gate-reach measurement; (c) no settled card's delta changed (before/after diff of the delta columns for `set_release_date < current_date - 120`). The plan's pre-build prod measurements (b1 rolling-date suspects, b4 gate reach) were NOT run by the IC — any unpinned set dated within 2 days of today must be pinned or explained before landing. `catalog-finalize` duration in prod `ingest_run_log` before/after is unmeasured; the local timing is on synthetic data only. Edge copy has no runtime consumer yet.

---

## Movement since release + launch markers on charts (new-release price discovery, PR 2 — display)

**Landed:** built 2026-12-02 on branch `price-discovery/pr2-release-movement`, stacked on PR 1 (`price-discovery/pr1-display`, #122) because it builds on PR 1's `priceDiscovery.ts`. **Not merged, no migration, nothing deployed.** PR 2 of 8 in `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`.

**What it does.** On card detail, while a card is in its price-discovery window and past release day, the TCGplayer card shows one line: `Down 38% since release week ($466.58 → $131.24)` (or `Up …` / `Unchanged …`; "since release" during days 1–7). The reference is the median of the 8 daily in-effect TCG market prices for days 0–7, carrying presale snapshots forward. It is descriptive only, with no forecast. It is shown to free and anon users too (operator decision 2026-12-01, gate 2.1). The paid price-history chart shades launch week, the rest of the discovery window and a "Release" line. On `/collection`, the value chart shades each held set's launch week and discovery window when that set is ≥ 5% of the current total (gate 2.2). Both heroes footnote a range that starts in a held set's launch week. "Net today" and Movers today caption launch-week holdings that aren't counted. The since-added tooltip says when the value at add was a launch (or presale) price. **No value changes anywhere.**

**Surfaces.** `priceDiscovery.ts` (`releaseWeekReferenceCents`, `releaseMovementPhrase`, `releaseChartBands`, day-key helpers). New `useReleaseMovement.ts` (key `["release-movement", cardId]`; one `card_price_history` read). `CardPricingPanel.tsx` (`releaseReferenceByFinish` prop, passed in so the public-pages build stays Supabase-free). `CardDetailPage.tsx` (hook above the early returns; chart props). `PriceHistoryChart.tsx` (`releaseDate`/`isSealed`, `ReferenceArea` ×2, `ReferenceLine`). `collection/collectionMetrics.ts` (`launchMarkers`, `rangeStartLaunchSet`, `launchWeekUncountedCards`, `launchWeekCaption`, growth note). `collection/ValueChart.tsx` (`markers`, `markerSpan`). `PortfolioHero.tsx` / `SealedHero.tsx` / `MoversToday.tsx`. `usePortfolioValuation.ts` (`valueAtAddEarliestCapturedAt`).

**Verified.** `listing-admin` `tsc -b` clean. Vitest **98 files, 1,408 tests** pass. New tests: priceDiscovery reference / phrase / bands; `useReleaseMovement.test.ts`; `CardPricingPanel.releaseMovement.test.tsx`; collectionMetrics markers / footnote / caption / growth note; PortfolioHero marker rects + caption + footnote; `markerSpan`; value-at-add earliest capture. Root Jest 21 suites, 581/581.

**Not verified.**
- No browser pass: the Recharts reference areas and the SVG markers were never seen rendered. Recharts doesn't lay out in jsdom, so the chart is tested only through the pure `releaseChartBands()`.
- The "Net today" caption only appears once PR 3's delta gate NULLs launch-week deltas. Before that, launch-week holdings still carry deltas and are not captioned, which is by design.
- The public SEO page does not show the movement line, because it doesn't run the hook.

---

## "Price discovery" chip, latest-sale-first eBay Sold, public-page caveats (new-release price discovery, PR 1 — display)

**Landed:** built 2026-12-02 on branch `price-discovery/pr1-display`, cut from `main` at `c973b1f` (post sold-source-p1-corroboration). **Not merged, no migration, nothing deployed.** This is PR 1 of 8 in `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`; PRs 2–8 (movement-since-release, SQL/Edge phase helpers, Hot-24 delta gate, alert pause, observed-comp launch-week drop, corroboration `cant_tell`, deal-finder hide, digest baselines) are separate, not-yet-built PRs.

**What it does (user's/operator's view).** The old "New release" pill (singles only, 30-day window, a static warning sentence about 2.5× settled prices) is replaced by a calm, neutral "Presale" / "Price discovery · day N" chip that now also appears on **sealed** products (45-day window) — sealed used to be exempt on the strength of a 1.01× figure that turned out to be a single set measured inside a price freeze; re-measured 2026-12-01 at 1.5–1.8× at day 0. On card detail, the eBay Sold card leads with the most recent dated sale (`$X · last sale, N days ago`) instead of the 90-day average while a card is in its discovery window and that sale is ≤14 days old; the average demotes to a labelled second line (`Median $Y · N sales (90 days)`). PriceCharting's dateless aggregate gets a label explaining why there's no "last sale" line instead of silently looking stale. The Sales research tab gains a Recent sales list (last ≤10 observed sales, tagged `presale`/`launch week` against their own observed date) and opens first, ahead of the price-history paywall, when there's at least one sale to show. `/collection`'s confidence band is renamed "price discovery" (sealed included) with calm copy — no "typically settle 2–3× lower" forecast language. Catalog tiles, the home/`/sets` latest-release carousels, and set tiles all show the chip, including sealed and presale tiles that previously showed nothing. The public SEO card page's meta description and JSON-LD now carry a presale/discovery caveat and omit `offers` during presale/launch week (days 0–7), so a search engine doesn't serve a day-0 price as settled for weeks.

**Surfaces.** New `listing-admin/src/priceDiscovery.ts` (pure, dependency-free: constants, `priceDiscoveryDay`/`priceDiscoveryPhase`/`inLaunchWeek`/`inPriceDiscoveryWindow`/`priceDiscoveryBadge`/`soldHeadlineFor`/`tcgMetaDescriptionPhrase`) — the TS half of a planned three-copy sync with Edge + SQL phase helpers (PR 3, not yet built). `tcgPriceBasis.ts` (deleted `NEW_RELEASE_WINDOW_DAYS`/`isNewReleaseDate`/`NEW_RELEASE_BADGE`; `tcgPriceBadges()` now composes the price-discovery chip). `CardPricingPanel.tsx` (card-level chip in the Market Overview head; `soldHeadlineFor()`-driven last-sale/median display). `CatalogGrid.tsx` (both views — dropped the `!isSealedMode` gate on the chip). `collection/collectionMetrics.ts` (`ConfidenceBand` `new-release` → `price-discovery`, `isPriceDiscoveryLine()` includes sealed, `newReleaseCents`/`Pct` → `priceDiscoveryCents`/`Pct`, removed the `NEW_RELEASE_WINDOW_DAYS` re-export). `ValueConfidenceBanner.tsx` (copy, imports the constants directly from `priceDiscovery.ts`). `LatestSetCarousel.tsx`, `HomePage.tsx`, `SetsDirectoryPage.tsx` (sealed chip on carousel tiles; new set-level chip beside the release date on the Home feature and the Sets-directory Latest card; `SetTile` chip covers both Upcoming "Presale" and a Past tile still in its window). New `RecentSalesList.tsx` + `RecentSalesList.test.tsx`; `ResearchTabs.tsx` gained an optional `initialTabId` (with a `useEffect` fallback for when it resolves after an async fetch, and a "don't override a tab the reader already clicked" guard). `CardDetailPage.tsx` (widened the `market_observed_sales` select to `quantity, observed_at, price_cents, card_type, method` + `.order()`; wires `RecentSalesList` + `initialTabId`; also fixed a pre-existing gap where `PokemonCardImageRow`'s TS type was missing `set_release_date` despite it being selected — structural typing had papered over it). `public-pages/src/pages/card/[id]/[slug].astro` (meta phrase via `tcgMetaDescriptionPhrase`; `offers` omitted via `inLaunchWeek`). New CSS: `.sold-source-badge--neutral` / `.tcg-basis-badge--neutral` (deliberately not reusing `--estimate` — operator decision, calm tone not a caution tone), `.cd-recent-sales` block.

**Verified.** `listing-admin` `tsc -b` clean. `listing-admin` Vitest full run: **96 files, 1,367 tests, all passing** (new: `priceDiscovery.test.ts` 22, `RecentSalesList.test.tsx` 6, `ResearchTabs.test.tsx` 5; extended: `tcgPriceBasis.test.ts`, `CatalogGrid.test.tsx`, `collectionMetrics.test.ts`, `ValueConfidenceBanner.test.tsx`, `LatestSetCarousel.test.tsx`, `CardDetailPage.test.tsx` — the last with 7 new cases covering the price-discovery chip, the last-sale headline, settled byte-identical display, the Recent sales list, and the Sales-tab auto-open). Root Jest unaffected: 21 suites, 581/581 (this PR touches no `_shared/listing` or migration code). `public-pages` `npm run build` succeeds (Astro + Vercel adapter), confirming the `@listing-admin/priceDiscovery` alias resolves and the astro file compiles. `grep` confirms no remaining references to `NEW_RELEASE_WINDOW_DAYS` / `isNewReleaseDate` / `NEW_RELEASE_BADGE` or the `new-release` band literal outside historical doc prose.

**Not verified.** No browser pass (the plan's checklist item — ME06 single + ME07 presale sealed on card detail, 390px catalog-tile wrap, the `/sets` Upcoming tile, a signed-in `/collection` banner) — this was built and verified by an IC agent without browser access; the lead should run it before merge. No prod re-measure was possible before building (`supabase db query --linked` requires CLI auth this session didn't have) — the plan's 2026-12-01 numbers were used as given, and the plan itself flags them as provisional pending a re-measure once ME06 reaches day 60 (2027-01-05). The `tcgMetaDescriptionPhrase`/`offers`-omission logic has unit coverage only, not an astro-build smoke test asserting `offers` is actually absent in rendered JSON-LD for a launch-week fixture (the plan's stated test for this). PR 2 (movement-since-release line, launch markers on the portfolio chart) is explicitly out of scope for this PR and not built.

---

## Observed-sales growth: qty poll at 2× volume, biased toward ≥ $20 and vintage cards

**Landed:** built 2026-12-01 on `sold-source-p2-observed-growth` (workstream `sold-source-corroboration`, Part 2 Step B). **Merged 2026-12-02 (PR #119, `5318d8f`); both migrations applied to prod 2026-12-02 ~05:20Z, before the merge** (the operator approved landing without the eBay `rate_limit` reading). Migrations `20261090000000_qty_poll_double_volume_ge20_bias.sql` (budget, cadence, targets) and `20261091000000_digest_observed_sales_ge20.sql` (digest metrics). No Edge behaviour change. The only Edge diff is a header comment in `market-observed-qty-poll/index.ts`. No secrets change.

**LANDING GATE.** Before applying `20261090000000`, the operator reads eBay's real buy-API usage: `GET https://api.ebay.com/developer/analytics/v1_beta/rate_limit/?api_context=buy` (client-credentials token, prod app keys). The migration adds about 360 getItem calls/day. Total `buy.browse` use is only estimated, at about 3,000–3,400/day before this change and about 3,400–3,800/day after, against a quota of 5,000 per 24 h. It has not been re-read since 2026-09-28.

**What it does (operator's view).** It produces more of our own sold prices, and puts them where PriceCharting is weakest. The observed-sales poll now runs every 2 hours instead of every 4. The getItem budget cap goes from 400 to 800 calls/day, so usage is about 720/day at the existing batch of 60. Target selection changes as follows:
- Half of the 60% revisit slots go to listings for cards worth ≥ $20.
- First look keeps a 25% newest-set/Hot-24 share.
- The rest of first look goes to ≥ $20 listings, with 30% of that reserved for vintage (pre-2010) cards. These picks are spread so every unwatched card gets a listing before any card gets a second.
- Unused reservations fall through to the next tier.

The daily digest gains three metric lines with no thresholds: `observed_sales_ge20_24h`, `observed_cards_ge20_24h`, and `observed_cards_ge20_30d`. The last one tracks progress toward the target of ≥ 300 distinct ≥ $20 cards with an observed sale per 30 days (44 on 2026-12-01).

**Why first look changed shape (a deviation from "add a ≥ $20 tier after Tier 1/2").** On prod, the newest-set/Hot-24 tier took 100% of first-look slots: 144 of 144 seeds/day for 7 straight days, with 2,875 more queued. A tier placed after it would never have run. The old broad ≥ $3 tier had not run since `20260930010000` either.

**How it was verified.**
- `supabase db reset` applies the full migration chain.
- The new DB integration test `__tests__/integration/qtyPollObservedGrowth.integration.test.ts` passes 8/8. It covers the revisit share, the ≥ $20 revisit reservation, the newest/hot and vintage reservations, card-breadth ordering, fall-through for each reservation, revisit→first-look spill, ended/cooldown exclusion, the 800 cap (column default, cold start, carry-forward, at-cap/over-cap), the cron schedule, and the digest metrics.
- A mutation run with both reservations zeroed fails 3 of the 8 tests.
- `soldSourceSilentDigest` still passes.
- The digest body diff against `20261085000000` is additions only.
- Prod `EXPLAIN` (no ANALYZE) of both target queries: total cost about 30k (first look) and about 2.8k (revisit). A prod-scale synthetic local run takes about 0.6–0.9 s.
- Root `npm test` passes.

**What is NOT verified.**
- eBay's real `buy.browse` usage (see the landing gate).
- The `MARKET_OBSERVED_QTY_BATCH` = 60 value. It is inferred from `docs/OPERATIONS.md` and the measured 360 calls/day; the secret itself was not read.
- That a tick of 60 still fits the Edge function's 100 s time budget on prod. This change does not alter it.
- The yield projections: about 30–45 ≥ $20 qty_delta sales/day, and about 250–500 distinct ≥ $20 cards in the first 30 days, rising toward 700–1,000 at steady state. These come from the 30-day per-band yields and assume ≥ $20 revisits land about 12–14 days after seeding, a gap that has not been measured. Vintage yield rests on 13 listings.
- Post-launch behaviour. Prod was checked right after applying: the cron is `15 */2 * * *`, the cap is 800 (today's row and the column default), a 60-row target batch splits 36 revisits (18 ≥ $20) + 24 first looks (18 ≥ $20 incl. 6 vintage, 6 newest/Hot-24), and the digest has the new lines. A 24 h check (getItem usage, ≥ $20 yield, deal-crawl health) is scheduled for 2026-12-03.

The digest's existing `qty_delta_stalled` detail still estimates "poll ticks" as days × 6. It is left verbatim (additions-only rule) and now under-reads by 2×. The fix (`× 12`) is folded into price-discovery PR 8, the next digest restate (`docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`) — built in `20261107000000` (2026-12-04, not yet applied).

---

## Sold comps checked against TCGplayer: "disagrees" reads Low and never fires an alert (sold-source corroboration, Part 1)

**Landed:** built 2026-12-01 on branch `sold-source-p1-corroboration`; **migrations applied to prod and merged 2026-12-02 (PR #120, `c973b1f`); `portfolio-snapshot` redeployed by CI.** Migrations `20261086000000_sold_comp_corroboration.sql` (rule + alert gate + outlier column) and `20261087000000_drop_ppt_cheap_inflated.sql`.

**What it does (user's/operator's view).** PriceCharting is now the only third-party source of raw sold prices, and nothing checked whether it was *wrong*. Every sold value is now compared with the TCGplayer market price for the same finish (TCGplayer's market price comes from completed TCGplayer sales, so it is an independent second opinion). A sold value that clearly disagrees with it reads **Low** confidence, with the reason "Disagrees with TCGplayer market ($X) — possible wrong match", and it can no longer trigger a sold-price alert. **Exception (operator decision 2026-12-01, PR #120): observed comps — our own quantity-tracked eBay sales — are exempt.** They still show the "Disagrees" reason, but keep their confidence tier, still band normally on `/collection`, and still fire alerts; the outlier view still labels them uncorroborated. A value that agrees, is close, or can't be checked (no TCGplayer market price for that finish, a self-contradictory TCGplayer price, or a sub-99¢ card) keeps its tier. Agreement is never used to raise a tier. Expensive cards get a wider allowance on the low side, because PriceCharting's "loose" price covers any raw condition while TCGplayer's is near-mint — that known gap is not treated as a wrong match. On `/admin`, the Sold Comp Outliers table gains a "TCG check" column. Portfolio values are unchanged.

**The rule** (prod-measured by the workstream lead as "REC"; full text in `docs/where-to-start.md`, "Sold-comp TCG corroboration"): own finish's `market_cents` only; can't-tell on no market > 0, market > high, market < 99¢ (market < low IS judged); r = comp / market; corroborated if r ≥ 0.67 / 0.67 / 0.6 / 0.5 / 0.4 (market <$5 / <$20 / <$100 / <$500 / $500+) and r ≤ 1.75 (<$5) or 1.5; uncorroborated if r < 0.5 / 0.5 / 0.4 / 0.33 / 0.25 or r > 2.5 (<$5) or 2; else near.

**Surfaces.** `listing-admin/src/soldCompSource.ts` (`soldCompCorroboration`, `soldCompCorroborationFromCents`, `corroborationBaseline`, `uncorroboratedReason`; `soldTrustAssessment` takes `corroboration`; `soldTrustFor` supplies it — grid, Hot 24, card detail; `uncorroboratedDemotes(source)` = false for `observed`), `usePortfolioValuation.ts` (`SoldTrustInputs.corroboration`) + `collection/collectionMetrics.ts` (collection confidence bands use it, so an uncorroborated comp never bands "real"), `outlierReview.ts` + `SoldCompOutlierPanel.tsx` (column). SQL `sold_comp_corroboration()` / `sold_comp_corroboration_class()` (IMMUTABLE, SECURITY INVOKER), `due_sold_threshold_alerts()` restated from `20261074000000` with the PPT gate swapped for `(source = 'observed' or … <> 'uncorroborated')`, `admin_sold_comp_outliers` restated from `20261080000000` with one appended column. **Retired** the inert cheap-inflated PPT rule: frontend `pptCheapInflated` + constants, Edge `_shared/listing/ppt_cheap_inflated.ts` (renamed `sold_comp_cap.ts`, asking cap only; `portfolio-snapshot` import updated), SQL `ppt_cheap_inflated()` (dropped), and its two tests (replaced by `soldCompCapParity.test.ts` and the new corroboration tests). `soldCompCappedAtTcg()` is now asking-only.

**Prod before/after (read-only SELECTs, 2026-12-01).** The new function bodies were inlined as CTEs (nothing is deployed). Same-snapshot cross-check against the lead's REC query: **0 disagreements over all 17,575 priced comps.** Counts (corroborated / near / uncorroborated / can't-tell):

| Source | Lead's "before" (REC) | This build | Difference |
|---|---|---|---|
| PriceCharting | 8,548 / 1,184 / 786 / 2,350 | 8,548 / 1,185 / 785 / 2,350 | 1 comp moved uncorroborated→near between snapshots (refresh drift; same-snapshot diff = 0) |
| browse_estimate | 2,084 / 665 / 464 / 1,421 | 2,084 / 665 / 465 / 1,421 | 1 new comp (4,634→4,635 rows) |
| observed | 53 / 13 / 3 / 1 | 52 / 14 / 3 / 1 | 1 comp moved corroborated→near (refresh drift) |
| Outlier view | 0 / 254 uncorroborated / 80 can't-tell | 0 corroborated, 0 near, 254 uncorroborated, 80 can't-tell (334 rows; 327 unreviewed) | none |

PriceCharting by TCG band (corr/near/uncorr/can't): <$5 3,301/288/181/810 · $5–20 2,341/313/267/366 · $20–100 1,853/399/236/379 · $100–500 916/160/92/263 · $500+ 137/25/9/94 · no TCG 0/0/0/438. Browse: <$5 1,185/264/128/1,014 · $5–20 455/154/162/91 · $20–100 299/156/131/58 · $100–500 99/53/39/25 · $500+ 46/38/5/25 · no TCG 0/0/0/208.

**Trust-tier flips to Low** (uncorroborated, not already Low by source / thin+stale degrade / plausibility flag): PriceCharting **567** (all from Medium; the other 180 uncorroborated were already Low, 179 of them flagged), observed **0** (exempt — the 3 uncorroborated observed comps keep their tier and only gain the reason line), browse_estimate **0** (asking is already Low). **Alert exclusions: 0** — prod has 2 sold-threshold alerts, both on one card whose own finish has no market price (`cant_tell`), and 0 alerts are due today.

**Verified.** Root Jest 581/581 (new `soldCompCorroboration.test.ts`: 87 fixture cases + 3; `soldCompCapParity.test.ts`: 3). listing-admin `tsc -b` clean, Vitest 1,329/1,329 (incl. the observed exemption on the trust meter and the collection bands), `npm run build` OK. Local Supabase (isolated temp stack, `supabase db reset` applying every migration incl. both new ones): `soldCompCorroboration.integration.test.ts` 100/100 (all 87 fixture cases through the SQL function, 11 alert-gate cases incl. uncorroborated observed still firing sold_above + sold_below and the same-figures PriceCharting comp excluded, outlier row set + column incl. an observed row still reading `uncorroborated`, `ppt_cheap_inflated` gone). Adjacent suites: `alertSubscriptions`, `gradedAlerts`, `alertsPage`, `bulkOutlierReview` re-run after the exemption (combined with the corroboration suite: 151/151); `portfolioValuation`, `soldSourceSilentDigest`, `pptFrozenCompsCleanup` passed on the pre-exemption build (the exemption does not touch them).

**Verified on prod 2026-12-02 (read-only):** both migrations are recorded; `sold_comp_corroboration` is present and `ppt_cheap_inflated` is gone; the outlier view's `corroboration` column shows 334 rows (252 uncorroborated / 82 cant_tell / 0 corroborated); `due_sold_threshold_alerts()` runs. Live classes: PriceCharting 8,551 / 1,202 / 774 / 2,345 and observed 54 / 15 / 2 / 0 (corroborated / near / uncorroborated / cant_tell).

**Browser pass 2026-12-02 (anon, 1280/390 px, dark + light):** trust tiers, the observed exemption and tile/detail consistency pass. It found that the "Disagrees with TCGplayer market" line was hover-tooltip only, while the click receipt still said "within the plausible range". That is fixed: `SoldTrustAssessment.disagreement` now feeds a ⚠ line in `SoldTrustMeter`'s receipt.

**Not verified.** The `/collection` confidence bands and the outlier panel's "TCG check" column need sign-in and were not browser-checked. `deno check` of `portfolio-snapshot` reports 5 type errors in its pagination helper that are unrelated to this change (the renamed import resolves); not investigated. **Known interaction:** the n≥30 well-sampled carve-out still un-dims a real-sold comp at 4–8× TCG (no ⚠); such a comp is uncorroborated, so a non-observed one reads Low, while an observed one (the Eevee-173 test) keeps its High tier with the "Disagrees" reason line. The prod flip count above is a SQL re-implementation of the trust tier, not the TS itself.

---

## PokemonPriceTracker graded-only + frozen PPT comps retired + `sold_source_silent` digest WARN

**Landed:** built 2026-11-30 on `ppt-graded-only`, six code-review fixes applied 2026-12-01; **not merged, not applied to prod, Edge not deployed.** Migrations `20261084000000` (cleanup) and `20261085000000` (digest) are independent of the Edge change and can land in either order: the pre-change worker cannot write a PPT comp either, because PPT returns no ungraded data.

**What it does (user's/operator's view).** Raw-card sold prices no longer claim to come from PokemonPriceTracker. PPT removed ungraded eBay sales from its API on 2026-10-14 (its changelog: "Improved grading detection for eBay sales data"; its llms.txt: "Sales cover graded cards only"), and for six weeks the worker silently fell through to PriceCharting while 91 PPT comps sat frozen at their last value — 7 of them pricing live `/deals` rows. Now: the sold chain is observed → PriceCharting → Browse; PPT only refreshes graded prices (same cards, same credit buckets as before); the 91 frozen comps are deleted (and the 86 not low-value-excluded get one immediate refresh), but their price history (~11.6k snapshot rows) stays on the charts; a PPT response whose grade host holds no grade keys is cached instead of re-bought on every lookup, while a missing `ebay` section or grade host is logged with its keys and never cached; a PPT failure or hang (10 s timeout) can no longer fail a sold-comp item; and the daily digest warns `sold_source_silent` when a sold source that normally writes stops for 48 hours.

**Surfaces.** `_shared/listing/pokemon_price_tracker.ts` (graded-only; `fetchPptGradedByTcgplayerId()` classification), `_shared/listing/market_sold_comps_ingest_card.ts` (`refreshPptGradedData()` replaces `tryPptSoldFallback()`; chain rewired; PPT `priceHistory` backfill removed), `_shared/listing/ebay_market.ts` (`SoldCompsFetchResult.priceHistory` removed), comment-only changes in `ppt_sold_guard.ts`, `sold_source_coverage.ts`, `market-sold-comps-queue-worker/index.ts`; migrations `20261084000000_retire_frozen_ppt_sold_comps.sql`, `20261085000000_digest_sold_source_silent.sql`. Untouched on purpose: the four `sold-comps-ppt-tranche-*` jobs and `market_sold_sweep_background()` (Part B is the general primary-finish rotation), the read-side cheap-inflated rule (three copies), `sold_comp_source_blocks` / `review_sold_comp`, the `ppt_sold_calibration*` views, the frontend.

**Verified.** Root Jest 492/492 (new `pptGradedRefresh.test.ts` replaces `pptSourceBlock.test.ts`; classification tests in `pokemonPriceTracker.test.ts` — host present/missing, no `ebay` section, legacy grade-keys-on-`ebay`, logged key lists; timeout, body-timeout, body-read and abort paths; a throwing refresh and a throwing `consume_ppt_call` inside `processSoldFinish`; graded-extraction fixtures unchanged in substance; the isolation tests were mutation-checked — removing the try/catch or the timeout signal fails them). `deno check` clean for the queue worker and every function that imports the changed modules (`market-comps-ingest` and `portfolio-snapshot` have pre-existing type errors, identical on the base commit). All 302 migrations applied clean on an isolated local stack (`db reset` with the final files); DB integration `pptFrozenCompsCleanup` 7/7 (deletes only PPT comps, keeps every snapshot, re-enqueues every non-low-value pair at priority 35 and skips an unservable finish, rewrites the `ppt_lookup_misses` column comments, idempotent) and `soldSourceSilentDigest` 3/3 (metric counts + WARN on the real digest, rolled back); a mutation check showed the cleanup still keeps snapshots under a hypothetical ON DELETE CASCADE FK and aborts if the detach step is removed; a two-session check showed the migration's `FOR UPDATE` lock blocks a concurrent comp UPDATE and a snapshot INSERT against a target comp (both hit a 1 s `lock_timeout`). Digest body diffed against `20261076000000` (additions only) and prod's `pg_get_functiondef` (byte-identical before the change). Read-only on prod: the new digest block flags nothing today and flags `pokemonpricetracker` as of 2026-10-17 13:00 UTC; backtested daily since 2026-07-01 it fires only 2026-10-17..10-22.

**Not verified.** Nothing has run on prod: the delete, the re-enqueue of the 86 pairs (measured by SELECT 2026-12-01: 91 pairs, 5 low-value-excluded), and the first live digest with the new WARN. **Whether the credit leak closes is unknown:** the ~290/day lookups that used to log `[ppt_unrecognized_shape]` were never sampled (prod logs truncated the sample before the ebay section). If their responses carry a `salesByGrade` host with no grade keys, they are cached now (up to ~580 credits/day saved); if they lack a host they stay uncached as `ppt_no_grade_host` / `ppt_no_ebay_section` (accepted) — the new `[ppt_graded_unrecognized_shape]` lines log `ebay_keys` / `host_keys` to settle it after deploy. The 10 s timeout was tested with a stubbed signal, not against a slow PPT. Graded coverage is expected to be unchanged (same population) but was not measured before/after. 6 unrelated DB integration suites fail on the local stack (catalog-dependent search tests need the real catalog; one stale pre-migration assertion in `pricechartingPrintingCleanup`). PPT's commercial-use terms are an open pre-launch item (`docs/legal/PRE_LAUNCH_TODO.md`).

---

## iOS app shell (Capacitor → TestFlight-ready Xcode project)

**Landed:** built 2026-11-01 on `iphone-app`; **not merged, never uploaded.** No migration; the web build is unchanged apart from runtime-gated native branches.

**What it does (user's view).** The Card Garage web app as an installable iPhone app: same pages and data, launch screen and icon (CG monogram), status bar matching the theme, content clear of the notch / home indicator, edge-swipe back, eBay and legal links opening in an in-app browser. Sign-in is email + password. No purchase or upgrade UI appears anywhere in the app (App Store 3.1.1); someone who subscribed on the web keeps their paid features.

**Surfaces.** `listing-admin/capacitor.config.ts`, `listing-admin/ios/`, `listing-admin/resources/`, `src/nativePlatform.ts`, `src/nativeShell.ts`, `main.tsx`, `styles.css` (Native iOS shell block), `AuthPage.tsx`, `ResetPasswordPage.tsx`, `CardDetailPage.tsx`, `BinderManagePanel.tsx`, and the purchase gate in `SettingsPage.tsx`, `SiteHeader.tsx`, `ui/PaidLock.tsx`, `PriceAlertsPanel.tsx`, `DowngradeCountdownBanner.tsx`, `useBinder.ts`. Full guide: `docs/IOS.md`.

**Verified.** `tsc --noEmit` clean; Vitest 1,325/1,325 (new: `nativePlatform.test.ts`, `nativeShell.test.ts`, `ui/PaidLock.test.tsx`, two native cases in `SiteHeader.test.tsx`); `vite build` + `cap sync ios` clean; unsigned `xcodebuild … -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO build` succeeds (Xcode 27.1). Installed and launched on the iOS 27.1 simulator against prod data (logged out): the home page renders with live data, the header and Feedback FAB sit inside the safe area, and the native log shows the JS bridge working (`SplashScreen hide` after first paint, `StatusBar setStyle`).

**Not verified.** No physical-device run, no archive/signing, no TestFlight upload. The only simulator device the installed iOS 27.1 runtime supports is "iPhone Duo" (two displays, status bar on the side), so the notch / Dynamic Island top inset, landscape, and the home-indicator inset were never seen on a standard iPhone. Signed-in flows in the app (password sign-in, Settings "Plan" section, paid locks) were checked by unit tests only, not on the simulator. External links opening in SFSafariViewController, swipe-back, and keyboard/input zoom behaviour were not exercised by hand. Bundle id `com.pettyfolk.cardgarage` (confirmed). The legal docs still have `[CONTACT EMAIL]` / `[MAILING ADDRESS]` / `[STATE]` placeholders (privacy policy URL required for submission).

---

## Header search name suggestions + exact-name search

**Landed:** built 2026-10-26 on `name-search`; **not merged, not applied to prod.** Land order: `supabase db push` (`20261083000000`) first, then merge — the header calls the new RPC and `/search?exact=1` filters on the new `name_base` view column.

**What it does (user's view).** After 3 characters in the top search bar, a dropdown suggests up to 8 card names with how many cards carry each, e.g. `Pikachu ex (19)`. A typo with no matches shows close spellings under "Did you mean". Picking a name (click, or arrow keys + Enter) opens the search page filtered to exactly that name, so the result count matches the number shown, with a "Show all matches" link back to the broad search.

**Surfaces.** `SiteHeader.tsx` (desktop + mobile), `SearchPage.tsx`, `pokemonDashboardGridFetch.ts`, `nameSuggestions.ts`, `styles.css`; migration `20261083000000_card_name_suggestions.sql`.

**Verified.** Vitest 1,303/1,303; DB-backed `cardNameSuggestions.integration.test.ts` 38/38 against the local stack holding the real catalog (all 4,309 suggestion counts equal the exact filter); anon REST checks (RPC callable, refresh and table writes refused 42501); headless-Chrome pass logged out in dark, light and 390 px mobile.

**Not verified.** Not on prod; not exercised signed-in or with a screen reader; prod timing of the fuzzy path (~12 ms locally) unmeasured.

---

## Bulk sold-comp outlier review on /admin (data-audit PR 9)

**Landed:** built 2026-10-11 on `data-audit/pr9-outlier-review-tool`; **not merged, not applied to prod.** Land order: `supabase db push` (`20261080000000`) first, then merge — the panel reads the new view columns and calls the new RPCs.

**What it does (operator's view).** The Sold Comp Outliers panel can be filtered (source, low/high side, PriceCharting flags, set, reviewed/unreviewed) and reviewed in bulk: tick rows or "select all matching" (up to 200 per action, and it says when the filter matches more), see a preview with counts by source, then confirm. **Wrong match** (PriceCharting rows only) also negative-caches each card's PriceCharting mapping so the next refresh cannot bring the wrong value back; **Looks right** in bulk is only offered once a filter narrows the list; **Bad data** works for any source.

**Why.** 634 outliers on prod after PR 8, reviewable only one click at a time, and a PriceCharting `bad_data` verdict does not stick (the next refresh re-writes it from the same mapping).

**Verified.** DB-backed `bulkOutlierReview.integration.test.ts` 18/18 on the local stack (anon has no EXECUTE, non-operators refused by the body and see no rows/facets; cap 201 refused, 200 accepted; empty list refused; wrong match negative-caches with audit columns kept, inserts an orphan NULL row, deletes the card's PriceCharting snapshots on every finish and the comp, records bad_data with the operator as reviewer, skips non-PriceCharting/comp-less pairs; bulk verdicts produce rows identical to single `review_sold_comp()`; a bulk confirmed_correct drops the digest's `outlier_count` by exactly the confirmed rows, run in a rolled-back psql transaction). Vitest `outlierReview.test.ts` 17 + `SoldCompOutlierPanel.test.tsx` 5; full listing-admin Vitest 1,284/1,284; `tsc --noEmit` clean; root Jest 461/461.

**Not verified.** No browser pass of the panel (layout, wrapping of the filter row, the confirm box styling in either theme). No prod run. The outlier list is ordered by the view's ORDER BY, which PostgREST does not restate — "first 200" relies on that order surviving the LIMIT.

---

## PriceCharting wrong-printing matches: prefer-then-refuse matcher, cleanup, deal gate (data-audit PR 8)

**Landed:** built 2026-10-11 on `data-audit/pr8-pricecharting-printing-matches`; **not merged, not applied to prod.** Land order: merge (deploys the worker), then `supabase db push` (`20261079000000`), then `recompute-pricecharting-flags.ts --apply`.

**What it does (operator's view).** A PriceCharting price on a Full Art, Trainer Gallery, Master Ball Pattern or Staff card is no longer the regular card's price, and a booster box's price is no longer its case's. The matcher picks the search hit with the right number and printing (or sealed scope) and refuses when there is none; the one-off migration removes the wrong-printing values already stored and negative-caches their mappings; `/deals` no longer exempts a low PriceCharting comp unless its mapping is live and unflagged.

**Why.** The PriceCharting query omits the collector number and strips our qualifiers, so every printing in a set got the same response and the same top hit. Measured on prod 2026-10-11: `admin_sold_comp_outliers` 1,557 (PriceCharting 1,325); 33 live deals rested on a PriceCharting outlier comp; operator `bad_data` reviews were being re-written by the next refresh.

**Verified.** Root Jest `__tests__/listingPipeline` 461/461 (matcher: normalization, prefer/refuse for singles and sealed, wrong-game and token-overlap refusals still win). DB-backed `pricechartingPrintingCleanup.integration.test.ts` 29/29 on the local stack (migration run verbatim twice in a rolled-back txn: each rule's fixture selected, neighbours untouched, orphan handling, idempotent second run, deal view incl. as anon); mutation-checked (an INVOKER helper fails the anon case; dropping the gate fails both flag cases). Worker `deno check` clean. Prod measured read-only: 2,588 cards / 2,361 comps / 6,154 snapshots; outliers 1,557 → 634; deals 1,234 → 1,118 (PriceCharting outlier deals 33 → 1); flag recompute dry run `card_number_mismatch` 1,496 → 1,452.

**Not verified.** No prod run. Whether the correct printing is actually present in PriceCharting's search response for most cards (no API key locally) — where it is not, the matcher now refuses and the card falls to Browse. Precision figures are hand-checked samples, not the full selection. The 180 orphan comps no rule can judge are untouched.

---

## Sold-comp refresh capacity and freshness (data-audit PR 6)

**Landed:** merged 2026-10-11 as PR #108 (`81baf09`). **Live on prod 2026-10-11:** the operator applied migration `20261077000000_sold_capacity_rotation.sql` before the merge, so the Edge deploy found the new `ppt_lookup_misses` columns. Verified after apply (read-only): the remote migration history lists it; the four `sold-comps-ppt-tranche-05/-20/-35/-50` jobs (`market_sold_sweep_background(0, 25, 2)`) replaced the single `:45` job; the one-off cleanup took the ready priority-30 queue from 3,992 rows to 17; `last_empty_at`/`empties` exist on `ppt_lookup_misses`; CI `deploy-functions` deployed the Edge code and `schema-drift` passes on main.

**What it does (operator's view).** Sold prices stay fresher without making the worker any bigger, and the worker stops running out of time. Five changes: the hourly PPT tranche runs as four smaller jobs; PriceCharting-mapped cards refresh every 3 days instead of all of them every day; a cold card with a real price refreshes every 21 days instead of 30; priced comps on non-primary finishes (Reverse Holo, etc.) refresh too; and a card PPT knows but has no sales for stops costing PPT credits for 7 days.

**Why.** Measured on prod 2026-10-08: `time_budget_hits` 7–11/24 h (the :50 worker run, full of first-pass PriceCharting searches from one 100-card tranche lump); 3,783 rows / 37 h stuck at priority 30 because every mapped card was enqueued daily, 3,666 of them already < 3 days fresh; `stale_ratio_pct` 20.5 → 27.9 in six days, because a 30-day cold cadence outlives the 21-day staleness threshold and non-primary finishes never refreshed (191 stale).

**Verified.** Local Supabase stack (data copy ~2026-09-17): migration applied, both functions exercised (counts, priorities, sealed → Normal, stalest-first dequeue order, idempotent second run, anon/authenticated denied), cron jobs inspected. DB-backed `__tests__/integration/soldCapacityRotation.integration.test.ts` (14; mutation-checked) plus Jest `marketRefresh.test.ts` / `pokemonPriceTracker.test.ts`; `deno check` on the worker.

**Not verified.** Prod effect over time: whether `time_budget_hits` returns to 0 (it was 3/24 h just before landing, 7–11 on 10-08); whether `stale_ratio_pct` (30.6 on 10-10) and the priority-30 backlog fall; how much PPT credit the empty cache actually saves (empties were never recorded before, so it is unmeasured — likely small, because most PPT "empty" responses carry graded data and are deliberately not cached); the PPT empty→data flip rate (only a proxy population was measurable: 2 of 3,818 within 7 days).

---

## Health digest: presale false positive fixed, PriceCharting + queue metrics (data-audit PR 5)

**Landed:** merged 2026-10-08 as PR #105 (`a614fad`). **Live on prod 2026-10-08:** the operator applied migration `20261076000000` before the merge. Verified after apply (read-only): the remote migration history lists it, the live function contains the `current_date + 3` bound and the new metrics, grants are still `postgres, service_role`, and the schema-drift check passes.

**What it does (operator's view).** The daily health digest stops flagging future-dated presale sets as a "suspicious release date". It now also records two numbers every day: yesterday's PriceCharting API calls (with the daily cap) and the sold-queue backlog per priority (ready count and oldest age in hours). Both are metrics only and raise no warning.

**Why.** The digest has been unhealthy every day since 2026-09-09, and an alarm that is always red gets ignored. Measured on prod 2026-10-08: `suspicious_release_dates` fired on every digest from 10-03 to 10-07 for `ME06: Delta Reign`, a real presale set (21 cards dated 2026-11-06, first seen 2026-08-22), because the query had no upper date bound. Operator gate 1 (2026-09-28) added the two metrics to the same restate.

**Surfaces.** Migration `20261076000000_digest_release_date_upper_bound.sql`, a full restate of `run_data_health_digest()` from `20261046000000` (byte-identical to prod's live definition, checked 2026-10-08) with three changes: `and pci.set_release_date <= current_date + 3`, `pricecharting_calls_24h` + `pricecharting_daily_cap`, and `sold_queue_ready_by_priority`. The invariant-#9 revoke is re-asserted unchanged.

**Verified.** On prod, read-only: the bounded query returns 0 sets (the unbounded one returns 1). On the local stack, the migration and the digest ran inside a rolled-back transaction. A probe presale set dated +30 days stopped being flagged, while the same set re-dated to yesterday was still flagged. No metric key was removed, and exactly three were added: a seeded budget row read back as 1234 / 15000, and the queue metric returned the per-priority map. Grants stayed `postgres, service_role`.

**Not verified.** No committed DB-backed test (the checks above were ad hoc). The digest itself hasn't run since the apply. The next 13:00 UTC digest after the operator applies the migration should have no `suspicious_release_dates` issue. Still red after this PR, by design: `catalog_failed_groups` for MEE 24461 needs an operator acknowledge (gate 2). Its error text changed from 8/16 to 9/16 on 10-06, and an ack expires whenever that text changes again. `outlier_growth` is a real signal (PR 4 plus the triage). On 10-07, `cron_http_timeouts` fired once; that is out of scope here.

---

## PriceCharting wrong matches: wrong-game guard, flag recompute, cleanup (data-audit PR 4)

**Landed:** merged 2026-10-08 as PR #103 (`c5c094d`). **Live on prod 2026-10-08:** migration `20261075000000` applied and `recompute-pricecharting-flags --apply` run by the operator; the guard ships with the CI function deploy on main. Verified on prod after apply (read-only): non-Pokémon mappings with an id 186 → 0; `admin_pricecharting_suspicious_tail` 697 → 290 (28 still > 8×, the kept self-contradictory-baseline set); no PriceCharting comp on a negative-cached card; flags `console_name_mismatch` 7,361 → 5,281 and `card_number_mismatch` 1,112 → 1,407 of 10,144 mapped rows, with a follow-up dry run showing 0 rows left to change. The 48 h re-acquire check runs as a one-shot pg_cron job (94) that posts to Discord on 2026-10-10.

**What it does (user's view).** PriceCharting values that belong to a different product stop showing. A card is no longer matched to a Nintendo DS game, a Pokémon comic, or another trading-card game, and the sold values already stored from such matches (and from any match more than 8× the TCGplayer price) are removed, so those cards fall back to the next sold source or show no sold value.

**Why.** The Round 3 audit found PriceCharting was the largest source of unreviewed outliers, with 342 comps > 8× TCG and 128 mappings to non-Pokémon products. Re-measured 2026-10-05: 413 gross cards (self-consistent baseline) and 185 non-Pokémon mappings (119 with a comp). Operator decisions (2026-09-28): delete every gross comp including zero-flag rows, delete + negative-cache every non-Pokémon mapping at any ratio, write the guard game-agnostically, no list pre-review.

**Surfaces.** `_shared/listing/pokemon_price_charting.ts` (`priceChartingGameMatches`, `priceChartingGameForConsoleName`, `PRICECHARTING_GAME_CONSOLE_PREFIXES`; `searchPriceCharting` now requires `expectedGame`), `market_sold_comps_ingest_card.ts` (`CATALOG_CARD_GAME`), new `listing-pipeline/cli/recompute-pricecharting-flags.ts` (+ `npm run recompute-pricecharting-flags`), migration `20261075000000_cleanup_wrong_pricecharting_matches.sql`.

**Verified.** Root Jest 415 passed (`pokemonPriceCharting.test.ts` 95 incl. real prod console-names, `priceChartingFallback.test.ts` 17 incl. wrong-game → negative cache). Both Edge modules type-check under Deno. `pricechartingCleanup.integration.test.ts` 13/13 on the local stack: runs the migration verbatim in a rolled-back transaction and checks the gross / non-Pokémon / card-level-fallback / no-mapping-row cases are cleaned and the 4–8× band, PPT > 8×, self-contradictory baseline, shared PC id, null console-name and "Pokémon" accent controls survive; a mutation (threshold 80×, containment instead of prefix) made 4 cases fail. Script dry run against prod (read-only): `console_name_mismatch` 6,924 → 4,768, `card_number_mismatch` 926 → 1,292 of 9,286 mapped rows. Projected effect from a read-only prod SELECT of the migration's selection: 555 cards, 489 comps, 1,299 snapshots; `admin_pricecharting_suspicious_tail` 697 → ~261; PriceCharting rows in `admin_sold_comp_outliers` 1,548 → ~1,133.

**Not verified.** The projections above are from 2026-10-05; the selection at review time (2026-10-07) was 652 cards / 570 comps / 1,451 snapshots. The local migration history has drifted from the files, so the migration was not applied through `supabase migration up`; it was exercised only inside the test's transaction. No live search has been observed going through the guard yet. The 48 h post-apply check is scheduled, not yet run. 224 other PriceCharting comps have no mapping row (mappings deleted after the comp was written) and are not refreshed by the PC enqueuer; they are out of scope here. Pokémon-prefixed but non-English or non-TCG products ("Pokemon Japanese …", "Pokemon 2000 Topps TV") pass the game guard by design; that is a wrong-printing question for `console_name_mismatch`.

## "Asking" shown on new releases; home "Top cards" ranks market prices first (data-audit PR 3)

**Landed:** 2026-10-05 — PR #100 (branch `data-audit/pr3-asking-new-release`) merged to `main` as `dacd9e1`, CI green. Frontend only, no migration, no Edge Function — live once Vercel deploys `main`. The same PR carried three Home carousel CSS fixes (Top 24 stepper bottom padding, a chevron on the Top 24 "Details" toggle, Top cards stepper left-aligned).

**What it does (user's view).** A TCGplayer price that is only an asking listing (no TCGplayer market price) now says "Asking" even when the card is from a new release; such a card shows both "New release" and "Asking". This applies on catalog tiles (card and list views), card detail and the latest-release carousel. The "Top cards" carousel on Home and `/sets` now lists cards that have a TCGplayer market price first, then any asking-only cards, so a single high asking listing can no longer take the top spot.

**Why.** The audit found Home's #1 and #2 "Top cards" were single asking listings ($5,999 / $5,322) reading only "New release": the one-badge precedence hid the asking basis, and the ranking sorted on the card-level price, which falls back to an asking listing. Operator chose both badges and market-first ranking (2026-09-28, re-confirmed 2026-10-05).

**Surfaces.** `tcgPriceBasis.ts` (`tcgPriceBadges()` replaces `tcgPriceBadge()`), `CatalogGrid.tsx`, `CardPricingPanel.tsx`, `LatestSetCarousel.tsx` (`TopSetCard.priceBasis`), new `topSetCards.ts` (`rankTopSetCards()`), `HomePage.tsx` + `SetsDirectoryPage.tsx` (fetch 40, re-rank, keep 20; query keys bumped to `-v2`).

**Verified.** `tsc -b` clean; full listing-admin Vitest 1,262 passed (new `topSetCards.test.ts`, updated precedence cases in `tcgPriceBasis.test.ts`, `CatalogGrid.test.tsx`, `LatestSetCarousel.test.tsx`). Browser (Playwright, logged-out, local dev server on the prod anon key): `/` top 20 is all market-backed, with Mew B/RGB out of it; Mew B/RGB's card detail and `/search` tile show "New release" + "Asking" at 1400px and 390px.

**Not verified.** No live carousel tile currently has both badges (prod's only asking-only card in the newest set ranks below 20), so the two-pill carousel tile was checked only by injecting a second pill in the browser: it wraps to a second line, making that tile one line taller than its neighbours. Not checked in the public-pages Astro build (`CardPricingPanel` changed only its internal badge call; `tcgPriceBasis.ts` stays dependency-free).

## Cheap-inflated PokemonPriceTracker comps: flagged, capped, not alerted (data-audit PR 2)

**Retired 2026-12-01** (sold-source-corroboration Part 1, see the TCG-corroboration entry above): PPT went graded-only, so the rule could no longer fire. All three copies were removed and `20261087000000` drops `ppt_cheap_inflated()`; the alert gate is now the TCG-corroboration rule. The entry below is history.

**Landed:** 2026-10-05 — PR #98 (branch `data-audit/pr2-ppt-cheap-bias`) merged to `main` as `f10dff8`. **Live and prod-verified 2026-10-05:** PR #98 merged as `f10dff8`; migration `20261074000000` applied by the operator before the merge; CI `deploy-functions` deployed `portfolio-snapshot`. On prod `ppt_cheap_inflated()` returns true only for a PPT comp >2× a $0–$50 baseline (false at exactly 2×, at $50, for other sources and for a NULL baseline), `due_sold_threshold_alerts()` carries the gate, and 0 alerts are due. Re-measured before the PR (2026-10-05): 1,583 of 5,089 priced PPT comps match (1,455 newly dimmed), 0 of 102 collection lines capped, 0 of 2 alerts affected.

**What it does (user's view).** On a card whose TCGplayer price is under $50, a PokemonPriceTracker sold average more than 2× that price now reads as low confidence / "under review" wherever the sold value is shown (catalog tiles, card detail, Hot 24, alerts table, trust meter — whose reason line now says the third-party average likely includes graded or pricier-printing sales), however many sales back it. That value no longer lifts a collection's total above the TCGplayer price (live `/collection` and the daily history snapshot agree), no longer inflates the grading-ROI raw cost, and no longer fires a sold-above / sold-below alert. Exactly 2.0×, exactly $50, other sources, and cards with no TCGplayer price for the finish are unaffected.

**Why.** The PR 2 diagnosis found PPT's ungraded mean reads ~2× high on cheap cards because graded and pricier same-name sales leak in, and that more sales make it worse — so the well-sampled carve-out (n ≥ 30 at 4–8×) was trusting exactly the wrong rows. Operator set the $50 / 2× cut-offs and ruled that the carve-out does not override this rule (Eevee-173, the carve-out's own example, is dimmed again).

**Surfaces.** `soldCompSource.ts` (`pptCheapInflated`, `soldCompCappedAtTcg`, `soldCompFlagReason`, `PPT_CHEAP_LINE_CENTS`/`PPT_CHEAP_MAX_RATIO`), `usePortfolioValuation.ts` (`blendUnitValueCents`), `collection/collectionMetrics.ts` (`soldCompDrivesValue` — capped lines band `market`), `gradingRoi.ts` (`rawValueCents`), new `_shared/listing/ppt_cheap_inflated.ts` + `portfolio-snapshot/index.ts`, migration `20261074000000` (`public.ppt_cheap_inflated()` + `due_sold_threshold_alerts()` restated with one added predicate). `soldCompFlagged()` / `sold_comp_ratio_ok()` / `admin_sold_comp_outliers`, the PPT write guard and `market_deal_finder` are unchanged.

**Verified.** `tsc -b` clean; full listing-admin Vitest 1,253 passed; root Jest 382 passed (incl. the new Edge↔frontend parity test). Migration applied by hand to the local Supabase stack (which carries a prod-data catalog copy, so it was not reset): `pptCheapInflatedAlerts.integration.test.ts` 16/16 and `alertSubscriptions` pass; the two cheap-inflated cases were confirmed to FAIL against the previous `due_sold_threshold_alerts()` body. Prod measurements (read-only, 2026-09-28): 1,549 of 5,054 priced PPT comps match the rule (per-finish and display baselines agree on every row); ~1,417 of them were not already dimmed (1,404 at 2–4×, 13 were being un-dimmed by the carve-out). The one real collection (102 lines) has 0 matching lines → $0 portfolio change. Prod has 2 sold-threshold alerts, both on a $10,000 card → 0 affected; `due_sold_threshold_alerts()` currently returns 0.

**Not verified.** No browser pass. The first `portfolio-snapshot` run on the new code (daily 21:05 UTC) has not been checked against the live `/collection` total yet (expected equal; 0 lines are capped today). The display baseline (`soldCompFinishBaselineCents`, market-only with card-level fallback) and the blend/SQL baseline (primary price, no card-level fallback for non-Normal finishes) can differ on edge rows — measured 0 disagreements on prod today. The `medianPrice` probe (whether PPT's median avoids the bias) is a follow-up.

## Deals must beat both the sold comp and the TCGplayer market (data-audit PR 1)

**Landed:** 2026-09-28 — PR #95 (branch `data-audit/pr1-deal-both-anchors`) merged to `main` as `945a251`. Migration `20261073000000_deal_finder_both_anchors.sql` was applied to production by the operator (`supabase db push`) BEFORE the merge, as required (the frontend selects the new columns). **Live and prod-verified 2026-09-28:** `market_deal_finder` holds **1,115** rows, 0 with BIN > 0.8 × `tcg_market_cents`, 0 graded, `min(headline_discount_pct)` = 20, 4 comp-only rows (no TCG price), and an anon REST read of the view (incl. the new columns) returns 200.

**What it does (user's view).** `/deals` and the alerts page's "25% off" tab only call a listing a deal when it is at least 20% under **both** the recent sold price and the TCGplayer market price for the same finish (when TCGplayer prices that finish at all). Graded slabs no longer appear as deals against ungraded prices, and opened/used sealed products no longer appear as deals against sealed prices. The page copy stops claiming every comp is eBay data we pulled ourselves. **Deal card price display (2026-09-28 revision):** rather than showing both the sold comp and the TCGplayer price struck through side by side next to one comp-based discount badge — which read as two disagreeing prices under one number — each card now shows a single **headline** anchor (whichever of the two is lower, ties favor the comp) beside the BIN price, with the discount badge and "Saves $X" measured against that same anchor so they always agree. Those numbers come from the view (`headline_discount_pct`/`headline_savings_cents`, the last two columns), and the min-discount filter, the "Biggest discount"/"Most saved" sorts, the alerts "25% off" tab and the alerts-row Mark-sold pick all read the same columns — so a card showing −24% can never pass a "25% or more" filter. The other anchor, when there is one, appears as a small, muted, italic footnote line ("TCGplayer market $X" / "Sold comp $X", no badge) rather than a second competing price. The struck-through headline price has no text label; instead a small badge names its source — "TCGplayer", or the comp's sold-source badge (Est. / PriceCharting / Observed). The comp's source badge moved out of the "Saves …" meta row, so when the comp is the footnote its source is not badged (the meta row still says "comp from N sales"). With no TCGplayer baseline the comp is the headline and there is no footnote, same as before.

**Why.** The prod data audit found half the deals were deals only against an inflated comp: of 2,359 live rows, 1,225 had a BIN not 20% under the TCGplayer market (all 17 `observed` deals among them). Simulating the new view body against prod: 2,359 → **1,115** (PPT 734 · PriceCharting 381 · observed 0), a strict subset; 0 rows with BIN > 0.8 × TCG; `admin_pricecharting_suspicious_tail.has_deal` false for all 518 rows.

**Surfaces.** `market_deal_finder` (TCG leg of the band, per-finish ratio guard with card-level fallback, condition exclusions, new trailing columns `tcg_market_cents`, `headline_discount_pct`, `headline_savings_cents`), `useDealFinder.ts` (filter + sorts on the headline columns), `dealAnchors.ts` (pure headline/footnote choice only), `DealCard.tsx`, `DealsPage.tsx`, `alerts/DealsTab.tsx`, `alerts/useAlertsData.ts` (`bestDealByCard` input).

**Verified.** `tsc -b` clean; full Vitest (1,214 tests, incl. `dealAnchors.test.ts` (6) and the `DealCard` price-anchor cases) and root Jest (378) pass; the view was applied to the local Supabase stack and `dealFinderBothAnchors.integration.test.ts` (15, incl. the headline-column cases) + `markSold.integration.test.ts` (6) pass against real Postgres, including an anon read of the view. Prod numbers above come from running the view body as a read-only SELECT; re-run 2026-09-28 with the headline columns: 1,117 rows, 529 with `headline_discount_pct < discount_pct` (TCG was the lower anchor), 588 equal, `min(headline_discount_pct)` = 20, and 82 rows that the old comp-based filter would have admitted at "25% or more" while displaying under 25%.

**Not verified.** The final headline/footnote + headline source-badge design was browser-checked only locally (anon, 1400 dark/light, 390 dark, 2026-09-28) — not on the production site, and the signed-in alerts "25% off" tab was never seen in a browser. When the comp is the footnote its source badge is not shown (the meta row still says "comp from N sales"). The condition lists cover only values seen on prod on 2026-09-27; a new localized *graded* string on a single would slip through (singles fail open), while any unseen value on sealed is excluded (fails closed).

## Launch-window price freeze — catalog gate unfrozen, delta guard, "New release" labelling

**Landed:** 2026-09-22 on branch `release-prices`, merged to `main` (`d6d560d` new-release labelling, `e7235f6` gate unfreeze + freeze-recovery delta guard, `7f2dbf1` delta-chip overflow; pushed as `e5aa937..f73d556`, CI green, `deploy-functions` succeeded). **Migration `20261070000000` was applied to production BEFORE the deploy, and the whole change is verified against live production data.** That is unusual for this file — most entries here are "merged, tests pass, not yet live". This one is live and measured.

**What it does (user's view).** The newest set was showing roughly ten times the real price to every visitor, signed in or not. `Mewtwo ex 157/128` read **$829.99** when TCGplayer's own market price was **$80.60**; a test collection holding 92 cards from that one set valued at **$7,530.99** against **$348.54** at live prices. This was not launch inflation — it was a **stale presale price the nightly catalog sync had been refusing to write over since the set released on 2026-09-16**, and it could never have corrected itself.

The cause was the catalog's own price-plausibility gate. `tcgcsvGroupPricePlausibility()` fails a group closed when more than 40% of its prices would be nulled or shifted more than 50% overnight — which is exactly the signature of a real post-release price correction. So the gate **refuses hardest when the error is largest**: ME05 (Pitch Black)'s correction was a 37% drop, slipped under the bar and landed after four refused nights; this set's was ~90% and 153 of 202 products tripped the bar on every run. `tcgcsv-catalog-retry-failed` just re-ran the same refusal. It was a deadlock, not a delay.

Three things shipped:

- **The gate relaxes inside a release window.** A new `inReleaseWindow` option moves **`relChangeThreshold` from 0.5 to 0.95 and nothing else** for the 14 days after a set's release; the `nulled` count, `maxImplausibleRatio` (40%) and `minImplausible` (4 rows) are untouched, so a truncated or empty `/prices` payload — the bug class the gate exists for — is still refused. The window resolves through `set_release_date_override` first and `group.publishedOn` only as a fallback, which takes 21 groups in the raw `publishedOn` window down to **exactly 2**, because 19 of the 21 are the bogus rolling-date groups `20261024000000` exists to correct.
- **An unfreeze no longer looks like a price crash.** When a frozen group recovers, every one of its stale prices corrects in a single run, and `refresh_tcgplayer_price_deltas()` would publish each correction as one overnight move — Mewtwo ex alone as **−$749.39**, taking over the home Top-24 carousel and enqueueing those cards for sold comps at priority 99. Migration `20261070000000` adds a `catalog_group_freeze_recovery` marker the ingest writes at the one instant a refusal is knowable (as it deletes the `tcgcsv_ingest_failed_groups` row), and the delta refresh NULLs the single snapshot pair that straddles it.
- **New-release prices are labelled as such.** A "New release" pill beside the TCGplayer price on catalog tiles, card detail and the latest-set carousel, and a fifth `new-release` confidence band on `/collection` with its own segment and caveat line. Purely descriptive: **no valuation number changed**, so the hero total still equals what the daily `portfolio-snapshot` writer stores.

A fourth, smaller fix rode along: the 24h delta chip could overflow its tile (`.db-card-price-main-row` now wraps).

**Surfaces.** `pokemon-card-images-ingest` and `_shared/listing/tcgcsv_product.ts`; `refresh_tcgplayer_price_deltas()` + the new `catalog_group_freeze_recovery` table; `tcgPriceBasis.ts` → `CatalogGrid` (card + list), `CardPricingPanel` (hence card detail **and** the public SEO pages), `LatestSetCarousel`; `collectionMetrics.ts` → `ValueConfidenceBanner` on `/collection`; `usePortfolioValuation.ts` (`set_release_date` added to `OWNED_CARDS_SELECT`).

**How it was verified.**
- **On production, by triggering `tcgcsv-catalog-retry-failed` by hand** rather than waiting for the 08:20 UTC cron: `retried 4, succeeded 2, stillFailing 2`, 251 rows upserted — matching a pre-flight reconstruction of the gate built independently in Python against the live tcgcsv payloads and the prod stored prices. `Mewtwo ex 157/128` **$829.99 → $80.60**, exactly the live tcgcsv market price; `Pikachu ex 150/128` **$850.00 → $108.07**. Groups 24722 and 24837 self-cleared from `tcgcsv_ingest_failed_groups`.
- **The delta guard was proven on real data**, which it had never been — every prior test used synthetic rows. The retry is a targeted ingest and never reaches `finalize_listing_catalog_generation_bump`, so `refresh_tcgplayer_price_deltas()` was called directly (idempotent, whole-catalog, exactly what runs nightly). Mewtwo ex's delta went **4501 → NULL** where unguarded it would have read **−$749.39**. Scope was correct in both directions: **175 of 191** frozen-set singles suppressed, **29,668** other catalog deltas untouched, and Hot 24 free of launch-window entries.
- **The 16 frozen-set cards that kept a delta were investigated, not assumed.** All 16 are sub-99¢ (max $0.88), so `insert_tcgplayer_snapshots_if_changed` skipped them (`20260913000000`) and no post-recovery snapshot exists; their newest pair is (09-15, 09-16), both pre-freeze, so the delta is a genuine pre-freeze move and `spans_freeze` is correctly false.
- **A browser pass was run** (anon/logged-out only, read-only, system Chrome driven by a Playwright install in `/tmp` — `package.json` untouched): the "New release" pill renders on card detail and on catalog tiles in both card and list views, is legible in dark and light, wraps to its own line at 390px without breaking the tile, and is correctly **absent** on older-set tiles in the same result set — so the date gate is live, not just unit-tested. The delta-chip overflow fix was measured over every `.db-delta-chip` on the page: 3/7 → 0/7 overflowing at 390px, 1/7 → 0/7 at 768px, desktop visually unchanged.
- **Measuring the overflow corrected its diagnosis** — it is not a mobile bug. The row sits in a grid column, so it overflowed at 390px **and** 768px while 360px was fine (the viewport drops to one column there). A `@media (max-width:900px)` rule would have been keyed to the wrong variable; the fix is intrinsic (`flex-wrap`), so the chip drops when price + gap + chip exceeds the column at any width.
- **Automated:** `tsc` clean, 1150 Vitest, 358 root Jest.

**What is NOT verified, and what this exposed.**
- **The `/collection` confidence banner has never been seen in a browser.** It is `RequireSession`-gated and the browser pass was logged-out, so the 5th segment's visual balance, its `--cd-seg-grey2` separation from the neighbouring greys in dark mode, and the caveat line's wrap at ≤900px are all unverified. This is the single largest gap. (Every segment prints its own value, so the reading does not depend on colour — the standing dataviz rule.)
- **Group 24461 `MEE: Mega Evolution Energies` still refuses, and needs a follow-up that was not built.** No release-window rule can fix it: it is an OLD group (`publishedOn` 2025-09-26) into which tcgcsv added 8 new "(30th Celebration)" energies on 2026-08-29, whose real drops are 96.9–99.0% — covering them needs `rel >= 0.99`, which would destroy unit-shift protection catalog-wide. The fix is a **product-age leg added as a UNION with the group leg** (product age *alone* would have missed the headline bug — 24722's worst offender is 107 days old) or a curated `pokemon_card_price_override` row.
- **Group 3087 `McDonald's Promos 2016` also still refuses, and that is correct** — it fails on `nulled 7 / shifted 0`, the benign all-unpriced case the acknowledge path exists for, and the relaxation deliberately does not touch the `nulled` branch.
- **A new $50,000 joke listing surfaced and was deliberately NOT actioned.** `Mew - B/RGB` (product 717609), previously frozen out, now reads **$50,000.00** with `market_cents` NULL and `low_cents == high_cents` — the exact single-listing/vanity-number signature `20261029000000` documents. Siblings `R/RGB` ($4,449) and `G/RGB` ($4,200) look plausible and each also carry a $50,000 `high`. It is a candidate for a `pokemon_card_price_override` suppress row, but wrongly nulling a genuinely ultra-rare promo is invisible harm, and this is precisely the call that table exists for an operator to make. Mitigating: the NULL `market_cents` fires the existing "Asking" pill and the set fires "New release", so the app already labels it twice.
- **The 30-day `NEW_RELEASE_WINDOW_DAYS` rests on n=2 sets.** It was measured off ME05 (chase singles ~2.5× settled at day 0, 1.31× at +5, 1.27× at +21, 1.20× at +30) because `tcgplayer_price_snapshots` only begins 2026-04-29. Re-measure once more launch windows are in the table.
- **Known residual, pre-existing:** the 16 sub-99¢ cards above display a stale delta that no longer matches their price. That is an interaction between the sub-99¢ snapshot exclusion and the delta column, not something this change caused, and none of them can reach Hot 24 (largest is $18.39 against a Hot 24 floor of ~$1,300).
- **Cleanup and the second defect are still open.** 5 polluted `portfolio_value_snapshots` rows dated ≥ 2026-09-17 need deleting (not recomputing), as do ~208 PriceCharting comps and their cached mappings on the frozen sets. Separately, the browser pass made a **catalog-wide** PriceCharting defect visible in-product (`Mewtwo ex 064/128` showing an eBay Sold of $875.00 against a $9.95 TCG price): `extractPriceChartingMatch()` takes search hit #1 unverified and does not put the card number in the query, **35.9% of cards share a `pricecharting_id` with another card**, and both of its supposed guardrails are dead — `console_name_mismatch` fires *less* on bad rows than good (75% base rate), and `admin_pricecharting_source_comparison` self-joins on a pair a unique constraint forbids, so it returns 0 rows forever and gives false assurance.

**Paper trail:** `docs/decisions/LAUNCH_WINDOW_PRICE_FREEZE.md` — including the three fixes that were measured and **rejected** (preferring sold comps in the launch window; deriving a settled price from snapshot history; a gap-aware hot-mover alert rule), which are the obvious things a future reader would otherwise try.

---

## Fuzzy catalog search — relaxation ladder, typo correction, sealed aliases, rarity routing

**Landed:** 2026-09-18 on branch `fuzzy-matching` (commits `41a1791` phase 1, `c89b8e1` phase 2, `ebaf309` phase 3, `8a339b0` phase 4, phase 5 pending). **NOT merged to `main`; the three migrations are applied to the LOCAL stack only — `supabase db push` has not been run.**

**What it does (user's view).** Catalog search stops demanding that you already know how TCGplayer spells things. Before this, the search box was a single "does the name contain exactly this string" match, so the catalog's own punctuation, word order, spelling and vocabulary were all preconditions for finding anything. Measured against the real 32,828-row catalog, all of these returned **zero results**: `mr mime` (catalog: "Mr. Mime"), `ho oh`, `type null`, `porygon z`, `pika vmax`, `elite trainer box surging`, `charizrd`, `gardevior`, `surging sparks etb`. They all work now:

- **punctuation and word order stopped mattering** — each word is matched independently on a word boundary, so you need not type the period in "Mr. Mime" or know that a sealed product's name leads with its set;
- **typos are corrected** — `charizrd` → `charizard`, `gardevior` → `gardevoir`, against a dictionary of the 4,755 distinct words that appear in catalog names;
- **sealed abbreviations are understood** — `etb` → elite trainer box, `bb` → booster box, `upc` → ultra premium collection, `pc` → pokemon center, `bnb`/`build and battle` → build & battle, `ptcg` → pokemon, `pokeball` → poke ball;
- **rarities work, by going to the right column** (phase 5) — `charizard illustration rare` went from **0 results to 4**, because the rarity words are moved out of the name search and applied to the rarity column instead of being matched against names they were never in. `illustration rare` also matches **Special** Illustration Rare, as it should; `illustration rare` on its own returns all 745 such cards. There is also a **Rarity dropdown** in the toolbar (28 catalog values with their counts) for browsing, on the dashboard and `/search` alike. Crucially, a card whose NAME contains a rarity word is untouched: `rare candy` still returns its 58 cards and no rarity filter is applied, because the search that already works is served before anything is rewritten;
- **and searches that already worked are untouched.** This is the load-bearing part. The four behaviours are tried in order of precision, and the first one that finds anything wins — so a query with an exact phrase match gets exactly the result set it got before, with none of the widening (`mew ex` stays 24 results, not 91). Nothing is relaxed for a search that is already working.

When a query is rewritten the page says so — *Showing results for "surging sparks elite trainer box" · Search instead for "surging sparks etb"* — and the second half is a control that pins what you typed. It never rewrites silently.

**Surfaces.** The dashboard catalog grid (singles **and** sealed) and both sections of `/search`; the Rarity control and rarity routing are singles-only (sealed rows carry blank / "Code Card" / "Promo" rarity, so a sealed rarity filter would be guaranteed-empty). Collection quick-add and the CSV importer were deliberately left alone. New: `card_search_alias` (public, curated, 9 sealed rows + 3 rarity abbreviations) and `pokemon_card_name_tokens` (internal, rebuilt daily by pg_cron `refresh-card-name-tokens` at 07:45 UTC), plus the anon-callable `suggest_search_tokens()` and `list_pokemon_card_rarities()` RPCs.

**How it was verified.**
- **Against the real 32,828-row local catalog, not fixtures.** The per-tier acceptance table (12 queries × 3 tiers) is an executable integration test, as is the `surging sparks etb` rescue end to end and the correction battery (18 of 18 realistic misspellings corrected; `mew` and `ex` correctly left alone).
- **Automated:** `tsc` clean; **1099 Vitest**; 343 root Jest; **52 DB-backed integration tests** across four opt-in suites (`searchTokenDictionary` 15, `searchTierLadder` 16, `cardSearchAlias` 10, `cardSearchRarity` 11). The pre-existing 3 failing integration suites (`seriesGroups`, `dealRefreshSelector`, `portfolioValuation` = 5 tests) are unrelated and unchanged.
- **Phase 5's acceptance and its regression were both measured against real rows:** `charizard illustration rare` 0/0/0 at the three name rungs → 4 once routed; `rare candy` unchanged at 58 at tier 0 with no rarity filter; `illustration rare` alone → 745. The `rare candy` case is asserted at BOTH levels on purpose — the pure matcher *would* route a bare `rare`, and the ladder is what stops it, so the test says so rather than pretending the matcher is safe on its own.
- **The acceptance test was verified adversarially** (routing disabled → it fails), so it is testing the feature and not the mock.
- **The anti-oscillation invariants were verified adversarially** — the two infinite-loop bugs this design exists to prevent were deliberately introduced and confirmed to fail the tests.
- **Security posture proven at the REST level as anon**, not just asserted in SQL: `card_search_alias` is readable and not writable; `pokemon_card_name_tokens` is not readable at all; the refresh function is not callable.
- **Query plans measured with `EXPLAIN ANALYZE`** on the real dictionary (0.13–0.19 ms index scan; the two ways the planner silently refuses the index are documented in the decision record).

**What is NOT verified.**
- **No browser pass has been run, in any of the five phases.** Phase 5 adds two things nobody has looked at: the Rarity `<select>` in the singles toolbar (including how it reads when a search routed several values into it at once), and the longer disclosure notice ("… in Illustration Rare, Special Illustration Rare").
- **Original phase 1–4 gap, unchanged:** Nothing here has been seen working in a real browser — not the rewrite notice, not its "Search instead for" control, not the styling of either, and not how the grid behaves while the ladder climbs (each rung is a refetch). This is the single largest gap.
- **All three migrations are applied to the LOCAL stack only.** Production has neither the token dictionary, the pg_cron job, the alias table, nor the rarity RPC; until `supabase db push` runs, the rescue finds nothing and falls back to the unrescued term, and the Rarity dropdown renders empty ("Any rarity" only) because its RPC does not exist.
- **`admin_search_zero_results` on production was never consulted.** The alias seed list and the 0.35 correction-similarity threshold are calibrated off locally-measured catalog data and a hand-written battery of plausible misspellings — **not off real failing searches by real users**. The zero-result log is exactly the feed for that calibration, and reading it is the first thing to do after this ships.
- The alias vocabulary is 9 rows chosen by one person; there is no alarm for a missing abbreviation, by design (one INSERT fixes it).
- **Rarity routing is not measured against real failing searches either.** Which rarity phrasings people actually type is unknown; `admin_search_zero_results` is the feed for that too.
- **The rarity abbreviation list is 3 rows** (`sir`, `sar`, `acespec`) and nothing alarms on a missing one, by design. `alt art` was measured and deliberately excluded — it already lands at tier 2 with 82 real matches ("Alternate Art" is a real TCGplayer name qualifier), so aliasing it would have overridden correct results.
- **The rarity vocabulary was measured against the LOCAL catalog snapshot.** A rarity value that exists on production but not locally is simply absent from these measurements; the vocabulary itself is a live query, so the dropdown and the routing matcher both pick it up on their own once production is read.

**Paper trail:** `docs/decisions/FUZZY_SEARCH.md` — including the two designs that were evaluated and rejected (whole-row trigram matching; result ranking), which are the obvious things a future reader would otherwise try.

## Round 2 Data Trust Audit — 2026-09-16

**What:** Read-only production data audit measuring real data trust levels across all three price sources (TCGplayer, PPT, PriceCharting), catalog coverage, deal quality, and display honesty. Identified critical live issue (66 fake deal rows on /deals), structural quality issues (83% console_name_mismatch noise), and PPT freshness regression (55% stale vs documented 1.73%).

**When:** 2026-09-16

**How verified:** Direct read-only prod queries via psql; all figures measured against live data.

**Key measurements:**
- PriceCharting: 4,111 comps, 4,110 cards rescued with no other real source, median ratio 1.16×
- PC suspicious tail: 253 >4× TCG, 165 >8×, 244 <0.25×
- 66 live PC-backed deal rows with >4× comp (13.6% of 486 PC deals) — public-facing
- 82.9% console_name_mismatch rate = era-prefix noise, not real mismatches (fix in Phase 1a)
- PPT staleness: 55% of 4,970 comps stale >21d (regression from documented 1.73%)
- Singles coverage: 27.2% real-sold, 14.8% asking-only, 57.9% no comp
- Sealed coverage: 80% have any comp, 51% PC-backed
- Deal coverage: 78.3% (up from documented 64% plateau)
- Mark Sold: 0 lifetime user_confirmed sales (community loop not yet activated)

**What is not yet verified:** Fix effectiveness — Phases 1–3 of the data-fix workstream are in progress on branch ui-data-audit; prod migration apply pending operator.

---

## Data-trust: grading-ROI asking-price cap + deal-card sold-source badge

**What it does (user's view).** Two data-trust surfaces, both applying the app's existing
asking-vs-sold honesty conventions:

1. **Grading ROI raw-cost cap.** The "is it worth grading?" panel's default raw-cost input
   no longer inflates above the TCGplayer market price when the underlying comp is an
   *asking* price (`browse_estimate`). A stale or thin asking listing used to be able to
   push the raw-cost default well above market and quietly skew every "if it grades PSA 10…"
   figure below it; real sold comps stay uncapped, and with no TCG baseline the asking value
   still stands. `GradingRoiPanel` credits the raw-cost figure's source.

2. **Deal-card sold-source badge.** Every deal card (`/deals` and the alerts `25% off` tab)
   now shows the compact sold-source badge — Sold / Est. / Observed / PriceCharting — beside
   the comp copy, the same badge the catalog grid, card-detail panel and alerts table already
   render, so a deal's three trust tiers are no longer collapsed into one undifferentiated
   number.

**Follow-up (issue #71, this change).** Tightened the deal-card badge so a null/unknown
`sold_source` renders **no badge** rather than `soldSourceMeta`'s "Legacy" fallback — the
`market_deal_finder` view gates on `is_real_sold_source`, so the case is currently
unreachable, but `DealCard` now guards on `isRealSoldSource()` explicitly so a "Legacy" badge
can't silently start firing if that SQL gate ever changes. Also fixed the badge separator (it
was appended without its own `·`, reading as a run-on) and the shared `useSignInRedirect()`
helper (it dropped `location.hash`, so a fragment target like `/settings#set-sec-plan` was
lost through sign-in — `RequireSession` already carried the hash inline since #70's `cdea31e`).

**Completion date.** 2026-09-16 (`b5acbe0`); follow-up nits 2026-09-19 (issue #71).

**Commits:** `b5acbe0` (grading-ROI cap + deal-card badge); the #71 follow-up commit.

**Surfaces it touches.**
- `listing-admin/src/gradingRoi.ts` — `rawValueCents()` caps a `browse_estimate` comp at TCG
  market (mirrors `blendUnitValueCents()`); `GradingRoiPanel.tsx` shows the raw-cost source.
- `listing-admin/src/DealCard.tsx` — sold-source badge; #71 null-source guard + separator fix.
- `listing-admin/src/authRedirect.ts` — `useSignInRedirect()` now carries `location.hash`.
- `listing-admin/src/styles.css` — `.cg-sh-loggedout-actions` gains `flex: none` (mobile row).
- Tests: `gradingRoi.test.ts`, `DealCard.test.tsx`, `authRedirect.test.ts`,
  `SiteHeader.test.tsx` (logged-out theme toggle).

**Verified.** `tsc --noEmit` clean; the affected vitest suites pass. The grading-ROI cap and
deal-badge shipped in #70's review pass; the #71 nits are unit-covered.

**NOT verified.** No rendered browser pass — specifically the logged-out theme-toggle layout
in the mobile header row (the `flex: none` tweak) and the deal-card badge/separator spacing
were not confirmed in a browser.

---

## UI Overhaul — reskin + IA reorganization (branch, not yet landed)

**Landed:** 2026-09-14 on branch `09-14-ui-overhaul` (commits `82b18a9`→ docs commit). **NOT merged to `main`, NOT `supabase db push`'d (no migrations — frontend-only), NO browser pass yet.**

**What it does (user's view).** Implements the Card Garage UI handoff (`docs/decisions/UI_OVERHAUL_PLAN.md`) as a reskin + information-architecture reorganization, not a feature cut:
- **New look:** semantic-token color system locked to the **Ink + lilac** palette (2026-09-14 operator decision — the citron/cherry candidates + the dev palette switcher were removed); new type — Bricolage Grotesque (display) + Public Sans (body) + IBM Plex Mono (numeric), self-hosted.
- **New shell:** two-row sticky header with a Cards/Sealed domain switch, an always-visible active-binder control, Cmd/Ctrl+K search; the mobile bottom tab bar is replaced by an adaptive header.
- **New Home (`/`):** domain-aware landing — real latest release, binder-scoped collection snapshot, a 4×6 Top 24 carousel (dots/keyboard/swipe/reduced-motion + expandable price evidence), discovery links, and prominent affiliate partner offers.
- **New discovery:** `/sets` set directory (Latest/Upcoming/Past) drilling into the filtered grid + checklist; the browse grid moved off `/`. `/search` gained shareable URL state.
- **Research:** card detail gains tabs (Price history / Sales / Grading), price-history 7/30/90/180 + full-series ranges, sealed "Copies" terminology (grading hidden for sealed), object-fit artwork, explicit affiliate disclosure.
- **Collection/binders:** reskin, an additive Raw/Graded holdings filter, and a fix so an archived-but-public binder returns the unavailable state (never renders holdings).
- **Alerts:** reskinned; dollar alerts fully functional, a "% coming soon" control that is disabled (no backend — deferred).

**Deliberate feature removals:** mobile bottom tab bar; `/` as a browse grid; free-scroll Hot 24 (→ paginated carousel, collapse toggle dropped); all-research-visible-at-once (→ tabs).

**Verified:** `tsc --noEmit` clean; **956 vitest passing**; `vite build` succeeds — at each of the 8 phases. Citron (default palette) passes WCAG AA on all core color pairs, light + dark.

**NOT verified / open:** no rendered browser pass (Chrome unavailable in-session); palette **locked to Ink + lilac** (citron passed WCAG AA in code; lilac's per-pair contrast should be re-confirmed in-browser); sealed Home shows "Notable sealed products by value" rather than a Top 24 (no trustworthy sealed price-movement source — operator to confirm treatment); residual legacy `--pk-blue-*` in deep card-detail body rules still shows in the legacy-light theme only (dark canonical unaffected); populated-account/mobile/keyboard flows want a manual pass. Backend deferrals (per plan): alert pause/resume + % threshold/baseline, lot-decrement policy, graded-binder rule, Free-tier limit re-verification — all left at current behavior pending operator decisions.

---

## PriceCharting — data-confidence flags + cross-source comparison view

**What it does (operator's view).** Two new tools for verifying PriceCharting matches:

1. **Card-number mismatch flag.** When PriceCharting's `product-name` encodes a card number
   (e.g. `"Charizard #25"`) that does not match the primary part of our catalog's
   `card_number` (e.g. `4/102`), the mapping row is flagged `card_number_mismatch = true`.
   Not a refusal — the value is still stored and the flag is the queryable handle for an
   operator verification pass. Leading zeros are stripped so `"004/102"` matches `"#4"`.
   Absence of a number on either side = `false` (no signal, not a mismatch). Logged as
   `[pricecharting_card_number_mismatch]` each time it fires.

2. **Cross-source agreement view.** `admin_pricecharting_source_comparison` surfaces every
   card/finish where both PPT and PriceCharting comps exist, showing the ratio
   `pc_ppt_ratio` and a `divergent` flag (outside [0.5, 2.0]). Sorted divergent-first,
   then by absolute dollar spread. Operator-only (invariant #8). Joins all mapping-table
   flags (`low_confidence`, `console_name_mismatch`, `card_number_mismatch`) so a single
   query surfaces the full data-quality picture for cross-source divergences.

**Completion date.** 2026-09-10.

**Commits:** `0b0f358`

**Surfaces it touches.**
- Migration `20261056000000` — adds `card_number_mismatch boolean NOT NULL DEFAULT false` +
  partial index to `pokemon_card_pricecharting_id`. (Note: `console_name` and
  `console_name_mismatch` land from `20261053000000`; this migration deliberately does not
  recreate them.)
- Migration `20261057000000` — creates `admin_pricecharting_source_comparison` view.
- New pure exports in `pokemon_price_charting.ts`:
  `extractPriceChartingCardNumber()` and `cardNumberMatchesProductName()`.
- `market_sold_comps_ingest_card.ts` — computes and stores `card_number_mismatch` in the
  mapping table upsert on every new-search pass.
- `__tests__/listingPipeline/pokemonPriceCharting.test.ts` — new cases for the two
  pure functions (number extraction + match logic including leading-zero normalisation).
- `__tests__/listingPipeline/priceChartingFallback.test.ts` — `SEARCH_HIT_WRONG_NUMBER`
  fixture + assertion that a mismatch flag is set but the value is still returned.

**Three decisions worth knowing.**
1. **Not a refusal.** A card-number mismatch sets the flag and logs the event; the value
   is stored. Same posture as `low_confidence`. A flag is what makes a verification pass
   possible; a refusal would just silence the signal.
2. **Absence = no signal = false.** If PriceCharting's product-name has no `#N` token, or
   our catalog has no card number, we have no information — that is correctly recorded as
   `false`, not as a positive mismatch.
3. **Cross-source view joins `card_type`, not `finish`.** `market_sold_comps` stores the
   finish in the `card_type` column; the build plan said `finish` — the migration uses the
   correct column name.

**How it was verified.** `npm test` — 343 passing, including the new pure-function and
fixture tests. `npx tsc --noEmit` clean in `listing-admin`.

**What is NOT verified.**
- **Migrations are unexecuted.** Neither `20261056000000` nor `20261057000000` has been
  applied via `supabase db push`.
- **No live data has flowed through the mismatch detection.**

---

## PriceCharting improvements: 1-call path, 15 k/day budget, set-mismatch flag

**What it does (user's view).** Three improvements to the PriceCharting integration on top of
the 2026-09-09 initial ship. The changes are invisible to most users but increase the depth of
coverage and the quality of the operator's audit trail:

1. **1-call path on first pass.** Resolving a card's PriceCharting id (the search call) and
   reading its price are no longer two round trips. The `/api/products` search response already
   carries `loose-price`; the code now extracts it there and skips the second `/api/product`
   fetch on a card's first encounter (subsequent passes were already one call).

2. **15 k/day budget.** The 500-call daily cap was a conservative hold at initial ship; it is
   now raised to 15,000. That is still far under the vendor's 86,400/day rate limit and leaves
   the integration room to reach unmapped cards without throttling.

3. **Set-mismatch detection.** The mapping row now stores **`console_name`** (PriceCharting's
   set identifier, e.g. `"Pokemon Neo Destiny"`) and **`console_name_mismatch`** — `true` when
   the PriceCharting console-name differs from our catalog's `card_set` after stripping the
   `"Pokemon "` prefix. A mismatch means the top-1 search result is likely the wrong printing
   of the card. Like `low_confidence`, this is a flag for the operator verification pass, not a
   refusal; the price is still stored and used.

Also shipped this branch (prior to the improvements above): **`20261051000000`** exempts
`source = 'pricecharting'` from the `sold_comp_ratio_ok` ratio gate in `market_deal_finder`.
Vintage ungraded values legitimately sit below TCGplayer (raw market vs. graded/high-end
demand), so the gate would reject exactly the tail PriceCharting exists for. This resolves open
item (a) in the prior entry.

**Completion date.** 2026-09-10.

**Commits on this branch.** `678c2ae` (1-call fix + budget cap), `b1225de` (console_name +
mismatch flag), `702b256` (ratio gate exemption), `860d1a3` (PPT empty-result no-block fix),
`1e22e45` (docs).

**Surfaces it touches.**
- `supabase/functions/_shared/listing/pokemon_price_charting.ts` — `PriceChartingMatch` gains
  `loosePriceCents` and `consoleName`; `extractPriceChartingMatch()` extracts both; new exported
  pure function `consoleNameMatchesCardSet()`.
- `supabase/functions/_shared/listing/market_sold_comps_ingest_card.ts` —
  `tryPriceChartingSoldFallback()` uses `loosePriceCents` from the search result on first pass
  (one API call, not two); upsert now stores `console_name` and `console_name_mismatch`.
- Migration `20261051000000` — `market_deal_finder` exempts `source = 'pricecharting'` from the
  ratio gate; view restated.
- Migration `20261052000000` — budget column default 500 → 15,000; `consume_pricecharting_call()`
  restated with `coalesce(…, 15000)` fallback; invariant #9 revoke/grant re-asserted.
- Migration `20261053000000` — `console_name text` + `console_name_mismatch boolean NOT NULL
  DEFAULT false` on `pokemon_card_pricecharting_id`; partial index
  `idx_pricecharting_id_console_name_mismatch` for the verification pass.

**How it was verified.** `npm test` (root Jest) — 329 tests passing, including 30 shared-client
cases and 15 fallback-leg cases. 1-call behavior is asserted by a test that provides only one
fetch mock and confirms exactly one RPC budget call. The `console_name_mismatch=true` path is
tested end-to-end (search with a wrong-set hit → upsert flag, log line, price returned). Both
migrations applied to prod.

**What is NOT verified.**
- The `console_name_mismatch` flag has not been spot-checked against live mapping rows. Rows
  minted before `20261053000000` have `console_name_mismatch = false` (default) even though they
  were not evaluated — only new searches set the flag.
- The 1-call saving has not been measured in live traffic; the behavior is covered by tests only.
- Open from the prior entry: **(b)** `/deals` defaults its "Comp confidence" filter to "2+ sales",
  which an unknown count cannot satisfy — PriceCharting deals appear only at the
  "Any / not published" setting.

---

## PriceCharting — a second real-sold price source

**What it does (user's view).** Cards that had no eBay sold price at all can now show one.
Vintage chase cards, Worlds/staff/prerelease promos, error cards and Professor-Program
rewards — the tail our existing sold vendor structurally misses — get an ungraded market
value sourced from PriceCharting, an aggregator of eBay sold and auction-house sales. The
number carries its own **"PriceCharting"** badge everywhere it appears, never folded into
"eBay sold", and it deliberately shows **no sale count**, because PriceCharting publishes
none. It counts as a real sold price: it can back a deal and it can trigger a sold-price
alert.

**Completion date.** 2026-09-09.

**Why.** Every recent data-trust fix hit the same wall: real-sold *supply*, not query quality
or throughput, is the binding constraint. Two measurements settled it — re-running 388
high-value cards after fixing the eBay search query produced **12** real sold comps, and a
24-card clean-name enqueue produced **0**. More enqueuing cannot manufacture data the
vendors do not have. A hard sample of 12 cards our PPT leg returned nothing for found ~10
covered on PriceCharting with real ungraded values. Full evidence:
`docs/PRICECHARTING_FEASIBILITY_SPIKE.md`.

**Surfaces it touches.**
- New shared Deno client `supabase/functions/_shared/listing/pokemon_price_charting.ts`
  (`/api/products` search + `/api/product` fetch; fail-soft when `PRICECHARTING_API_KEY` is
  unset).
- New fallback leg `tryPriceChartingSoldFallback()` in
  `_shared/listing/market_sold_comps_ingest_card.ts`, third in the chain
  (observed → PPT → **PriceCharting** → Browse). Invariant #1 holds: the queue worker is
  still the only writer of `market_sold_comps`.
- Migrations `20261048000000` (mapping table `pokemon_card_pricecharting_id`),
  `20261049000000` (`pricecharting_api_budget` + `consume_pricecharting_call()`, 500/day),
  `20261050000000` (`is_real_sold_source()` gains `'pricecharting'`; `sample_size` made
  nullable; `market_deal_finder` + `due_sold_threshold_alerts()` widened accordingly).
- Honesty layer: `listing-admin/src/soldCompSource.ts` (badge, description phrase, trust
  tier, `REAL_SOLD_SOURCES`), plus the null-count handling that rippled into `CatalogGrid`,
  `CardPricingPanel`, `AlertsTable`, `DealCard`, `useDealFinder`, `usePortfolioValuation`,
  `collection/HoldingsList`, `collection/sealedMetrics` and the alert email composer.

**Three decisions worth knowing.**
1. **The write guard is bypassed on purpose.** PriceCharting values legitimately diverge
   4–20× from TCGplayer on vintage (Shining Charizard raw: PriceCharting $1,368 vs our TCG
   $6,166). Running them through the TCG-ratio guard would have silently rejected exactly
   the tail the source was bought for — and the failure would have looked like "PriceCharting
   has no coverage". The only value gate is an integer plausibility bound.
2. **`sample_size` is NULL, not 0 or 1.** `0` already means "we looked and there were no
   sales" throughout this codebase, and `1` would fabricate a sale. The column was made
   nullable so "the source publishes no count" is representable, and every
   `sample_size > 0` predicate that meant "not a placeholder" moved to
   `is distinct from 0`.
3. **One price, one finish.** PriceCharting has no finish concept, so its single number is
   written to one target finish (Holo if the card has a holo printing, else Normal) and
   every other finish is skipped before any API call.

**How it was verified.** `npm test` (root Jest) — 320 tests including 24 new shared-client
cases and 14 new fallback-leg cases, one of which asserts the TCG-ratio write guard is
**never** called on this path. `npx vitest run` in `listing-admin` — 899 tests, including new
badge / description-phrase / sample-label cases. `npx tsc --noEmit` in `listing-admin` is
clean.

**What is NOT verified.**
- **No migration has been applied.** All three are unexecuted SQL; `supabase db push` is a
  manual operator step.
- **No live PriceCharting API call has been made from this code.** The client was written
  against the documented + probed response shapes and is exercised only against fixtures.
  The subscription/token also has to exist before anything runs — the leg is inert without
  `PRICECHARTING_API_KEY`.
- **No coverage measurement against the real tail.** The spike's §8.6 ("how many of the 326
  uncomped cards gain a value, and how close to reality") is the one build item deliberately
  left open; it needs live data.
- **No browser pass.** The "PriceCharting" badge, the missing sale-count line, and the deal
  card's shortened caption have not been looked at in a browser.
- **Two follow-on operator decisions are open, not oversights.** (a) A PriceCharting comp far
  from the TCGplayer price still renders dimmed as "under review" and is excluded from
  `/deals` by the existing `sold_comp_ratio_ok` gate — i.e. the divergent vintage tail is
  stored and shown, but flagged. (b) `/deals` defaults its "Comp confidence" filter to
  "2+ sales", which an unknown count cannot satisfy, so PriceCharting deals appear only at
  the "Any / not published" setting.

---

## Collaborative binders (collect-with-friends)

**What it does (user's view).** Users can create named binders (up to 5 free / 10 paid) and
invite other users by email to collaborate. Invited users receive an email with a one-click
accept link (`/accept-invite?token=`). Once accepted, all members can add and view cards in
the shared binder. Owners can rename the binder, set it public or private, archive it, remove
collaborators, and transfer ownership. The active binder is selected from a dropdown in the
"My Collection" header menu.

**Completed:** 2026-09-05

**Commits:** `cd12b42` (schema M0–M4 + frontend primitives), `665d3bd` (M5 RPCs + M6 pruning +
hooks), `9023ece` (collection-invite Edge Function), `d83ef8e` (UI: BinderSwitcher,
BinderManagePanel, AcceptInvitePage), `9a4d3d9` (CLAUDE.md + AGENT_STATUS docs)

**Surfaces touched:** 7 migrations (20261033000000–20261039000000), `collection-invite` Edge
Function, `useBinder.ts`, `useMyCollections.ts`, `useCollectionCapabilities.ts`,
`activeCollection.ts`, `BinderSwitcher.tsx`, `BinderManagePanel.tsx`, `AcceptInvitePage.tsx`,
`SiteHeader.tsx`, `CollectionPage.tsx`, `App.tsx`, `main.tsx`, `styles.css`, `supabase/config.toml`

**How it was verified:** `supabase db push` applied all 7 migrations to prod. Prod state
confirmed: 5 personal collections (1:1 with auth users), 5 owner rows in `collection_members`,
3 pg_cron jobs registered (expire invites, prune transfers, prune throttle). Edge Function
deployed. Frontend pushed to main; Vercel deploy triggered. `RESEND_API_KEY`,
`PUBLIC_APP_URL`, and `INVITE_EMAIL_FROM` secrets set — invite emails are live, not stub.

**Not verified:** No browser pass run. The following are explicitly deferred to later
milestones: public-binder read UI for non-members, per-collaborator sub-cap enforcement,
and the lots-privacy decision for public binders (lot `price_cents` is currently readable by
public-binder visitors per M3 RLS — flagged in migration header).

---

## In-app "Send feedback" button → GitHub issue

**What it does (user's view).** A small floating "Feedback" button sits in the
bottom-right corner of every page (mirroring the Mimir desktop app's feedback
widget) — logged out or signed in. Clicking it opens a modal: pick a type (Bug /
Feature / Improvement / Other), optionally describe what happened, and hit Send.
It files a GitHub issue in the app's repo labeled by type plus `user-feedback`, so
the operator sees it without the reporter needing a GitHub account. A collapsible
"Attached diagnostics — no keys or secrets" section tells the reporter exactly
what's included (page, browser/OS, screen size, language, timezone, app version,
and plan tier if signed in) — never an email, name, or account id.

**Completed** 2026-09-01 · commits `a02dd1b` (feature) + `a0e959f`
(agent-status/docs) · built via the Agent-Teams workflow (lead + two ICs).

**Surfaces.** `supabase/functions/report-issue/index.ts` (new Edge Function,
`verify_jwt=false`), `supabase/migrations/20261032000000_feedback_submission_throttle.sql`
(new `feedback_submission_throttle` table + `consume_feedback_submission()` /
`prune_feedback_submission_throttle()` RPCs + daily pg_cron prune), `supabase/config.toml`.
`listing-admin/src/FeedbackButton.tsx` (new, +`FeedbackButton.test.tsx`),
`ui/icons.tsx` (`IconFeedback`) + `ui/index.ts`, `App.tsx` (`FeedbackGate`, +
`App.test.tsx` stub), `styles.css` (`cg-fb-*` block), `vite.config.ts` +
`vite-env.d.ts` (`__APP_COMMIT__` build-SHA define). Docs: `CLAUDE.md`,
`docs/OPERATIONS.md`, `docs/DATABASE.md`, `docs/FRONTEND.md`,
`docs/DATA_RULES_INVENTORY.md`, `.github/AGENT_ISSUE_RESOLVER.md`.

**Verified.** `tsc --noEmit` clean; Vitest 23/23 on the affected files (873/873
on the full listing-admin suite, run by the frontend IC); `deno check` clean on
the function. **Live prod smoke test post-deploy:** an anon POST to the deployed
function filed a real GitHub issue (#13) with labels exactly `[bug, user-feedback]`
— confirmed **no `agent-ready`** ever reaches GitHub — and an invalid `type`
correctly returned 400; the test issue was closed. Migration applied via
`supabase db push` (confirmed the only pending migration beforehand); function
deployed via `supabase functions deploy report-issue`; the 5 GitHub labels
(`bug`/`feature`/`enhancement`/`question`/`user-feedback`) were created/confirmed
in the repo before landing.

**Not verified / honest scope.** No cross-browser/cross-device/theme manual pass
of the modal itself — only the smoke-tested request path was exercised live. The
fail-soft `mode:"stub"` branch (returns 200 without filing an issue when
`GITHUB_ISSUE_TOKEN`/`GITHUB_ISSUE_REPO` are unset) is covered by the function's
logic and by the frontend's "treat stub like success" UI path, but was not
exercised against the *live* deployment, since the operator's GitHub secrets were
already set before the first prod call. The anon per-IP throttle
(`consume_feedback_submission`, salted-hash keyed) was smoke-tested for
allow/deny behavior locally, not load-tested for abuse at scale. Issue body
Markdown rendering was eyeballed on one real issue, not exhaustively checked
against GitHub's renderer.

---

## eBay sold-search: strip TCGplayer name qualifiers for high-value singles

**What it does (user's view).** High-value vintage/promo/staff singles that carry TCGplayer print-run
qualifiers in their name — "(National Championships) [Staff]", "(Box Topper)", "(Prerelease)" — used
to return **zero** eBay sold data, because those qualifier words are printed by TCGplayer but never
appear in eBay listing titles, so ANDing them into the search made every query unmatchable. 72% of
the 388 uncomped ≥$50 singles carried one. The singles sold-search query (and the user-facing "View
sold on eBay →" link) now strips `(...)` and `[...]` qualifiers, so these cards get a working search,
an asking-price Browse estimate, and better BIN-crawl matching. The strip is **search-text-only** —
`variantExclusions()` still reads the unstripped name/set, so a card whose own identity is
`(Prerelease)` still admits prerelease listings while a base card still excludes them. Sealed stays
bracket-only on purpose (a sealed product's parentheses are language/edition markers buyers search
on, e.g. "(Japanese)").

**Completed** 2026-08-29 · commits `1caaf89` (fix) + `5b74d19` (docs) · re-scoped from
POST_LAUNCH / uncomped-cards work.

**Surfaces.** `supabase/functions/_shared/listing/market_comps.ts` (`stripNameQualifiers()`, applied
in `baseQuery` before the number strip), `listing-admin/src/ebaySoldSearchUrl.ts` (mirror, kept
import-free so public-pages' build is unaffected). No migration. New tests:
`__tests__/listingPipeline/marketCompsQualifiers.test.ts` (14) + a mirror block in
`ebaySoldSearchUrl.test.ts` (+11).

**Verified.** tsc clean; root jest 282/282 (incl. the new qualifier suite); listing-admin vitest
green; CI `deploy-functions` succeeded (the new query builder is live). The 388 high-value cards were
re-enqueued via `market_sold_force_enqueue()` (504 queue rows / 388 distinct). **Measured after the
worker drained (2026-08-30):** of the 388 → **12 gained a real sold comp, 50 got an asking estimate,
326 stayed empty.** The 326 are genuine listing-absence (staff/prerelease/exclusive one-offs with no
active eBay listings), not query failures — this confirms the real-sold gap here is a **structural
data floor**, not a throughput or query bug.

**Not verified / honest scope.** The fix feeds the Browse *asking* estimate (`browse_estimate`) and
the "View sold on eBay" link — **not** the PPT real-sold path, which is keyed on
`tcgplayer_product_id`, not the text query. So the realistic win is "empty → honestly-badged asking
estimate + a working sold-search link" for high-value cards, not a real-sold surge. Real-sold depth
is moved only by external data (POST_LAUNCH_TODO #2, eBay Marketplace Insights). A documented residual
stays out of scope: a number embedded in the *name* in a different format than `card_number` ("9/12"
vs "009/012", "H1" vs "H01") survives the strip — number-format normalization is a separate follow-up.

---

## Mobile/tablet iconography + tap-target pass

**What it does (user's view).** On phones and tablets, space-pressured text controls become clear
tap-icons, and the small existing icons grow to a comfortable touch size. The catalog "Import CSV"
button is an upload icon, "Reset all filters" is a ↺, pagination is ‹ ›, the card-detail "Catalog"
back link is a back-arrow, and the Hot 24 "Hide" text is just its caret. In Alerts the +ADD / EDIT /
CLOSE chips become + / pencil / ×; in Settings, Edit / Change / Upload / Remove and Show/Hide
password become pencil / upload / trash / eye icons; modal Close/ESC are ×; lot rows show a
pencil/calendar beside the price/date. Meaning-bearing labels stay as text (View on eBay, Mark sold,
Save, Market/Low/High, Delete account, plan CTAs). Every converted icon keeps its accessible name via
`aria-label`, so screen readers and `getByRole(name)` are unaffected.

**Landed.** 2026-08-29, commit `b775118` (frontend-only — no migration/Edge/db push; Vercel deploys).

**Surfaces.** Dashboard/CatalogGrid, Search, Card detail, Deals, Alerts (+`alerts/*`), Settings
(+`settings/*`), and the root lot editors (`CollectionQuantityStepper`, `LotLineList` via CSS,
`CollectionCsvImportModal`). New shared `listing-admin/src/ui/icons.tsx`; one `styles.css`
`@media (max-width:900px)` tap-target block (desktop >900px unchanged).

**Verified.** `tsc` clean; Vitest 62 files / 852 tests green (the two pagination test queries were
updated to role-name). Lead browser pass via a same-origin 390px/768px iframe (window resize was
broken in the environment — a tiling WM locked the Chrome window), LIGHT + DARK: Import CSV upload
icon, Hot 24 caret, card-detail back/share at 44px, inline tile steppers measured 36×36 with a 30px
gap (no overlap), eBay ↗ enlarged.

**Not verified.** The AUTH-only surfaces (Settings, Alerts, the lot pencil/calendar glyphs) are
code-reviewed + test-green but NOT browser-eyeballed — they require login (password entry is a
prohibited action for the agent), and the operator elected to eyeball them on their own session. A
few dense tap targets can't reach a full 44px without overlapping their neighbor and land at 32–40px
by design. The `collection/**` module controls (Import / +Add cards, primitive steppers) were
shipped in a Phase 2 follow-up (2026-08-30): CollectionPage / CollectionChrome / HoldingsList /
HoldingsToolbar Import & "+ Add cards" → upload / plus icons; the collection chips + primitive
steppers already inherited Phase 1's ≤900px ≥44px sizing. Phase 2 is likewise browser-unverified
(the `/collection` page is auth-gated) — code-reviewed + test-green (852/852).

---

## "Market-priced" value-confidence tier

**What it does.** Fixes a framing problem on `/collection` that made a normal portfolio look mostly
made up. TCGplayer's market price is a real transaction-derived figure (TCGplayer's own average of
recent sales there) and covers **99.4% of priced singles**, but only ~34% of singles have an eBay
sold comp — and the old confidence banner filed every TCGplayer-market-priced holding under
**"Estimated"**, so the *"% backed by real sold data"* headline read in the single digits and the
receipt literally called a real market price *"not a record of sales."* The banner now has a fourth
band — **Sold comps / Market-priced / Estimated / Stale** — so a holding priced from the TCGplayer
market price reads as a *real market price*, distinct from an eBay sold comp (**"Market-priced"**) and
from genuine guesswork (asking-only / no-price / graded raw floor, which stay **"Estimated"**). The
headline is now *"backed by real market prices — eBay sold comps or the TCGplayer market price"*, and
no copy anywhere calls a TCGplayer figure an eBay sale.

**Completed** 2026-08-29 · commit `644c4b7`.

**Surfaces.** `listing-admin/src/collection/collectionMetrics.ts` (the `market` band in
`confidenceBandFor`, `valueConfidence` gains `marketCents/marketPct` + `backedCents/backedPct`),
`ValueConfidenceBanner.tsx` (4-segment bar + reframed copy), `HoldingsList.tsx` / `sealedMetrics.ts`
(per-holding + sealed copy), `usePortfolioValuation.ts` (descriptive `PortfolioLine.tcgBasis`),
`tcgFinishScope.ts` (new `tcgPrimaryBasisForFinish` / `tcgCardLevelPriceBasis` — the tri-sync
`tcgplayerActiveFinishes()` is untouched), `styles.css` (theme-aware `--market` swatch/segment),
`CollectionPage.tsx` (empty-state copy).

**Verified.** tsc clean; vitest 852/852 (incl. new `ValueConfidenceBanner.test.tsx`,
`tcgFinishScope.test.ts`, +10 in `collectionMetrics.test.ts`); root jest 282/282. A test pins the
`tcgBasis` label to the actual price source across 8 card shapes × 3 finishes, so a label can never
name a field the number didn't come from. **Browser pass on prod 2026-08-30 (LIGHT + DARK): PASS** —
the four-segment confidence bar renders with the `--market` swatch legible in both themes, the
headline read **72% backed by real market prices** (vs the old ~2% under the pre-fix framing), the
Market band showed $5,577 / 69% in a distinct purple, the receipts copy is honest, and the Stale band
still registers meaningfully at 19%.

**Not verified.** Two deliberate, revertable judgment calls stand: a **"market" line is never
"stale"** (a stale comp under a fresh TCG price rests on the fresh price, so the Stale band shrinks
close to zero), and the **`legacy` card-level basis counts as market-backed** (its market-vs-asking
origin is unrecorded; matches the app's silence-on-unknown convention). `soldCompDrivesValue()` now
mirrors `blendUnitValueCents()` and must change with it.

---

## Mark sold on the card-detail Active eBay Listings panel

**What it does.** Adds the "Mark sold" affordance to the one surface that lists a card's active eBay
BIN listings but never had it — the card detail page's "Active eBay Listings" panel. A signed-in user
who knows a listing sold can now assert it there (the control corroborates via a getItem call and,
when the listing has ended, records a user-confirmed sale that seeds a real sold comp); a logged-out
click opens the sign-in prompt. The control already lived on deal cards and alert rows; this closes
the POST_LAUNCH_TODO #1 discoverability gap. Its ground-truth value is post-launch (it needs real
users).

**Completed** 2026-08-29 · commit `18a063e` · POST_LAUNCH_TODO #1.

**Surfaces.** `listing-admin/src/binListing.ts` (`LinkedBinSample` now carries `ebay_item_id`, which
`allLinkedBinSamples` previously dropped), `ActiveListingsPanel.tsx` (renders `<MarkSoldControl
variant="inline">` per BIN row), `CardDetailPage.tsx` (threads `session` + `cardId`). No migration,
no Edge change — it routes through the existing `market-listing-mark-sold` function, so the
sold-comp single-writer invariant is unchanged.

**Verified.** The item id is byte-identical to what the deal path sends and what the Edge fn
URL-encodes, so no normalization was needed. tsc clean; new `binListing.test.ts` +
`ActiveListingsPanel.test.tsx` green; the existing DealCard/AlertsTable surfaces are unaffected.
**Browser pass on prod 2026-08-30: PASS** — the "Active eBay Listings" panel renders a MARK SOLD
control per BIN row (verified on Umbreon ex 161/131, all 5 listings, each carrying the control beside
"View on eBay").

**Not verified.** Real end-to-end "mark sold → comp appears" is post-launch (it needs a genuinely
ended listing and a real user to assert the sale).

---

## Portfolio total: cap asking-priced lines at TCG + graded slab confidence signal

**What it does.** Two honesty fixes to the `/collection` portfolio value (Data-Trust audit item #4).
(1) An eBay *asking* price — what live sellers want, which runs materially above what things
actually sell for — can no longer inflate your collection's total. When a card's only comp is a
`browse_estimate` (asking) value, it is now **capped at the card's TCGplayer market price**, so one
over-priced listing can't push the number up; real sold comps are still free to exceed TCG (genuine
demand does). (2) Graded slabs now carry an honest **confidence signal** instead of every slab
reading "estimated": a slab backed by a fresh, well-sampled graded-sales aggregate shows as **real**
sold data in the value-confidence banner, an old one as **stale**, and a raw-floor guess (no graded
sales at that grade) stays **estimated**.

**Completed** 2026-08-29 · commit `abad0f2` · Data-Trust audit item #4 (2 of 3 options; the operator
declined a secondary "estimated sale value" figure and a hero-number caption).

**Surfaces.**
- `listing-admin/src/usePortfolioValuation.ts` — new `blendUnitValueCents(tcg, sold, source)` (the
  singles/sealed line blend; `combineUnitValueCents()` retained for the graded raw-floor blend and
  `CatalogGrid` tiles, both deliberately uncapped) + `PortfolioLine.gradedTrust {saleCount, updatedAt}`.
- `listing-admin/src/soldCompSource.ts` — new `isAskingSource()` (only `browse_estimate`; narrower
  than `!isRealSoldSource`, so a null/legacy source is left uncapped rather than suppressed on a guess).
- `listing-admin/src/collection/collectionMetrics.ts` — graded branch in `confidenceBandFor()` +
  `GRADED_CONFIDENCE_MIN_SALES` (3).
- `listing-admin/src/collection/ValueConfidenceBanner.tsx` — receipts copy (asking-cap sentence +
  graded-sold in the "Real solds" note).
- `supabase/functions/portfolio-snapshot/index.ts` — mirrors the cap (added `source` to its
  `market_sold_comps` select + sync copies of `blendUnitValueCents`/`isAskingSource`) so the daily
  snapshot equals the live hero total.

**Verified.** listing-admin Vitest **802/58 green** (+11 new cases: 6 `blendUnitValueCents`, 1
`isAskingSource`, 4 graded-band); `tsc --noEmit` clean. **CI green + deployed** (`deploy-functions`
succeeded on the push, so the `portfolio-snapshot` cap mirror is live; local `deno check` is blocked
by a pre-existing unrelated npm-dep resolution error that reproduces on untouched sibling functions,
`deno lint` parses clean). **Browser pass on prod `/collection` 2026-08-29 (logged-in, PRO tier):
PASS** — value-confidence banner + Real/Estimated/Stale bands render, BOTH receipts copy edits are
live and correct (the asking-cap sentence, and "recent graded-sale records" under Real solds), the
account's one no-data graded slab floors to $0 and buckets as *estimated* without crashing, per-row
trust glyphs (thin/fair/strong) render across 236 rows, and there is no error banner (clean
end-to-end paint).

**Not verified.** Two account-specific paths were not exercisable on the test account (both are
logic-covered by the unit tests): the graded-**real** band never lit up (the account's one slab has
no graded sold data → $0 → estimated), and a *visibly*-capped asking line can't be shown in the UI
(no counterfactual is on screen). **Known transient:** the cap changes stored snapshot history going
forward only — past `portfolio_value_snapshots` rows keep their pre-cap totals, so an asking-heavy
live hero may sit slightly under the most recent snapshot point until the next daily (21:05 UTC) run.

---

## Acknowledging a known-benign failed catalog group (so the digest WARN stays meaningful)

**Completed 2026-08-26.** Migration `20261027000000_tcgcsv_failed_groups_ack.sql`; AdminPage
failed-groups panel (`listing-admin/src/AdminPage.tsx`); DB-integration test
`__tests__/integration/tcgcsvFailedGroupsAck.integration.test.ts` and its psql companion
`__tests__/integration/tcgcsvFailedGroupsAck.digest.sql`. Closes the last of the "Card Garage Data
Trust" audit's item-#5 durability gaps. **LIVE — committed to `main` (`6f52039`) and applied to
production via `supabase db push` 2026-08-26.** Prod apply verified read-only: `20261027000000` in
the applied-migration history, all four `acknowledged_*` columns present, both RPCs present, and the
grant posture correct (anon has no EXECUTE on either RPC, `authenticated` does, `run_data_health_digest`
stays non-executable by `authenticated`).

### What it does

When a TCGplayer catalog group fails its nightly ingest, it is recorded in
`tcgcsv_ingest_failed_groups` and the daily data-health digest raises a `catalog_failed_groups`
warning. That row clears only when the group next ingests successfully — so a group that fails for
a *standing* reason (a set TCGplayer's feed permanently dropped, or a legitimately all-unpriced
group that trips the price-plausibility gate) parked the same warning in the digest every single
day, forever. A warning that is always there is a warning nobody reads, and it hides the next real
catalog failure behind it.

An operator can now **acknowledge** such a group from the `/admin` failed-groups panel. The
acknowledgement is *pinned to the exact error that was judged*: the row stops counting toward the
digest warning, but if the group later fails a **different** way, the pin no longer matches and the
group re-enters the warning on its own. There is an **Un-ack** button to reverse it.

Acknowledged is deliberately **not** deleted or auto-expired: the row stays in the table, stays
listed in the admin panel (visually de-emphasised, marked "✓ acknowledged"), and stays retryable by
the retry job. If the group recovers, the ingest deletes the row entirely — so a group that
recovers and then fails again comes back as a fresh, *un*acknowledged warning.

### Surfaces

- **Migration `20261027000000`** — four ack columns on `tcgcsv_ingest_failed_groups`
  (`acknowledged_at` / `_by` / `_note` / `_error`, where `_error` is the pin); the operator-only
  RPCs `acknowledge_failed_catalog_group(p_group_id, p_note)` and
  `unacknowledge_failed_catalog_group(p_group_id)` (SECURITY DEFINER with an internal
  `profiles.is_operator` check and no role fallback, `authenticated` EXECUTE kept — the same
  invariant-#9 client-surface exception as `review_sold_comp`); and a full restate of
  `run_data_health_digest()` in which `catalog_failed_groups` counts **unacknowledged rows only**,
  the WARN text points at the ack affordance, each sampled row carries an `acknowledged` flag with
  unacked sorted first, and a new `catalog_failed_groups_acknowledged` metric is appended.
- **`listing-admin/src/AdminPage.tsx`** — an "Ack" column on the failed-groups table, the count
  badge switched to the unacknowledged count (matching the WARN) with a muted "(N acknowledged)"
  beside it, and a one-line explanation of what acking does.
- **`listing-admin/src/failedGroupAck.ts`** — the "effectively acknowledged" pin predicate
  (`acknowledged_at != null && acknowledged_error === last_error`) extracted to a pure,
  dependency-free helper so it has always-on CI coverage; AdminPage and the DB-integration test both
  import it, so the TS side has a single source of truth that mirrors the SQL `is not distinct from`
  predicate.
- **No change to the ingest function**, deliberately: `recordFailedGroup()` upserts a fixed column
  set that excludes the ack columns, so PostgREST preserves them across a nightly re-failure by
  construction. This is asserted by a test rather than assumed.

The design is a direct copy of the 2026-07-08 sold-comp outlier review mechanism
(`20260721000000`), including the expiring pin and the "count only unacknowledged, trend the
acknowledged separately" metric split.

### How it was verified

- **DB-integration test, 11 cases, run green against a local Supabase stack** (opt-in via
  `RUN_DB_INTEGRATION_TESTS=1`; never runs under plain `npm test`/CI): anonymous callers hold no
  EXECUTE at all; a signed-in non-operator holds EXECUTE and is still refused by the function body;
  the table stays operator-only to read; an unknown group raises; acking pins the current error and
  stamps the operator; the pin expires when the error changes and re-acking re-pins; un-acking
  clears all four columns; **the ack survives the ingest's exact upsert call** and is dropped along
  with the row when the group finally ingests cleanly; and an operator can read every ack column
  back through PostgREST with the admin panel's select list.
- **The digest half was verified through psql as `postgres`, inside a transaction that was rolled
  back** — seeded group counted + WARN raised → acknowledged: uncounted, WARN gone, still present in
  the sample labelled `acknowledged: true` → error changed: counted again, WARN back → un-acked:
  counted again; and a mixed sample listing the unacknowledged group first. The re-runnable script
  is `__tests__/integration/tcgcsvFailedGroupsAck.digest.sql`.
- **The pin predicate has an always-on Vitest unit test** — `listing-admin/src/failedGroupAck.test.ts`
  (7 cases): never-acked, acknowledged_at gating first, pin-matches → acked, pin-mismatch (error
  changed) → expired, both-null → acked, and the two one-side-null null-safety cases that mirror the
  SQL `is not distinct from`. This runs under plain `npm run` in CI (unlike the digest/RPC coverage,
  which is opt-in or psql-only).
- The restated `run_data_health_digest()` body was diffed against the previous live definition
  (`20261012000000`) and differs by exactly the four intended edits (verified via a body-to-body
  `diff`).
- **The migration applied cleanly to a local stack** (`supabase migration up`), and both the
  integration test and the digest psql script were then run against it (results above).
- `npm test` 268 passed / 15 suites; the integration project compiles and skips cleanly without the
  opt-in flag; `listing-admin` `tsc --noEmit` clean and Vitest **791 passed / 58 files** (was
  784 / 57 before the extracted-helper test).
- **Browser pass (2026-08-26, local stack, signed in as a seeded operator).** The `/admin`
  Failed Catalog Groups panel was driven end-to-end with two seeded failed groups: the panel renders
  with the unacked-count badge (2) + the explanatory copy + the new Ack column; **Acknowledge** flips
  the row to a de-emphasised "✓ acknowledged" + Un-ack and drops the badge to 1 with "(1
  acknowledged)"; **Un-ack** restores the red row + Acknowledge and the badge to 2; and **pin expiry
  was observed live** — after acking a row and externally changing its `last_error`, the refetched
  panel shows that row red with an Acknowledge button again and the badge back to 2 (the ack columns
  are still set in the DB; the client predicate correctly treats the changed error as unacknowledged).
  All ack/un-ack calls went through the real RPCs against PostgREST.

### What is *not* verified

- **No automated component-level (JSX) test.** The pin logic is unit-tested (`failedGroupAck.ts`) and
  the panel was verified by the manual browser pass above, but there is no `AdminPage.test.tsx`, so
  the rendering + mutation wiring has no *automated* component coverage that would catch a future
  regression.
- The digest assertions are **not** in the Jest suite and never will be by this route:
  `run_data_health_digest(boolean)` is EXECUTE-revoked from every API role (it is cron-only,
  invariant #9), and granting it so a test could call it would weaken that posture. The psql script
  above is the substitute, and it has to be run by hand.
- The end-to-end path through a *real* failing group (nightly ingest writes a failure → operator
  acknowledges → the next night's ingest re-records the same failure → the ack still holds) has only
  been simulated with the ingest's exact upsert call, not observed against live tcgcsv data.

---

## Undated products no longer sort first (sealed grid + singles search)

**Completed 2026-08-24.** Migration `20261024000000_set_release_date_override.sql` (commit
`d2ec93d`); `20261023000000_sealed_unreleased_includes_today.sql` (commit `3d2a925`) was a first
attempt, now a harmless no-op superseded by it. **Both are on `main` and applied to production via
`supabase db push`, and the fix was re-verified against production data — so unlike most entries
here, this one is live and prod-verified, not just built.**

### What it does

On the sealed catalog grid (default "newest release" sort) and in the singles name search (which
ranks by newest printing), products and cards "without a real release date" were showing up first
instead of last. The cause was upstream data: TCGplayer's feed (tcgcsv) hands 19 legacy / promo /
catch-all groups a bogus, recent `publishedOn` date — all currently reading as the previous day's
date — and the nightly catalog sync wrote that straight into each product's release date, redoing
it every night and wiping an old one-time correction. 2,150 catalog rows (singles *and* sealed)
across those 19 sets carried the bogus date; 574 were the "Miscellaneous Cards & Products"
grab-bag, which floated to the very top of the sealed grid every day, and matching promo/misc
singles hijacked the top of name searches (a search for "Pikachu" led with Toys R Us / SDCC /
Build-A-Bear oddments instead of the newest real printing).

The fix pins the correct release date for those groups so the sync can't overwrite it: a small
curated table maps each of the 19 sets to its real date (or, for the "Miscellaneous Cards &
Products" catch-all, to *no* date, since a grab-bag has no single release), and a database trigger
re-applies that pin on every write. The promo and legacy sets now order by when they actually
released (e.g. First Partner Pack → March 2025), and the catch-all sorts to the end of the sealed
grid and the bottom of a name search — where "no date" belongs. Because the sync can no longer
clobber the pins, this holds night after night instead of needing a periodic re-correction.

### Surfaces

Migration `20261024000000`: the `set_release_date_override` table (curated `card_set` → nullable
date), its operator-only RLS, the `apply_set_release_date_override()` `BEFORE INSERT/UPDATE`
trigger on `pokemon_card_images` (named to fire before `trg_pokemon_card_images_noop_suppress`),
and the one-time backfill. Read paths fixed by the corrected data with no code change: the sealed
grid and `/search` (`fetchSealedDashboardGrid`), the singles relevance search
(`fetchPokemonDashboardGrid`), and the client-side `gridRowComparator` owned+relevance mirror.
`pokemonDashboardGridFetch.ts` got a comment-only note. The earlier `20261023000000` flipped the
sealed view's `is_unreleased` predicate from `> current_date` to `>= current_date` — harmless and
now moot for these rows.

### How it was verified

Locally, against `supabase db reset`: the migration applied cleanly, the override table seeded 19
rows (Miscellaneous NULL), the trigger fires before the no-op-suppress trigger, and in a
rolled-back transaction it forced the pin on insert (Miscellaneous → NULL, First Partner Pack →
2025-03-26, a non-override set left alone) and re-forced it on update — proving a re-ingest can't
clobber it. After the production push, re-queried prod read-only: rows dated 2026-08-23 went
**2,150 → 0**; Miscellaneous → NULL; First Partner Pack → 2025-03-26; the sealed "newest" grid now
leads with a genuine recent set (ME05: Pitch Black, 2026-07-17); and a "Pikachu" name search now
leads with ME: 30th Celebration (2026-09-16) while the Miscellaneous Pikachus fall to the bottom
as NULL. Pure SQL, no TypeScript logic change, so the 765-case Vitest suite is unaffected.

### What is not verified

No browser pass — everything was checked by querying the database and REST API directly, not by
looking at the rendered grid and search in a running app. The trigger's resistance to the nightly
sync is proven on the update path locally and holds by construction (it fires on every write), but
has not yet been observed surviving a real overnight production ingest cycle. And the override is a
curated list of 19 known-bad groups: if tcgcsv starts handing a bogus date to a *new* group,
nothing alarms on it — it needs a new row in the table, the same limitation the old one-time
correction had.

---

## Value at add stops being a cost basis; sealed catalog cleanup

**Completed 2026-07-30.** Migrations `20261003000000_sealed_exclude_code_cards.sql`,
`20261003010000_value_at_add_is_not_cost_basis.sql` and
`20261003020000_sealed_exclude_singles.sql` — applied to local Supabase only
(`supabase db push` is still manual), so this is built and tested, not live.

### What it does

Two operator calls, unrelated except that both are about a number claiming to be something it
is not.

**A card's market price when you added it is no longer treated as what it cost you.** Adding a
copy without typing a purchase price used to fill in the day's market value and call it cost
basis, so the app reported a profit of roughly nothing on every holding whose real cost it did
not know. Most cards are not acquired at market — they come out of packs, out of trades, out of
a good deal — so that number was fiction dressed as accounting. Cost basis now means a price the
user actually logged; a holding without one shows "—" for cost and profit, honestly.

The captured value did not go away, because it answers a genuinely useful question: what has
this card done since it entered the collection. It now drives the "since added" figures on the
collection page and its two heroes, and gets its own cell on each lot row on the card detail
page ("+20% since added"), where it used to sit inside the price cell wearing an "est." tag.
Every lot now records it, not just unpriced ones — a card bought for $40 that was worth $52 that
day has a since-added story too.

One limit, stated on the page rather than papered over: the figure only counts copies whose
value was recorded *when they were added*. Cards added before the app captured anything, cards
whose value was backfilled later, and cards logged with a backdated acquisition date all
contribute nothing, because today's price says nothing about a hold that started two years ago.
Rows say how many copies they cover when it is not all of them.

**Sealed products sort by release date, with no alphabetical option.** Release-descending was
already the default; the Name sort is gone. Sealed product names are long, near-identical strings
that all begin with their set, so ordering them alphabetically produces something that looks like
a grouping by set but is not one — the products within each set land in arbitrary order. Release
and price are the two orders a sealed buyer actually shops in.

**Singles get the same "Reset all filters & sort" button sealed has.** The old "Clear" button sat
at the end of the dropdown row, where it looked like it cleared the dropdowns beside it — it also
reset the sort. The replacement lives after every control it resets and carries a count of how far
the grid has been moved from its default view.

**Single cards are out of the sealed catalog.** "No collector number" was how the app decided
something was sealed, which is true of every sealed product and also of a long tail of unnumbered
*cards*: code cards (the slip inside a pack that redeems a digital one), World Championship deck
cards, League promos, jumbo cards, Battle Academy stamped cards, and 379 unnumbered energy cards —
which sorted straight to the top of the sealed grid on price-ascending, because they cost a dime.
None of them are sealed products.

The rule is a card's `rarity`, checked against production rather than guessed: 592 of the 3,123
sealed rows carry one and every sampled one is a card, while none of the 982 rows across the six
real sealed categories do — not one of 131 booster boxes. It also splits the sets where both live:
"World Championship Decks" loses its 236 cards and keeps its 36 physical decks. The two genuine
"energy" products, the Basic Energy Boxes, survive.

### Surfaces

`usePortfolioValuation.ts` (cost basis is priced-lots-only; new
`averageValueAtAddUnitCentsByKey()`; `PortfolioLine.valueAtAddUnitCents`/`valueAtAddQuantity`
replace `costBasisEstimated`), `lotValueAtAdd.ts`, `collection/collectionMetrics.ts`
(`growthSinceAdded`, `holdingGrowthPct`, `holdingGrowthPartial`, `growthSinceAddedTitle`),
`collection/HoldingsList.tsx`, `collection/SealedHoldingsList.tsx`, `collection/PortfolioHero.tsx`,
`collection/SealedHero.tsx`, `LotLineList.tsx`, `MyCollectionPanel.tsx`, `CardDetailPage.tsx`
(grading-ROI basis), `useCollectionLots.ts`, `csvImport/importCollectionRows.ts`, `styles.css`,
and both migrations. Sealed sorting: `pokemonDashboardGridFetch.ts` (the `SealedSortOption` union,
`SEALED_DEFAULT_SORT` moved here) and `PokemonDashboard.tsx` (the chip row, the singles reset
button, and `defaultViewFilters`/`singlesActiveFilterCount`), `styles.css` (`.db-filter-clear`
removed).

### How it was verified

Automated: 669 Vitest, 356 root Jest, and the `atomicLotWrites` DB-integration suite (17) — all
passing. New cases cover the two maps, the acquisition-time-only rule, the partial-coverage
label, the tooltip copy that must never read as profit, and — at the component layer, where the
last search bug hid — that the holdings row's percentage comes from the value at add and not
from a cost basis that would imply a different number. A dashboard test asserts the sealed grid
lands on Release-descending with no interaction and offers no Name chip — the default was already
correct, so that case exists to keep it that way. Another asserts singles shows the reset button
and no Clear, and that it stays disabled on an untouched load — the trap that a naive
"any filter set" check falls into, since the singles grid opens already narrowed.

Both migrations were applied to the running local Supabase and exercised directly: the sealed
helper classifies code cards, cases and displays correctly while sparing "Detective Pikachu Case
File", and inserting a priced and an unpriced lot now stamps `market_value_at_add_cents` on both
at acquisition time.

### What is not verified

No browser pass. The reworked `/collection` "since added" figures, the sealed hero stats and the
new per-lot cell on card detail have not been looked at in a running app, and the collection
page's manual checklist (`docs/COLLECTION_DETAIL_TEST_PLAN.md`) has not been re-run against this
change. Neither migration has been pushed to production, so nothing here is live, and the
practical effect on real data is unmeasured: on a production collection nearly every existing
holding will show "—" for since-added at first, since only lots added from now on carry an
acquisition-time value. Sealed row counts before/after the code-card exclusion were not measured
(the local catalog is empty) — **measured against production instead: 1,252 of 4,375 sealed rows
are code cards (28.6% of the sealed catalog, every one named "Code Card - …") and a further 592 are
single cards.** What is not verified there: `rarity` is trusted to stay null on sealed product, and
nothing alarms if that changes — the failure mode would be sealed SKUs quietly disappearing.

---

## Catalog search omnibox, recency ranking, and zero-result logging

**Completed 2026-07-30**, on branch `worktree-card-lookup-search` — **not yet merged to `main`
and not deployed**, so this entry is ahead of the doc's own bar. Migration
`20261002000000_search_zero_result_log.sql` (applied to local Supabase only; `supabase db push`
is still manual).

### What it does

Makes it possible to look up a card you are holding without knowing which set it came from.

Before this, finding a card meant working the Series and Set dropdowns first — which asks for
the one fact a person holding a card usually does not have. The set is a small symbol on the
card, not a word. The collector number and the name, on the other hand, are printed right there.

The search box now takes both at once. "Charizard 199/165", "199/165", "charizard 4" and
"Zacian SWSH284" all work, and the box shows how it read the query underneath ("Searching
"Charizard", card 199/165") so the rewrite is never silent. The Series and Set dropdowns are
unchanged and still work as a browse path.

Search results are ordered newest set first rather than by price movement. A popular Pokémon has
dozens of printings across 25 years, and someone who just opened a pack is holding a recent one.

Third piece, invisible to users: a search that returns nothing now records itself, so a query the
parser mishandles reaches an operator instead of dying in someone's browser.

### Surfaces

`listing-admin/src/cardSearchQuery.ts` (new, pure), `searchTelemetry.ts` (new),
`pokemonDashboardGridFetch.ts` (number terms + the `relevance` sort), `PokemonDashboard.tsx`
(omnibox, parse hint, sort transition, logging effect), `styles.css`, and the migration.

### How it was verified

Automated: 642 Vitest, 175 root Jest, 114 Jest DB-integration — all passing. Two new integration
suites carry the load. `cardSearchOmnibox` pins the one assumption the number matching rests on,
against real Postgres: the derived sort columns normalize `004/102` → `(4, 102)`, `4` →
`(4, null)`, `TG12/TG30` → `(12, 30)`, so an exact match works across sets that print numbers
differently and "4" does not also return 14 and 142. `searchZeroResultLog` is mostly adversarial,
because the log is the app's only anon-reachable write path: anon can write, but anon and
signed-in non-operators cannot read the table or the admin view, nor insert, update or delete
directly.

Manual: driven in real Chrome against local Supabase over a 23-row fixture spanning the awkward
card-number formats (`199/165`, `4`, `004/165`, `TG12/TG30`, `SWSH284`, undated set).

**The browser pass is what earned its keep — it caught three defects the tests did not:**

1. **The recency ranking never fired.** It gated on `sort === "card_number"`
   (`EMPTY_POKEMON_CARD_FILTERS.sort`), but the dashboard lands on `price_high` and keeps it
   while the user types. Every unit test passed against a feature that did nothing, because the
   tests built filters from the default in the *type* rather than the default in the *app*.
   Fixed with an explicit `relevance` sort.
2. **The parse hint was truncated** to "Searching "Charizard", …" — the card number, the useful
   half, ellipsised away by a CSS rule clamping it to the input's width.
3. **Slow typing logged every prefix.** At the grid's 300 ms debounce, one "Blastoise 999/165"
   typed at 700 ms/char produced 7 log rows, 6 of them prefixes. Fixed with a 2000 ms settle
   delay for logging; re-measured at 1 row.

### What is NOT verified

- **Nothing has run against production data.** The card-number format distribution is inferred
  from the view's `split_part(…, '/', …)` derivation and confirmed only against a fixture. Promo
  sets and Trainer Gallery cards deserve a spot-check on real rows.
- **The performance guard is unmeasured.** There is no singles index on `set_release_date` (the
  existing one is partial on blank `card_number`, i.e. sealed), so the ranked path sorts its
  match set. The sub-3-character guard keeps the broad-scan case off it, but whether that is
  sufficient at 250k rows has not been observed — a partial index is the follow-up if it shows
  up in timeouts.
- **Only card view was inspected.** The parse hint was not checked in dark mode, at narrow
  viewports, or in the compact and list layouts.
- **The migration has not been pushed** to hosted Supabase, so the log table and its cron job do
  not exist in production.
- Known collision, documented rather than fixed: the derived columns strip letters, so a bare
  `4` also returns `TG04/TG30`. It is a superset and every tile prints its own number and set.

---

## Removed disappearance-based sold-sale detection

**Completed 2026-07-29**, on `main`, no PR. Migration `20260928000000_remove_disappearance_detection.sql`.

### What it does

Removes a price source that was inventing sales. The app inferred that a card had sold whenever
an eBay listing appeared in one crawl of a card and not the next. That inference was wrong
almost every time, and it was setting the displayed price on about 1 in 10 priced cards.

For a user, the visible change is that ~763 cards stop showing a "sold" price derived from a
sale that never happened, and fall back to the same sources every other card already uses
(PokemonPriceTracker, then eBay asking prices). No card gains a wrong number; some lose a
number they should never have had.

### How it was measured

150 listings the system had recorded as sold were checked against eBay's Browse `getItem`:
**149 were still live** — in stock, positive quantity, no end date. A control group of 150
listings that had *survived* into the latest crawl returned the identical 149/150, so the two
groups were statistically indistinguishable and the signal separated nothing. Deliberately
bogus item ids returned 404 in the same run, confirming the probe could detect an ended
listing and simply never found one.

The cause is not tunable: eBay's Browse **search** does not return a stable result set across
passes. Truncation (the 25-listing-per-card cap) was insufficient on its own — cards under the
cap still "disappeared" at 48.6% — and a relisting hypothesis was tested and rejected when its
price fingerprints inverted against their control.

### Surfaces

- **DB:** dropped `market_observed_detect_disappearances()`, its cron job, `market_observed_detect_state`,
  and both `observed_confidence_calibration` views; deleted 17,134 inferred sale events and
  narrowed the `method` check constraint to `qty_delta` so the method cannot return; deleted 763
  unsupported `source='observed'` sold comps and their snapshot rows; restated
  `market_observed_sold_summary`, `admin_observed_coverage` and `run_data_health_digest()`
  (which loses the `observed_calibration_ready` WARN and the `disappearance_30d` metric);
  observation retention cut 16 d → 9 d.
- **Edge:** comment-only changes in `market-observed-qty-poll` and `market_sold_comps_ingest_card.ts`.
- **Frontend:** `soldCompSource.ts` (no more "Observed (est)" badge or confidence split),
  `AdminPage.tsx` (disappearance stat + calibration line removed).
- **Deleted:** `listing-pipeline/cli/sample-disappearance-precision.ts` (the measurement tool;
  its finding is preserved in the decision record).
- **Docs:** `docs/decisions/DISAPPEARANCE_DETECTION_REMOVAL.md` (new, full record), plus
  `CLAUDE.md`, `DATABASE.md`, `DATA_FLOWS.md`, `OPERATIONS.md`, `FRONTEND.md`,
  `DATA_RULES_INVENTORY.md`, `ebay-sold-comps.mdc`, `00-FOUNDATION-ALREADY-BUILT.md`.

### Verified

- The eBay measurement above, run against the production Browse API.
- Migration dry-run applied against production inside a rolled-back transaction: detector,
  cron job and calibration views gone; 86 `qty_delta` events and 19 supported comps retained;
  39,784 observations pruned by the retention change; `run_data_health_digest()` still executes.
- Full suites green: 600 Vitest, 175 Jest, `tsc --noEmit` clean, `listing-admin` builds.

### Not verified

- **Not yet applied to production** — needs `supabase db push`.
- The 763 affected cards have not been re-priced yet; that happens as the background sweep
  re-enqueues them over the following days. Their intermediate state is no sold comp at all.
- `qty_delta` accuracy was **not** independently measured here. It is sound by construction (a
  watched quantity decrease on a known listing) but the claim rests on that reasoning, not on a
  sample.
- Whether widening `market_observed_qty_poll_targets()` would meaningfully grow qty_delta volume
  is untested — the poll has budget headroom (~20% utilization), but the multi-quantity listing
  supply that limits it has not been counted.

## Series dropdown split: mainline eras vs. promos & specials

**Completed 2026-07-29**, on `main`, no PR.

### What it does

The catalog's Series dropdown listed all 137 raw `series` values in one date-sorted list, so
finding a set meant scrolling past promo collections that receive cards with every release and
therefore always sorted to the top — and past ~100 legacy entries where every individual old set
(`FOSSIL`, `EX EMERALD`, `XY - FLASHFIRE`) was its own "series".

It is now two dropdowns. **Series** keeps its place at the head of the filter row and holds the
16 mainline eras, newest first (Mega Evolution, Scarlet & Violet, Sword & Shield, … Base).
**Promos & specials** — 25 collections, alphabetical (Burger King Promos, Jumbo Cards, Trainer
Kits, McDonald's Collections, …) — sits at the END of the row, after Card #: it is the rarer
errand, and keeping it out of the way leaves the common Series → Set → Card # path unbroken.
Picking an era lists that era's sets, so `EX` is one entry whose Set dropdown holds its sixteen
sets. Both dropdowns drive one filter, so exactly one can be active.

### How it's built

A hand-curated table, `pokemon_series_group` (migration `20260929000000`), mapping each raw
series value to a display group and a tier. It was seeded from TCGdex series membership plus
era-prefix rules and then hand-corrected; the seed is committed as readable SQL.

Three pattern-based discriminators were measured against live data first, and all three fail on
their own: tcgcsv's own `isSupplemental` group flag covers only 14 of 217 Pokémon groups (it
misses Nintendo Promos, POP Series, Jumbo Cards, World Championship Decks); the set-code regex in
`newest_release_card_sets()` classifies every pre-SWSH mainline set as secondary; TCGdex exact
name-matching covers 51 of 137. An unmapped series (a new era arriving from tcgcsv) resolves to a
secondary group of its own name and is listed by the operator-only `admin_unclassified_series`.

The table also **replaced three hardcoded frontend constants** — `SUN_AND_MOON_SERIES_VALUES`,
`XY_SERIES_VALUES` and `PROMO_PARENT_SERIES`/`SUBSUMED_PROMO_CARD_SETS` — which were the same
"collapse raw series into a display era" job solved twice by hand, along with the three-branch
set-options loader they required. Set-identity queries (`fetchCardsForSet`,
`fetchSetValueRankRows`) now key on `card_set` alone, which is safe structurally: `card_set` is
the tcgcsv group name, unique catalog-wide.

Surfaces: `supabase/migrations/20260929000000_series_groups.sql`,
`listing-admin/src/seriesGroups.ts` (new), `PokemonDashboard.tsx`,
`pokemonDashboardGridFetch.ts`, `SetCompletionPage.tsx`, `CardDetailPage.tsx`, `index.html`.

### Verified

- `seriesGroups.test.ts` (14), `pokemonDashboardGridSeriesFilter.test.ts` (4) and two new
  `PokemonDashboard.test.tsx` cases (the split renders; one active pick across both selects).
  Full frontend suite green: 45 files / 600 tests. Root Jest: 175. `tsc --noEmit` and
  `npm run build` clean.
- `__tests__/integration/seriesGroups.integration.test.ts` (9) against local Supabase: member
  series collapse into one group row, an unmapped series falls back to secondary and shows up in
  `admin_unclassified_series`, group set-lists resolve in SQL, the cold-load default lands on the
  newest main group's newest *released* set (not the future-dated one, not the promo collection),
  anon can read it all, and the seed's group keys are internally consistent.
- The seed was generated and reviewed against **production** series data (137 values, read
  2026-07-29).

### Not verified

- **Not run against production.** The migration has only been applied to a local database; no
  browser pass has been done on the real catalog.
- **Deploy order matters:** `supabase db push` must land before (or with) the frontend deploy.
  The frontend calls `newest_default_grid_group_filters()` and `list_pokemon_series_groups()`; if
  it ships first, both 404 and the dashboard opens on an unfiltered grid until the migration is
  pushed. It degrades rather than breaking, but it is visible.
- The main/secondary calls are **editorial**. Judgment calls a seller might disagree with:
  Detective Pikachu, Dragon Majesty, Hidden Fates and Shining Legends sit under Sun & Moon (per
  TCGdex); Celebrations, Champion's Path, Shining Fates and Pokémon GO under Sword & Shield;
  Trading Card Game Classic, Battle Academy and World Championship Decks are secondary. Changing
  any of them is one UPDATE on `pokemon_series_group`, no code change.
- **No digest WARN for unclassified series.** `run_data_health_digest()` is redefined by copying
  its whole ~600-line body forward, and drifting a live digest for an advisory metric wasn't
  worth it — `admin_unclassified_series` is queryable but nothing surfaces it yet.
- Sealed mode's Series dropdown is untouched: it still lists raw sealed series values.

---

## Sealed Products view for `/collection`

**Completed 2026-07-27**, merged to `main` 2026-07-28, no PR. Built on branch
`feature/sealed-product-detail-page` over 12 commits.

### What it does

`/collection` already had an `All / Singles / Sealed` control, but "Sealed" only *filtered* the
holdings and hid the set-completion panel. Every other module was still the singles module: the
donut grouped by series so all sealed collapsed into one slice, the breakdowns said
"Highest-value series/sets", the rankings said "cards", and Sell or grade offered grading ROI on
product that cannot be graded.

Sealed is priced **per product, not per card** — finish, rarity, grading and set completion have
no meaning for it. Picking "Sealed" now swaps in its own module set:

- **Sealed value hero** — cost basis, unrealized gain, since added, average hold, share of
  collection, over a single-band value history. No raw/graded split (sealed cannot be slabbed)
  and no product counts (the donut beside it shows those).
- **Where value sits / Value by product line** — grouped by the six product-line categories plus
  "Other", read from `pokemon_sealed_products_browse.category`.
- **Highest-value products** — text-first, "2 owned · $482 each".
- **Movers today · Held longest** — hold time is the sealed-specific story; both carry a
  read-only scope chip.
- **Sealed holdings** — grouped by product line, with an OWNED / ALL SEALED toggle that appends
  tracked catalog products the collector does not own. A ghost row's stepper is live: stepping
  up from 0 *is* the add.

It also fixes a live bug in the shipped page: the value-history chart plotted the whole portfolio
regardless of the scope switch, so under Singles or Sealed the line described a different
collection than the total printed above it.

### Surfaces

New: `collection/sealedMetrics.ts` · `useSealedInsights.ts` · `SealedHero.tsx` ·
`HeldLongest.tsx` · `SealedHoldingsList.tsx` · `HoldingsToolbar.tsx` · `ValueChart.tsx`
(extracted from `PortfolioHero`) — plus five test files.

Modified: `CollectionPage.tsx`, `collectionMetrics.ts`, `CollectionChrome.tsx`,
`CollectionPrimitives.tsx`, `HoldingsList.tsx`, `WhereValueSits.tsx`, `ValueBreakdowns.tsx`,
`HighestValueCards.tsx`, `MoversToday.tsx`, `ValueConfidenceBanner.tsx`,
`CollectionSkeleton.tsx`, `PortfolioHero.tsx`, `usePortfolioValuation.ts`, `styles.css`.

**No migration and no Edge Function.** Every read hits tables and views that already existed with
the right RLS posture.

### How it was verified

- **580 Vitest cases green** (up from 494), `npx tsc --noEmit` clean, `npm run build` clean —
  the collection route is 82 kB and still pulls no Recharts.
- New coverage: 26 `sealedMetrics` cases, 14 `useSealedInsights` hook cases, 15 `SealedHero` /
  `HeldLongest` cases, 18 `SealedHoldingsList` cases, 7 sealed `CollectionPage` cases, plus
  `historyForScope` and `weightedAcquiredAtByKey`.
- `HoldingsList`'s 15 existing cases and `PortfolioHero`'s 9 were run before and after the two
  extractions and stayed green — they are the regression net for those refactors.
- 6 new DB-integration cases in `collectionDetail.integration.test.ts` — **run 2026-07-28 against local
  Supabase at migration `20260925020000`: 20/20 pass**, and the whole opt-in integration project
  (8 suites, 82 cases) passes alongside them.

### What is **not** verified

- **The browser pass has not been run.** `docs/COLLECTION_DETAIL_TEST_PLAN.md` §5 is the
  checklist and every box in it is open.
- **Per-product-line value history is impossible, not deferred.** `portfolio_value_snapshots`
  stores one aggregate `sealed_value_cents`. The handoff asks for a stacked-by-line area chart;
  the data cannot produce one, so the module ships a single band with no legend and the callout
  is a plain change figure rather than "booster boxes drove +$210".
- **MSRP coverage is effectively nil.** `retail_price_cents` is hand-entered with no ingest
  writer and no backfill, so the premium-over-MSRP footer is expected to be invisible in
  practice. It is built conditional and returns `null` at zero coverage.
- **The handoff's "Out of print" footer row was dropped** — no data source exists for it.
- **Deliberate deviation from the handoff:** the tab strip stays the shipped **three-way**
  `All / Singles / Sealed`. The handoff asks for a two-way SINGLES/SEALED; dropping "All" would
  regress a shipped feature for a cosmetic match.
- **Sealed sold-comp coverage is young.** Sealed only entered the sold queue on 2026-07-25 at
  priority 40, below the hot-mover and newest-set bands, so most sealed holdings will sit in the
  `estimated` confidence band for a while. The per-row basis copy is written for that.
- **Empty, loading, error and free-tier states remain flagged pending design review**, mirroring
  the singles treatments — the design bundle marks all four "Not yet designed".

---

## Magic-link password setup

**Completed 2026-07-27.** Merged to `main` the same day, no PR.

### What it does

Before this, an account created with a magic link had **no path to ever getting a password**,
and nothing in the UI said so. The three ways a person would try all dead-ended:

- "Forgot password?" returned the same success screen whether or not mail was actually sent
  (GoTrue's anti-enumeration behavior).
- Password sign-in answered "Incorrect email or password" — technically true, but there was no
  password to get right, so the advice was useless.
- `/settings` was a placeholder.

Now a magic-link user can set a password two ways, and both serve first-time set *and* later
change with the same UI:

1. **Via the reset email** — "Forgot password?" → emailed link → `/reset-password` → set it.
   The page handles four arrival states: verifying, ready, invalid/expired (with an inline
   "send me a fresh link" form), and done.
2. **Via `/settings`** — a Password section that tries the direct update and escalates to
   GoTrue's emailed 6-digit reauthentication code only if the server asks for one.

A failed password sign-in now offers both escape hatches inline ("Forgot password?" and "Email
me a sign-in link") with a hint that a magic-link account may not have a password yet.

**Two constraints that any future change must preserve** (both also recorded in `CLAUDE.md`):

- **Never look up whether an account has a password.** The failed-sign-in hint and the
  `/settings` copy are deliberately generic so that "wrong password" and "no password set" stay
  indistinguishable, exactly as GoTrue intends. There is no endpoint or RPC for this and none
  should be added — it would be an account-existence oracle. Verified server-side: both cases
  return byte-identical `invalid_credentials`.
- **The recovery flow is supabase-js's default IMPLICIT grant, not PKCE.** A valid link arrives
  as `#access_token=…&type=recovery` (hash cleared after exchange), an expired one as
  `#error_code=otp_expired` (hash intact, no session, no auth event); `?code=` never occurs.
  `/reset-password` detects its state from the hash plus one awaited `getSession()`. Setting
  `flowType: 'pkce'` would silently break the page — an integration test guards this.

### Surfaces

New: `AccountPasswordSection.tsx` (the `/settings` section), `authErrors.ts` (shared GoTrue
error copy keyed by `AuthApiError.code` before message substrings, plus `validateNewPassword` /
`MIN_PASSWORD_LENGTH` = 8).

Changed: `ResetPasswordPage.tsx` (rewritten to the four arrival states), `AuthPage.tsx`
(post-failure hint), `SettingsPage.tsx`, `styles.css` (`.billing-page` / `.billing-page-title` /
`.billing-card` had never had any rules, so Billing and Settings had been rendering with browser
defaults), `supabase/config.toml` (`site_url` pointed at `:3000` over https while Vite dev
serves 5174, so every emailed link silently fell back and the flow was untestable locally).

### Verification

**Automated — all green.** 35 component/unit cases (`authErrors`, `AuthPage`,
`ResetPasswordPage`, `AccountPasswordSection`; supabase-js mocked) and 13 DB-backed end-to-end
cases in `__tests__/integration/magicLinkPasswordSetup.integration.test.ts`, which drive real
GoTrue: a real passwordless account, a real recovery link fetched over HTTP, the implicit-grant
hash shape, the no-enumeration property, `updateUser` succeeding under
`secure_password_change`, and `ERROR_CODE_MAP`'s keys and `MIN_PASSWORD_LENGTH` matching what
GoTrue actually emits. Whole repo at time of merge: 739 tests (175 root Jest, 76 integration,
488 frontend), `tsc` clean.

**Manual — 26 of 28 boxes, zero defects in the feature.** Browser pass logged in
`docs/MAGIC_LINK_PASSWORD_TEST_PLAN.md`. Two boxes deliberately left unticked: mobile at ~375px
(the driver could not resize below 1111px) and the reauthentication-nonce branch (every session
a test or browser pass can build is freshly authenticated, so GoTrue never asks).

**Not verified: anything on the hosted project.** All of the above ran against local Supabase.
`config.toml` governs the local stack only, and this feature depends more on hosted dashboard
configuration than on code — most sharply the redirect allow-list, where an unallow-listed
`redirectTo` does not error but silently falls back to `site_url`, which would drop every
production reset email somewhere useless. Eight items track this in
**`docs/legal/PRE_LAUNCH_TODO.md` → "Password setup and reset — production verification"**.
Until those are checked, treat this as merged-and-tested, not launched.

### Commits

| Commit | What |
|---|---|
| `765f755` | The feature: `authErrors.ts`, `/reset-password` rewrite, AuthPage hint, `/settings` section, CSS, `config.toml` |
| `fcf795d` | 13-case DB-backed E2E suite + the manual test plan |
| `76a36ab` | Browser pass logged; corrected a wrong comment about `encrypted_password` |
| `52d9455` | Brand rename to "Card Garage" on seven surfaces (found during the pass) |
| `7c3e12a` | Design-rules to-do moved to `docs/design/DESIGN_TOKENS.md` |
| `6210a3c` | Pre-launch production-verification checklist |

### Incidental findings

Two things surfaced during this work that were **not** caused by it:

- **A running Supabase stack does not pick up `config.toml` edits.** The local container was
  found running `site_url=:3000`, `PASSWORD_MIN_LENGTH=6` and no reauthentication requirement —
  i.e. it predated the config fix in the very commit it was validating. `supabase stop && start`
  before any auth testing, or you are testing a configuration the repo does not describe.
- **Brand-name drift.** Five routes and both loading gates rendered "Pokemon Cards" while the
  dashboard, auth pages and `/collection` rendered "Card Garage" — from identical markup, so a
  stale string rather than a styling difference. All seven were renamed (`52d9455`). Nothing
  enforces it, and `index.html`'s `<title>` is still a third name; both are carried in
  `docs/design/DESIGN_TOKENS.md` → "Open — take a deeper dive into the design rules".
