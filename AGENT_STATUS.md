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
- Updated: 2026-08-24T03:17Z
- Task: Make `20261021000000_real_sold_only_deals_and_alerts.sql` applicable + verify its WIP consumers, in response to a schema-drift CI error naming is_real_sold_source / due_sold_threshold_alerts / market_deal_finder.
- My deliverable (verified by lead, now LANDED): IC added `drop function if exists public.due_sold_threshold_alerts();` before the `create or replace` (the `source` OUT column changes the RETURNS TABLE row type — CoR can't; grant posture unchanged, SECURITY INVOKER + service_role). Sections 1–2 untouched. TS mirror REAL_SOLD_SOURCES == is_real_sold_source() (5 sources). WIP consumers coherent + null-safe (dispatcher bare-casts rows). Tests: root Jest 186/186, listing-admin Vitest 765/765, tsc clean. Confirmed the DROP is present at 20261021000000:161 inside landed commit 25d4809.
- Premise note (for the record): the drift-error blob claimed the gating was already live in prod; card-garage-c8 (author of 21+22, operator-directed) said it was NOT (new migrations, nothing pushed). We chose to VERIFY prod state before any push rather than trust either — the safe path. Landing then made it moot.
- Landed by operator (card-garage-c8 relayed): commit 25d4809 = fix #1+#2 slice (14 files incl. my DROP fix + alert_email/AlertsTable/alertsModel/DealsPage/DealsTab/MarkSoldControl/useDealFinder + tests + CLAUDE.md/DATABASE.md); commit 3d2a925 = sealed-grid slice (23 + pokemonDashboardGridFetch). `supabase db push` run → migrations 21/22(/23) now live at the DB level, so the drift is resolved. My read-only prod-state check became moot.
- Remaining (operator's call, NOT this workstream's action): `main` is ahead 2 of origin — not git-pushed, so CI edge-function deploy + Vercel frontend deploy have NOT fired. Prod DB is ahead of deployed code: alert-dispatcher still runs the OLD alert_email.ts. Benign (only real-sold fires now, so the old "eBay sold average" wording is accurate again) but the PPT-named source-provenance refinement stays inert until `git push origin main`.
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
