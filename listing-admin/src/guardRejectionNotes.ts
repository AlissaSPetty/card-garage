/**
 * Interpretation layer for the sold write-guard rejection panel on AdminPage.
 *
 * The raw numbers are easy to misread in a specific and expensive way: a big
 * rejection count LOOKS like a system failure, when the overwhelmingly common
 * case is the guard doing its job on cheap cards whose only available source
 * (browse_estimate) reads asking prices rather than sold prices. These notes
 * exist so the panel says which of those two situations you are looking at,
 * rather than leaving an operator to infer it from percentages every time.
 *
 * Pure — no Supabase, no React. Unit-tested in guardRejectionNotes.test.ts.
 */

export type GuardRejectionSummary = {
  total_30d: number;
  total_7d: number;
  total_24h: number;
  total_prev_7d: number;
  distinct_cards_30d: number;
  above_band_30d: number;
  below_band_30d: number;
  no_baseline_30d: number;
  sub_dollar_30d: number;
  browse_estimate_30d: number;
  sample_capped_30d: number;
  ratio_p50: number | null;
  ratio_p90: number | null;
  ratio_max: number | null;
  oldest_rejected_at: string | null;
  newest_rejected_at: string | null;
  processed_24h: number;
  rejection_rate_pct: number | null;
  /**
   * Appended by 20261107000000 (price-discovery PR 8): the subsets of
   * total_24h / total_7d / total_30d whose card was in presale / launch week
   * on the rejection's UTC date. Optional: absent until that migration is
   * applied, and in an older IDB-cached shape.
   */
  launch_week_24h?: number | null;
  launch_week_7d?: number | null;
  launch_week_30d?: number | null;
};

export type GuardRejectionBreakdownRow = {
  dimension: string;
  label: string;
  count: number;
};

export type NoteTone = "ok" | "info" | "warn";

/**
 * "finding" = something true about the current data, shown inline.
 * "reference" = a standing caveat about how to read the panel at all; always
 * true, so it lives behind a disclosure rather than costing a line every visit.
 */
export type NoteKind = "finding" | "reference";

export type GuardNote = {
  tone: NoteTone;
  kind: NoteKind;
  /** Short bolded lead-in. */
  headline: string;
  body: string;
};

/** Percentage of `n` out of `total`, guarding div-by-zero. */
export function pctOf(n: number, total: number): number {
  if (!total) return 0;
  return (n / total) * 100;
}

const fmtPct = (n: number) => `${n.toFixed(1)}%`;
const fmtInt = (n: number) => n.toLocaleString();

/**
 * "of which N launch week" under a rejection total (price-discovery PR 8).
 * Launch-week refusals are the guard comparing against a presale / launch TCG
 * anchor, not calibration drift, so the panel names them instead of letting
 * them read as noise. null — render nothing — when the count is absent
 * (migration not applied / old cached shape), zero, or there is no total.
 */
export function launchWeekSplitLabel(
  launchWeek: number | null | undefined,
  total: number,
): string | null {
  if (launchWeek == null || !Number.isFinite(launchWeek) || launchWeek <= 0 || total <= 0) {
    return null;
  }
  return `of which ${fmtInt(Math.min(launchWeek, total))} launch week`;
}

/** Tooltip for one daily-volume column, with its launch-week share when known. */
export function guardDailyTitle(
  day: string,
  count: number,
  launchWeek: number | null | undefined,
): string {
  const base = `${day}: ${fmtInt(count)} rejections`;
  return launchWeek != null && launchWeek > 0 && count > 0
    ? `${base} (${fmtInt(Math.min(launchWeek, count))} launch week)`
    : base;
}

/**
 * Percent change between two equal-length windows. Returns null when the prior
 * window is empty — "up from 0" is a meaningless ratio, and rendering "+Inf%"
 * or "+100%" would both be lies.
 */
export function trendPct(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

/**
 * Build the panel's notes, most decision-relevant first.
 *
 * Kept deliberately terse: this sits at the top of /admin and is read at a
 * glance, so each note is one sentence. Anything that always applies is a
 * "reference" note and gets collapsed by the caller.
 */
export function buildGuardRejectionNotes(
  summary: GuardRejectionSummary | null,
  breakdown: GuardRejectionBreakdownRow[] = [],
): GuardNote[] {
  if (!summary || summary.total_30d === 0) {
    return [
      {
        tone: "ok",
        kind: "finding",
        headline: "All clear",
        body: "No guard rejections logged in the last 30 days.",
      },
    ];
  }

  const notes: GuardNote[] = [];
  const total = summary.total_30d;
  const abovePct = pctOf(summary.above_band_30d, total);
  const belowPct = pctOf(summary.below_band_30d, total);
  const subDollarPct = pctOf(summary.sub_dollar_30d, total);
  const browsePct = pctOf(summary.browse_estimate_30d, total);
  const cappedPct = pctOf(summary.sample_capped_30d, total);

  // --- Findings that might need action -------------------------------------

  // "inside band" rows are impossible by construction: the guard only logs what
  // it refused. Their presence means the duplicated 25%/400% constants drifted.
  const insideBand = breakdown.find(
    (r) => r.dimension === "band_side" && r.label === "inside band",
  );
  if (insideBand && insideBand.count > 0) {
    notes.push({
      tone: "warn",
      kind: "finding",
      headline: "Guard drift",
      body: `${fmtInt(insideBand.count)} rows sit inside the 25%–400% band, which should be impossible — the Edge guard and this view's thresholds have diverged.`,
    });
  }

  if (belowPct >= 10) {
    notes.push({
      tone: "warn",
      kind: "finding",
      headline: "High share of too-low values",
      body: `${fmtPct(belowPct)} came in under 25% of baseline — usually a title or condition mismatch (damaged, proxy, lot), not inflation. Spot-check the sample.`,
    });
  }

  const trend = trendPct(summary.total_7d, summary.total_prev_7d);
  if (trend !== null && trend >= 50 && summary.total_7d >= 100) {
    notes.push({
      tone: "warn",
      kind: "finding",
      headline: "Volume up",
      body: `${fmtPct(trend)} vs the prior 7 days (${fmtInt(summary.total_7d)} vs ${fmtInt(summary.total_prev_7d)}) — usually a new set entering the queue.`,
    });
  } else if (trend !== null && trend <= -50) {
    notes.push({
      tone: "ok",
      kind: "finding",
      headline: "Volume down",
      body: `${fmtPct(Math.abs(trend))} vs the prior 7 days (${fmtInt(summary.total_7d)} vs ${fmtInt(summary.total_prev_7d)}).`,
    });
  }

  // --- Findings that explain the current shape -----------------------------

  if (abovePct >= 80 && (browsePct >= 60 || subDollarPct >= 60)) {
    notes.push({
      tone: "ok",
      kind: "finding",
      headline: "Working as intended",
      body: `${fmtPct(abovePct)} too high${summary.ratio_p50 != null ? ` (median ${summary.ratio_p50.toFixed(1)}×)` : ""}, ${fmtPct(subDollarPct)} on sub-$1 cards — the expected pattern for cheap cards priced off asking prices.`,
    });
  } else if (abovePct >= 80) {
    notes.push({
      tone: "info",
      kind: "finding",
      headline: "Mostly too-high values",
      body: `${fmtPct(abovePct)} above 400% of baseline${summary.ratio_p50 != null ? `, median ${summary.ratio_p50.toFixed(1)}×` : ""}.`,
    });
  }

  const sets = breakdown
    .filter((r) => r.dimension === "card_set")
    .sort((a, b) => b.count - a.count);
  if (sets.length > 0) {
    notes.push({
      tone: "info",
      kind: "finding",
      headline: "Top set",
      body: `${sets[0].label} (${fmtPct(pctOf(sets[0].count, total))})${sets[1] ? `, then ${sets[1].label} (${fmtPct(pctOf(sets[1].count, total))})` : ""}.`,
    });
  }

  const perCard = summary.distinct_cards_30d
    ? total / summary.distinct_cards_30d
    : 0;
  if (summary.distinct_cards_30d < 500 && perCard >= 5) {
    notes.push({
      tone: "warn",
      kind: "finding",
      headline: "Concentrated on few cards",
      body: `Only ${fmtInt(summary.distinct_cards_30d)} cards, ${perCard.toFixed(1)} rejections each — a retry loop, not a population issue.`,
    });
  }

  // --- Standing caveats (collapsed by the caller) --------------------------

  notes.push({
    tone: "info",
    kind: "reference",
    headline: "Not user-facing errors",
    body: "A refused value is discarded and the card falls through to the next source. Treat volume as wasted eBay calls, not broken data.",
  });

  notes.push({
    tone: "info",
    kind: "reference",
    headline: "Compare the rate, not the count",
    body:
      summary.rejection_rate_pct != null
        ? `Raw counts scale with queue throughput. Today: ${fmtPct(summary.rejection_rate_pct)} of ${fmtInt(summary.processed_24h)} finishes processed in 24 h.`
        : "Raw counts scale with queue throughput. No rate available — the worker logged no processed finishes in the last 24 h.",
  });

  if (cappedPct >= 60) {
    notes.push({
      tone: "info",
      kind: "reference",
      headline: "Not thin data",
      body: `${fmtPct(cappedPct)} were computed at the browse estimate's 25-listing cap, so these are systematic over-estimates rather than small-sample noise.`,
    });
  }

  if (summary.distinct_cards_30d >= 500) {
    notes.push({
      tone: "info",
      kind: "reference",
      headline: "Population-wide",
      body: `Spread across ${fmtInt(summary.distinct_cards_30d)} cards (${perCard.toFixed(1)} each), so fixes belong upstream in what gets queued — not per card.`,
    });
  }

  if (summary.oldest_rejected_at) {
    const ageDays = (Date.now() - new Date(summary.oldest_rejected_at).getTime()) / 86_400_000;
    if (ageDays < 29) {
      notes.push({
        tone: "info",
        kind: "reference",
        headline: "Window may be truncated",
        body: `Oldest retained row is ${ageDays.toFixed(1)} days old, so 30-day totals are a floor.`,
      });
    }
  }

  return notes;
}

/** "9.5%" → "about 1 in 11" — a plain-language restatement of a rate. */
export function oneInN(pct: number | null): string | null {
  if (pct == null || pct <= 0 || pct > 100) return null;
  const n = Math.round(100 / pct);
  if (n < 2) return null;
  return `about 1 in ${n.toLocaleString()}`;
}

/**
 * Fold a long tail into a single "Other" row.
 *
 * The set breakdown returns ~169 rows; showing the top 6 silently hides 163 of
 * them, which reads as "these are all the sets." An explicit Other row keeps
 * the panel honest about what it left out.
 */
export function withOtherBucket(
  rows: GuardRejectionBreakdownRow[],
  limit: number,
): GuardRejectionBreakdownRow[] {
  const sorted = [...rows].sort((a, b) => b.count - a.count);
  if (sorted.length <= limit) return sorted;
  const head = sorted.slice(0, limit - 1);
  const tail = sorted.slice(limit - 1);
  return [
    ...head,
    {
      dimension: sorted[0].dimension,
      label: `Other (${tail.length} more)`,
      count: tail.reduce((sum, r) => sum + r.count, 0),
    },
  ];
}

export type GuardVerdict = {
  tone: NoteTone;
  /** Two or three words: the state, in plain language. */
  headline: string;
  /** One sentence: the single most explanatory fact. */
  detail: string;
  /** What to do about it — often "nothing". */
  action: string;
  /** Note headlines this verdict already covers, so the caller can de-dupe. */
  subsumes: string[];
};

/**
 * The one-line answer, shown before any chart.
 *
 * A dashboard that opens with five bar charts makes the reader derive the
 * conclusion every single visit. This states it once, up front; the charts
 * below are then evidence rather than homework.
 */
export function buildGuardVerdict(
  summary: GuardRejectionSummary | null,
  breakdown: GuardRejectionBreakdownRow[] = [],
): GuardVerdict {
  if (!summary || summary.total_30d === 0) {
    return {
      tone: "ok",
      headline: "Nothing to review",
      detail: "No values were refused in the last 30 days.",
      action: "No action needed.",
      subsumes: ["All clear"],
    };
  }

  const notes = buildGuardRejectionNotes(summary, breakdown);
  const has = (h: string) => notes.some((n) => n.headline === h);
  const total = summary.total_30d;
  const subDollarPct = pctOf(summary.sub_dollar_30d, total);
  const abovePct = pctOf(summary.above_band_30d, total);
  const belowPct = pctOf(summary.below_band_30d, total);

  // Most severe first — a misconfigured guard invalidates every other reading.
  if (has("Guard drift")) {
    return {
      tone: "warn",
      headline: "Guard misconfigured",
      detail: "Values are being logged as refused while sitting inside the allowed band.",
      action: "Compare the 25%/400% constants in the Edge guard against the breakdown view.",
      subsumes: ["Guard drift"],
    };
  }

  if (has("High share of too-low values")) {
    return {
      tone: "warn",
      headline: "Unusual mismatches",
      detail: `${fmtPct(belowPct)} of refusals came in far BELOW the card's value, which points at wrong listings rather than inflated prices.`,
      action: "Spot-check the recent sample for damaged copies, proxies and lots.",
      subsumes: ["High share of too-low values"],
    };
  }

  if (has("Concentrated on few cards")) {
    return {
      tone: "warn",
      headline: "A few cards looping",
      detail: `${fmtInt(summary.distinct_cards_30d)} cards account for all ${fmtInt(total)} refusals, so the same cards are being retried.`,
      action: "Check the repeat offenders before assuming a population-level cause.",
      subsumes: ["Concentrated on few cards"],
    };
  }

  if (has("Volume up")) {
    return {
      tone: "warn",
      headline: "Volume up sharply",
      detail: `Refusals nearly doubled week over week (${fmtInt(summary.total_7d)} vs ${fmtInt(summary.total_prev_7d)}), almost always a new set entering the queue.`,
      action: "Confirm against the set breakdown; no action if a new set just released.",
      subsumes: ["Volume up"],
    };
  }

  // The benign steady state — stated plainly so volume doesn't read as failure.
  if (abovePct >= 80 && subDollarPct >= 60) {
    return {
      tone: "ok",
      headline: "Normal churn",
      detail: `${fmtPct(subDollarPct)} of refusals are sub-$1 cards priced off asking prices — exactly what the guard exists to catch.`,
      action: "No action needed. Volume here is wasted eBay calls, not broken data.",
      subsumes: ["Working as intended"],
    };
  }

  return {
    tone: "info",
    headline: "Mixed signals",
    detail: `${fmtPct(abovePct)} of refusals were too high and ${fmtPct(belowPct)} too low, without one dominant cause.`,
    action: "Read the breakdowns below before drawing a conclusion.",
    subsumes: [],
  };
}
