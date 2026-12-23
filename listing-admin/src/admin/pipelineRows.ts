/** Status rules and trend math for the /admin pipeline table. Pure. */
import type { BudgetRow } from "./apiBudgets";
import { DIGEST_HISTORY_DAYS, utcDay } from "./healthDigest";

export type StageStatus = "check" | "unknown" | "loading" | "ok";
/** One per status input: true = trouble, false = fine, "failed" = error and no data. */
export type StageCheck = boolean | "failed" | "loading";

/** Known trouble wins; otherwise a row with a missing input never claims "ok". */
export function stageStatus(checks: StageCheck[]): StageStatus {
  if (checks.includes(true)) return "check";
  if (checks.includes("failed")) return "unknown";
  return checks.includes("loading") ? "loading" : "ok";
}

const FINALIZE_MAX_AGE_MS = 26 * 3_600_000;
/** Same 26 h window as the digest's catalog_finalize_gap. */
export function finalizeOverdue(lastOkIso: string | null, fetchedAt: Date): boolean {
  return lastOkIso == null || fetchedAt.getTime() - new Date(lastOkIso).getTime() > FINALIZE_MAX_AGE_MS;
}

/** Same rules as the digest's worker_not_running, worker_silent and worker_error_rate. */
export function workerInTrouble(h: { runs_24h: number; processed: number; errors: number }): boolean {
  return h.runs_24h === 0 || h.processed === 0 || (h.errors > h.processed && h.errors > 10);
}

const STALE_LIMIT_PCT = 25;
export function pricesStale(stalePct: number | null): boolean {
  return stalePct != null && stalePct > STALE_LIMIT_PCT;
}

export function budgetNearCap(row: BudgetRow | null): boolean {
  return row != null && row.daily_cap > 0 && row.calls_used / row.daily_cap >= 0.9;
}

export type TrendRow = { day_utc: string; value: number | null };

/** 30 slots ending on `today`, oldest first; null for a day with no digest or no value. */
export function trendSeries(rows: TrendRow[], today: string): (number | null)[] {
  const byDay = new Map(rows.map((r) => [r.day_utc, r.value]));
  const end = new Date(`${today}T00:00:00Z`).getTime();
  return Array.from({ length: DIGEST_HISTORY_DAYS }, (_, i) =>
    byDay.get(utcDay(new Date(end - (DIGEST_HISTORY_DAYS - 1 - i) * 86_400_000))) ?? null,
  );
}

/**
 * One polyline `points` string per unbroken run, so a missed day is a gap, not a zero.
 * Fills the height only when values move by 10% or more, so noise doesn't look like swings.
 */
export function trendSegments(values: (number | null)[], width: number, height: number): string[] {
  const known = values.filter((v): v is number => v != null);
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  const span = Math.max(hi - lo, hi * 0.1);
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * width;
  const y = (v: number) => (span === 0 ? height / 2 : height / 2 - ((v - (lo + hi) / 2) / span) * (height - 4));
  const point = (px: number, v: number) => `${px.toFixed(1)},${y(v).toFixed(1)}`;

  const segments: string[] = [];
  let run: string[] = [];
  const close = (end: number) => {
    // A lone day has no length to draw; give it a short dash.
    if (run.length === 1) run = [point(x(end) - 1, values[end]!), point(x(end) + 1, values[end]!)];
    if (run.length) segments.push(run.join(" "));
    run = [];
  };
  values.forEach((v, i) => {
    if (v == null) close(i - 1);
    else run.push(point(x(i), v));
  });
  close(values.length - 1);
  return segments;
}

/** "9.2% to 9.5%", oldest to newest; null under two values. */
export function trendSummary(values: (number | null)[], format: (n: number) => string): string | null {
  const known = values.filter((v): v is number => v != null);
  return known.length < 2 ? null : `${format(known[0])} to ${format(known[known.length - 1])}`;
}
