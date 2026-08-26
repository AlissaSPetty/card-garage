// Pure predicate for the failed-catalog-group acknowledgement (migration
// 20261027000000). Extracted from AdminPage so the pin logic is unit-testable
// in CI — the SQL side is only reachable through the opt-in DB-integration test
// (RUN_DB_INTEGRATION_TESTS=1) and the psql digest script, neither of which
// runs under plain `npm test`.
//
// An acknowledgement is PINNED to the error it judged: it only counts while
// `acknowledged_error` still equals the CURRENT `last_error`, so a group that
// later fails a DIFFERENT way re-enters the digest's catalog_failed_groups
// WARN instead of staying muted forever.
//
// This MUST mirror the SQL predicate the digest uses, which is
//   `acknowledged_at is not null
//    and acknowledged_error is not distinct from last_error`
// (`20261027000000_tcgcsv_failed_groups_ack.sql`). `is not distinct from` is
// null-safe equality; JS `===` matches it for the value domain here — both
// null → equal, null vs text → not equal, text vs same text → equal — because
// the columns only ever hold a string or null.

export type FailedGroupAckFields = {
  acknowledged_at: string | null;
  acknowledged_error: string | null;
  last_error: string | null;
};

/**
 * True when a failed group is EFFECTIVELY acknowledged — acked, and the pinned
 * error still matches the current one. Drives the admin panel's unacked badge
 * count, the per-row styling, and the ack/un-ack affordance; the digest counts
 * exactly the negation of this toward the catalog_failed_groups WARN.
 */
export function failedGroupEffectivelyAcked(g: FailedGroupAckFields): boolean {
  return g.acknowledged_at != null && g.acknowledged_error === g.last_error;
}
