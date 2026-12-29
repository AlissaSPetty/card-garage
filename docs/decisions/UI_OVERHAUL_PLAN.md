# UI Overhaul — Build Plan (2026-09-14)

> The look and layout here were superseded on 2026-12-29 by `docs/design/collector-redesign/`.

Source of truth for the `09-14-ui-overhaul` workstream. Built from the `Card Garage UI Handoff`
(`HANDOFF.md` + `source/mockup.fragment.html`) and the operator decisions recorded below. ICs build
to **this** file; the handoff is visual/interaction reference only, real product rules win.

> **Prime directive (from the handoff):** this is a reskin + IA reorganization, **not** a feature
> cut. Do not remove backend capabilities. Keep real routes/deep links working. Never let an asking
> price read as a sold one. Entitlement is server-derived. See the Regression Guard (§10) — nothing
> ships until every box there is verified.

---

## 0. Operator decisions (locked)

| # | Decision |
|---|---|
| D1 | **Cards/Sealed domain switch** lives on **Home + Sets only** (not research/detail). Global search stays dual-type regardless. |
| D2 | **Persistent binder control** — always visible on the nav row, every app page. |
| D3 | **Mobile nav** — adopt the adaptive sticky header; **remove the bottom tab bar**. (Dedicated mobile app comes later; responsive here = "correct & usable", not pixel-perfect.) |
| D4 | **Home** — full landing dashboard (latest release + collection snapshot + Top 24 + discovery links + partner offers). Browsable grid moves off `/` to Sets/Search. Partner offers **on Home** = yes. |
| D5 | **Sets directory** `/sets` — set-tile directory (latest / upcoming / past) → drill-in = filtered grid + checklist. Reuses `CatalogGrid` + `SetCompletionPage`. |
| D6 | **Top 24** — 4 slides × 6 items paginated carousel (dots, prev/next disabled at ends, keyboard arrows/Home/End, swipe, no auto-rotate, reduced-motion). Replaces the scroll strip. **Losing** the persisted "collapse Hot 24" toggle is accepted. |
| D7 | **Palette** — ~~3 candidates behind a dev toggle~~ **RESOLVED 2026-09-14: locked to Ink + lilac.** `--cg-*` values live unconditionally in `:root`/dark; the citron/cherry sets, `data-palette`, `palette.ts`, and the dev `DesignControls` switcher were removed. |
| D8 | **Fonts** — adopt Bricolage Grotesque (display) + Public Sans (body) + IBM Plex Mono (numeric), self-hosted. Update `BRAND_GUIDE.md` + invariant #10 in the same change. |
| D9 | **Alerts** — build the UI to the handoff shape, but backend (pause/resume, % threshold + stored baseline, edit) is **deferred**. Build **$ alerts fully**; render the **% option disabled** with a "coming soon" reason. Do not fake persistence. |
| D10 | Sealed detail uses sealed terminology (not "Raw Cards / Graded"). |
| D11 | Public binder returns a proper unavailable/access state where needed (incl. the archived-but-public gap). |
| D12 | Add Cmd/Ctrl+K to focus search (keep existing `/`). |
| D13 | Build expandable price-evidence disclosure on result tiles + Top-24 items. |
| D14 | Card artwork `object-fit: contain` on research pages (click-to-enlarge already exists). |
| D15 | POC review controls (Free/Pro toggle, palette switch) are dev-only, never shipped. |
| D16 | **Research sections → tabs** (Price history / Sales / Grading), accepted trade of at-a-glance stacking for tabbed disclosure. |

### Deliberate removals (the only planned feature losses)
1. Mobile bottom tab bar (D3).
2. `/` as a browse grid → highlights Home; grid relocates (D4/D5).
3. Free-scroll Hot 24 → paginated carousel; collapse toggle dropped (D6).
4. All-research-visible-at-once → tabs (D16).

### Blocked / deferred — pending operator decision (do NOT guess; default = preserve current)
- **B1 Lot-decrement policy** (handoff §9.9): keep the **current** behavior (`useQuickAdjustLot` / `useReduceLotQuantity` / `useDeleteCollectionLot`) verbatim. Do not invent an accounting rule. Revisit if the operator defines one.
- **B2 Graded-binder rule** (§9.3): keep current server behavior (graded entry restricted per RLS; import copies verbatim). No UI change asserting a new rule.
- **B3 Free-tier limits** (§4): keep current `tierConfig.ts` values (free: 0 alerts, 5 collections, 1 private binder, 1 collaborator; history = paid-only binary). No new caps.
- **B4 % alert semantics** (§9.4): deferred per D9 — % control disabled.
- **B5 Final palette pick** (D7): ✅ RESOLVED 2026-09-14 — Ink + lilac locked; switcher infra removed.
- **B6 Fonts network fetch**: if Google Fonts is unreachable in the build env, self-hosting the 3 families is blocked; fall back to system stacks + flag, do NOT re-introduce a render-blocking `<link>`.

---

## 1. Token & type foundation (Phase 1) — critical path, everything depends on it

**Strategy: redefine the EXISTING semantic tokens per palette, don't rename the app.** The app already
threads `--cg-*` (components) and `--sh-*` (header). We keep those names and drive their *values* from
`data-palette` × `data-theme`, adding the few semantic tokens the handoff needs that we lack.

### 1a. Attribute model
- `<html data-theme="light|dark" data-palette="citron|lilac|cherry">`.
- `theme.ts` unchanged in spirit (system-pref + persist). Add `palette.ts`: read/persist `data-palette`
  (localStorage `listing-admin-palette`), default `citron`. Applied pre-render in `main.tsx` next to
  `initThemeFromStorage()`.

### 1b. Semantic token map (handoff `--g-*` → app `--cg-*`), defined for BOTH themes × 3 palettes
| Handoff | App token | Meaning |
|---|---|---|
| `--g-bg` | `--cg-bg` | page background |
| `--g-surface` | `--cg-surface` | card/panel surface |
| `--g-ink` | `--cg-text` | primary text |
| `--g-muted` | `--cg-text-muted` | secondary text (must be the *most* legible muted step, per inv #10) |
| `--g-line` | `--cg-border` | thin neutral border |
| `--g-accent` | `--cg-accent` | text/icon/link accent |
| `--g-action` | `--cg-action` *(new)* | filled-button background |
| `--g-action-ink` | `--cg-action-ink` *(new)* | filled-button foreground |
| `--g-soft` | `--cg-accent-soft` *(new)* | tinted accent fill (pressed chip, focus ring) |
| `--g-positive` | `--cg-success` | gains (always w/ ▲/＋ symbol — never color-only) |
| `--g-negative` | `--cg-danger` | losses (always w/ ▼/－ symbol) |
| `--g-photo` | `--cg-photo` *(new)* | art mat background |
| `--g-trim` | `--cg-trim` *(new)* | garage trim stripe |
| `--g-petrol` | `--cg-petrol` *(new)* | dark structural accent (top rules) |
| `--g-label` | `--cg-label-bg` *(new)* | compartment/label chip bg |
| `--g-chart-purple/orange/blue` | `--cg-chart-*` *(new)* | chart series (keep existing chart hues if already defined) |

Values come verbatim from `design/tokens.json` (the source of truth for the numbers). The header
`--sh-*` set is re-pointed to the same palette values so the header matches (currently hardcoded).

**Invariant: components reference semantic tokens, never raw hex.** Split `--cg-action` (filled button
bg + `--cg-action-ink` fg) from `--cg-accent` (text/link) — the handoff explicitly forbids reusing a
text accent as a button fill without its own foreground. Cherry is the case that breaks if you don't.

### 1c. Fonts
- `fonts.css`: add `@font-face` for **Bricolage Grotesque** (400/500), **Public Sans** (400/500),
  **IBM Plex Mono** (400/500), self-hosted woff2 in `public/fonts/` (latin + latin-ext, `font-display:swap`),
  same pattern as the existing Inter/Space blocks. Fetch via the css2 URL with a modern-Chrome UA.
- Token values: `--font-display: 'Bricolage Grotesque', system-ui, sans-serif`;
  `--font-body: 'Public Sans', system-ui, sans-serif`; `--font-mono: 'IBM Plex Mono', ui-monospace, monospace`.
  These replace the Space Grotesk/Space Mono values (dark block) and Inter/Nunito (light).
- Numeric readouts use `font-variant-numeric: tabular-nums` (prices/ranks) — carry the handoff rule.
- **Update `BRAND_GUIDE.md` + invariant #10 (CLAUDE.md) in this same phase** (inv #7).
- Old font files (Inter/Nunito/Space) removed once no token references them.

### 1d. Geometry tokens (from `tokens.json`)
`--radius-panel:8px`, `--radius-control:5px`, `--radius-search:7px`, `--radius-art:6px`; main padding
26px / 16px narrow; section gap 26px. Map onto existing `--radius-*` where present.

### 1e. Dev-only palette + appearance compare control
- A small floating control rendered **only when `import.meta.env.DEV`** (or a `?design=1` guard) that
  switches `data-palette` and theme for review. Import-guarded so it tree-shakes out of prod. This is
  the vehicle to satisfy B5. Mirrors the handoff preview's palette picker; the Free/Pro toggle is NOT
  reproduced (entitlement is server-derived — D15).

**Phase-1 acceptance:** existing app renders unchanged in behavior under `citron` (looks reskinned),
all three palettes switch cleanly in both themes via the dev control, `tsc` clean, `vitest run` green,
`vite build` succeeds, brand guide + inv #10 updated.

---

## 2. App shell (Phase 2) — `SiteHeader.tsx`, `App.tsx`, header CSS

Central, high-coupling; single agent, sequential after Phase 1.

### 2a. Desktop header (two-row, per handoff §2)
- **Row 1:** brand (CG glyph + wordmark) · **Domain switch (Cards / Sealed)** *(new — D1)* · large global
  search · account menu. Row 1 = brand+domain+search+account.
- **Row 2 (subnav):** **Home · Sets · My Collection · Deals · Price alerts** *(add Home + Sets)* with the
  **persistent binder control** pinned to the right of the subnav row (D2).
- Domain switch drives a `data-domain` state (`useDomain()` hook, localStorage `listing-admin-domain`,
  broadcast like `collectionScope`). **Only Home + Sets read it** (D1). Search ignores it (dual-type).
- Persistent binder control: promote `BinderSwitcher`'s trigger to a standalone icon/name/chevron button
  on the subnav row (opens the existing `BinderSwitcher` popover). Visible on every app page. Keep the
  scope (Singles/Sealed) selection where it currently lives OR fold into the domain switch — see note.
- **Must preserve:** account menu items (Settings, Plan & billing, Ingest Health/operator, theme toggle,
  Sign out), upgrade CTA, badges (deals/alerts via `useHeaderBadges`), the `/` shortcut, `useDismiss`
  behavior, scroll shadow, brand→`/` clears search.

### 2b. Search (§2 global behavior)
- Keep the 300ms-debounced live route to `/search?q=`; Enter submits immediately. **Add Cmd/Ctrl+K**
  focus (D12) alongside `/`. Keep the on-`/search` mirror/focus effects.

### 2c. Mobile (§2 narrow, D3)
- **Remove** `.cg-sh-tabbar` (bottom bar) and its `body{padding-bottom:80px}`.
- Search wraps full-width in the sticky header ≤~850px; subnav collapses to icons-with-accessible-names
  ≤~620px so the binder name stays on the row. Keep the drawer for the account/overflow menu.
- Sticky offsets computed from real header height (not the preview's 860px container).
- ≥44px touch targets; 16px min input font on mobile (avoid iOS zoom).

### 2d. Routes (`App.tsx`)
- Add `/sets` (Phase 4). Add `/` = new Home (Phase 3) — **keep** `PokemonDashboard` reachable/relocated.
- **Preserve every existing route + redirect**: `/card/:id`, `/set?series=&set=`, `/collection`,
  `/alerts`, `/settings`, `/deals`, `/search`, `/b/:token`, `/accept-invite`, `/reset-password`,
  `/admin`, `/billing`→`/settings#set-sec-plan`, `/auth`, and the guards (`RequireSession`, `AuthRoute`,
  `HeaderGate`/`FeedbackGate` hidden on `/auth`+`/reset-password`).

---

## 3. Home dashboard (Phase 3) — new `HomePage.tsx` (per domain), `/`

Depends on Phase 2 (domain switch). Sections per handoff §3 "Home and Top 24":

1. **Latest release feature** — real newest set via `newest_default_grid_group_filters()`; artwork +
   set/product discovery links; correct release status. **No hardcoded fixture.**
2. **Collection snapshot (scoped to active binder)** — **reuse the full `CollectionQuickViewWidget`**
   (operator: full widget, no loss). Honors binder scope + Cards/Sealed domain.
3. **Top 24 carousel** — new `Top24Carousel.tsx` (D6). Data from `dashboard_hot_movers` (unchanged).
   4 slides × 6; responsive 6-cols / 3×2 (≤760) / 2×3 (≤480); dots; prev/next disabled at ends;
   keyboard arrows/Home/End; swipe; no auto-rotate; `prefers-reduced-motion`. Each item: rank, art,
   name, current price, signed $ move + direction, and an **expandable Details** (D13) = previous value,
   sold/asking evidence via `SoldTrustMeter`, confidence/freshness, finish-specific holdings. As-of time
   from `list_recent_tcgplayer_ingest_dates`.
4. **Discovery links** — into `/sets` + `/search` (latest/upcoming/past, promos, sealed categories).
5. **Partner offers (active listings)** — **feed = `market_deal_finder`** (existing cross-card view;
   resolves the source question). Prominent placement; sponsored/affiliate disclosure (rel
   `nofollow sponsored`, "View on eBay"); asking vs sold kept distinct; checked-at shown; support
   no-offers / stale / failed states. Reuse `DealCard`.
- Cards vs Sealed = two variants of Home driven by the domain switch (D1). **Never a blended card/sealed chart.**

**Must preserve:** the browse grid isn't deleted — it moves to §4. `.db-intro` Import CSV entry stays
reachable (from Home or Collection).

---

## 4. Discovery: Sets directory + Search (Phase 4)

### 4a. `/sets` — new `SetsDirectoryPage.tsx` (D5)
- Set-tile directory grouped **Latest / Upcoming / Past** with clear status labels.
  - Latest: `newest_default_grid_group_filters()`. Past: distinct `card_set`s by release desc.
  - **Upcoming: data is thin** — no upcoming-set feed exists; only `is_unreleased` (sealed view,
    `set_release_date >= today`). Derive upcoming from sets with a future `set_release_date`; if none
    resolvable, render the section empty (not fabricated). (Ties to B-note: no invented status.)
- Domain-aware (D1): Cards vs Sealed set tiles.
- Drill-in: a set → filtered `CatalogGrid` (reuse) + link to `/set?series=&set=` checklist
  (`SetCompletionPage`, unchanged).
- The **full singles/sealed filter toolbar** (Series/Set/Card#/Promos, category chips, owned/trend
  chips, sort chips, reset, price legend) lands here — carried from `PokemonDashboard` via the shared
  `catalogFilters.tsx`. **Must preserve every control (Regression Guard).**

### 4b. `/search` — `SearchPage.tsx` upgrades
- Keep dual Cards/Sealed groups, independent filters/pages (already correct).
- **Add URL/router state** for active tab + per-group filters + page (currently only `?q` survives) so
  reload/share/back restores state (handoff §2, §8 Search acceptance). Cmd/K + header ownership of input
  preserved.
- **Must preserve:** omnibox parse + echoed hint, zero-result logging, page sizes, relevance default.

---

## 5. Research: card + sealed detail (Phase 5) — `CardDetailPage.tsx` + panels

- **Reskin to tokens** (Phase 1). Layout per handoff §"Card and sealed research": identity/research left,
  prominent **listings column right**; narrow stacks identity → listings → analysis → details.
- **Artwork:** add `object-fit: contain` + neutral mat (`--cg-photo`), no stretch (D14). Keep the
  existing click-to-enlarge lightbox + missing-image fallback.
- **Research tabs (D16):** Price history / Sales / Grading as tabs (proper tab/panel a11y assoc). Keep
  each panel's content: `PriceHistoryChart`, `SalesVelocityStats`, `GradedPricesTable`, `GradingRoiPanel`.
- **Price history ranges:** add **7/30/90/180** controls **and keep the full-series view** as an option
  (currently full-series only — Regression Guard). Multi-grade compare stays (Pro).
- **Sealed terminology (D10):** when `isSealedProduct(card)`, replace "Raw Cards/Graded" labels
  (`MyCollectionPanel`) + Graded/ROI framing with sealed language (MSRP, market/MSRP multiple, price per
  pack where derivable, exclusivity). MSRP cell already exists; **price-per-pack** is new & only shown
  when derivable. Sealed omits grading ROI. "Explore cards in this set" link → checklist.
- **Price evidence / trust:** `SoldTrustMeter` receipt + "Asking" badges preserved (Regression Guard).
- **Active listings:** keep `ActiveListingsPanel` prominent; ensure explicit **affiliate/sponsored
  disclosure text** (handoff §8 Listings — currently only the outbound link exists). checked-at +
  mark-sold preserved.
- **`CardPricingPanel` stays import-clean** (shared with public-pages Astro build) — no Supabase/session
  imports may be added. Reskin via tokens only.
- Gating unchanged (graded/history paid; BIN free).

---

## 6. Collection + binders (Phase 6) — `CollectionPage.tsx` + `collection/**`, binders

- **Reskin to tokens.** The "Ledger" module layout is already close to the handoff; keep module order,
  scope (All/Singles/Sealed), OWNED toggle, loading/failed/empty ordering, partial-error inline paint.
- **Add raw/graded filter** on cards (handoff §"Collection and holdings"; today only a hero insight) —
  a filter chip on `HoldingsList`. Minor, additive.
- **Lot decrement:** keep current policy (**B1** — no change).
- **CSV import:** keep both schemas + preview (valid/unmatched/invalid) + ambiguous picker; already
  matches handoff §"CSV and account". Reskin only.
- **Binder management:** reskin `BinderManagePanel` + `BinderSwitcher`. Keep all controls.
- **Public binder (D11):** `PublicBinderPage` —
  - Add **archived handling**: filter/deny archived (currently an archived-but-public binder still
    renders holdings — real gap).
  - Keep the generic private/missing "unavailable" state; the handoff accepts not distinguishing reasons,
    but ensure **no private/archived data is ever returned** (query already excludes lots/cost).
- **Downgrade banner** stays outside the loading branch.

---

## 7. Deals + Alerts (Phase 7)

- **Deals:** reskin only. Filters (min discount / min price / comp confidence), sorts (biggest discount /
  cheapest / **Most saved = savings desc**, already monetary — §9.5 resolved), `DealCard`,
  `MarkSoldControl`, disclosures — all preserved.
- **Alerts (D9):** reskin the Ledger alerts UI. Build **$ (sold_above/sold_below) create/delete fully**
  (current backend). Render the **% threshold control disabled** with a visible "coming soon — dollar
  targets available now" reason; do NOT submit a % alert (no column/baseline exists — B4). Keep tabs
  (All / 25% off / Wishlist), wishlist ★, sparkline, deal-fed Mark-sold on ALL tab. Do not add pause/edit
  (no backend — deferred). Keep Hot-24 chips non-removable.
- Free-tier `LockedPanel` / `PaidLock` locks preserved on every gated surface.

---

## 8. Cross-cutting states & a11y (Phase 8, woven through each phase, finalized here)

- **Empty / loading / error / locked** states designed for every net-new surface (Home blocks, Sets,
  Top24, evidence disclosure) — the handoff marks these "not yet designed", so we own them. Never show an
  empty state to a *failed* read (follow the existing CollectionPage ordering pattern).
- **A11y (handoff §6):** WCAG 2.2 AA contrast (validate each palette — cherry especially, run the
  `dataviz` validator for chart/meter colors), visible focus, heading hierarchy, tab/panel assoc, dialog
  focus-trap/return + Escape, status announcements after mutations, no color-only meaning (gains/losses
  carry symbols), reduced motion, ≥44px targets, 16px mobile inputs.
- **Currency/format:** never render NaN/Infinity; consistent formatting (reuse `priceFormat`).

---

## 9. Testing, docs, verification

- **Tests:** update `vitest` suites broken by the shell/IA/token changes (`SiteHeader`, `App`,
  `PokemonDashboard`/Home, `SearchPage`, `CatalogGrid`, collection/alerts). Add tests for new pure logic
  (domain hook, palette, Top24 slide math, sets grouping, search URL state). Keep root `jest` (pipeline)
  green. `tsc` clean, `vite build` succeeds each phase.
- **Docs (inv #7):** update `CLAUDE.md` (routes, components, invariant #10), `docs/FRONTEND.md`,
  `docs/BRAND_GUIDE.md` in the same changes as the code. Add a `COMPLETED_FEATURES.md` entry.
- **No `supabase db push`, no push to `main`** without operator approval. Work stays on
  `09-14-ui-overhaul`. Browser pass is required before "done" (Chrome may be unavailable in-session —
  flag if so).

---

## 10. Regression Guard (acceptance-gating — verify each in the real app before "done")

- [ ] Omnibox card-in-hand search ("Charizard 199/165") + echoed parse hint
- [ ] Zero-result search logging
- [ ] Singles trend chips + owned / not-owned chips
- [ ] Price-legend `<details>` explainer
- [ ] Sort chips + "Reset all filters & sort" with active-count badge
- [ ] `CollectionQuickViewWidget` detail (sparkline, most-valuable, biggest movers) on Home
- [ ] Tile intelligence: set-value-rank badge, PSA-10 hints, sold-source + trust badges, "Asking" basis badge, eBay sold-search button
- [ ] Per-finish −/qty/+ steppers (grid, checklist, card detail)
- [ ] `PriceHistoryChart` full-series view kept alongside 7/30/90/180
- [ ] `SoldTrustMeter` receipt (provenance / sample / freshness / plausibility)
- [ ] Deep links + redirects: `/`, `/set?series=&set=`, `/card/:id`, `/b/:token`, `/billing`→settings
- [ ] Realtime sold-comp updates + grid freeze-during-churn
- [ ] Set completion: overall + per-rarity bars + All/Owned/Missing
- [ ] Collection All/Singles/Sealed scope + OWNED toggle persistence
- [ ] Feedback FAB + `/admin` operator surface untouched
- [ ] Every existing route/guard/redirect works
- [ ] Entitlement gates server-derived; dev palette/tier toggles absent from prod build
- [ ] gains/losses never color-only; no NaN/Infinity; asking never labeled sold

---

## Phase sequencing (dependency order)

1. **Phase 1 Foundations** (tokens/fonts/geometry/dev-toggle/palette+theme) — blocks all.
2. **Phase 2 Shell** (header, domain switch, persistent binder, mobile, Cmd/K, routes).
3. **Phase 3 Home** (needs domain switch).
4. **Phase 4 Discovery** (`/sets` + `/search` state) — houses the relocated grid.
5. **Phase 5 Research** (detail reskin, tabs, ranges, sealed terms, object-fit).
6. **Phase 6 Collection + binders** (reskin, raw/graded filter, public-binder access).
7. **Phase 7 Deals + Alerts** (reskin, $-only alerts, % disabled).
8. **Phase 8 Cross-cutting** (states, a11y, palette contrast validation) + tests/docs finalize.

Phases are largely **sequential** (shared `styles.css`/`App.tsx`/`SiteHeader.tsx` = concurrent-edit
conflicts). Parallelize only genuinely independent leaf files. Lead verifies (`tsc` + `vitest run` +
`vite build`, reads full diff) between phases.
