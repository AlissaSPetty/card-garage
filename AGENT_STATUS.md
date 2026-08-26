# Agent Status — card-garage

_Live coordination state for multi-agent work in this repo. **Leads keep this current.** The
**Agent-Teams Watchdog** (a cloud routine) reads it every 6 hours to detect stalled work._

## How to use this file (the convention)

- One `## ` block per **workstream** (an independent unit of work owned by one lead/agent).
- Every time you touch a workstream, update its `Updated:` field to the **current UTC time**
  (`date -u +%Y-%m-%dT%H:%MZ`).
- **Commit the change.** The cloud watchdog only sees *committed* state — an uncommitted edit is
  invisible to it, and a stale `Updated:` on committed content reads as a stall.
- When a workstream finishes, set `Status: done` (or delete the block). Do not leave finished work
  marked `in-progress`.

### Field reference (per block)

| Field      | Values / meaning                                                             |
|------------|------------------------------------------------------------------------------|
| `Status`   | `in-progress` · `blocked` · `paused` · `done`                                |
| `Owner`    | the lead / agent / session responsible                                       |
| `Updated`  | UTC timestamp of the last real update to this workstream                     |
| `Task`     | what is being worked on right now (one line)                                 |
| `Next`     | the next concrete action                                                     |
| `Blocker`  | `none`, or what is blocking + who/what is needed to unblock                  |

### Watchdog stall rule (what the routine applies)

- `Status: in-progress` **and** `Updated:` older than **24h** → **STALLED**, opens/updates a
  `[agent-watchdog]` GitHub issue.
- `Status: blocked` older than **24h** → also surfaced (a human is needed).
- `Status: paused` or `done` → never flagged.
- No active blocks (only `done`/`paused`, or the section is empty) → nothing to flag.

<!--
TEMPLATE — copy this block for a new workstream, then fill it in:

## <short workstream name>
- Status: in-progress
- Owner: <lead / agent / session>
- Updated: 2026-01-01T00:00Z
- Task: <what's being worked on right now>
- Next: <the next concrete action>
- Blocker: none
-->

---

## Active workstreams

## tcgcsv-failed-groups-ack
- Status: paused (built + fully test-verified in the working tree; awaiting operator landing decision — NOT a stall)
- Owner: card-garage (lead, this session)
- Updated: 2026-08-26T04:13Z
- IC DELIVERABLE (IC `failed-groups-ack-ic`, LEAD-VERIFIED): migration `20261027000000_tcgcsv_failed_groups_ack.sql` (ALTER + 2 RPCs + full digest restate), `listing-admin/src/AdminPage.tsx` (Ack column, unacked badge), `__tests__/integration/tcgcsvFailedGroupsAck.integration.test.ts` (11) + `.digest.sql` companion, docs (CLAUDE.md/OPERATIONS.md/DATABASE.md/COMPLETED_FEATURES.md/TEMP handoff).
- LEAD ADDITION (coverage gap I found + closed): the client pin predicate was inline in AdminPage with NO always-on test — extracted to pure `listing-admin/src/failedGroupAck.ts` + `failedGroupAck.test.ts` (7, Vitest/CI), wired into AdminPage AND the integration test (single TS source of truth mirroring the SQL `is not distinct from`).
- VERIFICATION (lead ran ALL of it against the LIVE local stack, not just hand-checked): `supabase migration up` applied 26+27 cleanly; digest-body `diff` vs `20261012000000` = EXACTLY the 4 intended edits (declaration / acked-aware collect / UNacknowledged WARN text / metric via `||`), nothing else; `.digest.sql` 5 scenarios all matched expected (unacked→WARN, ack→quiet+still-sampled, error-change→pin-expires→re-WARN, un-ack→restored, sample unacked-first+labelled); integration test 11/11 green; root Jest 268/15; listing-admin tsc clean + Vitest 791/58. Invariant-#9 grant posture confirmed (RPCs revoke public/anon, keep authenticated; digest revoke re-asserted).
- Task: Data-Trust audit item #5 (durability, the last open one) — `tcgcsv_ingest_failed_groups` has no ack/auto-age path, so a standing/benign failed group is a permanent `catalog_failed_groups` digest WARN that masks the NEXT real catalog failure (docs/OPERATIONS.md:126 spells out the gap). Operator run-mode = Agent-Teams (a).
- Design (lead-decided, ack not auto-delete): auto-DELETE would be "muting the digest" (forbidden guardrail) — instead mirror the OUTLIER-REVIEW precedent (`20260721000000`): an operator ACK that is PINNED to the current `last_error` and expires when the error changes, so acking a known-benign group quiets it but a genuinely-new failure re-fires. Acked rows stay VISIBLE in metrics + the admin panel (acknowledged ≠ deleted).
- Model to copy exactly: `sold_comp_reviews` + `review_sold_comp()` RPC + the digest's `count(*) filter (where review_verdict is distinct from 'confirmed_correct')` + AdminPage outlier "Looks right" button. For failed groups the pin is `last_error`; ack columns go ON the table (it's the durable object, unlike outliers which are a view).
- Scope: new migration `20261027000000` = ALTER TABLE add `acknowledged_at/by/note/error`; operator RPCs `acknowledge_failed_catalog_group(int,text)` + `unacknowledge_failed_catalog_group(int)` (SECURITY DEFINER + internal is_operator() check, invariant-#9 client-surface exception → keep `authenticated` EXECUTE, mirror review_sold_comp grants); FULL restate of `run_data_health_digest()` from `20261012000000` with ONLY the failed-groups collect/WARN/metric lines changed (WARN counts unacked-only; new `catalog_failed_groups_acknowledged` metric appended via the trailing `|| jsonb_build_object` — main object is at the 100-arg ceiling, do NOT add to it). Plus AdminPage panel (ack/un-ack buttons + acked state, mirror outlier UX), DB-integration test (opt-in convention), docs (CLAUDE.md catalog-sync row + invariant #7, OPERATIONS.md:126, DATABASE.md, COMPLETED_FEATURES.md, TEMP handoff #5).
- Prod state (lead-measured, read-only): `tcgcsv_ingest_failed_groups` is EMPTY — this is a preventive durability fix, no live fire. Ingest upsert is `onConflict:group_id` with a fixed column set that does NOT touch the new ack columns, so ack survives nightly re-failure by construction (no ingest change needed); success deletes the whole row (ack goes with it). Verified.
- Next: OPERATOR LANDING DECISION — nothing committed/pushed, no `supabase db push` (working-mode: both need approval). On approval: commit the 11 files (5 new: migration, 2 test files, helper, `.digest.sql`; 6 modified: AdminPage, CLAUDE.md, 3 docs, AGENT_STATUS) then push if separately approved, then `supabase db push` to apply `20261027000000` (rides with 26 if 26 isn't on prod yet — verify `supabase migration list` first). Optional follow-up: browser pass of the AdminPage Ack column (no `AdminPage.test.tsx` exists → JSX/click wiring uncovered; the pin logic itself IS unit-tested).
- Blocker: none — deliberate pause awaiting operator landing decision.

## ppt-contamination-round3-cleanup
- Status: done
- Owner: card-garage-c8 (lead, this session)
- Updated: 2026-08-24T04:05Z
- Task: Fix #3 (artifact "Card Garage Data Trust", the "Do next" item) — CLEANUP HALF. Round-3 one-off migration mirroring `20261017000000`/`20261019000000` deleting ONLY NEW `>8×` **self-consistent** gross PPT/observed name-collision contamination re-accumulated in the guard-deploy gap.
- Operator scoping (asked+answered): "Round-3 gross only" — explicitly NOT the artifact's literal ask (sweep the 4–8×/self-inconsistent tail). That tail is KEPT by invariant (CLAUDE.md #3: "deleting the Eevee-173-class is invisible harm") and by both precedents' reasoning (self-inconsistent baseline → TCG is the suspect, PPT may be correct). Run mode = Agent-Teams (a).
- Deliverable (IC `round3-ic`, LEAD-VERIFIED): `supabase/migrations/20261025000000_cleanup_reaccumulated_ppt_comps_round3.sql`. Lead checks: executable DO block `diff` vs round 2 = exactly ONE line (the `raise notice` label); scope `>8×` self-consistent only w/ explicit "must-not-widen" header naming both kept tails; no trigger/FK/policy added to `market_sold_comps` in 20261020–24, only inbound FK is `on delete set null` so DELETE can't block; snapshot-first order correct. CLAUDE.md updated (invariant #7). Pure SQL, zero TS → Jest/Vitest unaffected.
- LANDED (operator-approved "commit and push"): committed + git-pushed to origin/main. Applied to prod via the operator's combined `supabase db push` (24 confirmed applied per sealed workstream; 25 was pending on disk at push time so it rode along). Exact delete count not captured by me (operator ran the push, stack down locally) — confirm from the migration's RAISE NOTICE or the read-only preview query if needed; deleting ZERO rows is a success by design (hardened guard prevented re-accumulation), not a failure.
- THROUGHPUT HALF of fix #3 (move cards off browse_estimate) still OPEN — Stage-3 tranche bump gated on the live-spend recheck (reminder `stage2-recheck-reminder-20260826`, fires 2026-08-26). Optional doc follow-up: `docs/DATA_FLOWS.md` §2 documents only round 1's cleanup.
- Blocker: none (cleanup half done + landed).

## sealed-undated-products-sort-last
- Status: done
- Owner: card-garage-2e (lead, this session)
- Result (2026-08-24T04:21Z): DONE + VERIFIED ON PROD. Operator ran `supabase db push` (24 applied) and `20261024000000` is now git-pushed to origin/main (commit `d2ec93d`; sealed view `20261023000000` = `3d2a925`, already on origin). Prod read-only re-verify: catalog rows dated 2026-08-23 = 0 (was 2,150); Miscellaneous → set_release_date NULL; First Partner Pack → 2025-03-26 restored; sealed release_new top is now real releases (ME05: Pitch Black 2026-07-17), the catch-all gone from the top. Original bug ("sealed products without a date show first") resolved, durably (trigger re-forces every ingest). Did NOT commit c8's uncommitted CLAUDE.md / 20261025000000 (their landing) or the shared AGENT_STATUS (c8 commits it with their landing).
- SINGLES relevance search ALSO verified fixed on prod (operator follow-up ask): "Pikachu" relevance order now leads with genuinely-newest real sets (ME: 30th Celebration 2026-09-16); the clobbered Miscellaneous printings are set_release_date NULL → sort last (nulls last) instead of top; 0 Pikachu singles still dated 2026-08-23. Same correction fixes the gridRowComparator client mirror (owned+relevance path) since it reads the corrected data.
- Updated: 2026-08-24T03:59Z
- Task: Sealed grid `release_new` default sorts "products without a date" FIRST — 598/2550 sealed rows dated 2026-08-23 (574 "Miscellaneous Cards & Products" + promo sealed items), a bogus date the nightly ingest writes from tcgcsv `group.publishedOn`.
- Shipped fix (LIVE, commit `3d2a925`, `supabase db push` applied per card-garage-c8): migration `20261023000000` flips the view's `is_unreleased` predicate `> current_date` → `>= current_date`.
- ⚠️ CORRECTION — the shipped fix is INEFFECTIVE (lead re-verified against live prod post-push). My original diagnosis "placeholder == current_date (rolling)" was WRONG: it rested on a coincidence — on the day I first queried, current_date happened to equal the placeholder (2026-08-23). Proof it is NOT rolling: last ingest ran 2026-08-24T00:00, the Misc rows were re-ingested today (updated_at 2026-08-24T02:40), yet set_release_date is STILL 2026-08-23 — a FIXED tcgcsv publishedOn, not today. So with current_date now 2026-08-24, `2026-08-23 >= 2026-08-24` = FALSE, exactly like the old `>` → the 598 rows are still is_unreleased=False and still at the TOP. A current_date-relative predicate cannot catch a fixed/rolling-recent PAST date; the `>=` change is a harmless superset but does not fix the bug.
- Correct fix = the ROOT-CAUSE ingest option the operator earlier set aside (choice was based on my wrong diagnosis): stop the ingest writing the bogus tcgcsv date for the "Miscellaneous Cards & Products" catch-all (write NULL) + one-time backfill existing bogus dates to NULL (574/598), so the existing `is_unreleased ... nulls last` sort puts them last robustly regardless of current_date. The ~24 promo-set sealed items are a smaller sub-case (their real dates in the 20260531140000 correction are also being clobbered).
- INVESTIGATION (2026-08-24, per operator "investigate promos too first"): full blast radius = EXACTLY 19 card_sets, 2,150 catalog rows (singles AND sealed) dated 2026-08-23. The 19 sets are PRECISELY the `20260531140000` correction list (Miscellaneous Cards & Products 678, Blister Exclusives 89, Nintendo Promos 60, Alternate Art Promos 27, EX Trainer Kits, Burger King Promos, POP Series 1-9, First Partner Pack, Professor Program Promos, Pikachu World Collection Promos). Bogus tcgcsv group.publishedOn clobbers the WHOLE group each night (e.g. First Partner Pack 24 singles + 9 sealed all 2026-08-23; Nintendo Promos 95 singles). So the 20260531140000 one-time UPDATE is futile — ingest re-overwrites nightly.
- Recommended durable fix (operator run-mode = handle normally): curated `set_release_date_override` table (card_set PK → date, NULLable) + BEFORE INSERT/UPDATE trigger on pokemon_card_images forcing set_release_date from it (idiomatic here — table-driven curation like series-groups; TRIGGER not per-writer hook per invariant #5, must fire before trg_..._noop_suppress). Seed from 20260531140000's 19 sets; one-time backfill. Fixes singles+sealed durably; Misc → sorts last in release_new. Open sub-decision: Misc keep 1999-01-09 (migration value) vs NULL (sorts last both directions).
- IMPLEMENTED (handle-normally, operator-approved override-table+trigger, Misc→NULL): migration `20261024000000_set_release_date_override.sql` — curated `set_release_date_override` table (card_set PK → nullable date) seeded with the 19 sets (18 real dates verbatim from 20260531140000; Miscellaneous → NULL) + RLS operator-read + `trg_apply_set_release_date_override` BEFORE INSERT/UPDATE on pokemon_card_images (SECURITY INVOKER, search_path='', named to fire before trg_..._noop_suppress) forcing set_release_date from the table (plpgsql FOUND honors NULL pins) + one-time `is distinct from` backfill. No TS change (pure SQL) so the 765-test suite is unaffected. Reviewed: trigger ordering (a<p), noop-suppress collapse on re-ingest, AFTER-trigger guards (price-gated clear + finish-json `update of`) all confirmed not to fire on a date-only change.
- ✅ LOCAL-VALIDATED (operator started Docker + ran `supabase db reset`; lead ran SQL via the supabase_db container, no local psql). Confirmed: migration recorded applied; override table = 19 rows, 1 NULL (Miscellaneous); BEFORE triggers fire in order `trg_apply_set_release_date_override` → `trg_pokemon_card_images_noop_suppress` (a<p). Trigger behavior in a rolled-back txn: INSERT with bogus 2026-08-23 → Misc forced NULL, First Partner Pack forced 2025-03-26, non-override (Surging Sparks) left 2026-08-23; UPDATE re-sending a bogus date re-forces the override (clobber-proof). Only untested locally = the backfill vs real catalog rows (local has none) — trivial `is distinct from` UPDATE, verifiable post-push against prod.
- COMMITTED on main: `d2ec93d` "Pin curated set_release_date for groups with bogus tcgcsv dates" (1 file, 20261024000000). NOT pushed to git remote. Sealed `20261023000000` already committed `3d2a925`.
- ⏸️ PROD PUSH HELD (operator decision, cross-session safety): a `supabase db push` applies ALL pending migrations, and TWO are pending on prod — my `20261024000000` (validated, approved) AND `20261025000000_cleanup_reaccumulated_ppt_comps_round3.sql` (card-garage-c8's in-progress PPT round-3 cleanup, a DELETE, not yet validated/approved by that lead). `db push` can't cherry-pick one file, so pushing now would apply that other session's unvalidated DELETE too. Operator chose HOLD + coordinate.
- Next: card-garage-c8 confirmed (2026-08-24T04:0xZ) that `20261025000000` is LEAD-VERIFIED, data-only, no-op-safe, and safe to ride along — it just still needs the operator's own landing approval + commit. Both sessions acked: neither pushes solo. So this is now purely awaiting the OPERATOR to green-light one combined `supabase db push` of 24+25. AFTER push, THIS lead re-queries prod read-only to confirm 24's 2,150 rows corrected (Misc→NULL, promos→real dates) + sealed release_new reordered before declaring done. My deliverable is otherwise complete (committed + locally validated).
- Blocker: operator green-light for the combined 24+25 `supabase db push` (25 now lead-verified & safe to ride along; c8 coordinating timing). Not a stall — deliberate hold.

## real-sold-only-drift-fix
- Status: done
- Owner: card-garage (lead, this session)
- Updated: 2026-08-24T04:49Z
- Task: Make `20261021000000_real_sold_only_deals_and_alerts.sql` applicable + verify its WIP consumers, in response to a schema-drift CI error naming is_real_sold_source / due_sold_threshold_alerts / market_deal_finder.
- My deliverable (verified by lead, now LANDED): IC added `drop function if exists public.due_sold_threshold_alerts();` before the `create or replace` (the `source` OUT column changes the RETURNS TABLE row type — CoR can't; grant posture unchanged, SECURITY INVOKER + service_role). Sections 1–2 untouched. TS mirror REAL_SOLD_SOURCES == is_real_sold_source() (5 sources). WIP consumers coherent + null-safe (dispatcher bare-casts rows). Tests: root Jest 186/186, listing-admin Vitest 765/765, tsc clean. Confirmed the DROP is present at 20261021000000:161 inside landed commit 25d4809.
- Premise note (for the record): the drift-error blob claimed the gating was already live in prod; card-garage-c8 (author of 21+22, operator-directed) said it was NOT (new migrations, nothing pushed). We chose to VERIFY prod state before any push rather than trust either — the safe path. Landing then made it moot.
- Landed by operator (card-garage-c8 relayed): commit 25d4809 = fix #1+#2 slice (14 files incl. my DROP fix + alert_email/AlertsTable/alertsModel/DealsPage/DealsTab/MarkSoldControl/useDealFinder + tests + CLAUDE.md/DATABASE.md); commit 3d2a925 = sealed-grid slice (23 + pokemonDashboardGridFetch). `supabase db push` run → migrations 21/22(/23) now live at the DB level, so the drift is resolved. My read-only prod-state check became moot.
- REOPENED 2026-08-24T05:10Z — SECOND drift on `due_sold_threshold_alerts()`. Root cause: an early 9-col form of 20261021000000 was ALREADY in prod's applied history, so editing 21 in place to add the `source` col never re-applied (`supabase db push` skips already-applied versions). Prod stayed 9-col; committed 21 is 10-col → drift. (22/23/24 were new files, applied fine — only the function drifted, not the view.) This is the "don't edit an applied migration" failure the original option analysis flagged.
- Fix (committed e09a3b1, operator chose "new migration + push"): `20261026000000_due_sold_alerts_add_source_column.sql` = DROP + CREATE the 10-col function, function block VERIFIED byte-identical to 21 §3 (so fresh-replay 21→26 and prod 9col→26 converge). Grant posture unchanged. Committed ONLY that file (scoped); AGENT_STATUS/CLAUDE.md(c8)/COMPLETED_FEATURES/25 left untouched.
- RESOLVED 2026-08-24T04:49Z: operator ran `supabase db push` (applied 26 → prod function now 10-col; 25 rode along, no-op-safe). e09a3b1 git-pushed to origin/main (clean fast-forward on top of c8's already-pushed 49b70d2/631c229 bundle; all trust-fix/sealed/round-3 commits verified as ancestors, nothing rewritten). Prod (10-col) now == committed shadow (10-col) → drift cleared. c8 confirmed their 25+docs bundle is already committed+pushed, so I owned 26 solo (done). Recommend operator confirm the CI drift check goes green on this push + optionally `supabase migration list` to see 25/26 in remote history.
- Blocker: none (done).

## deal-finder-low-value-threshold-fix
- Status: done
- Owner: card-garage-2e (lead)
- Updated: 2026-08-23T18:36Z
- Task: Fix the invariant-#3 regression found by invariant-sync-audit — `market_deal_finder`'s sold floor hardcodes `>= 99` (20261008000000:141) instead of calling `low_value_price_threshold_cents()`.
- Result: migration `20261020000000_deal_finder_low_value_threshold_fn.sql` + CLAUDE.md note committed to main. Lead-verified byte-identical to the 20261008000000 view except the one floor line + comment (behavior-neutral; value still 99).
- Next: OPERATOR ACTION — run `supabase db push` to apply to prod (the normal manual deploy step for every migration in this repo; not tracked as a stall here).
- Blocker: none

## invariant-sync-audit
- Status: done
- Owner: card-garage-2e (lead)
- Updated: 2026-08-23T18:20Z
- Task: Audit CLAUDE.md "must stay in sync" invariants (finish tri-sync #4, alert-cap, low-value threshold, write-guard band) — read-only.
- Result: 3 MATCH, 1 partial DRIFT (lead-verified). Finish tri-sync, alert-cap (0/25/100), and guard band (0.25/4.0) all in sync. DRIFT: `20261008000000_user_confirmed_sold.sql:141` hardcodes `s.average_price_cents >= 99` in the live market_deal_finder view, regressing `20260930000000:347`'s `low_value_price_threshold_cents()` call (invariant #3). Numeric value unchanged (99) → drift-risk, not a live bug.
- Next: optional follow-up — restore the function call in a new migration.
- Blocker: none

## tcg-asking-vs-market-label
- Status: done
- Owner: card-garage (lead, this session)
- Updated: 2026-08-25T03:31Z
- LANDED (operator-approved "commit + push"): commit `7a1dd95` on origin/main (8 files, +273/-8). Frontend-only, no migration, no `supabase db push`. Full suite green post-commit; tsc clean.
- BROWSER PASS ✅ DONE 2026-08-25 (prod app.cardgarage.io, logged-out, "Tropical Wind" printings): (1) card detail `/card/82387530-…` — TCGplayer $698.99 shows the "Asking" pill next to the header on the default Market tab; clicking Low HIDES it (confirms the `tcgMode==="market"` gate) while value stays $698.99. (2) `/search?q=Tropical Wind` card + list view — DP48 [Staff] tile shows TCGPLAYER "Asking" $698.99; the market-priced "026 (2004 Worlds)" tile shows TCGPLAYER $210.75 with NO badge; a DP48 printing with no TCG price shows "—" with no badge even though its eBay-sold side has its own "Asking" badge (confirms the TCG badge is scoped to the TCG price, distinct from the sold badge). No clutter; reads consistently with the sold-side pill.

## finish-tri-sync-parity-test
- Status: done
- Owner: card-garage (lead, this session)
- Updated: 2026-08-25T04:36Z
- ✅ FIX DONE + LEAD-VERIFIED (2026-08-25): both TS copies now require `Number(tcgplayer_price_cents) !== 0` (byte-identical edit + comment, confirmed via `git diff`), matching SQL. Drift scaffolding removed everywhere (grep for DRIFT_CASES/drift-legacy-zero/KNOWN DRIFT → none); the 2 legacy-0 fixtures are now plain agreement cases (`[]` / `["Holo"]`). CLAUDE.md finish-logic row updated (invariant #7). Verification re-run BY LEAD: pure `npx jest finishTriSync` 82 pass; full root `npm test` 268/15; `listing-admin` tsc clean + vitest 784; integration compiles + skips cleanly (43 skipped, 0 err). Anon-posture assertion confirmed valid (`tcgplayer_active_finishes(uuid)` is on the `20260822000000` revoke list:62). Genuine three-way agreement now — no documented drift remains.
- Task: Data-Trust audit item #5 (durability) — add a cross-language equivalence test so invariant #4's THREE hand-kept copies of `tcgplayerActiveFinishes()` can't silently drift: SQL `public.tcgplayer_active_finishes(uuid)` (defined `20260512010000_sold_comps_queue.sql:81`), Edge `_shared/listing/tcg_finish_scope.ts`, frontend `listing-admin/src/tcgFinishScope.ts`. Operator run-mode = Agent-Teams (a); TEST-ONLY, no production code change, no migration.
- Feasibility (lead-investigated, read-only): root Jest already imports the Edge module incl. its `.ts`-extension deps (`pptSoldGuard.test.ts` imports `tcg_finish_scope`), so BOTH TS copies are importable in a pure root-Jest test. The frontend copy is dependency-free → importable anywhere incl. the integration harness. The SQL fn reads `pokemon_card_images` → needs the opt-in DB-integration Jest project (`jest.integration.config.js`, `RUN_DB_INTEGRATION_TESTS=1`).
- ⚠️ DELIBERATE DIVERGENCE the test MUST NOT falsely flag: on `tcgplayer_prices_by_finish IS NULL` the SQL fn returns the FULL set [Normal,Holo,Reverse Holo] (a "TCG data not arrived → don't delete comps" fallback baked into the fn), whereas the TS `tcgplayerActiveFinishes` returns []/["Normal"] (that fallback lives separately in `marketCompFinishesFallback()`/`cardHasTcgPricingScope()`). So cross-compare SQL↔TS ONLY on NON-null raw; assert each side's null-raw behavior separately, documented. (TS↔TS agree on ALL inputs incl. null.)
- Plan: (1) shared fixture matrix module; (2) pure root-Jest `finishTriSync.test.ts` — Edge==frontend across full matrix + explicit expected-value assertions for the canonical contract (key spellings, high-only-active, legacy Normal, drop-Normal-when-equal-Holo, primary market→low→direct order); (3) DB-integration `finishTriSync.integration.test.ts` — SQL vs frontend on non-null raw + the documented null-raw divergence.
- IC deliverable v1 (LEAD-VERIFIED): 3 test/fixture files — `__tests__/fixtures/finishScopeCases.ts` (36-case matrix), pure `__tests__/listingPipeline/finishTriSync.test.ts` (82 assertions, Edge==frontend both directions + contract pins), DB-integration `__tests__/integration/finishTriSync.integration.test.ts` (SQL vs frontend, mirrors cardSearchOmnibox boilerplate). Pure 82 pass; full root suite 268/15 (was 186/14, +82); integration compiles + skips cleanly. Only test files touched.
- ⚠️ REAL DRIFT FOUND (invariant #4) — `tcgplayer_price_cents = 0`: SQL `coalesce(v_legacy,0) != 0` treats 0 as NO signal; both TS copies (`!= null && isFinite`) treat 0 AS a signal (Normal goes active). Lead-confirmed by reading `sold_comps_queue.sql:141` vs the TS `legacyNormal`. Latent/near-zero: prod has **0 rows** with legacy 0 (measured read-only), and `parseUsdToCents` rejects ≤0 so ingest can't create one. Direction: TS over-includes (can't delete comps). Also flagged (not fixtured): a mixed-spelling-per-finish edge (never emitted by tcgcsv) + the SQL null-raw branch double-emits finishes (callers `select distinct`; pinned in the integration test).
- OPERATOR DECISION (asked+answered): "Fix drift, land together" → align BOTH TS copies to SQL (legacy 0 = no signal). Behavior-neutral today (0 rows). Delegated the fix back to IC `finish-parity-ic` (2026-08-25T04:32Z, has full context) with a 6-point checklist: both TS `legacyNormal` edits (byte-identical), turn the 2 drift fixtures into agreement cases + drop the drift scaffolding (union member/DRIFT_CASES/KNOWN-DRIFT blocks in both tests), CLAUDE.md finish-logic row (invariant #7), re-verify (root jest + listing-admin tsc/vitest + integration skip).
- Updated: 2026-08-25T04:32Z
- Next: await IC fix; lead-verify (re-run pure+full suites myself, confirm both TS copies changed identically, git status = 2 prod TS + CLAUDE.md + 3 test files); then commit + push (operator pre-authorized "commit + push when the parity test passes" — now conditioned on the aligned test being green, no remaining drift).
- Blocker: none (IC running the fix)
- Task: Data-Trust audit item #5 (durability) — "label asking-vs-market on catalog prices that fall back to low/direct". Extends the honesty layer from sold comps to the TCGplayer price: when the shown TCG price came from `low`/`direct` (market_cents null) it is an ASKING/listing price, not a market (sold-derived) average, and today it renders with no indication. Operator run-mode = Agent-Teams (a); FRONTEND-ONLY, no migration.
- Scoping (lead, measured read-only on prod 2026-08-24): only `low` ever displays as the fallback — `direct` is always shadowed by `low` in the `market ?? low ?? direct` chain (0 finishes fall back to direct-only; 137 finishes / 0.5% of singles fall back to `low`). So the label is "Asking" and the change is a SUBTLE badge, visually consistent with the existing sold-side "Asking" estimate pill. Badge shows ONLY when the DISPLAYED primary came from the per-finish detail (`tcgcsvPricesForFinish`) with a non-market basis — never for the legacy card-level `tcgplayer_price_cents` fallback (basis unknown → silence, matching `soldMetaDescriptionPhrase`) and never for sealed (card-level price, basis unknown).
- Design (for the IC): (1) new pure module `listing-admin/src/tcgPriceBasis.ts` — `tcgPrimaryBasis(d)` mirroring `tcgPrimaryCents`'s `market ?? low ?? direct` order + `tcgPriceBasisBadge(basis)` returning null for market/none and an "Asking" pill for low/direct. Must be dep-free so CardPricingPanel (shared with the public-pages Astro build) can import it. (2) Vitest `tcgPriceBasis.test.ts`. (3) Wire the badge into `CatalogGrid.tsx` (card + list, next to the "TCGplayer" label) and `CardPricingPanel.tsx` (next to the "TCGplayer" source name, only when market-mode is showing a fallback). (4) Minimal theme-aware CSS reusing the estimate-badge look. (5) Docs: CLAUDE.md CatalogGrid + honesty rows.
- Deliverable (IC `tcg-basis-ic`, LEAD-VERIFIED): new pure `listing-admin/src/tcgPriceBasis.ts` (zero imports — confirmed by grep, so CardPricingPanel/public-pages stay Supabase-free) + `tcgPriceBasis.test.ts` (17). Wired the subtle "Asking" pill into CatalogGrid card+list (gated `!isSealedMode && tcgDetailPrimary` → never sealed, never legacy card-level fallback) and CardPricingPanel (gated `tcgMode==="market" && tcgDetail` → only the default Market tab, reuses `sold-source-badge--estimate`). CSS: `.tcg-basis-badge`/`--sm` added as extra selectors on the existing estimate-pill rules (light+dark), zero new visual code. CLAUDE.md catalog-grid row updated (invariant #7).
- Lead re-ran verification myself (not just trusting the IC): `npx tsc --noEmit` clean; full listing-admin suite **784 passed / 57 files** (was 765 → +17 +2, exact); public-pages tsc shows no error referencing CardPricingPanel/tcgPriceBasis (its 7 pre-existing errors are supabaseServer.ts/middleware.ts, unrelated). Read the full diff: sealed + legacy-fallback exclusions correct, market-mode gate correct, basis helper mirrors tcgPrimaryCents.
- Files changed (all uncommitted): tcgPriceBasis.ts (new), tcgPriceBasis.test.ts (new), CatalogGrid.tsx, CatalogGrid.test.tsx, CardPricingPanel.tsx, styles.css, CLAUDE.md, AGENT_STATUS.md. No migration, no backend.
- One harmless IC deviation: list-view badge placed INLINE inside `.db-list-price--tcg` (after the price) rather than a sibling line below — matches how the delta/MSRP chips sit in that column. Accepted.
- Next: OPERATOR LANDING DECISION — nothing committed/pushed (working-mode: no push without approval). On approval: commit the 8 files; push to origin/main only if separately approved. No `supabase db push` (frontend-only). Optional follow-up: browser pass to eyeball the badge on a known low-only card (none run yet).
- Blocker: none — deliberate pause awaiting operator landing decision (not a stall).
