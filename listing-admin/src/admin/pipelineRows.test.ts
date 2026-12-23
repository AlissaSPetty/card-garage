import { describe, expect, it } from "vitest";
import {
  budgetNearCap,
  finalizeOverdue,
  pricesStale,
  stageStatus,
  trendSegments,
  trendSeries,
  trendSummary,
  workerInTrouble,
  type StageCheck,
  type StageStatus,
} from "./pipelineRows";

describe("stageStatus", () => {
  it.each<[StageCheck[], StageStatus]>([
    [[false, false], "ok"],
    [[false, "loading"], "loading"],
    [["loading", "failed"], "unknown"],
    [[false, "failed"], "unknown"],
    [["failed", "loading", true], "check"],
  ])("%j is %s", (checks, status) => expect(stageStatus(checks)).toBe(status));
});

describe("limits", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  it.each([
    ["2026-12-22T10:00:00Z", false],
    ["2026-12-22T09:59:59Z", true],
    [null, true],
  ])("finalize at %s: overdue %s", (last, overdue) => expect(finalizeOverdue(last, now)).toBe(overdue));

  it.each([
    [144, 3168, 0, false],
    [0, 0, 0, true],
    [5, 0, 0, true],
    [5, 9, 10, false],
    [5, 10, 11, true],
    [5, 11, 11, false],
  ])("worker with %i runs, %i processed, %i errors: trouble %s", (runs_24h, processed, errors, trouble) =>
    expect(workerInTrouble({ runs_24h, processed, errors })).toBe(trouble),
  );

  it.each([
    [25, false],
    [25.01, true],
    [null, false],
  ])("%s%% stale: %s", (pct, stale) => expect(pricesStale(pct)).toBe(stale));

  it("flags a budget from an unrounded 90%", () => {
    expect(budgetNearCap({ calls_used: 8999, daily_cap: 10000 })).toBe(false);
    expect(budgetNearCap({ calls_used: 9000, daily_cap: 10000 })).toBe(true);
    expect(budgetNearCap({ calls_used: 0, daily_cap: 0 })).toBe(false);
    expect(budgetNearCap(null)).toBe(false);
  });
});

describe("trends", () => {
  it("covers 30 UTC days across a month end, with null for a missed day (BR-2.9)", () => {
    const series = trendSeries(
      [
        { day_utc: "2026-12-02", value: 5 },
        { day_utc: "2026-11-30", value: 0 },
        { day_utc: "2026-11-03", value: 2 },
        { day_utc: "2026-11-02", value: 99 },
      ],
      "2026-12-02",
    );
    expect(series).toHaveLength(30);
    expect(series[0]).toBe(2);
    expect(series.slice(-3)).toEqual([0, null, 5]);
    expect(series).not.toContain(99);
  });
  it("breaks the line at a gap and still draws a lone day", () => {
    expect(trendSegments([0, 10, null, 5, null], 40, 24)).toEqual(["0.0,22.0 10.0,2.0", "29.0,12.0 31.0,12.0"]);
  });
  it("draws a flat line mid-height, and nothing without values", () => {
    expect(trendSegments([3, 3], 10, 24)).toEqual(["0.0,12.0 10.0,12.0"]);
    expect(trendSegments([0, 0], 10, 24)).toEqual(["0.0,12.0 10.0,12.0"]);
    expect(trendSegments([null, null], 10, 24)).toEqual([]);
  });
  it("keeps a move under 10% small", () => {
    expect(trendSegments([98, 100], 10, 24)).toEqual(["0.0,14.0 10.0,10.0"]);
    expect(trendSegments([90, 100], 10, 24)).toEqual(["0.0,22.0 10.0,2.0"]);
  });
  it("sums up first to last, and needs two values", () => {
    const pct = (n: number) => `${n}%`;
    expect(trendSummary([null, 9.2, null, 9.5], pct)).toBe("9.2% to 9.5%");
    expect(trendSummary([null, 9.2], pct)).toBeNull();
  });
});
