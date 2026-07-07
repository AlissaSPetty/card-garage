# POST-08 Portfolio Valuation — Manual Test Plan

> Temporary working doc for verifying the `/collection` page (portfolio
> valuation) end-to-end in a real browser. Delete once executed and any
> follow-ups are filed — same convention as the removed `TEMP_POST05_TESTING.md`.

**Automated coverage already done (see PR/session notes) — this doc is only
for what automation can't see: real pixels, real-time UI updates, and click-
through navigation.**

- `listing-admin/src/usePortfolioValuation.test.ts` (Vitest) — pure
  `combineUnitValueCents()` blend logic.
- `__tests__/integration/portfolioValuation.integration.test.ts` (Jest, DB-backed,
  `RUN_DB_INTEGRATION_TESTS=1 npm run test:integration`) — RLS scoping +
  blend math against real Postgres tables.
- `listing-pipeline/cli/verify-portfolio-valuation.ts` (`npm run
  verify-portfolio-valuation` from `listing-pipeline/`) — standalone smoke
  script, seeds + reads back + tears down against a real Supabase instance.

## Prerequisites

1. `supabase start` (local Supabase running) and `supabase migration up`.
2. `listing-admin/.env` has `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`
   pointed at the **local** instance (not production — check before running).
3. `TEST_LOGIN_EMAIL` / `TEST_LOGIN_PASSWORD` set to a real signed-up local
   account (see `.env.example`).
4. `cd listing-admin && npm run dev`.

## Steps

1. **Sign in** with the test account. Confirm the header shows Collection /
   Alerts / Billing nav links on the dashboard, and that "Collection" is
   present (and correctly marked active) on the Alerts and Billing pages too.
2. **Add to collection.** On the catalog grid, use a card's stepper to own a
   few copies of a single card (pick one finish, e.g. Holo) and, switching to
   Sealed Products mode, own one sealed product via its stepper.
3. **Dashboard banner.** Confirm the "My Collection Portfolio" banner appears
   with a value and a **"Full valuation →"** link. Click it.
4. **`/collection` page renders:**
   - Header shows Total Portfolio Value, Single Cards, and Sealed Products
     stat tiles with non-zero values.
   - A row exists per owned `(card, finish)` with: name (links to the card
     detail page), finish badge for singles (no badge for sealed), quantity
     (`×N`), unit value, and a line total.
   - If the owned card has no eBay sold data yet, its row shows a **"Sold
     N/A"** badge next to the unit value (hover shows the tooltip explaining
     it's a TCG-only estimate).
   - The disclaimer sentence ("Estimates for informational purposes…") is
     visible.
5. **Blend correctness spot-check.** Open the same card's detail page in
   another tab, note its TCGplayer price and eBay sold average (if any) for
   the owned finish. Confirm `/collection`'s unit value for that row equals
   `max(tcg, sold)` (or the TCG value alone if sold is missing).
6. **Realtime update.** With `/collection` open, use the Supabase Studio SQL
   editor (or `supabase db query`) to update or insert a
   `market_sold_comps` row for one of your owned cards, e.g.:
   ```sql
   update public.market_sold_comps
     set average_price_cents = average_price_cents + 5000, updated_at = now()
     where pokemon_card_image_id = '<your owned card id>' and card_type = '<finish>';
   ```
   Confirm the `/collection` row's unit value and the header totals update
   within ~1 second, with no manual page refresh.
7. **Remove from collection** (stepper back to 0 on the dashboard or card
   detail page) and confirm the row disappears from `/collection` and totals
   drop accordingly, without a full page reload.
8. **Empty state.** With a fresh account (or after removing everything from
   collection), confirm `/collection` shows the "Nothing in your collection
   yet…" message instead of a blank/errored page.

## Known-good baseline (from automated runs, 2026-07-07)

- Jest DB integration: 4/4 passed (RLS isolation, finish-aware TCG lookup,
  sold-comp blend taking the higher value).
- CLI smoke script: 10/10 checks passed against a seeded local user.
- `npx tsc --noEmit`, `npx vitest run` (64/64), and `npm run build` all clean.

## Follow-ups to file if anything above fails

- Note whether the failure is rendering-only (browser) vs. data (would have
  shown up in the automated suites above — if so, the automated coverage
  has a gap worth closing first).
