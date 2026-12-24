import { describe, expect, it } from "vitest";
import { groupCronErrors } from "./cronErrors";

const row = (job_name: string, detected_at: string, status_code: number | null = 500, response: string | null = "") => ({
  job_name, detected_at, status_code, response,
});

describe("groupCronErrors", () => {
  it("counts per job with its newest failure, most recent job first", () => {
    const rows = [
      row("a", "2026-12-20T10:00:00Z", 503, "old"),
      row("b", "2026-12-21T10:00:00Z", null, "no answer"),
      row("a", "2026-12-22T10:00:00Z", 502, "new"),
      row("a", "2026-12-19T10:00:00Z", 500, "oldest"),
    ];
    expect(groupCronErrors(rows)).toEqual([
      { job: "a", count: 3, lastAt: "2026-12-22T10:00:00Z", statusCode: 502, response: "new" },
      { job: "b", count: 1, lastAt: "2026-12-21T10:00:00Z", statusCode: null, response: "no answer" },
    ]);
  });

  it("merges a job logged with and without a leading slash", () => {
    const jobs = groupCronErrors([row("/job", "2026-12-22T10:00:00Z"), row("job", "2026-12-21T10:00:00Z")]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ job: "job", count: 2, lastAt: "2026-12-22T10:00:00Z" });
  });

  it("is empty for no rows", () => {
    expect(groupCronErrors([])).toEqual([]);
  });
});
