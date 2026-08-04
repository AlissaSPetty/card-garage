# Price Alerts page — test plan (2026-08-01)

Covers the `/alerts` page rebuilt to the Ledger design in `55933c9`
(`docs/design/price-alerts-handoff/`): every alert a user owns on one screen, singles and
sealed in separate tables, each row with current sold price + delta, a 90-day sparkline with
its thresholds drawn on it, alert chips, last-fired, and inline add/edit.

**Scope.** `AlertsPage.tsx` (container: header, email-destination bar, **three top-level tabs
`All` / `25% off` / `Wishlist`** + search, `+ New alert` popover, remove-last confirm,
empty/loading/locked/error states) and `listing-admin/src/alerts/` — `alertsModel.ts`,
`useAlertCardData.ts` (shared read side), `useAlertsData.ts` (ALL tab), `useWishlistData.ts`
(Wishlist tab), `AlertsTable.tsx`, `AlertSparkline.tsx`, `AlertAddForm.tsx`, `NewAlertPopover.tsx`,
`DealsTab.tsx` + shared `listing-admin/src/DealCard.tsx` (25% off tab), `WishlistTab.tsx`. Backend
is unchanged (`useAlerts.ts` create/delete against `alert_subscriptions`, `useWatchlist.ts` against
`watchlist`, `useDealFinder.ts` against `market_deal_finder`; migration `20260710000000`).

**Changed 2026-08-01 (this pass):** the `ALL/TRIGGERED/ARMED` status filter was **replaced** by
three top-level tabs; **Hot-24-entry chips are no longer removable** (no create path exists for
them). Give §3, §3a, §3b and the Hot-24 line in §5 a first pass.

**Companion automated suites.**
- `listing-admin/src/alerts/alertsModel.test.ts` — 22 Vitest cases (pure model: bucketing,
  chips, `pctAway`, sparkline geometry, `priceSuggestions`, filters/counts, `buildAlertRows`
  `extraCardIds` seeding for the Wishlist tab).
- `listing-admin/src/alerts/AlertsTable.test.tsx` — 2 Vitest cases (Hot-24 chip renders no ✕;
  sold-threshold chips keep theirs).
- `__tests__/integration/alertsPage.integration.test.ts` — DB-backed (this change): the page's
  read side — ALERT_SELECT/CARDS/SOLD/HISTORY/LOTS column lists resolve, the 90-day history
  window, cost-basis lookup, chunked `.in()` headroom, and owner-scoped RLS on every read/write.
- `__tests__/integration/alertSubscriptions.integration.test.ts` — the dispatcher side
  (`due_*`, `mark_alerts_triggered`, threshold/uniqueness constraints). Not re-tested here.

---

## 0. Pass log

_No browser pass run yet._ Automated (2026-08-01): listing-admin unit suite green (695), incl. the
new `AlertsTable.test.tsx` (Hot-24 non-removable) and `buildAlertRows` `extraCardIds` cases;
`tsc -b` + `vite build` clean.

---

## 1. Setup

```
supabase stop && supabase start          # pick up any config.toml edits (see the auth-plan caveat)
supabase db reset                        # migrations current
cd listing-admin && npm run dev          # :5174
```

Fixtures — build through the UI where possible so the paths are the real ones:

- **A** — a **paid** account (Collector Pro / seller_pro). Alert creation is paid-only
  (cap trigger, `20260807000000`: free cap 0). Set the tier with
  `update billing_subscriptions set tier='seller_pro' where user_id=…` or via a Stripe test sub.
- **F** — a **free** account, no alerts, for the locked-state box.
- On **A**, seed a spread through the UI before starting: at least one **single** with an
  `↑ ABOVE` and a `↓ BELOW` alert (so "both directions" hides `+ ADD`), one **sealed** product
  alert, and — if you can — one that has already fired (or stamp `last_triggered_at` via SQL on
  one alert to exercise the fired/triggered paths without waiting on the dispatcher).

---

## 2. Header, counts & email bar

- [ ] `/alerts` header reads **"Price alerts"**, breadcrumb **My Collection / Price alerts**.
- [ ] The methodology line reads `N alerts on M items · K triggered` and the singular/plural is
      right at 1 alert / 1 item (`counts.total === 1`, `allRows.length === 1`).
- [ ] Email-destination bar shows the signed-in email under **SENDING TO**, cadence copy, and a
      **Change →** link to `/settings`.
- [ ] Brand string in the top-left is **"Card Garage"** (not "Pokemon Cards" — see the auth
      plan's finding #2). Nav shows **Alerts** as the active link.

## 3. Tabs + search

- [ ] The segmented control shows exactly three tabs: **`ALL n`** (n = total alerts), **`25% OFF`**,
      **`WISHLIST n`** (n = watched-card count). No `TRIGGERED`/`ARMED` filters remain.
- [ ] Tabs are **top-level views**, not filters — switching to `25% OFF` or `WISHLIST` replaces the
      whole body, and switching back to `ALL` restores the alert tables.
- [ ] Search box shows on **ALL** and **WISHLIST** (placeholder "Search your alerts" / "Search your
      wishlist"), and is **hidden on 25% OFF**. Search filters by name **and** subtitle; clearing
      restores all. A no-match search on ALL shows **"No alerts match this search."**.
- [ ] The search term is shared state — confirm switching ALL↔WISHLIST keeps what you typed (this
      is intentional).

## 3a. `25% OFF` tab (deals)

- [ ] Shows active BIN listings **≥ 25% under comp** — the same cards as `/deals` at its 25% filter,
      whole-catalogue (NOT limited to your alerts/wishlist). Each card links to `/card/:id` and has a
      **View on eBay →** affiliate link (`rel="… sponsored"`).
- [ ] Section meta reads `N listings under comp`; the methodology sentence names 25%.
- [ ] Empty/loading/error render as the section skeleton / "No listings are 25% under comp right
      now." / "Couldn't load deals." — never a blank panel.
- [ ] This tab renders for a paid account regardless of how many alerts they have (including zero).

## 3b. `WISHLIST` tab

- [ ] Lists the cards on the user's **watchlist** (the card-detail ☆). A watched card with **no
      alert** shows a row with just **+ ADD**; a watched card that already has alerts shows its chips.
- [ ] Singles and sealed watched items split into the two tables, same as ALL.
- [ ] **+ ADD / EDIT** on a wishlist row opens the same AlertAddForm and creates a real alert
      (which then also appears on the ALL tab). Removing the last chip uses the same remove-last
      confirm.
- [ ] An alerted card the user is **not** watching does **not** appear here (alerts scoped to
      watched ids).
- [ ] Empty (no watched cards): **"Nothing on your wishlist yet"** with a link to add via a card's
      detail page — not a spinner, not an error.

## 4. Tables (Single cards / Sealed products)

- [ ] Singles and sealed render as **separate** tables; a sealed product (blank card_number)
      never appears under Single cards and vice-versa.
- [ ] Section meta reads `X ALERTS · Y CARDS` / `Y PRODUCTS` with correct pluralization.
- [ ] **Price now** shows the sold average for the primary finish; a delta ▲/▼ shows only when
      non-zero and now reads **both the dollar move and the %** (e.g. `▲ +$7 · +3.4%`). Card with
      no sold comp falls back to the TCG price.
- [ ] **Row height is uniform** within (and across) the Single/Sealed tables: long **sealed product
      names wrap to two lines** and every row reserves that two-line space, so a short single-card
      name and a wrapped sealed name leave rows the same height (no ragged/jumpy rows).
- [ ] The **90-day sparkline** draws; the dashed threshold line(s) land on-canvas relative to
      the trend; a card with < 2 history points shows no line (not a flat line).
- [ ] Chips: armed = grey, fired = violet; glyph/word correct (`↑ ABOVE` / `↓ BELOW` /
      `★ HOT 24`); threshold price shown; finish label shown only when the card spans >1 finish
      or is graded; `· N% away` on armed, `· fired <ago>` on fired.
- [ ] **Last fired** column: `Never` when unfired, else a relative time; rows sort recently-fired
      first, then by current value.
- [ ] Row card name/subtitle links to `/card/:id`.

## 5. Add / edit / remove

- [ ] A card can hold **any number** of alerts — add several `↑ ABOVE` at different prices and
      several `↓ BELOW`; all chips render and none is refused for being "already covered".
- [ ] **+ ADD** and **EDIT** appear whenever you're under the account cap — they do NOT disappear
      once a card has both directions.
- [ ] Inline **AlertAddForm**: **both** `↑ ABOVE` and `↓ BELOW` are always offered; the threshold
      field pre-fills to current price; `+N%/−N% from now` updates as you type.
- [ ] Adding the **exact** same alert twice (same direction + threshold + finish) is rejected with
      **"You already have that exact alert on this card."** (not a raw Postgres error).
- [ ] Suggestion chips (90D/30D HIGH or LOW, and **WHAT I PAID / 2× PAID** only when a cost
      basis exists) fill the field; **no $0 suggestion** ever appears.
- [ ] Save with an empty/≤0 price shows **"Enter a valid price."** and does not submit.
- [ ] Save creates the alert (chip appears, meter/counts update); Cancel/CLOSE dismisses.
- [ ] Removing one chip when the card has others deletes immediately (no confirm).
- [ ] Removing the **last** chip on a card opens the **remove-last confirm** dialog naming the
      card/product; **Keep it** aborts, **Remove alert** deletes and the row leaves the table.
- [ ] A **`★ HOT 24`** chip has **no ✕** — it cannot be removed from this page (there is no create
      path for hot-mover alerts). A sold-threshold chip on the same card keeps its ✕. (The
      `CardDetailPage` alerts panel still shows a × for hot alerts — known follow-up, out of scope.)

## 6. + New alert popover

- [ ] **+ New alert** opens the popover; typing < 3 chars shows "Type at least 3 characters.".
- [ ] Search covers the **whole catalogue** including cards/products you don't own; a card that
      already has an alert shows an **IN LIST** badge but keeps its ↑/↓ buttons (you can add more).
- [ ] Picking a direction reveals the inline `$` field focused; Save creates a `sold_above` /
      `sold_below` alert and closes the popover; ESC / ESC-button closes it.

## 7. Cap, tiers & states

- [ ] **Free account F:** `tierReady && !alertsAllowed` shows the **LockedPanel** upgrade copy;
      no + New alert button, no email bar.
- [ ] **At cap** (paid, alerts == tier cap: pro 25 / shop 100): **+ New alert** is disabled with
      the limit tooltip; row **+ ADD**/**EDIT** hidden. Cap is server-enforced
      (`alert_subscription_cap_for_tier`) — confirm a direct insert past cap is rejected.
- [ ] **Empty (paid, zero alerts):** first-run **"No alerts yet"** card with a + New alert CTA.
- [ ] **Loading:** skeleton rows show while the first read is in flight.
- [ ] **Error:** with the alerts read forced to fail (e.g. offline), the **"Couldn't load your
      alerts."** note shows — never the empty state (failure is checked before emptiness).

## 8. Responsive & a11y

- [ ] At ~375px the tables scroll horizontally inside `cg-cd-table-scroll`; the page body does
      not scroll sideways.
- [ ] Tab segmented control exposes `aria-pressed`; search input labelled; remove-last dialog
      is `role="dialog" aria-modal`; chip ✕ has `aria-label`.
- [ ] Light and dark themes both legible (armed/fired chip contrast, delta colors, sparkline).

## 9. Known deviations from the hi-fi (verify they're intentional, not bugs)

Backend-forced, flagged in `alertsModel.ts` / `AlertsPage.tsx` — confirm the app behaves as
these describe rather than treating them as defects:

- [ ] Chips show a **relative fired time**, not a "triggered N×" count (no `fired_count` column;
      dispatcher only stamps `last_triggered_at`).
- [ ] There is **no threshold-edit** path — "edit" is remove-the-chip-then-add (no UPDATE RLS
      policy on `alert_subscriptions`).
- [ ] There is **no per-card cap** — a card can hold any number of alerts (many thresholds, both
      directions); the only limit is the account-level tier row-count trigger. The DB refuses only
      an EXACT duplicate.
- [ ] Suggested prices are computed **client-side** from the 90-day series (+ cost basis).

---

## 3'. Not covered by anything

- Live email delivery (Resend) end-to-end — inert until secrets set; the dispatcher's send/mark
  path is out of scope here (see `alert-dispatcher/` + `_shared/listing/alert_email.ts`).
- The dispatcher actually flipping a chip to fired in real time via Realtime — this plan stamps
  `last_triggered_at` manually rather than waiting on a cron tick.
