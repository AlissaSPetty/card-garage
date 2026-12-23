/** Groups failed cron requests by job for /admin. Pure. */

export type CronErrorRow = {
  job_name: string;
  status_code: number | null;
  response: string | null;
  detected_at: string;
};

export type CronJobErrors = {
  job: string;
  count: number;
  /** Time, status and response of the newest failure. */
  lastAt: string;
  statusCode: number | null;
  response: string | null;
};

/** One entry per job, the most recent failure first. */
export function groupCronErrors(rows: CronErrorRow[]): CronJobErrors[] {
  const jobs = new Map<string, CronJobErrors>();
  for (const row of rows) {
    // Some callers log the path, "/job", and others the name, "job".
    const job = row.job_name.replace(/^\//, "");
    const seen = jobs.get(job);
    const count = (seen?.count ?? 0) + 1;
    if (seen && Date.parse(seen.lastAt) >= Date.parse(row.detected_at)) seen.count = count;
    else jobs.set(job, { job, count, lastAt: row.detected_at, statusCode: row.status_code, response: row.response });
  }
  return [...jobs.values()].sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
}
