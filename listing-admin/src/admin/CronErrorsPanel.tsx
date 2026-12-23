import { useQuery } from "@tanstack/react-query";
import { relativeTime } from "../adminTime";
import { supabase } from "../supabaseClient";
import { groupCronErrors, type CronErrorRow, type CronJobErrors } from "./cronErrors";
import { LoadError, useLoadError } from "./LoadError";

const ROW_LIMIT = 1000;
const RESPONSE_CHARS = 100;
/** Exactly this response means the request was delivered and pg_net stopped waiting. Not a failure; same split as the digest. */
const TIMED_OUT = "request timed out";

const int = (n: number) => n.toLocaleString("en-US");

/** Failed cron requests in a window. A missing Vault secret is a setup gap, which the digest leaves out too. */
function cronErrors(columns: string, since: string, options?: { count: "exact"; head: true }) {
  return supabase
    .from("cron_http_errors")
    .select(columns, options)
    .gte("detected_at", since)
    .not("response", "like", "Vault secret missing%");
}

function LastResponse({ job }: { job: CronJobErrors }) {
  const text = job.response?.trim() ?? "";
  const cut = text.length > RESPONSE_CHARS ? `${text.slice(0, RESPONSE_CHARS)}…` : text;
  return (
    <td className="admin-error-text text-xs" title={text}>
      {[job.statusCode, cut].filter(Boolean).join(" ") || "\u2014"}
    </td>
  );
}

/** Scheduled jobs whose HTTP call failed in the last 7 days. Renders nothing when there are none. */
export default function CronErrorsPanel() {
  const query = useQuery({
    queryKey: ["admin-cron-errors-7d"],
    queryFn: async () => {
      const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const [failures, timeouts, newest] = await Promise.all([
        cronErrors("id", since, { count: "exact", head: true }).neq("response", TIMED_OUT),
        cronErrors("id", since, { count: "exact", head: true }).eq("response", TIMED_OUT),
        cronErrors("job_name, status_code, response, detected_at", since)
          .neq("response", TIMED_OUT)
          .order("detected_at", { ascending: false })
          .limit(ROW_LIMIT),
      ]);
      if (failures.error) throw failures.error;
      if (timeouts.error) throw timeouts.error;
      if (newest.error) throw newest.error;
      // HEAD requests: postgrest-js turns a bodyless 404 into no error and no count.
      if (failures.count == null || timeouts.count == null) throw new Error("count missing");
      const rows = (newest.data ?? []) as unknown as CronErrorRow[];
      // Grouped here, not in render: the result is persisted to IndexedDB, and the raw rows are large.
      return { failures: failures.count, timeouts: timeouts.count, fetched: rows.length, jobs: groupCronErrors(rows) };
    },
    refetchInterval: 60_000,
  });
  const error = useLoadError(query);
  const data = query.data;

  if (!error && !data?.failures && !data?.timeouts) return null;

  return (
    <section>
      <h2>Failed scheduled jobs, last 7 days</h2>
      <LoadError error={error} />
      {data && data.jobs.length > 0 && (
        <div className="admin-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Job</th>
                <th>Failures</th>
                <th>Last failure</th>
                <th>Last response</th>
              </tr>
            </thead>
            <tbody>
              {data.jobs.map((job) => (
                <tr key={job.job}>
                  <td className="text-xs">{job.job}</td>
                  <td>{int(job.count)}</td>
                  <td className="admin-time-cell text-xs" title={job.lastAt}>
                    {relativeTime(job.lastAt)}
                  </td>
                  <LastResponse job={job} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.failures > data.fetched && (
        <p className="text-muted text-sm">
          Showing the newest {int(data.fetched)} of {int(data.failures)}.
        </p>
      )}
      {data && data.timeouts > 0 && (
        <p className="text-muted text-sm">
          {int(data.timeouts)} {data.failures > 0 && "more "}timed out but {data.timeouts === 1 ? "was" : "were"}{" "}
          delivered.
        </p>
      )}
    </section>
  );
}
