# TEMP — POST-05 Hot-Mover Alert Testing (for follow-up agent)

> **Status:** Draft test plan + integration test skeleton, not yet executed end-to-end.
> Delete this file once its contents have been executed/reviewed and (if useful) folded into
> a permanent test location — it is not meant to live in the repo long-term.
>
> **Context:** POST-05 (hot-mover-membership alerts) was just implemented on top of the
> already-shipped POST-04 (sold-threshold alerts). Changes touched:
> - `supabase/migrations/20260711000000_hot_mover_alerts.sql` — `dashboard_hot_mover_entries`
>   table, `alert_subscriptions` extended for `hot_mover_enter` kind (nullable
>   `threshold_cents`, partial unique index), `due_hot_mover_alerts()`, both
>   `finalize_listing_catalog_generation_bump()` overloads recreated to log new entrants.
> - `supabase/functions/alert-dispatcher/index.ts` — now also dispatches hot-mover alerts.
> - `listing-admin/src/useAlerts.ts` — `hot_mover_enter` kind, `findHotMoverAlert()`.
> - `listing-admin/src/PokemonDashboard.tsx` — bell toggle on each Hot 24 tile.
> - `listing-admin/src/AlertsPage.tsx`, `CardDetailPage.tsx` — render the new alert kind.
>
> Already verified during implementation: migration applies cleanly against a fresh
> `supabase db reset`, constraints/indexes/cron job exist as expected, `tsc --noEmit` clean,
> full Vitest suite (61 tests) green, production `vite build` succeeds. **Not yet verified:**
> the actual UI click-through, and a true end-to-end DB flow (entry → alert due → dispatch →
> debounce). That's what's left below.

---

## 1. Manual Test Plan

### Prerequisites

- Local Supabase running (`supabase start` / `supabase status`) with migrations applied
  (`supabase db reset` to be sure this migration is included).
- `listing-admin` dev server running (`npm run dev` from `listing-admin/`), pointed at the
  local Supabase instance (`.env` with `VITE_SUPABASE_URL=http://127.0.0.1:54321` and the
  local anon key from `supabase status`).
- A signed-up test account (magic link or password — see `TEST_LOGIN_EMAIL`/
  `TEST_LOGIN_PASSWORD` in `listing-admin/.env` if already configured, otherwise sign up fresh
  via the app's `/`  auth page).
- At least one card in `dashboard_hot_movers` — if empty locally, seed manually:
  ```sql
  -- pick any existing catalog card id
  insert into public.dashboard_hot_movers (pokemon_card_image_id, rank, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign, updated_at)
  select id, 1, 500, 1, now() from public.pokemon_card_images where card_number is not null limit 1
  on conflict (rank) do update set pokemon_card_image_id = excluded.pokemon_card_image_id;
  ```

### Steps

1. **Hot 24 bell toggle appears only when signed in.**
   - Load the dashboard signed out → confirm no bell icon renders on Hot 24 tiles.
   - Sign in → confirm a bell icon now renders top-left on every Hot 24 tile, outline
     (not filled), and does not visually collide with the existing blue "owned" dot
     (top-right).

2. **Subscribing via the bell toggle.**
   - Click the bell on a Hot 24 tile. Confirm:
     - Clicking does **not** navigate to the card detail page (click is captured/stopped).
     - The bell becomes filled/highlighted immediately (optimistic or post-mutation).
     - A row appears in `alert_subscriptions` with `alert_kind = 'hot_mover_enter'`,
       `threshold_cents IS NULL`, `card_type = 'Normal'`.
   - Reload the page → bell should still show filled state for that card (state persisted
     server-side, not just local React state).

3. **Unsubscribing.**
   - Click the same (now-filled) bell again. Confirm it reverts to outline and the row is
     deleted from `alert_subscriptions`.

4. **Duplicate-subscribe guard.**
   - Subscribe to the same card twice in a row (fast double-click, or two browser tabs).
     Confirm no duplicate row is created (the partial unique index
     `alert_subscriptions_hot_mover_unique` should either no-op or the second insert should
     fail cleanly without crashing the UI — check browser console/network tab for the
     insert response).

5. **`/alerts` page.**
   - Navigate to `/alerts` with at least one `hot_mover_enter` alert and one sold-threshold
     alert active. Confirm:
     - The hot-mover row renders `"enters Hot 24"` with no finish badge and no `$` amount.
     - The sold-threshold row still renders finish + `sold ≥ / sold ≤ $X.XX` as before
       (regression check — POST-04 must still work).
     - Delete works from this page for both kinds.

6. **`CardDetailPage.tsx` alert panel regression check.**
   - Open a card detail page for a card you've bell-subscribed to from the dashboard.
     Confirm the Price Alerts panel's list also shows `"enters Hot 24"` for that
     subscription (list is keyed by card id, not by which UI created the alert), alongside
     any sold-threshold alerts created directly on that page.

7. **Dispatcher stub log (no email provider wired up — this is expected).**
   - Manually invoke the dispatcher against local Supabase:
     ```bash
     curl -s -X POST http://127.0.0.1:54321/functions/v1/alert-dispatcher \
       -H "x-cron-secret: $LISTING_CRON_SECRET" | jq
     ```
   - Response should include `{"ok":true,"dispatched":N,"sold":X,"hot_mover":Y}`.
   - Check the Edge Function logs (`supabase functions logs alert-dispatcher` or the Studio
     log viewer) for `[alert-dispatcher] stub-send ... hot_mover_enter entered_at=...` lines
     — confirm **no email address or other PII** appears in the log line.

8. **End-to-end "entered Hot 24" trigger (requires a finalize run).**
   - Subscribe to a card that is *not* currently in `dashboard_hot_movers`.
   - Force it into the hot movers list and trigger finalize, e.g.:
     ```sql
     select public.force_catalog_finalize();
     ```
     (or bump that card's price delta so it naturally ranks into the top 24, then run
     finalize).
   - Confirm a new row appears in `dashboard_hot_mover_entries` for that card.
   - Re-invoke the dispatcher (step 7) and confirm the alert now fires (`hot_mover` count
     includes it) and `alert_subscriptions.last_triggered_at` is updated.
   - Re-invoke the dispatcher again immediately without another finalize run → confirm the
     alert does **not** fire again (no new `dashboard_hot_mover_entries` row since
     `last_triggered_at`).

---

## 2. Integration Test (skeleton — needs to be wired into the repo's test setup)

This repo has no existing DB-integration test harness (root Jest tests in `__tests__/` are
pure-function unit tests against pipeline logic; `listing-admin` Vitest tests are pure React/
util unit tests). Adding a DB-backed integration test is a real infra decision — pick one
before landing this:

- **Option A:** a standalone `tsx` script under `listing-pipeline/cli/` (matches the existing
  operator-script convention) that a human/agent runs manually against local Supabase, not
  wired into `npm test` or CI.
- **Option B:** a new Jest project (e.g. `__tests__/integration/`) with its own
  `jest.config` pointed at Node environment, gated behind an env var (e.g.
  `RUN_DB_INTEGRATION_TESTS=1`) so `npm test` in CI doesn't require a live Supabase instance.
- **Option C:** pgTAP inside a migration-adjacent test file, run via `supabase test db`.

**Recommendation for whoever picks this up:** Option B is closest to how the rest of the
JS/TS codebase is tested and keeps the test in the same language/tooling as
`useAlerts.ts`/`alert-dispatcher`, but confirm with the team before adding new test
infrastructure.

Below is a working draft (validated logic against the local DB via `supabase db query`
during implementation, but **not yet run as an actual test file** — needs to be dropped into
whichever harness is chosen above, plus real cleanup/teardown and a real auth user instead of
a raw `auth.users` insert).

```ts
// DRAFT — not wired into any test runner yet. See notes above.
// Exercises: alert_subscriptions hot_mover_enter constraint, due_hot_mover_alerts(),
// mark_alerts_triggered(), and the debounce-on-no-new-entry behavior.
//
// Requires: local Supabase running (`supabase start`), SUPABASE_URL/SERVICE_ROLE_KEY env
// vars pointed at it (local demo values from `supabase status` work fine — they are not
// secrets, just fixed local dev keys).

import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SERVICE_ROLE_KEY) {
  throw new Error("Set SUPABASE_SERVICE_ROLE_KEY (local demo value from `supabase status`)");
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

describe("POST-05 hot-mover alerts (integration)", () => {
  let testUserId: string;
  let testCardId: string;
  let alertId: string;

  beforeAll(async () => {
    // TODO: replace with admin.auth.admin.createUser({ email, password }) and capture
    // the real user id — a bare auth.users insert (via RPC or raw SQL) skips Supabase's
    // own auth invariants (identities table, etc.) and may not be safe long-term.
    const { data: userData, error: userErr } = await admin.auth.admin.createUser({
      email: `post05-test-${Date.now()}@example.com`,
      password: "test-password-not-used",
      email_confirm: true,
    });
    if (userErr) throw userErr;
    testUserId = userData.user!.id;

    const { data: cardRow, error: cardErr } = await admin
      .from("pokemon_card_images")
      .select("id")
      .not("card_number", "is", null)
      .limit(1)
      .single();
    if (cardErr) throw cardErr;
    testCardId = cardRow.id;
  });

  afterAll(async () => {
    // TODO: also delete alert_subscriptions / dashboard_hot_mover_entries / dashboard_hot_movers
    // test rows explicitly rather than relying only on cascade, to avoid polluting a shared
    // local DB between test runs.
    if (testUserId) await admin.auth.admin.deleteUser(testUserId);
  });

  it("rejects a threshold_cents value on a hot_mover_enter alert", async () => {
    const { error } = await admin.from("alert_subscriptions").insert({
      user_id: testUserId,
      pokemon_card_image_id: testCardId,
      card_type: "Normal",
      alert_kind: "hot_mover_enter",
      threshold_cents: 100, // should violate alert_subscriptions_threshold_cents_check
    });
    expect(error).not.toBeNull();
  });

  it("creates a hot_mover_enter alert with null threshold and enforces one-per-card uniqueness", async () => {
    const { data, error } = await admin
      .from("alert_subscriptions")
      .insert({
        user_id: testUserId,
        pokemon_card_image_id: testCardId,
        card_type: "Normal",
        alert_kind: "hot_mover_enter",
        threshold_cents: null,
      })
      .select("id")
      .single();
    expect(error).toBeNull();
    alertId = data!.id;

    // Second subscribe attempt for the same user+card should violate the partial unique index.
    const { error: dupeError } = await admin.from("alert_subscriptions").insert({
      user_id: testUserId,
      pokemon_card_image_id: testCardId,
      card_type: "Normal",
      alert_kind: "hot_mover_enter",
      threshold_cents: null,
    });
    expect(dupeError).not.toBeNull();
  });

  it("due_hot_mover_alerts() is empty until the card is a current hot mover with a fresh entry", async () => {
    const { data, error } = await admin.rpc("due_hot_mover_alerts");
    expect(error).toBeNull();
    expect((data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId)).toBe(false);
  });

  it("fires once the card is in dashboard_hot_movers with a fresh dashboard_hot_mover_entries row", async () => {
    await admin.from("dashboard_hot_movers").upsert(
      {
        pokemon_card_image_id: testCardId,
        rank: 1,
        tcgplayer_card_max_abs_price_delta_cents: 500,
        tcgplayer_card_price_delta_sign: 1,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "rank" },
    );
    await admin.from("dashboard_hot_mover_entries").insert({ pokemon_card_image_id: testCardId });

    const { data, error } = await admin.rpc("due_hot_mover_alerts");
    expect(error).toBeNull();
    const match = (data ?? []).find((row: { alert_id: string }) => row.alert_id === alertId);
    expect(match).toBeDefined();

    // Simulate the dispatcher marking it triggered.
    const { error: markError } = await admin.rpc("mark_alerts_triggered", { p_alert_ids: [alertId] });
    expect(markError).toBeNull();
  });

  it("does not re-fire without a new entry after last_triggered_at", async () => {
    const { data, error } = await admin.rpc("due_hot_mover_alerts");
    expect(error).toBeNull();
    expect((data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId)).toBe(false);
  });

  it("fires again after a new dashboard_hot_mover_entries row lands", async () => {
    await admin.from("dashboard_hot_mover_entries").insert({ pokemon_card_image_id: testCardId });
    const { data, error } = await admin.rpc("due_hot_mover_alerts");
    expect(error).toBeNull();
    expect((data ?? []).some((row: { alert_id: string }) => row.alert_id === alertId)).toBe(true);
  });
});
```

### Open items for the follow-up agent

- [ ] Pick a home for this test (Option A/B/C above) and get it actually running once.
- [ ] Replace the placeholder `auth.admin.createUser` password with whatever convention the
      rest of the codebase uses for ephemeral test users (check if one already exists before
      inventing a new one).
- [ ] Decide whether this should run in CI (needs a Supabase service container) or stay a
      local-only/manual script — CI currently only runs build/test per `CLAUDE.md`
      ("CI ... build/test only, not scheduling"), and this repo has never run DB-backed tests
      in CI before, so this is a real decision, not a rubber stamp.
- [ ] Add explicit teardown for `alert_subscriptions` / `dashboard_hot_movers` /
      `dashboard_hot_mover_entries` test rows (don't rely solely on user cascade-delete).
- [ ] Run the Manual Test Plan above against a real browser session and record results.
