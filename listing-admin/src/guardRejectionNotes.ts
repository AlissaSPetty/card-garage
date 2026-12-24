/**
 * Interpretation layer for the refused sold prices on /admin
 * (admin/GuardSummary.tsx).
 *
 * A refusal count looks like a failure, but refusing is the guard's job: most
 * refusals are listings that sold far below the card's value (lots, damaged
 * copies, other cards). What matters is the share of checks that end in a
 * refusal, so guardStatus() warns on that, and the notes below only describe
 * the refusals.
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
  /**
   * Appended by 20261110000000: values skipped because too few listings matched
   * the card. Not price refusals, so no total above includes them.
   */
  identity_insufficient_24h?: number | null;
  identity_insufficient_7d?: number | null;
  identity_insufficient_30d?: number | null;
};

export type GuardRejectionBreakdownRow = {
  dimension: string;
  label: string;
  count: number;
};

/**
 * "finding" = something true about the current data, shown inline.
 * "reference" = a standing caveat about how to read the panel at all; always
 * true, so it lives behind a disclosure rather than costing a line every visit.
 */
export type NoteKind = "finding" | "reference";

export type GuardNote = {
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

const RATE_LIMIT_PCT = 2;

/** Refusals per 100 checks in the last 24 h; null when nothing was checked. */
function refusalRatePct(s: GuardRejectionSummary): number | null {
  return s.processed_24h > 0 ? (s.total_24h * 100) / s.processed_24h : null;
}

/**
 * Whether the refusals need a look. Refusals inside the allowed band should be
 * impossible (the Edge guard and the SQL view disagree), so that wins. The rate
 * is computed here because `rejection_rate_pct` is rounded.
 */
export function guardStatus(s: GuardRejectionSummary): {
  tone: "neutral" | "warn";
  reason: "inside_band" | "rate" | null;
} {
  // The view sorts every refusal into one of four bands; this is the fourth.
  const insideBand = s.total_30d - s.above_band_30d - s.below_band_30d - s.no_baseline_30d;
  if (insideBand > 0) return { tone: "warn", reason: "inside_band" };
  if ((refusalRatePct(s) ?? 0) >= RATE_LIMIT_PCT) return { tone: "warn", reason: "rate" };
  return { tone: "neutral", reason: null };
}

/** "0.3%"; null when nothing was checked. A rate under the limit never rounds up to it. */
export function refusalRateText(s: GuardRejectionSummary): string | null {
  const pct = refusalRatePct(s);
  if (pct == null) return null;
  const shown = pct < RATE_LIMIT_PCT ? Math.min(pct, RATE_LIMIT_PCT - 0.1) : pct;
  return `${shown.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
}

/**
 * Build the panel's notes, most decision-relevant first.
 *
 * Kept deliberately terse: each note is one sentence. Anything that always
 * applies is a "reference" note and gets collapsed by the caller.
 */
export function buildGuardRejectionNotes(
  summary: GuardRejectionSummary | null,
  breakdown: GuardRejectionBreakdownRow[] = [],
): GuardNote[] {
  if (!summary || summary.total_30d === 0) return [];

  const notes: GuardNote[] = [];
  const total = summary.total_30d;
  const abovePct = pctOf(summary.above_band_30d, total);
  const belowPct = pctOf(summary.below_band_30d, total);
  const cappedPct = pctOf(summary.sample_capped_30d, total);

  // --- Findings ------------------------------------------------------------

  if (belowPct >= 10) {
    notes.push({
      kind: "finding",
      headline: "High share of too-low values",
      body: `${fmtPct(belowPct)} came in under 25% of baseline — usually a title or condition mismatch (damaged, proxy, lot), not inflation. Spot-check the sample.`,
    });
  }

  const trend = trendPct(summary.total_7d, summary.total_prev_7d);
  if (trend !== null && trend >= 50 && summary.total_7d >= 100) {
    notes.push({
      kind: "finding",
      headline: "Volume up",
      body: `${fmtPct(trend)} vs the prior 7 days (${fmtInt(summary.total_7d)} vs ${fmtInt(summary.total_prev_7d)}) — usually a new set entering the queue.`,
    });
  } else if (trend !== null && trend <= -50) {
    notes.push({
      kind: "finding",
      headline: "Volume down",
      body: `${fmtPct(Math.abs(trend))} vs the prior 7 days (${fmtInt(summary.total_7d)} vs ${fmtInt(summary.total_prev_7d)}).`,
    });
  }

  if (abovePct >= 80) {
    notes.push({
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
      kind: "finding",
      headline: "Concentrated on few cards",
      body: `Only ${fmtInt(summary.distinct_cards_30d)} cards, ${perCard.toFixed(1)} rejections each — a retry loop, not a population issue.`,
    });
  }

  // --- Standing caveats (collapsed by the caller) --------------------------

  notes.push({
    kind: "reference",
    headline: "Not user-facing errors",
    body: "A refused value is discarded and the card falls through to the next source. Treat volume as wasted eBay calls, not broken data.",
  });

  notes.push({
    kind: "reference",
    headline: "Compare the rate, not the count",
    body:
      summary.rejection_rate_pct != null
        ? `Raw counts scale with queue throughput. Today: ${fmtPct(summary.rejection_rate_pct)} of ${fmtInt(summary.processed_24h)} finishes processed in 24 h.`
        : "Raw counts scale with queue throughput. No rate available — the worker logged no processed finishes in the last 24 h.",
  });

  if (cappedPct >= 60) {
    notes.push({
      kind: "reference",
      headline: "Not thin data",
      body: `${fmtPct(cappedPct)} were computed at the browse estimate's 25-listing cap, so these are systematic over-estimates rather than small-sample noise.`,
    });
  }

  if (summary.distinct_cards_30d >= 500) {
    notes.push({
      kind: "reference",
      headline: "Population-wide",
      body: `Spread across ${fmtInt(summary.distinct_cards_30d)} cards (${perCard.toFixed(1)} each), so fixes belong upstream in what gets queued — not per card.`,
    });
  }

  if (summary.oldest_rejected_at) {
    const ageDays = (Date.now() - new Date(summary.oldest_rejected_at).getTime()) / 86_400_000;
    if (ageDays < 29) {
      notes.push({
        kind: "reference",
        headline: "Window may be truncated",
        body: `Oldest retained row is ${ageDays.toFixed(1)} days old, so 30-day totals are a floor.`,
      });
    }
  }

  return notes;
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
