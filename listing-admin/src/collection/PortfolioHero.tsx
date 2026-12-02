import { useId, useMemo, useState } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  ChangePill,
  DeltaValue,
  LockedPanel,
  MeterBar,
  SkeletonRows,
} from "./CollectionPrimitives";
import ValueChart from "./ValueChart";
import {
  RANGE_KEYS,
  fmtDeltaDollars,
  fmtDollars,
  fmtPct,
  growthSinceAdded,
  heroSummary,
  launchMarkers,
  launchWeekCaption,
  launchWeekUncountedCards,
  netTodayCents,
  rangeStartLaunchSet,
  rawGradedInsight,
  rawGradedSplit,
  sliceToRange,
  totalUnits,
  type RangeKey,
  type ValuePoint,
} from "./collectionMetrics";

/**
 * PortfolioHero.tsx — module 2 of the Ledger design: the number the collector
 * came for, its trajectory, and the shape of what backs it.
 *
 * Three columns on desktop (value + stats · chart · handed off to the donut
 * beside it), stacking to one on mobile. The chart itself lives in
 * `ValueChart.tsx`, shared with the sealed hero.
 */

export type PortfolioHeroProps = {
  currentValueCents: number;
  lines: readonly PortfolioLine[];
  /** Daily snapshots, oldest first. Empty for free users (history is paid). */
  history: readonly ValuePoint[];
  historyLoading: boolean;
  hasHistoryAccess: boolean;
  range: RangeKey;
  onRangeChange: (range: RangeKey) => void;
};

export default function PortfolioHero({
  currentValueCents,
  lines,
  history,
  historyLoading,
  hasHistoryAccess,
  range,
  onRangeChange,
}: PortfolioHeroProps) {
  const gradientId = useId();
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const sliced = useMemo(() => sliceToRange(history, range), [history, range]);
  const summary = useMemo(
    () => heroSummary(currentValueCents, sliced, history),
    [currentValueCents, sliced, history],
  );
  const split = useMemo(() => rawGradedSplit(lines), [lines]);
  const insight = rawGradedInsight(split);
  const sinceAdded = useMemo(() => growthSinceAdded(lines), [lines]);
  const netToday = useMemo(() => netTodayCents(lines), [lines]);
  const units = useMemo(() => totalUnits(lines), [lines]);
  // Price-discovery plan A.5 — read-time launch marking; values unchanged.
  const firstDay = sliced[0]?.date ?? null;
  const lastDay = sliced[sliced.length - 1]?.date ?? null;
  const markers = useMemo(
    () =>
      firstDay && lastDay ? launchMarkers(lines, currentValueCents, firstDay, lastDay) : [],
    [lines, currentValueCents, firstDay, lastDay],
  );
  const rangeLaunchSet = useMemo(
    () => (firstDay ? rangeStartLaunchSet(lines, currentValueCents, firstDay) : null),
    [lines, currentValueCents, firstDay],
  );
  const launchCaption = useMemo(() => launchWeekCaption(launchWeekUncountedCards(lines)), [lines]);

  return (
    <div className="cg-cd-hero">
      <div className="cg-cd-hero-value">
        <h2 className="cg-cd-eyebrow">Portfolio value</h2>
        <p className="cg-cd-hero-figure">{fmtDollars(currentValueCents)}</p>

        <div className="cg-cd-hero-change">
          {summary.changeCents == null ? (
            <span className="cg-cd-hero-window">
              {hasHistoryAccess
                ? "Not enough history yet for a change figure"
                : "Change over time is a Collector Pro feature"}
            </span>
          ) : (
            <>
              <ChangePill value={summary.changeCents}>
                {fmtDeltaDollars(summary.changeCents)} · {fmtPct(summary.changePct)}
              </ChangePill>
              <span className="cg-cd-hero-window">{rangeCaption(range)}</span>
            </>
          )}
        </div>
        {summary.changeCents != null && rangeLaunchSet && (
          <p className="cg-cd-hero-footnote">Range starts during {rangeLaunchSet}'s launch week.</p>
        )}

        <dl className="cg-cd-hero-stats">
          <HeroStat
            label="Since added"
            value={sinceAdded == null ? "—" : fmtPct(sinceAdded)}
            delta={sinceAdded}
            title={
              sinceAdded == null
                ? "Shown once a holding has a market value recorded at the time it was added."
                : "Today's value against what the same copies were worth when you added them. Market movement — not profit, which depends on what you paid."
            }
          />
          <HeroStat
            label="All-time high"
            value={hasHistoryAccess ? fmtDollars(summary.allTimeHighCents) : "—"}
            title={
              summary.offPeakPct == null
                ? "Your highest recorded portfolio value."
                : `${fmtPct(-summary.offPeakPct)} off peak.`
            }
          />
          <HeroStat label="Cards owned" value={units.toLocaleString("en-US")} />
          <HeroStat
            label="Net today"
            value={netToday == null ? "—" : fmtDeltaDollars(netToday)}
            delta={netToday}
            title="Today's TCGplayer move across your cards, counted once per card. Cards valued from an eBay sold comp are excluded — their value is pinned to that comp until it refreshes, so a TCGplayer move does not change it."
          />
        </dl>
        {launchCaption && <p className="cg-cd-hero-footnote">{launchCaption}</p>}

        <div className="cg-cd-hero-split">
          <h3 className="cg-cd-eyebrow cg-cd-eyebrow--sm">Raw vs graded</h3>
          <SplitBar
            label={`Raw · ${split.rawUnits.toLocaleString("en-US")} ${
              split.rawUnits === 1 ? "card" : "cards"
            }`}
            valueCents={split.rawValueCents}
            pct={100 - split.gradedValuePct}
            tone="accent"
          />
          <SplitBar
            label={`Graded · ${split.gradedUnits.toLocaleString("en-US")} ${
              split.gradedUnits === 1 ? "slab" : "slabs"
            }`}
            valueCents={split.gradedValueCents}
            pct={split.gradedValuePct}
            tone="positive"
          />
          {insight && <p className="cg-cd-hero-insight">{insight}</p>}
        </div>
      </div>

      <div className="cg-cd-hero-chart">
        <div className="cg-cd-section-head">
          <h2 className="cg-cd-eyebrow">Value history</h2>
          <div className="cg-cd-range" role="group" aria-label="Chart range">
            {RANGE_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                className={`cg-cd-range-btn${key === range ? " is-active" : ""}`}
                aria-pressed={key === range}
                disabled={!hasHistoryAccess}
                onClick={() => onRangeChange(key)}
              >
                {key}
              </button>
            ))}
          </div>
        </div>

        {!hasHistoryAccess ? (
          <LockedPanel>
            Value history and gain/loss tracking are a Collector Pro feature. Your current
            portfolio value above stays free.
          </LockedPanel>
        ) : historyLoading ? (
          <SkeletonRows count={3} />
        ) : sliced.length < 2 ? (
          <p className="cg-cd-empty">
            Your value history starts building from your first day with cards in the
            collection — one snapshot is recorded daily. Check back tomorrow.
          </p>
        ) : (
          <ValueChart
            points={sliced}
            gradientId={gradientId}
            hoverIndex={hoverIndex}
            onHoverIndex={setHoverIndex}
            allTimeHighCents={summary.allTimeHighCents}
            offPeakPct={summary.offPeakPct}
            markers={markers}
          />
        )}
      </div>
    </div>
  );
}

function rangeCaption(range: RangeKey): string {
  switch (range) {
    case "7D":
      return "past 7 days";
    case "30D":
      return "past 30 days";
    case "90D":
      return "past 90 days";
    case "1Y":
      return "past year";
    case "ALL":
      return "all time";
  }
}

/** One figure in the hero's stat stack. Shared with the sealed hero. */
export function HeroStat({
  label,
  value,
  delta,
  title,
}: {
  label: string;
  value: string;
  delta?: number | null;
  title?: string;
}) {
  return (
    <div className="cg-cd-hero-stat" title={title}>
      <dt className="cg-cd-hero-stat-label">{label}</dt>
      <dd className="cg-cd-hero-stat-value">
        {delta === undefined ? value : <DeltaValue value={delta}>{value}</DeltaValue>}
      </dd>
    </div>
  );
}

function SplitBar({
  label,
  valueCents,
  pct,
  tone,
}: {
  label: string;
  valueCents: number;
  pct: number;
  tone: "accent" | "positive";
}) {
  return (
    <div className="cg-cd-split-row">
      <div className="cg-cd-split-head">
        <span className="cg-cd-split-label">{label}</span>
        <span className="cg-cd-split-value">{fmtDollars(valueCents)}</span>
      </div>
      <MeterBar pct={pct} tone={tone} size="sm" />
    </div>
  );
}
