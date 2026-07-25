/**
 * Retry ladder for market_sold_finish_queue failures.
 *
 * Extracted from market-sold-comps-queue-worker/index.ts so the whole ladder is
 * testable in Jest and handleItemFailure() reduces to a switch over three DB
 * writes. Pure module, no Deno deps — the env read stays at the call site.
 *
 * The bug this exists to prevent (prod, 2026-07-17 → 2026-07-24): items at
 * priority >= 76 that exhausted their attempts had `attempts` RESET to
 * maxAttempts - 1 and were given a 6 h lease, so the next failure re-entered the
 * same branch — a permanent loop, never dead-lettered. 53 sealed products sat
 * there for a week burning ~212 worker slots/day. The original comment justified
 * the plateau by "rare Finding windows"; the eBay Finding API was decommissioned
 * 2025-02-05.
 *
 * The plateau is still right for the hot tier — short-cycling a Hot 24 card
 * through backoff would starve sweep items out of the small worker batch — but
 * it now expires. Past PROTECTED_PLATEAU_MAX_AGE_MS since enqueue, a protected
 * item dead-letters like any other.
 *
 * Jest-tested in __tests__/listingPipeline/soldQueueFailurePolicy.test.ts.
 */

/** Queue priority at or above which an item is "protected" (hot tier). */
export const PROTECTED_PRIORITY_MIN = 76;

/**
 * How long a protected item may plateau before it is allowed to dead-letter.
 * Viable with no schema change because market_sold_enqueue_background's
 * `on conflict` updates only `priority`, never `enqueued_at` — which is why the
 * 53 stuck rows still read 2026-07-17 after a week.
 */
export const PROTECTED_PLATEAU_MAX_AGE_MS = 72 * 60 * 60 * 1000;

/** Lease granted to a plateaued protected item (retried ~4x/day). */
export const PLATEAU_LEASE_SECONDS = 6 * 60 * 60;

/** Lease before the dead-letter row's first resurrection attempt. */
export const DEAD_LETTER_RETRY_AFTER_SECONDS = 24 * 60 * 60;

/**
 * How far to sink pokemon_card_market_refresh.next_sold_refresh_at when a
 * protected item dead-letters. 7 days, not the 30 used for ordinary items:
 * market_sold_enqueue_newest_release_sets() honours dormancy via this column
 * (20260909000000), so a long sink on a genuinely hot card has a real cost.
 */
export const PROTECTED_DEAD_LETTER_SINK_DAYS = 7;

/** Ordinary (non-protected) dead-letter refresh sink. */
export const DEFAULT_DEAD_LETTER_SINK_DAYS = 30;

export type SoldQueueFailureAction = "retry" | "plateau" | "dead_letter";

export type SoldQueueFailureInput = {
  priority: number;
  /** attempts BEFORE this failure is counted. */
  attempts: number;
  maxAttempts: number;
  enqueuedAtIso: string | null | undefined;
  nowMs: number;
};

export type SoldQueueFailureDecision = {
  action: SoldQueueFailureAction;
  /** attempts value to persist (dead_letter records it on the dead-letter row). */
  attempts: number;
  /** Lease length for "retry" and "plateau". */
  leaseSeconds: number;
  /** Present on "plateau": the clamped attempts value written back. */
  resetAttemptsTo?: number;
  /** Present on "dead_letter": days to sink next_sold_refresh_at by. */
  sinkRefreshDays?: number;
};

/** Clamp MARKET_SOLD_COMPS_MAX_ATTEMPTS to a sane 1..20 (default 5). */
export function clampMaxAttempts(raw: string | null | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) return 5;
  const n = Number(trimmed);
  return Math.min(20, Math.max(1, Number.isFinite(n) ? n : 5));
}

/** Exponential backoff for failed items: base 2 min, cap 24 h. */
export function failureLeaseSeconds(attempt: number): number {
  const baseSeconds = 2 * 60;
  const capSeconds = 24 * 60 * 60;
  return Math.min(capSeconds, baseSeconds * 2 ** (attempt - 1));
}

export function classifySoldQueueFailure(
  input: SoldQueueFailureInput,
): SoldQueueFailureDecision {
  const { priority, attempts, maxAttempts, enqueuedAtIso, nowMs } = input;
  const newAttempts = attempts + 1;

  if (newAttempts < maxAttempts) {
    return {
      action: "retry",
      attempts: newAttempts,
      leaseSeconds: failureLeaseSeconds(newAttempts),
    };
  }

  if (priority >= PROTECTED_PRIORITY_MIN) {
    const enqueuedMs = enqueuedAtIso ? Date.parse(enqueuedAtIso) : Number.NaN;
    // An unparseable enqueued_at falls back to PLATEAU, never dead-letter: a
    // date-parse regression must not mass-dead-letter the hot tier.
    const plateauExpired = Number.isFinite(enqueuedMs) &&
      nowMs - enqueuedMs >= PROTECTED_PLATEAU_MAX_AGE_MS;
    if (!plateauExpired) {
      return {
        action: "plateau",
        attempts: newAttempts,
        leaseSeconds: PLATEAU_LEASE_SECONDS,
        resetAttemptsTo: Math.max(1, maxAttempts - 1),
      };
    }
    return {
      action: "dead_letter",
      attempts: newAttempts,
      leaseSeconds: DEAD_LETTER_RETRY_AFTER_SECONDS,
      sinkRefreshDays: PROTECTED_DEAD_LETTER_SINK_DAYS,
    };
  }

  return {
    action: "dead_letter",
    attempts: newAttempts,
    leaseSeconds: DEAD_LETTER_RETRY_AFTER_SECONDS,
    sinkRefreshDays: DEFAULT_DEAD_LETTER_SINK_DAYS,
  };
}
