# Decision records

Settled or shipped plan documents, kept for the paper trail their migrations
cite. Moved here from the repo root on 2026-07-25.

**These are history, not work queues.** `CLAUDE.md` and the `docs/*.md`
references are authoritative for how the system behaves today. If a file here
disagrees with `CLAUDE.md`, `CLAUDE.md` wins — and the file's header should be
restated to say so rather than left to drift. (`DATA_STRUCTURE_PLAN.md` sat at
`Status: Proposed` for three weeks after every one of its items shipped; that is
the failure mode this directory exists to prevent.)

| File | Status |
|------|--------|
| `DATA_CONFIDENCE_PLAN.md` | Shipped (all 6 items). One live thread remains: the Phase 3 reconciliation note at the bottom. **Item 5's observed-confidence recalibration is closed, not pending** — the formula and its calibration views were deleted on 2026-07-29 (see below), so there is nothing left to recalibrate. |
| `DISAPPEARANCE_DETECTION_REMOVAL.md` | Shipped 2026-07-29 (`20260928000000`). Why disappearance-based observed-sales detection was deleted rather than retuned: a 150-listing eBay `getItem` sample found 149 still live, and a survivor control group returned the identical 149/150. Read before proposing anything that infers a sale from a listing's absence. |
| `DATA_STRUCTURE_PLAN.md` | Shipped (all 7 items). Header maps each item to what implements it. |
| `SNAPSHOT_RETENTION_DECISION.md` | **Open.** The 2026-07-24 sub-99¢ exclusion bought runway; the age cap vs. Pro-upgrade decision is still unmade and the ≥99¢ tier grows ~1.5–4 MB/day. The `snapshot_retention_threshold` digest WARN forces periodic revisit. |

## What belongs here

A plan or decision doc whose outcome is settled, but which is **cited by
migrations, other docs, or code comments** and therefore can't just be deleted.

## What does not

- **Live work** — a plan still being executed stays wherever the work is tracked
  (`market-research/user-stories/`, or a transient root-level handoff).
- **Descriptions of current behavior** — those belong in `CLAUDE.md` or the
  `docs/*.md` references, which are maintained. Duplicating them here creates a
  second, unmaintained source of truth.
- **Superseded plans nothing references** — delete those. Three `.cursor/plans/`
  files were removed on 2026-07-25 for exactly this reason; one of them
  (`bin-comps-streamlining`) would have led an agent to delete a load-bearing
  affiliate surface.

## Adding one

Give it a `**Status:**` line at the top stating outcome, date, and — if shipped —
what implements each item. A reader must be able to tell in one screen whether
the file describes work to do or work already done.
