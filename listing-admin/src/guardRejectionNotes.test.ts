import { describe, it, expect } from "vitest";
import {
  buildGuardRejectionNotes,
  buildGuardVerdict,
  guardDailyTitle,
  launchWeekSplitLabel,
  oneInN,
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
  it("reports the empty case when nothing is logged", () => {
    const notes = buildGuardRejectionNotes(summary({ total_30d: 0 }));
    expect(notes).toHaveLength(1);
    expect(notes[0].tone).toBe("ok");
    expect(notes[0].headline).toBe("All clear");
  });

  it("handles a null summary without throwing", () => {
    expect(buildGuardRejectionNotes(null)[0].headline).toBe("All clear");
  });

  it("calls the dominant sub-$1 browse-estimate pattern working as intended", () => {
    const notes = buildGuardRejectionNotes(summary());
    const note = notes.find((n) => n.headline === "Working as intended");
    expect(note).toBeDefined();
    expect(note!.tone).toBe("ok");
    expect(note!.body).toContain("7.1×");
  });

  it("does not claim 'working as intended' when the too-high share is low", () => {
    const notes = buildGuardRejectionNotes(
      summary({ above_band_30d: 5000, below_band_30d: 10700 }),
    );
    expect(headlines(notes)).not.toContain("Working as intended");
  });

  // Below-band means a title/condition mismatch, which is a different (and more
  // actionable) problem than asking-price inflation — it must warn, not reassure.
  it("warns when the too-LOW share is unusually large", () => {
    const notes = buildGuardRejectionNotes(
      summary({ above_band_30d: 12000, below_band_30d: 3700 }),
    );
    const note = notes.find((n) => n.headline === "High share of too-low values");
    expect(note?.tone).toBe("warn");
  });

  it("stays quiet about too-low values at the normal small share", () => {
    expect(headlines(buildGuardRejectionNotes(summary()))).not.toContain(
      "High share of too-low values",
    );
  });

  it("warns on a week-over-week volume jump", () => {
    const notes = buildGuardRejectionNotes(
      summary({ total_7d: 7524, total_prev_7d: 1000 }),
    );
    expect(notes.find((n) => n.headline === "Volume up")?.tone).toBe("warn");
  });

  it("does not warn about a jump on trivially small volume", () => {
    const notes = buildGuardRejectionNotes(
      summary({ total_30d: 60, total_7d: 40, total_prev_7d: 10 }),
    );
    expect(headlines(notes)).not.toContain("Volume up");
  });

  it("notes a volume drop as reassuring, not alarming", () => {
    const notes = buildGuardRejectionNotes(
      summary({ total_7d: 500, total_prev_7d: 4000 }),
    );
    expect(notes.find((n) => n.headline === "Volume down")?.tone).toBe("ok");
  });

  it("skips the trend note entirely when the prior window was empty", () => {
    const notes = buildGuardRejectionNotes(summary({ total_prev_7d: 0 }));
    expect(headlines(notes)).not.toContain("Volume up");
    expect(headlines(notes)).not.toContain("Volume down");
  });

  // "inside band" rows are impossible by construction — the guard only logs
  // what it refused — so their presence means the duplicated 25%/400%
  // constants have drifted apart.
  it("warns about guard drift when rows land inside the band", () => {
    const breakdown: GuardRejectionBreakdownRow[] = [
      { dimension: "band_side", label: "inside band", count: 12 },
    ];
    const notes = buildGuardRejectionNotes(summary(), breakdown);
    expect(notes.find((n) => n.headline === "Guard drift")?.tone).toBe("warn");
  });

  it("is silent about drift when no rows sit inside the band", () => {
    const breakdown: GuardRejectionBreakdownRow[] = [
      { dimension: "band_side", label: "inside band", count: 0 },
      { dimension: "band_side", label: "above 400% of baseline", count: 15478 },
    ];
    expect(headlines(buildGuardRejectionNotes(summary(), breakdown))).not.toContain(
      "Guard drift",
    );
  });

  it("distinguishes a broad population from a few looping cards", () => {
    expect(headlines(buildGuardRejectionNotes(summary()))).toContain("Population-wide");

    const concentrated = buildGuardRejectionNotes(
      summary({ total_30d: 900, distinct_cards_30d: 30 }),
    );
    const note = concentrated.find((n) => n.headline === "Concentrated on few cards");
    expect(note?.tone).toBe("warn");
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

  it("sorts actionable warnings above reassurance within findings", () => {
    const breakdown: GuardRejectionBreakdownRow[] = [
      { dimension: "band_side", label: "inside band", count: 3 },
    ];
    const findings = buildGuardRejectionNotes(summary(), breakdown).filter(
      (n) => n.kind === "finding",
    );
    const firstOk = findings.findIndex((n) => n.tone === "ok");
    const lastWarn = findings.map((n) => n.tone).lastIndexOf("warn");
    expect(lastWarn).toBeLessThan(firstOk);
  });

  // The panel sits at the top of /admin and is read at a glance: only
  // data-dependent findings render inline, standing caveats collapse.
  it("splits data-dependent findings from standing caveats", () => {
    const notes = buildGuardRejectionNotes(summary());
    const findings = notes.filter((n) => n.kind === "finding");
    const reference = notes.filter((n) => n.kind === "reference");

    expect(findings.length).toBeGreaterThan(0);
    expect(reference.length).toBeGreaterThan(0);
    // Keep the inline list glanceable.
    expect(findings.length).toBeLessThanOrEqual(4);
    expect(headlines(reference)).toContain("Not user-facing errors");
    expect(headlines(findings)).toContain("Working as intended");
  });

  it("keeps every note to a single short sentence-ish body", () => {
    for (const note of buildGuardRejectionNotes(summary())) {
      expect(note.body.length).toBeLessThanOrEqual(180);
      expect(note.headline.length).toBeLessThanOrEqual(40);
    }
  });

});

describe("oneInN", () => {
  it("restates a percentage in plain language", () => {
    expect(oneInN(9.5)).toBe("about 1 in 11");
    expect(oneInN(50)).toBe("about 1 in 2");
  });

  // "1 in 1" tells the reader nothing, and a nonsensical rate should not render.
  it("returns null when the restatement would be useless or invalid", () => {
    expect(oneInN(null)).toBeNull();
    expect(oneInN(0)).toBeNull();
    expect(oneInN(80)).toBeNull();
    expect(oneInN(120)).toBeNull();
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

describe("buildGuardVerdict", () => {
  /** The shared fixture spikes week-over-week; this one is flat. */
  const steady = (over: Partial<GuardRejectionSummary> = {}) =>
    summary({ total_7d: 3800, total_prev_7d: 3836, ...over });

  it("calls the benign steady state normal churn and asks for no action", () => {
    const v = buildGuardVerdict(steady());
    expect(v.tone).toBe("ok");
    expect(v.headline).toBe("Normal churn");
    expect(v.action).toContain("No action needed");
    expect(v.subsumes).toContain("Working as intended");
  });

  it("reports nothing to review on an empty log", () => {
    expect(buildGuardVerdict(summary({ total_30d: 0 })).headline).toBe("Nothing to review");
    expect(buildGuardVerdict(null).headline).toBe("Nothing to review");
  });

  it("leads with a volume spike over the benign reading", () => {
    const v = buildGuardVerdict(summary({ total_7d: 7524, total_prev_7d: 1000 }));
    expect(v.headline).toBe("Volume up sharply");
    expect(v.tone).toBe("warn");
  });

  // Guard drift invalidates every other reading, so it must outrank a spike.
  it("ranks guard drift above every other signal", () => {
    const v = buildGuardVerdict(summary({ total_7d: 7524, total_prev_7d: 1000 }), [
      { dimension: "band_side", label: "inside band", count: 4 },
    ]);
    expect(v.headline).toBe("Guard misconfigured");
  });

  it("flags an unusual too-low share as a listing-matching problem", () => {
    const v = buildGuardVerdict(summary({ above_band_30d: 12000, below_band_30d: 3700 }));
    expect(v.headline).toBe("Unusual mismatches");
    expect(v.detail).toContain("BELOW");
  });

  it("falls back to mixed signals when no cause dominates", () => {
    const v = buildGuardVerdict(
      steady({ above_band_30d: 9000, below_band_30d: 900, sub_dollar_30d: 100 }),
    );
    expect(v.headline).toBe("Mixed signals");
    expect(v.tone).toBe("info");
  });

  // The verdict is the lead; anything it already said must not repeat below it.
  it("names the finding it subsumes so the caller can de-duplicate", () => {
    const v = buildGuardVerdict(steady());
    const findings = buildGuardRejectionNotes(steady()).filter((n) => n.kind === "finding");
    const remaining = findings.filter((n) => !v.subsumes.includes(n.headline));
    expect(remaining.length).toBeLessThan(findings.length);
    expect(remaining.map((n) => n.headline)).not.toContain("Working as intended");
  });

  it("keeps every verdict field short enough to scan", () => {
    for (const over of [{}, { total_prev_7d: 1000 }, { above_band_30d: 12000, below_band_30d: 3700 }]) {
      const v = buildGuardVerdict(steady(over));
      expect(v.headline.length).toBeLessThanOrEqual(28);
      expect(v.detail.length).toBeLessThanOrEqual(160);
      expect(v.action.length).toBeLessThanOrEqual(110);
    }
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
