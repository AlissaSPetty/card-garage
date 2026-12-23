import { describe, it, expect } from "vitest";
import {
  buildGuardRejectionNotes,
  guardDailyTitle,
  guardStatus,
  launchWeekSplitLabel,
  refusalRateText,
  withOtherBucket,
  pctOf,
  trendPct,
  type GuardRejectionSummary,
  type GuardRejectionBreakdownRow,
} from "./guardRejectionNotes";

/** A summary shaped like the benign steady state observed on prod. */
function summary(over: Partial<GuardRejectionSummary> = {}): GuardRejectionSummary {
  return {
    total_30d: 15700,
    total_7d: 7524,
    total_24h: 85,
    total_prev_7d: 3000,
    distinct_cards_30d: 4480,
    above_band_30d: 15478,
    below_band_30d: 222,
    no_baseline_30d: 0,
    sub_dollar_30d: 14560,
    browse_estimate_30d: 14342,
    sample_capped_30d: 14215,
    ratio_p50: 7.08,
    ratio_p90: 15.63,
    ratio_max: 215.3,
    oldest_rejected_at: new Date(Date.now() - 30 * 864e5).toISOString(),
    newest_rejected_at: new Date().toISOString(),
    processed_24h: 2207,
    rejection_rate_pct: 3.9,
    ...over,
  };
}

const headlines = (notes: ReturnType<typeof buildGuardRejectionNotes>) =>
  notes.map((n) => n.headline);

describe("pctOf", () => {
  it("computes a percentage", () => {
    expect(pctOf(25, 100)).toBe(25);
  });

  it("returns 0 rather than NaN when the total is zero", () => {
    expect(pctOf(5, 0)).toBe(0);
  });
});

describe("trendPct", () => {
  it("computes percent change between windows", () => {
    expect(trendPct(150, 100)).toBeCloseTo(50);
    expect(trendPct(50, 100)).toBeCloseTo(-50);
  });

  // "up from zero" has no meaningful ratio — rendering +100% or +Inf% would
  // both misrepresent it, so the caller must handle null.
  it("returns null when the prior window is empty", () => {
    expect(trendPct(500, 0)).toBeNull();
  });
});

describe("buildGuardRejectionNotes", () => {
  it("has nothing to say about an empty or missing summary", () => {
    expect(buildGuardRejectionNotes(summary({ total_30d: 0 }))).toEqual([]);
    expect(buildGuardRejectionNotes(null)).toEqual([]);
  });

  it("describes a mostly too-high month", () => {
    const note = buildGuardRejectionNotes(summary()).find((n) => n.headline === "Mostly too-high values");
    expect(note?.body).toBe("98.6% above 400% of baseline, median 7.1\u00d7.");
    expect(
      headlines(buildGuardRejectionNotes(summary({ above_band_30d: 5000, below_band_30d: 10700 }))),
    ).not.toContain("Mostly too-high values");
  });

  it("notes an unusually large too-LOW share", () => {
    const notes = buildGuardRejectionNotes(
      summary({ above_band_30d: 12000, below_band_30d: 3700 }),
    );
    expect(headlines(notes)).toContain("High share of too-low values");
  });

  it("stays quiet about too-low values at the normal small share", () => {
    expect(headlines(buildGuardRejectionNotes(summary()))).not.toContain(
      "High share of too-low values",
    );
  });

  it("notes a week-over-week volume jump", () => {
    const notes = buildGuardRejectionNotes(
      summary({ total_7d: 7524, total_prev_7d: 1000 }),
    );
    expect(headlines(notes)).toContain("Volume up");
  });

  it("does not mention a jump on trivially small volume", () => {
    const notes = buildGuardRejectionNotes(
      summary({ total_30d: 60, total_7d: 40, total_prev_7d: 10 }),
    );
    expect(headlines(notes)).not.toContain("Volume up");
  });

  it("notes a volume drop", () => {
    const notes = buildGuardRejectionNotes(
      summary({ total_7d: 500, total_prev_7d: 4000 }),
    );
    expect(headlines(notes)).toContain("Volume down");
  });

  it("skips the trend note entirely when the prior window was empty", () => {
    const notes = buildGuardRejectionNotes(summary({ total_prev_7d: 0 }));
    expect(headlines(notes)).not.toContain("Volume up");
    expect(headlines(notes)).not.toContain("Volume down");
  });

  it("distinguishes a broad population from a few looping cards", () => {
    expect(headlines(buildGuardRejectionNotes(summary()))).toContain("Population-wide");

    const concentrated = buildGuardRejectionNotes(
      summary({ total_30d: 900, distinct_cards_30d: 30 }),
    );
    expect(headlines(concentrated)).toContain("Concentrated on few cards");
  });

  it("surfaces the top sets driving volume", () => {
    const breakdown: GuardRejectionBreakdownRow[] = [
      { dimension: "card_set", label: "ME: Ascended Heroes", count: 7280 },
      { dimension: "card_set", label: "ME05: Pitch Black", count: 2710 },
    ];
    const note = buildGuardRejectionNotes(summary(), breakdown).find(
      (n) => n.headline === "Top set",
    );
    expect(note?.body).toContain("ME: Ascended Heroes");
    expect(note?.body).toContain("ME05: Pitch Black");
  });

  it("explains when no rejection rate can be computed", () => {
    const notes = buildGuardRejectionNotes(
      summary({ rejection_rate_pct: null, processed_24h: 0 }),
    );
    const note = notes.find((n) => n.headline === "Compare the rate, not the count");
    expect(note?.body).toContain("No rate available");
  });

  it("quotes the rate when one is available", () => {
    const note = buildGuardRejectionNotes(summary()).find(
      (n) => n.headline === "Compare the rate, not the count",
    );
    expect(note?.body).toContain("3.9%");
    expect(note?.body).toContain("2,207");
  });

  // The log is pruned to 30 days, so a short retained window silently makes
  // "30d" totals a floor. Prod was retaining ~17 days when this shipped.
  it("flags a truncated retention window", () => {
    const notes = buildGuardRejectionNotes(
      summary({ oldest_rejected_at: new Date(Date.now() - 17 * 864e5).toISOString() }),
    );
    const note = notes.find((n) => n.headline === "Window may be truncated");
    expect(note?.body).toContain("17.0 days");
  });

  it("does not flag truncation on a full 30-day window", () => {
    expect(headlines(buildGuardRejectionNotes(summary()))).not.toContain(
      "Window may be truncated",
    );
  });

  it("always explains that rejections are not user-facing errors", () => {
    expect(headlines(buildGuardRejectionNotes(summary()))).toContain(
      "Not user-facing errors",
    );
  });

  it("splits data-dependent findings from standing caveats", () => {
    const notes = buildGuardRejectionNotes(summary());
    const findings = notes.filter((n) => n.kind === "finding");
    const reference = notes.filter((n) => n.kind === "reference");

    expect(findings.length).toBeGreaterThan(0);
    expect(reference.length).toBeGreaterThan(0);
    // Keep the inline list glanceable.
    expect(findings.length).toBeLessThanOrEqual(4);
    expect(headlines(reference)).toContain("Not user-facing errors");
    expect(headlines(findings)).toContain("Mostly too-high values");
  });

  it("keeps every note to a single short sentence-ish body", () => {
    for (const note of buildGuardRejectionNotes(summary())) {
      expect(note.body.length).toBeLessThanOrEqual(180);
      expect(note.headline.length).toBeLessThanOrEqual(40);
    }
  });

});

describe("guardStatus", () => {
  it.each([
    [199, 10_000, "neutral", null, "1.9%"], // 1.99%
    [200, 10_000, "warn", "rate", "2%"],
    [204, 10_000, "warn", "rate", "2%"],
    [62, 3168, "neutral", null, "1.9%"], // 1.957% rounds to 2.0
    [10, 3168, "neutral", null, "0.3%"],
    [0, 3168, "neutral", null, "0%"],
    [345, 10_000, "warn", "rate", "3.5%"],
    [0, 0, "neutral", null, null],
  ])("%i refused of %i is %s (%s), shown as %s", (total_24h, processed_24h, tone, reason, text) => {
    // rejection_rate_pct is rounded in SQL; a wrong value here proves it isn't used.
    const s = summary({ total_24h, processed_24h, rejection_rate_pct: 50 });
    expect(guardStatus(s)).toEqual({ tone, reason });
    expect(refusalRateText(s)).toBe(text);
  });

  it("warns about refusals inside the allowed band, ahead of a high rate", () => {
    const inside = { total_30d: 100, above_band_30d: 40, below_band_30d: 50, no_baseline_30d: 9 };
    expect(guardStatus(summary({ ...inside, total_24h: 0 })).reason).toBe("inside_band");
    expect(guardStatus(summary({ ...inside, total_24h: 50, processed_24h: 100 })).reason).toBe("inside_band");
    expect(guardStatus(summary({ ...inside, no_baseline_30d: 10, total_24h: 0 })).reason).toBeNull();
  });
});

describe("withOtherBucket", () => {
  const rows = (counts: number[]) =>
    counts.map((count, i) => ({ dimension: "card_set", label: `set-${i}`, count }));

  it("leaves a short list untouched but sorted", () => {
    const out = withOtherBucket(rows([3, 9, 6]), 6);
    expect(out.map((r) => r.count)).toEqual([9, 6, 3]);
  });

  it("folds the tail into one labelled Other row", () => {
    const out = withOtherBucket(rows([100, 50, 25, 10, 5, 3, 2]), 4);
    expect(out).toHaveLength(4);
    expect(out.slice(0, 3).map((r) => r.count)).toEqual([100, 50, 25]);
    expect(out[3].label).toBe("Other (4 more)");
    expect(out[3].count).toBe(20);
  });

  // The whole point is not silently hiding rows — the total must survive.
  it("preserves the grand total", () => {
    const input = rows([100, 50, 25, 10, 5, 3, 2]);
    const before = input.reduce((s, r) => s + r.count, 0);
    const after = withOtherBucket(input, 4).reduce((s, r) => s + r.count, 0);
    expect(after).toBe(before);
  });
});

describe("launchWeekSplitLabel (price-discovery PR 8)", () => {
  it("names the launch-week subset of a total", () => {
    expect(launchWeekSplitLabel(12, 85)).toBe("of which 12 launch week");
    expect(launchWeekSplitLabel(1234, 15700)).toBe(`of which ${(1234).toLocaleString()} launch week`);
  });

  it("renders nothing when the column is absent (migration not applied / old cached shape)", () => {
    expect(launchWeekSplitLabel(undefined, 85)).toBeNull();
    expect(launchWeekSplitLabel(null, 85)).toBeNull();
  });

  it("renders nothing for zero, a bad number, or no total", () => {
    expect(launchWeekSplitLabel(0, 85)).toBeNull();
    expect(launchWeekSplitLabel(Number.NaN, 85)).toBeNull();
    expect(launchWeekSplitLabel(3, 0)).toBeNull();
  });

  it("never claims more launch-week rejections than the total", () => {
    expect(launchWeekSplitLabel(9, 5)).toBe("of which 5 launch week");
  });

  it("is optional on the summary type: a pre-migration summary still builds notes", () => {
    const s = summary();
    expect(s.launch_week_24h).toBeUndefined();
    expect(() => buildGuardRejectionNotes(s, [])).not.toThrow();
  });
});

describe("guardDailyTitle (price-discovery PR 8)", () => {
  it("appends the launch-week share when there is one", () => {
    expect(guardDailyTitle("2026-12-04", 40, 7)).toBe("2026-12-04: 40 rejections (7 launch week)");
  });

  it("keeps the original tooltip when the share is absent or zero", () => {
    expect(guardDailyTitle("2026-12-04", 40, undefined)).toBe("2026-12-04: 40 rejections");
    expect(guardDailyTitle("2026-12-04", 40, 0)).toBe("2026-12-04: 40 rejections");
    expect(guardDailyTitle("2026-12-04", 0, 0)).toBe("2026-12-04: 0 rejections");
  });
});
