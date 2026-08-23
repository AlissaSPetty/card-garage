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

## invariant-sync-audit
- Status: done
- Owner: card-garage-2e (lead)
- Updated: 2026-08-23T18:20Z
- Task: Audit CLAUDE.md "must stay in sync" invariants (finish tri-sync #4, alert-cap, low-value threshold, write-guard band) — read-only.
- Result: 3 MATCH, 1 partial DRIFT (lead-verified). Finish tri-sync, alert-cap (0/25/100), and guard band (0.25/4.0) all in sync. DRIFT: `20261008000000_user_confirmed_sold.sql:141` hardcodes `s.average_price_cents >= 99` in the live market_deal_finder view, regressing `20260930000000:347`'s `low_value_price_threshold_cents()` call (invariant #3). Numeric value unchanged (99) → drift-risk, not a live bug.
- Next: optional follow-up — restore the function call in a new migration.
- Blocker: none
