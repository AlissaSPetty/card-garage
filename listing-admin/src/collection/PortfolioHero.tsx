import { useId, useMemo, useState } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  ChangePill,
  DeltaValue,
  LockedPanel,
  MeterBar,
  SkeletonRows,
} from "./CollectionPrimitives";
import {
  RANGE_KEYS,
  chartGeometry,
  fmtAxisDollars,
  fmtDeltaDollars,
  fmtDollars,
  fmtPct,
  gridlineValues,
  growthSinceAdded,
  heroSummary,
  netTodayCents,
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
 * beside it), stacking to one on mobile. The chart is hand-drawn SVG rather
 * than Recharts: it is two smooth area series with no axes interaction beyond
 * a hover marker, and the route already pays for Recharts lazily on the card
 * detail page — adding it to this page's critical path to draw two paths would
 * be the more expensive choice.
 */

const CHART_WIDTH = 700;
const CHART_HEIGHT = 212;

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

        <dl className="cg-cd-hero-stats">
          <HeroStat
            label="Since added"
            value={sinceAdded == null ? "—" : fmtPct(sinceAdded)}
            delta={sinceAdded}
            title={
              sinceAdded == null
                ? "Shown once a holding has a cost basis — either a logged purchase price or the market value captured when it was added."
                : "Current value against the cost basis of holdings that have one."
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
            title="Today's TCGplayer move across your cards, counted once per card."
          />
        </dl>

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

function HeroStat({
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

/**
 * The stacked area chart. Total (graded-inclusive) is drawn behind the raw
 * series so the gap between the two lines reads as the graded contribution;
 * both share one y-scale, or the gap would be meaningless.
 */
function ValueChart({
  points,
  gradientId,
  hoverIndex,
  onHoverIndex,
  allTimeHighCents,
  offPeakPct,
}: {
  points: readonly ValuePoint[];
  gradientId: string;
  hoverIndex: number | null;
  onHoverIndex: (index: number | null) => void;
  allTimeHighCents: number | null;
  offPeakPct: number | null;
}) {
  const totals = points.map((p) => p.totalCents);
  const raws = points.map((p) => p.rawCents);

  // Scale from zero: a portfolio chart with a truncated baseline exaggerates
  // every wobble into a crash, which is exactly the misreading this page
  // cannot afford.
  const max = Math.max(...totals) * 1.08;
  const totalGeo = chartGeometry(totals, CHART_WIDTH, CHART_HEIGHT, 0, max);
  const rawGeo = chartGeometry(raws, CHART_WIDTH, CHART_HEIGHT, 0, max);
  const gridlines = gridlineValues(0, max);

  const hovered = hoverIndex == null ? null : points[hoverIndex];
  const markerX =
    hoverIndex == null || points.length < 2
      ? null
      : (hoverIndex / (points.length - 1)) * CHART_WIDTH;
  const markerY =
    hovered == null ? null : CHART_HEIGHT - (hovered.totalCents / max) * CHART_HEIGHT;

  return (
    <>
      <div
        className="cg-cd-chart-wrap"
        onMouseLeave={() => onHoverIndex(null)}
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const ratio = (event.clientX - rect.left) / rect.width;
          const index = Math.round(ratio * (points.length - 1));
          onHoverIndex(Math.max(0, Math.min(points.length - 1, index)));
        }}
      >
        <svg
          className="cg-cd-chart"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Portfolio value over ${points.length} days, currently ${fmtDollars(
            totals[totals.length - 1] ?? null,
          )}`}
        >
          <defs>
            <linearGradient id={`${gradientId}-raw`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className="cg-cd-fill-raw-top" />
              <stop offset="100%" className="cg-cd-fill-raw-bottom" />
            </linearGradient>
            <linearGradient id={`${gradientId}-total`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className="cg-cd-fill-total-top" />
              <stop offset="100%" className="cg-cd-fill-total-bottom" />
            </linearGradient>
          </defs>

          {gridlines.map((value) => {
            const y = CHART_HEIGHT - (value / max) * CHART_HEIGHT;
            return (
              <line
                key={value}
                className="cg-cd-chart-grid"
                x1="0"
                x2={CHART_WIDTH}
                y1={y}
                y2={y}
              />
            );
          })}

          <path d={totalGeo.area} fill={`url(#${gradientId}-total)`} />
          <path d={rawGeo.area} fill={`url(#${gradientId}-raw)`} />
          <polyline className="cg-cd-chart-line-total" points={totalGeo.line} fill="none" />
          <polyline className="cg-cd-chart-line-raw" points={rawGeo.line} fill="none" />

          {markerX != null && markerY != null && (
            <>
              <line
                className="cg-cd-chart-marker"
                x1={markerX}
                x2={markerX}
                y1="0"
                y2={CHART_HEIGHT}
              />
              <circle className="cg-cd-chart-dot" cx={markerX} cy={markerY} r="4" />
            </>
          )}
        </svg>

        <div className="cg-cd-chart-axis" aria-hidden="true">
          {gridlines.map((value) => (
            <span
              key={value}
              className="cg-cd-chart-axis-label"
              style={{ top: `${(1 - value / max) * 100}%` }}
            >
              {fmtAxisDollars(value)}
            </span>
          ))}
        </div>

        {hovered && markerX != null && (
          <div
            className="cg-cd-chart-tip"
            style={{ left: `${(markerX / CHART_WIDTH) * 100}%` }}
          >
            <span className="cg-cd-chart-tip-date">{formatChartDate(hovered.date)}</span>
            <span className="cg-cd-chart-tip-total">{fmtDollars(hovered.totalCents)}</span>
            <span className="cg-cd-chart-tip-split">
              <span className="cg-cd-legend-raw">Raw {fmtDollars(hovered.rawCents)}</span>
              <span className="cg-cd-legend-graded">
                Graded {fmtDollars(hovered.gradedCents)}
              </span>
            </span>
          </div>
        )}
      </div>

      <div className="cg-cd-chart-xaxis" aria-hidden="true">
        {xAxisLabels(points).map((label, i) => (
          <span key={`${label}-${i}`}>{label}</span>
        ))}
      </div>

      <div className="cg-cd-chart-legend">
        <span className="cg-cd-legend-item cg-cd-legend-raw">
          <i className="cg-cd-swatch cg-cd-swatch--accent" />
          Raw
        </span>
        <span className="cg-cd-legend-item cg-cd-legend-graded">
          <i className="cg-cd-swatch cg-cd-swatch--positive" />
          Graded
        </span>
        {allTimeHighCents != null && (
          <span className="cg-cd-chart-peak">
            All-time high <strong>{fmtDollars(allTimeHighCents)}</strong>
            {offPeakPct != null && ` · ${offPeakPct.toFixed(1)}% off peak`}
          </span>
        )}
      </div>

      <p className="sr-only">
        Portfolio value from {formatChartDate(points[0]!.date)} to{" "}
        {formatChartDate(points[points.length - 1]!.date)}, ending at{" "}
        {fmtDollars(points[points.length - 1]!.totalCents)}.
      </p>
    </>
  );
}

function formatChartDate(date: string): string {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(ms)) return date;
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Five evenly-spaced date labels, or fewer when the series is short. */
function xAxisLabels(points: readonly ValuePoint[]): string[] {
  const count = Math.min(5, points.length);
  if (count < 2) return points.map((p) => formatChartDate(p.date));
  return Array.from({ length: count }, (_, i) =>
    formatChartDate(points[Math.round((i / (count - 1)) * (points.length - 1))]!.date),
  );
}
