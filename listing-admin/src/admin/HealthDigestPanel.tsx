import { useQuery } from "@tanstack/react-query";
import { relativeTime } from "../adminTime";
import { supabase } from "../supabaseClient";
import { LoadError, useLoadError } from "./LoadError";
import {
  buildDigestHistory,
  DIGEST_FETCH_ROWS,
  digestStatus,
  recentIssues,
  shortDay,
  type DayState,
  type DigestRow,
} from "./healthDigest";

const STATUS = {
  healthy: { label: "Healthy", tone: "ok" },
  warn: { label: "Warnings", tone: "warn" },
  critical: { label: "Critical", tone: "error" },
} as const;

const DAY_TEXT: Record<DayState, string> = {
  healthy: "healthy",
  warn: "warnings",
  critical: "critical",
  missed: "didn't run",
  pending: "not run yet",
};

/** The top of /admin: today's health verdict, 30 days of history, this week's issues. */
export default function HealthDigestPanel() {
  const query = useQuery({
    queryKey: ["admin-health-digest"],
    queryFn: async () => {
      // `metrics` is left out on purpose: its samples are large and this query
      // is persisted to IndexedDB. Alias single keys if a trend needs one.
      const { data, error } = await supabase
        .from("data_health_digest")
        .select("day_utc, ran_at, healthy, issue_count, issues")
        .order("day_utc", { ascending: false })
        .limit(DIGEST_FETCH_ROWS);
      if (error) throw error;
      return (data ?? []) as DigestRow[];
    },
    refetchInterval: 5 * 60_000,
    // Interval fetches stop while the tab is unfocused, so catch up on return.
    refetchOnWindowFocus: "always",
  });
  const error = useLoadError(query);
  const rows = query.data;

  if (error || !rows || rows.length === 0) {
    return (
      <section className="admin-digest">
        <h2>Health</h2>
        {error ? (
          <LoadError error={error} />
        ) : (
          <p className="text-muted text-sm">{rows ? "No health checks recorded yet." : "Loading…"}</p>
        )}
      </section>
    );
  }

  const fetchedAt = new Date(query.dataUpdatedAt);
  const { latest, state, missedToday } = digestStatus(rows, fetchedAt);
  const history = buildDigestHistory(rows, fetchedAt);
  const issues = recentIssues(rows, fetchedAt);
  const shown = (Object.keys(DAY_TEXT) as DayState[]).filter((s) => history.some((d) => d.state === s));

  return (
    <section className="admin-digest">
      <div className="admin-digest-head">
        <h2>Health</h2>
        {state && <span className={`admin-status admin-status--${STATUS[state].tone}`}>{STATUS[state].label}</span>}
        {latest && (
          <span className="text-muted text-xs" title={latest.ran_at}>
            Checked {relativeTime(latest.ran_at)}
          </span>
        )}
      </div>

      {missedToday && (
        <p className="admin-health-warning">Today's health check didn't run. It was due at 13:00 UTC.</p>
      )}

      <h3 className="admin-digest-title" id="admin-digest-history">Last 30 days</h3>
      {/* role="list": Safari drops list semantics from an unstyled flex list. */}
      <ol className="admin-digest-strip" role="list" aria-labelledby="admin-digest-history">
        {history.map(({ day, state: s }) => {
          const text = `${shortDay(day)}: ${DAY_TEXT[s]}`;
          return (
            <li key={day} title={text}>
              <span className={`admin-digest-bar admin-digest-bar--${s}`} aria-hidden="true" />
              <span className="sr-only">{text}</span>
            </li>
          );
        })}
      </ol>
      <p className="admin-digest-key" aria-hidden="true">
        {shown.map((s) => (
          <span key={s}>
            <span className={`admin-digest-swatch admin-digest-bar--${s}`} />
            {DAY_TEXT[s]}
          </span>
        ))}
      </p>

      <h3 className="admin-digest-title">Last 7 days</h3>
      {issues.length === 0 ? (
        <p className="text-muted text-sm">No issues in the last 7 days.</p>
      ) : (
        <ul className="admin-digest-issues" role="list">
          {issues.map((i) => (
            <li key={i.code}>
              <span className={`admin-status admin-status--${STATUS[i.severity].tone}`}>
                {i.severity === "critical" ? "Critical" : "Warning"}
              </span>{" "}
              <strong>{i.label}</strong>{" "}
              <span className="text-muted text-xs">{i.days.map(shortDay).join(", ")}</span>
              <p className="text-muted text-xs">{i.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
