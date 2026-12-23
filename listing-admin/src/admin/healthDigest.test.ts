import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildDigestHistory,
  dayState,
  digestStatus,
  ISSUE_LABEL,
  issueLabel,
  recentIssues,
  shortDay,
  type DigestIssue,
  type DigestRow,
} from "./healthDigest";

const crit = (code = "cron_http_failures", detail = "d"): DigestIssue => ({ severity: "critical", code, detail });
const warn = (code = "outlier_growth", detail = "d"): DigestIssue => ({ severity: "warn", code, detail });
const row = (day: string, ...issues: DigestIssue[]): DigestRow => ({
  day_utc: day,
  ran_at: `${day}T13:00:00Z`,
  healthy: issues.length === 0,
  issue_count: issues.length,
  issues,
});
const at = (iso: string) => new Date(iso);
/** Healthy rows for `n` days ending on `end`, minus `skip`. */
const run = (end: string, n: number, skip: string[] = []) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(`${end}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10),
  )
    .filter((d) => !skip.includes(d))
    .map((d) => row(d));

describe("dayState", () => {
  it("is the worst severity of the day (BR-1.3)", () => {
    expect(dayState(row("2026-12-20"))).toBe("healthy");
    expect(dayState(row("2026-12-20", warn()))).toBe("warn");
    expect(dayState(row("2026-12-20", warn(), crit()))).toBe("critical");
  });
  it("treats an unhealthy day with no recognised issue as warnings", () => {
    expect(dayState({ ...row("2026-12-20"), healthy: false })).toBe("warn");
    expect(dayState(row("2026-12-20", { severity: "odd" as never, code: "x", detail: "" }))).toBe("warn");
  });
});

describe("buildDigestHistory", () => {
  it("covers 30 UTC days, oldest first, ending today", () => {
    const h = buildDigestHistory(run("2026-12-23", 40), at("2026-12-23T14:00:00Z"));
    expect(h).toHaveLength(30);
    expect([h[0].day, h[29].day]).toEqual(["2026-11-24", "2026-12-23"]);
  });
  it("marks a day with no row as missed, never healthy (BR-1.1, AC-1.3)", () => {
    const h = buildDigestHistory(run("2026-12-22", 40, ["2026-12-15", "2026-12-18"]), at("2026-12-22T14:00:00Z"));
    expect(h.filter((d) => d.state === "missed").map((d) => d.day)).toEqual(["2026-12-15", "2026-12-18"]);
  });
  it.each([
    ["2026-12-23T00:00:00Z", "pending"],
    ["2026-12-23T13:14:59Z", "pending"],
    ["2026-12-23T13:15:00Z", "missed"],
    ["2026-12-23T23:59:59Z", "missed"],
  ])("at %s a missing today is %s (BR-1.2)", (now, state) => {
    expect(buildDigestHistory(run("2026-12-22", 40), at(now)).at(-1)).toEqual({ day: "2026-12-23", state });
  });
  it("leaves out days before the oldest row (BR-1.4)", () => {
    const h = buildDigestHistory(run("2026-12-23", 5), at("2026-12-23T14:00:00Z"));
    expect(h.map((d) => d.day)[0]).toBe("2026-12-19");
    expect(h).toHaveLength(5);
  });
  it("still shows a missed day at the edge of the 30 days", () => {
    const h = buildDigestHistory(run("2026-12-23", 40, ["2026-11-24"]), at("2026-12-23T14:00:00Z"));
    expect(h[0]).toEqual({ day: "2026-11-24", state: "missed" });
  });
  it("crosses month and year boundaries", () => {
    const h = buildDigestHistory(run("2027-01-02", 40), at("2027-01-02T14:00:00Z"));
    expect(h.slice(-3).map((d) => d.day)).toEqual(["2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(h.every((d) => d.state === "healthy")).toBe(true);
  });
  it("is empty with no rows", () => {
    expect(buildDigestHistory([], at("2026-12-23T14:00:00Z"))).toEqual([]);
  });
});

describe("digestStatus", () => {
  it("uses the newest row, whatever the order", () => {
    const s = digestStatus([row("2026-12-21", crit()), row("2026-12-22")], at("2026-12-22T14:00:00Z"));
    expect([s.latest?.day_utc, s.state, s.missedToday]).toEqual(["2026-12-22", "healthy", false]);
  });
  it.each([
    ["2026-12-23T12:00:00Z", false],
    ["2026-12-23T14:00:00Z", true],
  ])("at %s missedToday is %s (AC-1.4)", (now, missed) => {
    const s = digestStatus([row("2026-12-22")], at(now));
    expect([s.state, s.missedToday]).toEqual(["healthy", missed]);
  });
  it("claims nothing with no rows", () => {
    expect(digestStatus([], at("2026-12-23T14:00:00Z"))).toEqual({ latest: null, state: null, missedToday: false });
  });
});

describe("recentIssues", () => {
  const now = at("2026-12-22T14:00:00Z");
  it("covers today and the 6 days before it (BR-1.5)", () => {
    const rows = [row("2026-12-22", warn("a")), row("2026-12-16", warn("b")), row("2026-12-15", warn("c"))];
    expect(recentIssues(rows, now).map((i) => i.code)).toEqual(["a", "b"]);
  });
  it("groups by code with dates newest first and the newest detail", () => {
    const rows = [row("2026-12-19", crit("x", "old")), row("2026-12-21", crit("x", "new")), row("2026-12-20", crit("x", "mid"))];
    expect(recentIssues(rows, now)).toEqual([
      { code: "x", label: "X", severity: "critical", days: ["2026-12-21", "2026-12-20", "2026-12-19"], detail: "new" },
    ]);
  });
  it("puts criticals first, then the most recent, then code", () => {
    const rows = [row("2026-12-22", warn("w_new")), row("2026-12-20", crit("c_b"), crit("c_a"), warn("w_old")), row("2026-12-21", crit("c_new"))];
    expect(recentIssues(rows, now).map((i) => i.code)).toEqual(["c_new", "c_a", "c_b", "w_new", "w_old"]);
  });
  it("keeps the worst severity a code reached", () => {
    expect(recentIssues([row("2026-12-22", warn("x")), row("2026-12-21", crit("x"))], now)[0].severity).toBe("critical");
  });
  it("counts a code raised twice in a day once", () => {
    expect(recentIssues([row("2026-12-22", warn("x"), warn("x"))], now)[0].days).toEqual(["2026-12-22"]);
  });
});

describe("labels", () => {
  it("has one for every code the newest digest function raises, and no others", () => {
    const dir = join(process.cwd(), "../supabase/migrations");
    const sql = readdirSync(dir)
      .sort()
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .filter((s) => /create or replace function public\.run_data_health_digest/i.test(s))
      .at(-1)!;
    const codes = [...sql.matchAll(/'code', '(\w+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(0);
    expect(Object.keys(ISSUE_LABEL).sort()).toEqual([...new Set(codes)].sort());
  });
  it("falls back to a readable code", () => {
    expect(issueLabel("cron_http_failures")).toBe("Scheduled jobs failed");
    expect(issueLabel("foo_bar")).toBe("Foo bar");
    expect(issueLabel("constructor")).toBe("Constructor");
  });
  it("formats days in UTC", () => {
    expect(shortDay("2026-12-15")).toBe("Dec 15");
    expect(shortDay("2027-01-01")).toBe("Jan 1");
  });
});
