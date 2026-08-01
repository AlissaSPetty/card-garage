# Price Alerts page — test plan (2026-08-01)

Covers the `/alerts` page rebuilt to the Ledger design in `55933c9`
(`docs/design/price-alerts-handoff/`): every alert a user owns on one screen, singles and
sealed in separate tables, each row with current sold price + delta, a 90-day sparkline with
its thresholds drawn on it, alert chips, last-fired, and inline add/edit.

**Scope.** `AlertsPage.tsx` (container: header, email-destination bar, `ALL/TRIGGERED/ARMED`
filter + search, `+ New alert` popover, remove-last confirm, empty/loading/locked/error states)
and `listing-admin/src/alerts/` — `alertsModel.ts`, `useAlertsData.ts`, `AlertsTable.tsx`,
`AlertSparkline.tsx`, `AlertAddForm.tsx`, `NewAlertPopover.tsx`. Backend is unchanged
(`useAlerts.ts` create/delete against `alert_subscriptions`; migration `20260710000000`).

**Companion automated suites.**
- `listing-admin/src/alerts/alertsModel.test.ts` — 19 Vitest cases (pure model: bucketing,
  chips, `pctAway`, sparkline geometry, `priceSuggestions`, filters/counts).
- `__tests__/integration/alertsPage.integration.test.ts` — DB-backed (this change): the page's
  read side — ALERT_SELECT/CARDS/SOLD/HISTORY/LOTS column lists resolve, the 90-day history
  window, cost-basis lookup, chunked `.in()` headroom, and owner-scoped RLS on every read/write.
- `__tests__/integration/alertSubscriptions.integration.test.ts` — the dispatcher side
  (`due_*`, `mark_alerts_triggered`, threshold/uniqueness constraints). Not re-tested here.

---

## 0. Pass log

_No browser pass run yet._ Automated: model unit suite green; DB-backed read-side suite added.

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

## 3. Filter + search

- [ ] `ALL n` / `TRIGGERED n` / `ARMED n` counts sum correctly (`ALL = TRIGGERED + ARMED`) and
      match the header's total/triggered.
- [ ] Selecting **TRIGGERED** shows only rows with a fired chip; **ARMED** only rows with none.
- [ ] Search filters by card name **and** by subtitle (number · set); clearing restores all.
- [ ] With a filter/search that matches nothing but alerts exist, the **"No alerts match this
      filter."** note shows (not the first-run empty state).

## 4. Tables (Single cards / Sealed products)

- [ ] Singles and sealed render as **separate** tables; a sealed product (blank card_number)
      never appears under Single cards and vice-versa.
- [ ] Section meta reads `X ALERTS · Y CARDS` / `Y PRODUCTS` with correct pluralization.
- [ ] **Price now** shows the sold average for the primary finish; a delta ▲/▼ shows only when
      non-zero. Card with no sold comp falls back to the TCG price.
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
- [ ] Filter segmented control exposes `aria-pressed`; search input labelled; remove-last dialog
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
