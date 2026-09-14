# UI Overhaul — Manual QA Test Plan

Browser pass for the `09-14-ui-overhaul` branch (see `docs/decisions/UI_OVERHAUL_PLAN.md`).
**Not yet run** — this is the checklist to run before landing. Automated coverage lives in
`listing-admin/src/uiOverhaul.integration.test.tsx` + the per-component specs; this covers what
tests cannot: rendering, fonts, contrast, keyboard/touch, and real data states.

## Setup

- [ ] `cd listing-admin && npm run dev`, open the local URL.
- [ ] Sign in with a **populated** account (has holdings/lots/alerts/binders) AND separately test a **fresh/empty** account and **logged-out**.
- [ ] Confirm the dev **DesignControls** widget appears (corner) in dev — palette + theme switch. Confirm it is **absent** in a production build (`npm run build && npm run preview`).
- [ ] Fonts load: headings = Bricolage Grotesque, body = Public Sans, prices/ranks = IBM Plex Mono (tabular). No FOUT flash to system fonts on reload.

## Palette × theme matrix
Run the **core screens** (Home, Sets, a card detail, Collection, Deals, Alerts, Settings) under each combination. Default palette = **citron**; lilac/cherry are candidates (not signed off).

| | Light | Dark |
|---|---|---|
| Graphite + citron (default) | [ ] | [ ] |
| Ink + lilac | [ ] | [ ] |
| Chalk + cherry | [ ] | [ ] |

- [ ] Filled buttons use the action color with a legible foreground (not the text-accent) — check especially **cherry** (dark ink bug class).
- [ ] Danger buttons (delete binder, delete account) are legible in **dark** (was white-on-pink).
- [ ] Gains are green **with** ▲/＋; losses red **with** ▼/－ — never color alone. Verify with a colorblind simulator.
- [ ] No raw/legacy blue leaking under a non-citron palette (spot deep card-detail body — a known legacy-light residual is acceptable/flagged).
- [ ] Theme persists across reload; respects system preference on a fresh profile.

## Phase 2 — Shell / navigation
- [ ] Desktop header is two rows: brand · Cards/Sealed domain switch · search · account, over subnav **Home · Sets · My Collection · Deals · Price alerts**.
- [ ] Header stays sticky while scrolling every app page; search + binder name remain visible.
- [ ] **Persistent binder control** shows the active binder name (or "My Collection"), on every page; clicking opens the binder popover; the Singles/Sealed scope selector is reachable there.
- [ ] Switching binders updates the name in place and scopes collection reads; global prices/search unaffected.
- [ ] Account menu: Settings, Plan & billing, Ingest Health (operator only), theme toggle, Sign out; free tier shows the Upgrade CTA; badges on Deals/Alerts when counts > 0.
- [ ] Brand click → `/` and clears the search field.
- [ ] **Cmd/Ctrl+K** focuses the search; `/` still focuses it; neither fires while typing in an input.
- [ ] **No bottom tab bar** on mobile. Instead: ≤850px search wraps full-width in the header; ≤620px subnav becomes icons with accessible names and the binder name still fits.
- [ ] Logged-out: header renders, browse works, personalized clicks prompt sign-in.

## Phase 3 — Home (`/`)
- [ ] `/` is the landing dashboard, NOT the grid.
- [ ] **Latest release** shows a real newest set (name + release status), artwork not stretched (`object-fit: contain`), with a browse CTA. Empty state if the RPC returns nothing (no fixture).
- [ ] **Collection snapshot** = the full quick-view (value sparkline, most-valuable, biggest movers), scoped to the active binder; logged-out hides it.
- [ ] **Top 24 carousel:** exactly 4 slides × 6 items; 6 columns desktop, 3×2 ≤760px, 2×3 ≤480px (six items every breakpoint).
  - [ ] Dots reflect current slide; prev/next disabled at the ends; no auto-rotate.
  - [ ] Keyboard arrows / Home / End move slides; focus visible; off-screen slide links not tabbable.
  - [ ] Swipe works on touch.
  - [ ] `prefers-reduced-motion` disables the slide animation.
  - [ ] Each item: rank, art, name, current price, signed $ move + arrow; **expandable Details** shows previous value, sold/asking evidence (SoldTrustMeter), confidence/freshness, holdings; as-of time present.
  - [ ] < 24 items: fills only real slides, no fabricated entries/paging.
- [ ] **Discovery links** route into `/sets` and `/search`.
- [ ] **Partner offers**: prominent; each a "View on eBay" affiliate link (rel nofollow sponsored); a visible "Sponsored · affiliate" disclosure; asking vs sold distinct; handles no-offers / loading / error honestly.
- [ ] **Domain switch:** Cards vs Sealed swaps the Home variant. Sealed shows "Notable sealed products by value" (no fabricated ranking, no asking-as-sold).

## Phase 4 — Sets + Search
- [ ] `/sets` shows set tiles grouped Latest / Upcoming / Past with clear status labels; Upcoming honestly empty if no future releases.
- [ ] Domain switch changes Cards vs Sealed set tiles.
- [ ] Drilling into a set shows the filtered grid + a link to the `/set?series=&set=` checklist; the **full filter toolbar** is present (Series/Set/Card#/Promos, category chips, Owned/Trend chips, Sort chips, Reset-all with count badge, price-legend, omnibox + echoed parse hint).
- [ ] Set checklist still works: overall + per-rarity completion + All/Owned/Missing.
- [ ] `/search`: one query returns Cards AND Sealed in separate groups with independent filters/pages; filtering one doesn't affect the other; empty in one doesn't suppress the other.
- [ ] **URL state**: after filtering/sorting/paging/switching tab on `/search`, reload and use browser Back — the full view restores from the URL.
- [ ] Omnibox "Charizard 199/165" parses (number chip) with the echoed hint; a no-match query logs a zero-result row (check `admin_search_zero_results`).

## Phase 5 — Card / Sealed research
- [ ] Card art `object-fit: contain` on a neutral mat, not stretched; click-to-enlarge lightbox opens + closes (Escape); missing-image fallback shows.
- [ ] Analysis is **tabs**: Price history / Sales / Grading; ARIA `role=tab`/`aria-selected` correct; arrow keys switch; focus visible.
- [ ] Price history: **7 / 30 / 90 / 180 / All** ranges; **All** shows full series; multi-grade compare (Pro) legend/series/tooltips agree; free tier shows the PaidFeatureLock.
- [ ] Sales tab: 7/30/90-day counts + rate.
- [ ] Grading tab: graded table + ROI (editable costs, lower grades, break-even); paid-gated; **hidden entirely for sealed**.
- [ ] Sealed product: holdings section is **"Copies"** (no "Raw Cards/Graded"); MSRP shown when present + market/MSRP multiple when derivable (no fabricated price-per-pack); "Explore cards in this set" link works.
- [ ] Pricing: TCG Market/Low/High/Direct tabs; sold vs asking clearly labeled; SoldTrustMeter receipt opens; "Asking" badge on estimate sources; never an asking value labeled as sold.
- [ ] Active listings prominent on the right; affiliate disclosure + checked-at; Mark-sold works (verified "Listing ended" vs "couldn't verify").
- [ ] Narrow: stacks identity → listings → analysis → details.

## Phase 6 — Collection / binders
- [ ] Reskin reads correctly in all palettes; module order + All/Singles/Sealed scope + OWNED toggle persist.
- [ ] Loading shows the skeleton; a **failed** read shows the load-error (not the empty state); partial-error paints with an inline notice.
- [ ] **Raw/Graded filter** on cards filters holdings; only appears when a graded slab is present.
- [ ] Holdings: search, hide-bulk (with count), grouping, sort, quick-add; lots edit/adjust; per-finish steppers.
- [ ] Set completion panel; portfolio hero chart (scope-aware); value-confidence banner; movers; sell-or-grade (paid); sealed modules under Sealed scope.
- [ ] CSV import: singles + sealed schemas, preview (matched/ambiguous/not-found/invalid), ambiguous picker, add-only import into the selected binder.
- [ ] Binder management: rename, visibility, archive/unarchive, delete, invite, members, remove, transfer, pending invites, share URL, import cards.
- [ ] **Public binder** `/b/:token`: a public binder renders read-only (no costs); a **private / archived / missing** token shows the unavailable state and returns **no** holdings/costs.
- [ ] Downgrade banner renders above the collection when applicable.

## Phase 7 — Deals / Alerts
- [ ] Deals: min-discount / min-price / comp-confidence filters; sorts Biggest discount / Cheapest / **Most saved**; deal card + Mark sold; "real sold, not asking" copy; loading/empty/error.
- [ ] Alerts: tabs All / 25% off / Wishlist; create a **$** alert (above/below) and delete it; wishlist ★ toggle; sparkline + dashed threshold lines; "Price now" source badge; deal-fed Mark-sold on ALL-tab rows with a live deal; Hot-24 chips have no ✕.
- [ ] **% target option is present but disabled** with a "coming soon" reason; it cannot be submitted.
- [ ] Free tier: alert creation locked (cap 0) with the LockedPanel; account cap enforced for paid.

## Accessibility (all surfaces)
- [ ] Keyboard-only: every interactive control reachable, visible focus, logical tab order; dialogs trap focus + Escape closes + focus returns.
- [ ] Screen reader: headings hierarchical; tabs/panels associated; status announced after add/adjust/delete; icon-only controls have names.
- [ ] Touch targets ≥ 44px on mobile; mobile text inputs ≥ 16px (no iOS zoom).
- [ ] No color-only meaning anywhere; reduced-motion respected.
- [ ] Contrast (default citron) AA — verified in code; re-check the chosen palette in-browser before landing.

## Responsive
Test at **320 / 375 / 768 / 1024 / wide**, light + dark:
- [ ] 320/375: header adapts (full-width search, icon subnav, binder name visible); no bottom bar; no horizontal scroll; long names truncate but stay in the menu.
- [ ] 768: intermediate nav spacing; Top 24 3×2.
- [ ] Detail page single-column ≤ ~680–820px with listings prominent.
- [ ] Four-digit prices, many grades, long set names don't break layout.

## Regression guard (must all still work — see PLAN §10)
- [ ] Omnibox + echoed hint · zero-result logging · trend/owned chips · price legend · sort chips + Reset-all badge
- [ ] Collection quick-view detail on Home · tile intelligence (rank badge, PSA-10, sold/trust/asking badges, eBay sold-search) · per-finish steppers
- [ ] Full-series price history kept · SoldTrustMeter receipt · Realtime sold-comp updates + grid freeze
- [ ] Deep links/redirects: `/`, `/set?series=&set=`, `/card/:id`, `/b/:token`, `/billing`→settings, `/admin`, `/auth`
- [ ] Feedback FAB + operator `/admin` untouched · entitlement server-derived · dev toggles absent from prod build

## Sign-off
- [ ] All palettes/themes reviewed · [ ] all phases pass · [ ] a11y pass · [ ] responsive pass · [ ] regression guard green · [ ] **final palette chosen** and the review control's "not final" note removed.
