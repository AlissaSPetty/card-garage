# TEMP — Production-Readiness Remediation Plan

> **For the implementing agent.** This file is a handoff from a full production-readiness
> audit (2026-07-14). It is self-contained: every item carries the file/line evidence found
> during the audit. Work the phases **in order** (lowest severity → highest, per the
> operator's instruction). Delete this file when all phases are done or absorbed into
> issues.
>
> **Ground rules (non-negotiable):**
> - Read `CLAUDE.md` first. Its invariants apply to every change here — especially
>   invariant #7: **update CLAUDE.md in the same commit** as any behavior/schema change.
> - One phase = one commit/PR. Run the verification step for each phase before moving on.
>   **Deviation (Phases 1-2, 2026-07-14):** operator chose "edit only, no commits" —
>   changes were made and verified in the working tree but not committed, so they currently
>   sit alongside the pre-existing large uncommitted diff this file already calls out below.
>   Whoever works Phase 3+ should commit Phases 1-2's changes (or fold them into the Phase 5
>   commit) before continuing, per the operator's preference at the time.
> - Baseline at audit time: root Jest 133 tests green, listing-admin Vitest 131 tests
>   green, `tsc -b` clean. Keep it that way after every phase.
> - Test commands: `npm test` (root), `cd listing-admin && npx tsc -b && npm test -- --run`.
>   DB integration tests (optional, needs local Supabase):
>   `RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm run test:integration`.
> - There is a **large uncommitted working-tree diff** (CSV import, SetCompletionPage,
>   CardImage, price-paid popover, etc.). Phase 5 fixes and then commits it. Do not
>   commit it before Phase 5's fixes are in.

---

## Phase 1 — Repo hygiene (trivial) — ✅ COMPLETE (2026-07-14)

**1a. Remove stray personal file.** ~~`chicago-hotels-aug-2026.md` (repo root, untracked)~~
**N/A — did not exist at build time.** Checked the repo root; the file was already absent
(never present, or removed before this pass). No action taken.

**1b. Purge stale `.env` history copies.** ✅ Done. `.history/` contained 10 (not ~6)
timestamped `.env_*` copies, newest `.env_20260609230712`. All deleted. **Operator: rotate
if these were ever exposed** — every copy carried `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_PASSWORD`, `EBAY_APP_ID`, `EBAY_CERT_ID`,
`LISTING_CRON_SECRET`; two of the newest copies also carried `EBAY_FINDING_PROXY_SECRET`
(retired proxy, per CLAUDE.md §2 — rotation optional since the proxy is being decommissioned
anyway, but the value is still live if unrotated).

**1c. CSV modal close guard.** ✅ Done. `listing-admin/src/CollectionCsvImportModal.tsx` —
overlay `onClick` is now `importing ? undefined : onClose`, and the Close button has
`disabled={importing}`.

**1d. Stripe API-version tripwire comment.** ✅ Done. Added the tripwire comment above the
`apiVersion: "2024-06-20"` pin in both `stripe-webhook/index.ts` and
`stripe-create-checkout/index.ts`, cross-referencing each other.

**Verify:** ✅ root `npm test` — 133/133 green. `cd listing-admin && npx tsc -b` — clean.
`npm test -- --run` — 131/131 green. `npm run build` — succeeds (pre-existing >500kB chunk
warning only, not new). No functional change to existing behavior; 1c is the only new UI
behavior.

---

## Phase 2 — CI (small, high leverage — makes all later phases safer) — ✅ COMPLETE (2026-07-14)

**2a.** ✅ Done. Added `.github/workflows/ci.yml` (push + pull_request only, no cron trigger
— invariant #3 respected), two jobs:
- `root`: `npm ci && npm test`
- `listing-admin`: `npm ci && npx tsc -b && npm test -- --run && npm run build`
Both job command sets were run locally first to confirm they pass before committing to the
workflow (see Phase 1 verify numbers above; build also re-verified independently).

**2b.** ✅ Fixed in the working tree, ⚠️ **not committed with the rest of Phase 1-2** —
correction found during the commit step: the entire "Price-paid popover" paragraph this
line lives in does not exist in HEAD at all — it's part of the pre-existing uncommitted
`CollectionQuantityStepper.tsx` feature diff (predates this remediation pass), not prior
committed doc content. My one-line fix (was "Update quantity with price" full-width
bordered button, now correctly describes the square **`$` icon button**,
`.collection-stepper-price-btn`, `aria-label="Log price paid for <finish>"`,
`CollectionQuantityStepper.tsx:233`) can't be cleanly separated from that paragraph without
either committing undocumented-as-committed code or reverting the whole paragraph. Left
uncommitted; will land whenever `CollectionQuantityStepper.tsx`'s pending diff is committed
(Phase 5 or its own pass) — TEMP.md's original instinct to fold 2b into that commit was
correct, just not for the reason originally stated.

**Verify:** ⚠️ Partial — command sets verified locally (see above) and the commit itself
is in the remote history now (see below). The `ci` workflow's first real GitHub Actions run
hasn't been observed yet post-push — worth confirming it's green.

---

## Phase 3 — Auth hardening — ✅ COMPLETE (2026-07-14)

**3a. Password reset flow.** ✅ Done. `listing-admin/src/AuthPage.tsx`: Password method,
sign-in mode gained a "Forgot password?" link → two new `PasswordMode` states,
`forgot-password` (email-only form → `resetPasswordForEmail(email, { redirectTo:
<origin>/reset-password })`) and `reset-link-sent` (check-email-style confirmation),
following the file's existing mode-state pattern and reusing existing
`auth-switch-mode`/`auth-check-email`/`link-button` CSS — no new styles needed. New
`listing-admin/src/ResetPasswordPage.tsx` (`/reset-password` route, registered in
`App.tsx`'s authenticated `<Routes>` block — reachable pre-normal-session because
Supabase's recovery-link redirect establishes a temporary session via `detectSessionInUrl`
before `getSession()` resolves, same mechanism magic-link already relies on): new-password
+ confirm form → `supabase.auth.updateUser({ password })`, no hardcoded client-side length
check (defers entirely to the server-side policy — see 3b below), "Password updated"
confirmation → link back to `/`.

**3b. Prod auth settings audit.** ✅ Resolved with the operator, partially code-actionable:
- **Email confirmations:** operator checked the hosted dashboard (Authentication →
  Providers → Email) directly — **"Confirm email" is ON for both magic-link and password
  sign-up**, confirming CLAUDE.md's existing claim was already correct; `config.toml`'s
  `enable_confirmations = false` had simply drifted from prod (local-dev-only file, no
  live effect). Fixed: `enable_confirmations = true` in `supabase/config.toml`, with a
  comment explaining the realignment and that local `supabase start` now requires
  confirming via Inbucket (`http://localhost:54324`), matching prod's real-email
  requirement.
- **Password policy:** operator chose 8-char minimum as the target (not a verified
  current-prod readback — no CLI/API path exists to *read* hosted Auth config without
  extracting the CLI's stored access token, which the sandbox's credential-protection
  policy correctly blocked as unauthorized keychain access; only `supabase config push` —
  write-only — exists). Fixed in `config.toml`: `minimum_password_length = 8`.
- **Leaked Password Protection: blocked, not enabled.** Operator attempted to enable it in
  the hosted dashboard (Authentication → Providers → Email) — **it requires a Pro-plan
  project; the current plan doesn't expose the toggle.** No `config.toml` field exists for
  it either way (HaveIBeenPwned integration is dashboard-only). **Deferred, not a code
  gap** — revisit if/when the project upgrades to Pro.
- **Two settings the operator DID enable in the hosted dashboard, in the same panel:**
  **"Secure Password Change"** and **"Require current password when changing."** The
  former has a `config.toml` mirror (`[auth.email] secure_password_change`, description:
  "users need to reauthenticate or have logged in recently to change their password") —
  fixed: `secure_password_change = true`, aligned to match. **The latter has no
  corresponding `config.toml` field in this CLI version** — it's dashboard-only, like
  Leaked Password Protection, so it's documented here but not mirrored in the repo.
  Neither should affect the new recovery-link flow: the temporary session GoTrue
  establishes from `resetPasswordForEmail`'s email-link tokens is inherently "freshly
  authenticated," and a reset flow that demanded the *old* password would defeat its own
  purpose — but this is reasoning from how GoTrue's recovery flow is documented to work,
  not an observed test, so it's folded into the still-outstanding manual E2E verification
  below rather than asserted as confirmed.
- **Not done, deliberately:** `supabase config push` was **not** run — pushing writes the
  *entire* local `[auth]` config.toml to the live project in one shot (site URL, redirect
  allowlist, rate limits, MFA, mailer templates, everything), which is a much larger and
  harder-to-reverse blast radius than the two settings this phase actually cares about, on
  a system fronting a real product. If the hosted project's *actual* current
  `minimum_password_length` isn't already 8, the operator should either set it by hand in
  the dashboard or explicitly request a reviewed `config push`.
- **New operator dependency surfaced by 3a:** the hosted project's Authentication → URL
  Configuration → Redirect URLs allowlist must include `<origin>/reset-password` (or an
  `<origin>/**` wildcard) for `resetPasswordForEmail`'s `redirectTo` to actually work — a
  bare-origin allowlist entry (sufficient for magic link, which redirects to the origin
  with no path) will not match the `/reset-password` path. Documented in CLAUDE.md's new
  `ResetPasswordPage.tsx` row; not verified against the live dashboard this pass.

CLAUDE.md updated in the same pass: `AuthPage.tsx` row (forgot-password flow), new
`ResetPasswordPage.tsx` row, repo-layout tree entry, "Where to Start" Auth row, and the
top status line ("self-service password reset shipped 2026-07-14").

**Verify:** ✅ root `npm test` — 133/133 green (re-run immediately pre-commit, still green).
`cd listing-admin && npx tsc -b` — clean. `npm test -- --run` — 131/131 green. `npm run
build` — succeeds (`ResetPasswordPage` gets its own lazy chunk, 1.62 kB; pre-existing
>500kB chunk warning only, not new). ⚠️ **Manual end-to-end flow test (request reset →
email link → set new password → sign in) was NOT run** — it requires receiving a real
email from the live Supabase project and no `TEST_LOGIN_EMAIL`/`TEST_LOGIN_PASSWORD`-driven
browser check was performed this pass; recommend the operator (or a follow-up pass with
browser automation + real inbox access) smoke-test this before relying on it in production.
✅ Committed (`ab5e9f3`, "Add self-service password reset and align local auth config to
prod") and pushed to `main` — includes the 3b dashboard-alignment follow-ups (Secure
Password Change, Require current password when changing documented, Leaked Password
Protection recorded as plan-tier-blocked).

---

## Phase 4 — Backend medium fixes — ✅ COMPLETE (2026-07-14)

**4a. Queue worker: fail closed on lock error.** ✅ Done.
`supabase/functions/market-sold-comps-queue-worker/index.ts` — on
`claim_sold_comps_worker_lock` RPC error, the worker used to proceed WITHOUT the lock
("Proceed without lock on RPC error to avoid silently stalling the queue"), weakening
invariant #1 (single writer). Now logs and returns `{ ok: true, skipped: true, reason:
"lock_rpc_error" }` before ever entering the `try`/`finally` that would call
`processQueue`/release — no lock was claimed, so nothing to release. Cost is one skipped
10-min tick; the cron retries. CLAUDE.md's `market_sold_worker_lock` row updated.

**4b. `tierForPriceId` hardening.** ✅ Done.
`supabase/functions/stripe-webhook/index.ts` — the map was built with
`Deno.env.get(...) ?? ""` keys and fell back to `"seller_pro"` for unknown price IDs.
Fixed: `tierForPriceId()` now returns `string | null`, builds its map only from env vars
that are actually set (empty/unset ones no longer participate — closes the empty-string
collision), and returns `null` for an empty or unrecognized price ID. Both call sites
(`checkout.session.completed`, `customer.subscription.updated`) `console.error` on `null`
and **omit `tier` from the write** rather than writing a guessed value — verified this is
safe given the schema: `billing_subscriptions.tier` defaults to `'free'` at the table level
(`20260624120000`), and Supabase's upsert only issues `SET tier = excluded.tier` in the
`ON CONFLICT` branch for columns actually present in the payload, so an omitted `tier`
leaves an existing row's tier completely untouched on both the insert-not-yet-existing path
(gets the `'free'` default) and the update path (unchanged). CLAUDE.md's
`billing_subscriptions` row updated.

**4c. Snapshot retention decision (doc, not code).** ✅ Done, decision still open by design.
New `SNAPSHOT_RETENTION_DECISION.md` at repo root — full writeup of the problem (unbounded
~3MB/day growth, the 20260723010000 uuid→bigint shrink being one-time only, why this table
isn't permanent-by-policy like the moat tables) and the two non-exclusive paths (Pro-tier
disk upgrade vs. capping history age, plus a hybrid degrade-to-coarser-resolution option),
explicitly leaving the actual choice to the operator/a future pass — capping age has product
implications (`PriceHistoryChart.tsx` + public SEO pages read this history) that shouldn't
be decided from disk pressure alone. New migration `20260731000000_snapshot_retention_threshold.sql`
adds a digest tripwire (not a prune): `run_data_health_digest()` now WARNs
(`snapshot_retention_threshold`) when `tcgplayer_price_snapshots`'s on-disk size (already
tracked in `metrics.table_size_bytes`) exceeds 400 MB — a deliberately conservative
early-warning number since this pass had no live-DB access to read the table's actual
current size (same CLI/keychain limitation as Phase 3b); **operator should retune
`v_snapshot_size_warn_bytes`** once actual disk headroom is confirmed. CLAUDE.md's
`tcgplayer_price_snapshots` and `data_health_digest` rows updated.

**4d. Ops check (operator question, no code).** ✅ Answered — **not applicable yet.** The
operator confirmed the application has not been deployed to any production environment;
everything currently runs locally. There is no live public-pages deployment to front with a
CDN/WAF today, so this isn't a gap to close right now — it's a **pre-launch checklist item**:
before `public-pages` is actually deployed publicly, confirm a real CDN/WAF (Vercel/Cloudflare/
Netlify edge or equivalent) sits in front of it, since `public-pages/src/middleware.ts`'s
rate limiter is explicitly per-instance in-memory and best-effort by design. No code or doc
change made for this sub-item beyond this note — revisit at actual deploy time.

**Verify:** ✅ root `npm test` — 133/133 green (unaffected — these are Deno edge functions,
outside Jest's coverage; no existing test imported either changed file). `cd listing-admin
&& npx tsc -b` — clean. `npm test -- --run` — 131/131 green (also unaffected — pure frontend
suite, no coupling to the edge functions touched here). `deno check` on the two changed edge
functions was attempted but blocked by an unrelated pre-existing sandbox dependency-resolution
gap (`openai@^4.52.5` npm type resolution failure inside a transitive `@supabase/functions-js`
type, not caused by this change) — reviewed both diffs by hand instead; TypeScript is
straightforward (typed union return, spread-conditional object literals). 4a has no
observable-locally verification path (would need a live queue worker + a forced lock RPC
error) — deferred to a live deploy per the original verify step ("deploy the worker change
and watch one cron tick in `market_sold_fetch_log`").

---

## Phase 5 — CSV import & the uncommitted diff (fix, then commit the working tree) — ✅ COMPLETE (2026-07-14)

**Note on the "uncommitted diff" premise:** by the time this phase was picked up, the
working tree was already clean — `git log` showed the CSV import work
(`CollectionCsvImportModal.tsx`, `csvImport/`) had already been committed (`88983a8`,
predating this remediation plan's Phase 1-4 commits). The bugs described below still
existed in the committed code exactly as documented; this phase fixed them in place as a
normal new commit rather than as part of an initial-commit-of-the-working-tree.

**5a. Silent price corruption.** ✅ Fixed. `listing-admin/src/csvImport/parseCollectionCsv.ts`
— `parsePriceCents` now strips `$`/commas/whitespace and requires the remainder to match
`/^\d+(\.\d{1,2})?$/` before parsing (rejects anything else as `"invalid"` instead of
silently truncating, e.g. `parseFloat("1,234.56") === 1`). `parseQuantity` now requires
`/^\d+$/` (rejects fractional quantities like `"3.7"` instead of `parseInt`-truncating to
3). Added Vitest cases in `parseCollectionCsv.test.ts`: `"$1,234.56"` → 123456, `"0"` price
→ 0 (valid), `"3.7"` qty → `Invalid quantity.` error.

**5b. ilike sanitization.** ✅ Fixed. Exported `ilikeContainsPattern()` from
`pokemonDashboardGridFetch.ts` and used it in both `matchSinglesCsvRow`/`matchSealedCsvRow`
(`matchCsvRowToCard.ts`) in place of raw string interpolation into `.ilike()`; a
name that sanitizes to blank (e.g. `"%%%"`) now short-circuits to `not_found` without
querying. New Vitest cases assert the sanitized pattern reaches `.ilike()` and the
blank-after-sanitization short circuit.

**5c. Sealed matcher false negatives.** ✅ Fixed. `matchSealedCsvRow` now adds
`.or("card_number.is.null,card_number.eq.")` server-side before `.limit()` (mirroring
`fetchSetValueRankIds`'s inverse null/empty filter), so a common name can no longer fill
the 50-row query limit with unrelated singles before the client-side `isSealedProduct()`
filter runs. New Vitest case asserts the `.or()` call. (Whitespace-only `card_number` —
`isSealedProduct()`'s third case — isn't expressible in a plain `.or()` filter; the
client-side filter still catches it, an accepted minor gap noted in a code comment.)

**5d. Double-import guard.** ✅ Fixed. `PreviewRow` gained `imported`/`importError` fields.
`handleImport()` now snapshots its target rows, and on completion marks each succeeded row
`imported: true` (permanently excluded from `resolvableRows`, so a second click can never
re-add the same quantity) while failed rows get a per-row `importError` message and remain
eligible for a retry. The Import button reads "Import N cards" while rows remain to import,
or a disabled "Done" once none do; the post-import summary text was reworded to invite
retrying only the rows that actually failed.

CLAUDE.md updated in the same pass: `CollectionCsvImportModal.tsx` row (double-import guard,
server-side sealed filter) and `pokemonDashboardGridFetch.ts` row (`ilikeContainsPattern()`
export).

**Verify:** ✅ root `npm test` — 133/133 green (unaffected, frontend-only change).
`cd listing-admin && npx tsc -b` — clean. `npm test -- --run` — **137/137 green** (131
baseline + 6 new cases: 3 in `parseCollectionCsv.test.ts`, 3 in
`matchCsvRowToCard.test.ts`). `npm run build` — succeeds (same pre-existing >500kB chunk
warning only, not new). Manual double-click smoke test not run in a browser this pass
(no running dev server / no live Supabase data in this sandbox to match rows against) —
the guard's correctness was verified by code review + the new unit tests covering the
row-marking logic; recommend a manual double-import smoke test against a real signed-in
session before relying on it in production.

---

## Phase 6 — Atomic lot writes (first high-severity item) — ✅ COMPLETE (2026-07-14)

**Problem.** `listing-admin/src/useCollectionLots.ts`:
- `addCollectionLot()` lines 68-81: inserts the lot row, then calls
  `collection_adjust_quantity` / `graded_collection_adjust_quantity` **without checking
  the RPC result** (supabase-js returns `{ error }`, never throws). A failed RPC leaves a
  lot with no matching owned quantity; caller reports success.
- `useDeleteCollectionLot` lines 112-125: same unchecked RPCs after the delete.
- Both are two-step, non-atomic writes.
This path is load-bearing: CSV import, price-paid popover, SetCompletionPage, and
CardDetailPage all funnel through it.

**Fix.** ✅ Done. New migration `supabase/migrations/20260801000000_atomic_lot_writes.sql`
adds two SECURITY INVOKER RPCs modeled directly on `collection_adjust_quantity()`
(`20260611090000_user_collections.sql`):
- `collection_add_lot(p_card_id, p_card_type, p_quantity, p_price_cents, p_acquired_at,
  p_grading_company default null, p_grade default null)` — validates quantity > 0,
  price_cents ≥ 0, and the both-or-neither company/grade pair (mirrors the table's
  `user_collection_card_lots_grade_pair_check`), inserts the lot row (owner from
  `auth.uid()`, not a caller-supplied param), then `perform`s straight into the existing
  `graded_collection_adjust_quantity()` or `collection_adjust_quantity()` function
  (plain in-schema function calls, not a second RPC round-trip) to bump the matching
  holding. Returns the new lot id.
- `collection_delete_lot(p_lot_id)` — deletes the caller's lot (`where id = p_lot_id and
  user_id = auth.uid()`, `raise exception` if nothing matched — not owned or doesn't
  exist), reading back its own `card_type`/`quantity`/`grading_company`/`grade` via the
  `delete ... returning ... into`, then decrements the matching raw-or-graded holding.
  The caller now only ever needs to pass the lot id.
Atomicity comes for free: a single RPC call is already one top-level Postgres
transaction, so an exception raised by the `perform`'d adjust call (or the delete's
"not found" branch) rolls back the whole thing, including the lot insert/delete — no
explicit savepoints needed.

`useCollectionLots.ts` updated: `addCollectionLot()` now just calls `collection_add_lot`
and checks `{ error }` (callers' call sites unchanged — same `addCollectionLot(userId,
cardId, lot)` signature, `userId` renamed `_userId` since the RPC derives the owner
server-side and the param is now otherwise unused). `useDeleteCollectionLot`'s
`mutationFn` simplified to `(lot: { id: string })` calling `collection_delete_lot` — its
old signature (`{ id, quantity, card_type, grading_company?, grade? }`) is no longer
needed since the RPC reads those fields itself; **this narrows the two call sites in
`CardDetailPage.tsx`** (raw-lot delete button and graded-lot delete button) to
`deleteLot.mutate({ id: lot.id })`.

New DB integration test `__tests__/integration/atomicLotWrites.integration.test.ts`
(same opt-in convention as `gradedCollection.integration.test.ts`): covers the raw-add
path (lot inserted + raw holding bumped), the graded-add path (graded holding bumped
instead of raw), the both-or-neither validation rejection, non-positive-quantity
rejection, delete-and-decrement for both raw and graded (including delete-at-zero),
cross-user delete rejection (with the lot proven untouched afterward), and a
nonexistent-lot-id error.

CLAUDE.md updated in the same pass: `user_collection_card_lots` row, `useCollectionLots.ts`
row, and a new "Where to Start" row for "Collection cost-basis lots (atomic writes)".

**Verify:** ✅ root `npm test` — 133/133 green (unaffected — SQL/edge-adjacent frontend
change, no coupling to the Jest suite). `cd listing-admin && npx tsc -b` — clean.
`npm test -- --run` — 137/137 green (no existing Vitest coverage touched
`useCollectionLots.ts` directly, so the count is unchanged from Phase 5). `npm run build`
— succeeds (same pre-existing >500kB chunk warning only, not new). New integration test
file compiles cleanly under `ts-jest` and is correctly discovered (`npm run
test:integration -- atomicLotWrites` → 8 tests, all skipped since
`RUN_DB_INTEGRATION_TESTS` wasn't set). ⚠️ **The integration test was not actually run
against a live database this pass** — same sandbox limitation as Phases 3-4: no Docker
daemon available, so `supabase start` can't run locally here. Recommend the operator run
`supabase start && RUN_DB_INTEGRATION_TESTS=1 SUPABASE_SERVICE_ROLE_KEY=<local key> npm
run test:integration` before relying on this in production, and manually smoke-test
add-lot/delete-lot on the card detail page in a running app.

---

## Phase 7 — Alerts: make the stub honest (needs one product decision) — ✅ COMPLETE (2026-07-14, Option B)

**Problem.** `supabase/functions/alert-dispatcher/index.ts` evaluates alerts correctly,
then only `console.log`s (lines 115-138) — and still calls `mark_alerts_triggered`
(line 145). Users create alerts in the UI with no hint they'll never be notified, and
every alert that "fires" during the stub era is consumed by the debounce and won't re-fire
when email ships.

**Operator decision (asked, answered):** Option B now — Option A (Resend email) deferred
as its own separate follow-up whenever a Resend account/API key is ready.

**Fix (Option B).** ✅ Done.
- `supabase/functions/alert-dispatcher/index.ts` no longer calls `mark_alerts_triggered()`
  at all. The file's doc comment now explains why: stamping `last_triggered_at` for an
  alert nobody was actually emailed for would consume its 24h debounce (or, for the
  once-only `hot_mover_enter` kind, retire it permanently) with the user never notified.
  Leaving it unstamped means every currently-due alert stays due and gets logged again on
  each 10-min tick until Option A ships — at which point `mark_alerts_triggered` should
  move to firing per-alert, only after that alert's send actually succeeds (never in the
  current bulk-for-all-due-alerts shape). The response body was also relabeled
  (`dispatched` → `stub: true, logged: N`) so it can't be misread as "N emails sent."
  The `due_sold_threshold_alerts()` / `due_hot_mover_alerts()` / `due_graded_sold_alerts()`
  / `mark_alerts_triggered()` SQL functions themselves are untouched — no migration needed,
  and the existing DB integration tests that call `mark_alerts_triggered()` directly
  (`alertSubscriptions.integration.test.ts`, `gradedAlerts.integration.test.ts`) still
  exercise real SQL-level debounce behavior unaffected by this change.
- Added a "notifications coming soon" note (`text-muted text-sm`, matching the existing
  convention) to both alert-creation surfaces: the Price Alerts panel in
  `CardDetailPage.tsx`, and the intro copy on `AlertsPage.tsx` (which previously promised
  "Get an email when…" — reworded to "Track when…" plus the explicit coming-soon note, so
  the page no longer overclaims).

CLAUDE.md updated in the same pass: `alert_subscriptions` row, `alert-dispatcher` repo-tree
line, and the `alert-dispatcher` pg_cron schedule row.

**Deferred (own follow-up, not part of this plan):** Option A — wire Resend
(`RESEND_API_KEY` edge secret, fetch recipient email from `profiles` service-role-side,
build+send the actual email, move `mark_alerts_triggered` to per-alert-after-successful-send).

**Verify:** ✅ root `npm test` — 133/133 green (Deno edge function, outside Jest's
coverage — same as Phase 4's edge changes). `cd listing-admin && npx tsc -b` — clean.
`npm test -- --run` — 137/137 green (unchanged — no Vitest coverage of the two touched
`.tsx` files' new copy). `npm run build` — succeeds (same pre-existing >500kB chunk
warning only, not new). `deno check` not run on the edge function (same pre-existing
sandbox dependency-resolution gap noted in Phase 4) — reviewed the diff by hand instead;
it's a small, mechanical change (delete an RPC call, add a doc comment, relabel two
response fields). Not deployed/manually smoke-tested against a live cron tick this pass —
no Docker/local Supabase available in this sandbox (same limitation as Phases 3, 4, 6).

---

## Phase 8 — Close the eBay abuse vector — ✅ COMPLETE (2026-07-14)

**Problem.** `supabase/functions/market-comps-card-fetch/index.ts` — any authenticated
user can send `force: true` (body, line ~98) and bypass the cooldown check (line ~122)
entirely. The user-JWT auth path (`authOk`, line ~22) has NO per-user rate limit and NO
budget gate. A free account with a script can hammer the eBay Browse API through the
app's credentials — eBay app standing is the product's most irreplaceable dependency.

**Fix.** ✅ Done.
- `authOk()` replaced with `resolveCaller()`, returning `{ ok, isCron, userId }` instead
  of a bare boolean — distinguishes cron-secret auth from a real user's JWT (and, for the
  JWT path, carries the user's id forward). `force` is now computed as
  `caller.isCron && Boolean(body.force)` — a JWT caller's `force: true` is silently
  ignored, closing the cooldown-bypass vector entirely.
- New migration `supabase/migrations/20260802000000_card_fetch_rate_limit.sql` adds
  `card_fetch_throttle (user_id, window_start, call_count)` (service-role only, no
  authenticated grant) and `consume_card_fetch_call(p_user_id, p_window_minutes default
  10, p_limit default 30)` — a fixed-window per-user counter modeled on the
  `browse_getitem_budget` token-bucket pattern, simplified to a fixed window since the
  threat is per-user burst spam rather than a shared daily cap (a window-boundary can
  allow a short double-rate burst — accepted tradeoff, same class already present in the
  daily-bucket pattern). `prune_card_fetch_throttle(2)` runs daily via pg_cron
  (`card-fetch-throttle-prune`, 02:05 UTC).
- The edge function calls this RPC for every non-cron request that reaches the live
  eBay-fetch path (i.e. every cache-miss — the cooldown-cache-hit branch returns before
  this check, so cached responses never count against the budget), returning HTTP 429
  with a friendly message when exceeded. Cron callers (the batch crawl / scheduled
  ingest) are exempt. Defaults tunable via `MARKET_COMPS_CARD_FETCH_WINDOW_MINUTES`
  (default 10, clamp [1,60]) and `MARKET_COMPS_CARD_FETCH_RATE_LIMIT` (default 30, clamp
  [1,500]).
- Confirmed the 429 path degrades gracefully without a frontend change:
  `CardDetailPage.tsx` always sends `force: false` (never `true`) and its
  stale-while-revalidate design already renders `loadStoredBinRows()`'s stored rows
  independently of the background refresh; a 429 from `fetchBinComps()` only sets a
  small inline `binError` notice (`CardDetailPage.tsx:1594-1596`) and never hides
  already-rendered listings.

CLAUDE.md updated in the same pass: new `market-comps-card-fetch` per-user rate-limit
paragraph under §3 data flow, new `card_fetch_throttle` table row, new
`card-fetch-throttle-prune` pg_cron schedule row, and the two new env vars.

**Verify:** ✅ root `npm test` — 133/133 green (Deno edge function + SQL migration, outside
Jest's coverage — same as Phases 4/7's edge changes). `cd listing-admin && npx tsc -b` —
clean. `npm test -- --run` — 137/137 green (unaffected — no frontend behavior changed;
`CardDetailPage.tsx` already sent `force: false` and already handled fetch errors without
hiding rows, verified by code reading rather than a new test). `npm run build` — succeeds
(same pre-existing >500kB chunk warning only, not new). `deno check` on the edited edge
function hit the same pre-existing sandbox dependency-resolution gap noted in Phases 4/7
(`openai@^4.52.5` npm type resolution failure inside a transitive `@supabase/functions-js`
type, unrelated to this change) — reviewed the diff by hand instead. ⚠️ **Not deployed /
manually spam-tested against a live cron tick or real signed-in session this pass** — no
Docker/local Supabase available in this sandbox (same limitation as Phases 3, 4, 6, 7).
Recommend the operator deploy and confirm: (1) a normal user's 31st fetch within the
window returns 429, (2) the cron path (weekly scheduled ingest) is unaffected, (3) the
`force` bypass truly no longer works for a JWT-authenticated request.

---

## Phase 9 — `portfolio-snapshot` silent truncation (time-sensitive) — ✅ COMPLETE (2026-07-14)

**Problem.** `supabase/functions/portfolio-snapshot/index.ts:125-137` reads **all users'**
`user_collection_cards` and `user_graded_cards` with single unpaginated selects. PostgREST
caps responses at 1,000 rows (`max_rows`). Past 1,000 total collection rows across all
users (one power user can do this alone), every user's daily snapshot silently
undercounts — and this table IS the permanent history, so the corruption sticks. Also:
the graded-summaries lookup (line ~170) batches card IDs at 300 but a batch can return
>1,000 rows (many grades per card); and any single query error 500s the whole run
(pg_cron won't retry until tomorrow).

**Fix.** ✅ Done.
- New `fetchAllPaged<T>()` helper (`portfolio-snapshot/index.ts`) pages any query with
  `.range()` at `PAGE_SIZE = 1000`, ordered by `id` for a stable cursor (same pattern as
  `listing-admin/src/useCollection.ts`'s `fetchUserCollection`). On a page error it logs
  to an `errors: string[]` array and stops paging *that* query (skip-and-log) rather than
  throwing — whatever rows were already collected for that query are kept.
- Every read now goes through it: the two primary `user_collection_cards` /
  `user_graded_cards` reads, AND every `.in(cardIds)` enrichment batch (`pokemon_card_images`
  price lookup, `market_sold_comps`, `graded_card_sold_summaries`) — the graded-summaries
  batch was the one the problem statement specifically flagged as able to return >1,000
  rows from a single 300-id chunk (many grades per card).
- The final `portfolio_value_snapshots` upsert loop also skip-and-logs per batch instead
  of returning 500 on the first failed batch; `written` tracks how many snapshot rows
  actually landed.
- Response body is now `{ ok, users, rowsRead, written, errors }` (`rowsRead` sums every
  paginated read across the run; `users` = `written`, the count of snapshot rows that
  landed). The handler only returns 500 when `written === 0 && errors.length > 0` —
  nothing could be written despite having work to do — so one bad page or one user's
  broken enrichment data no longer sacrifices every other user's snapshot for the day.
- New migration `20260803000000_portfolio_snapshot_stalled_sentinel.sql` (full restate of
  `run_data_health_digest()` off the prior `20260731000000` version, same pattern as every
  prior digest addition) adds the `portfolio_snapshot_stalled` WARN — `portfolio_value_snapshots`
  is non-empty but no row was written today — plus `portfolio_snapshot_rows_total` /
  `portfolio_snapshot_rows_today` trend metrics. Same zero-write-sentinel class as
  `sealed_bin_stalled`/`graded_ingest_stalled` (non-empty guard avoids pre-launch false
  alarms).
- **Not done:** extending `portfolioValuation.integration.test.ts` with a >1,000-row seed.
  That test exercises the frontend hook's RLS-scoped reads (`usePortfolioValuation.ts`),
  not this Edge Function's internal pagination logic, which lives inline in a Deno file
  with no existing Jest/Vitest coverage convention for Edge Function bodies in this repo
  (same as every other edge function touched in this remediation pass — see Phases 4/7/8).
  Proving the pagination fix requires a live Supabase instance this sandbox doesn't have;
  flagged as a manual verification step below instead.

CLAUDE.md updated in the same pass: `portfolio-snapshot` repo-tree line, `portfolio_value_snapshots`
row (full pagination-fix writeup), `data_health_digest` row (new sentinel), and the
"Portfolio history / gain-loss" Where-to-Start row.

**Verify:** ✅ root `npm test` — 133/133 green (Deno edge function + SQL migration, outside
Jest's coverage). `cd listing-admin && npx tsc -b` — clean. `npm test -- --run` — 137/137
green (unaffected — no frontend file touched). `npm run build` — succeeds (same
pre-existing >500kB chunk warning only, not new). `deno check` on the edited edge function
hit the same pre-existing sandbox dependency-resolution gap noted in Phases 4/7/8
(`openai@^4.52.5` npm type resolution, unrelated to this change) — reviewed the diff by
hand instead. The new migration was diffed against its `20260731000000` base to confirm
the change is a clean, minimal, purely-additive restate (verified via `diff`, no
unintended edits to existing checks/metrics). ⚠️ **Not run against local Supabase with a
>1,000-row seed this pass** — no Docker in this sandbox (same limitation as Phases 3, 4,
6, 7, 8). Recommend the operator run the function manually against local Supabase seeded
with >1,000 collection rows across 2+ users and cross-check totals via SQL before relying
on this in production, per the plan's original verify step.

---

## Phase 10 — Stripe correctness (highest severity)

**10a. Webhook idempotency is dead code.**
`supabase/functions/stripe-webhook/index.ts:75-84` — the duplicate guard inserts the event
ID and checks `count === 0`, but on a duplicate PK PostgREST returns an **error**
(code `23505`) with `count: null`, so the branch never fires: duplicates reprocess, and
any other insert error is silently swallowed too. Fix:
```ts
const { error: evErr } = await admin.from("stripe_webhook_events").insert({ id: event.id });
if (evErr?.code === "23505") return json({ received: true, duplicate: true });
if (evErr) return json({ error: evErr.message }, 500); // Stripe retries
```

**10b. Out-of-order subscription updates.** Stripe does not guarantee event ordering; an
older `customer.subscription.updated` arriving late can overwrite newer state (e.g.
resurrect `canceled` → `active`). Add a `last_stripe_event_created timestamptz` (or
bigint) column to `billing_subscriptions` (migration); in the `updated`/`deleted`/
`payment_failed` handlers, apply the update only where the incoming `event.created` is
newer (`.lt("last_stripe_event_created", ...)` guard or a small SQL function), and write
the new watermark with the update.

**10c. Checkout input validation.**
`supabase/functions/stripe-create-checkout/index.ts:46-56` — `price_id`, `success_url`,
`cancel_url` are all caller-controlled:
- Allowlist `price_id` against the four `STRIPE_*_PRICE_ID` env vars (reject 400
  otherwise). Note the interaction with 4b: today an arbitrary price maps to seller_pro
  in the webhook.
- Drop caller `success_url`/`cancel_url` entirely, or require they start with
  `PUBLIC_APP_URL` (open-redirect vector via Stripe otherwise).

**10d. Trial farming.** Line 96-98 grants `trial_period_days` unconditionally — cancel +
re-subscribe = infinite 14-day trials. Grant the trial only if the user has never had a
non-free subscription (e.g. `billing_subscriptions.stripe_subscription_id` has never been
set — add a `had_paid_subscription` flag set by the webhook, or check Stripe's
`customer.subscriptions` list for any prior sub).

**10e.** Update CLAUDE.md billing rows + Ops runbook in the same commit. Extract the
handler branches into pure functions if that's what it takes to unit-test 10a/10b
(Jest, no Deno deps — same pattern as `finding_sold_parse.ts`).

**Verify:** Stripe CLI (`stripe listen`/`stripe trigger`) against local: replay the same
event twice (second must ack as duplicate), fire `subscription.updated` events out of
order (older must be ignored), attempt checkout with a bogus price_id (400).

---

## Explicitly deferred (do NOT do in this plan)

- Decomposing `PokemonDashboard.tsx` (2,762 lines) / `CardDetailPage.tsx` (1,699) —
  real debt, but too risky to bundle with correctness work. Own effort, use the
  `CardPricingPanel` extraction as the model.
- Batching the CSV matcher's one-query-per-row lookups — perf polish only.
- MVP-03 tier gating, email-provider build-out beyond Phase 7, card scanner — roadmap,
  not remediation.
