/**
 * Reads the daily health digest (`data_health_digest`, written 13:00 UTC by
 * run_data_health_digest()) for the top of /admin. Pure; all days are UTC
 * `YYYY-MM-DD` strings.
 *
 * `now` must be the time the rows were FETCHED, not the wall clock: a tab that
 * last fetched at 12:00 cannot know at 14:00 whether today's run happened.
 */

export type DigestSeverity = "critical" | "warn";
export type DigestIssue = { severity: DigestSeverity; code: string; detail: string };
export type DigestRow = {
  day_utc: string;
  ran_at: string;
  healthy: boolean;
  issue_count: number;
  issues: DigestIssue[];
};
export type DayState = "healthy" | "warn" | "critical" | "missed" | "pending";
export type HistoryDay = { day: string; state: DayState };
export type RecentIssue = {
  code: string;
  label: string;
  severity: DigestSeverity;
  /** Newest first. */
  days: string[];
  /** From the newest day. */
  detail: string;
};

export const DIGEST_HISTORY_DAYS = 30;
/** More than the strip shows, so a missed day at its edge isn't taken for "before the oldest row". */
export const DIGEST_FETCH_ROWS = 40;

/** The run starts at 13:00 and commits up to 202 s later. */
const DUE_MINUTE_UTC = 13 * 60 + 15;
const DAY_MS = 86_400_000;

/** One per code raised by run_data_health_digest(). */
export const ISSUE_LABEL: Record<string, string> = {
  worker_not_running: "Sold worker didn't run",
  worker_silent: "Sold worker ran but processed nothing",
  worker_error_rate: "Sold worker has more errors than results",
  catalog_finalize_gap: "Catalog update didn't finish",
  catalog_failed_groups: "Some sets failed to update",
  catalog_orphans: "Cards missing from every grid",
  cron_http_failures: "Scheduled jobs failed",
  cron_http_timeouts: "Scheduled jobs timed out",
  cron_raw_http_post: "A scheduled job isn't monitored",
  moat_stalled: "No observed sales in 30 days",
  qty_delta_stalled: "No new observed sales in 3 days",
  reindex_disabled: "Weekly reindex is paused",
  dead_letter_backlog: "Too many cards waiting for a retry",
  outlier_growth: "Price outliers are growing",
  stale_ratio_climb: "Sold prices are getting stale",
  hot_movers_stale: "Hot 24 sold prices are stale",
  finish_drift: "Sold prices for finishes that no longer exist",
  snapshot_gap: "Price history doesn't match current prices",
  sealed_bin_stalled: "Sealed listings stopped updating",
  bin_ingest_stalled: "Listings stopped updating",
  ingest_log_gap: "Catalog runs aren't being logged",
  graded_ingest_stalled: "Graded prices stopped updating",
  portfolio_snapshot_stalled: "Portfolio snapshots stopped",
  snapshot_retention_threshold: "Price history table is large",
  unclassified_series: "New series needs a group",
  suspicious_release_dates: "Release dates look wrong",
  sold_source_silent: "A sold price source went quiet",
  sealed_count_drop: "Sealed products dropped sharply",
  deal_coverage_low: "Deal coverage is low",
};

export function issueLabel(code: string): string {
  if (Object.hasOwn(ISSUE_LABEL, code)) return ISSUE_LABEL[code];
  const words = code.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function dayBefore(now: Date, back: number): string {
  return utcDay(new Date(now.getTime() - back * DAY_MS));
}

/** "2026-12-15" -> "Dec 15" */
export function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function dayState(row: DigestRow): "healthy" | "warn" | "critical" {
  if (row.issues.some((i) => i.severity === "critical")) return "critical";
  return row.issues.length > 0 || !row.healthy ? "warn" : "healthy";
}

function missingTodayState(now: Date): "missed" | "pending" {
  return now.getUTCHours() * 60 + now.getUTCMinutes() >= DUE_MINUTE_UTC ? "missed" : "pending";
}

/** Oldest first, ending today. Days before the oldest fetched row are left out. */
export function buildDigestHistory(rows: DigestRow[], now: Date): HistoryDay[] {
  if (rows.length === 0) return [];
  const byDay = new Map(rows.map((r) => [r.day_utc, r]));
  const oldest = [...byDay.keys()].sort()[0];
  const history: HistoryDay[] = [];
  for (let back = DIGEST_HISTORY_DAYS - 1; back >= 0; back--) {
    const day = dayBefore(now, back);
    if (day < oldest) continue;
    const row = byDay.get(day);
    history.push({ day, state: row ? dayState(row) : back === 0 ? missingTodayState(now) : "missed" });
  }
  return history;
}

/** The newest digest's verdict, plus whether today's run is overdue. */
export function digestStatus(
  rows: DigestRow[],
  now: Date,
): { latest: DigestRow | null; state: "healthy" | "warn" | "critical" | null; missedToday: boolean } {
  if (rows.length === 0) return { latest: null, state: null, missedToday: false };
  const latest = rows.reduce((a, b) => (b.day_utc > a.day_utc ? b : a));
  const today = utcDay(now);
  return {
    latest,
    state: dayState(latest),
    missedToday: !rows.some((r) => r.day_utc === today) && missingTodayState(now) === "missed",
  };
}

/** Issues from today and the days before it, one entry per code, criticals first. */
export function recentIssues(rows: DigestRow[], now: Date, days = 7): RecentIssue[] {
  const from = dayBefore(now, days - 1);
  const today = utcDay(now);
  const byCode = new Map<string, RecentIssue>();
  const newestFirst = rows
    .filter((r) => r.day_utc >= from && r.day_utc <= today)
    .sort((a, b) => b.day_utc.localeCompare(a.day_utc));
  for (const row of newestFirst) {
    for (const issue of row.issues) {
      const seen = byCode.get(issue.code);
      const severity = issue.severity === "critical" ? "critical" : "warn";
      if (!seen) {
        byCode.set(issue.code, {
          code: issue.code,
          label: issueLabel(issue.code),
          severity,
          days: [row.day_utc],
          detail: issue.detail,
        });
        continue;
      }
      if (severity === "critical") seen.severity = "critical";
      if (!seen.days.includes(row.day_utc)) seen.days.push(row.day_utc);
    }
  }
  return [...byCode.values()].sort(
    (a, b) =>
      Number(b.severity === "critical") - Number(a.severity === "critical") ||
      b.days[0].localeCompare(a.days[0]) ||
      a.code.localeCompare(b.code),
  );
}
