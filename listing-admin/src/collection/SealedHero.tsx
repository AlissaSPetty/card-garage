import { useId, useMemo, useState } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import { ChangePill, LockedPanel, SkeletonRows } from "./CollectionPrimitives";
import { HeroStat } from "./PortfolioHero";
import ValueChart from "./ValueChart";
import { averageHoldMonths } from "./sealedMetrics";
import {
  RANGE_KEYS,
  fmtDeltaDollars,
  fmtDollars,
  fmtPct,
  growthSinceAdded,
  heroSummary,
  launchMarkers,
  rangeStartLaunchSet,
  sliceToRange,
  type RangeKey,
  type ValuePoint,
} from "./collectionMetrics";

/**
 * SealedHero.tsx — module 2.2 of the sealed handoff: what the factory-sealed
 * inventory is worth, and how long it has been sitting.
 *
 * Deliberately not the portfolio hero with different copy:
 *
 * - **No raw/graded split bar.** Sealed product cannot be slabbed, so the
 *   distinction does not exist here.
 * - **No product or product-line counts.** The donut beside this already shows
 *   both, and the handoff is explicit that the hero must not repeat them.
 * - **Hold time is a headline stat.** Sealed is a hold-time story in a way
 *   singles is not — the collector's question is "how long have I been sitting
 *   on this", which the singles hero never has to answer.
 * - **One chart band.** Snapshots store a single aggregate `sealed_value_cents`
 *   with no per-product-line split, so the handoff's stacked-by-line series is
 *   not available from the data. One honest band, and no legend implying a
 *   breakdown that was never computed.
 */

export type SealedHeroProps = {
  /** Value of the sealed holdings — already scoped by the page. */
  currentValueCents: number;
  lines: readonly PortfolioLine[];
  /** Whole-collection value, for the share-of-collection stat. */
  collectionTotalCents: number;
  /** Daily snapshots, sealed band only. Empty for free users (history is paid). */
  history: readonly ValuePoint[];
  historyLoading: boolean;
  hasHistoryAccess: boolean;
  range: RangeKey;
  onRangeChange: (range: RangeKey) => void;
  /** Injected in tests; defaults to now. */
  nowMs?: number;
};

export default function SealedHero({
  currentValueCents,
  lines,
  collectionTotalCents,
  history,
  historyLoading,
  hasHistoryAccess,
  range,
  onRangeChange,
  nowMs,
}: SealedHeroProps) {
  const gradientId = useId();
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const now = nowMs ?? Date.now();

  const sliced = useMemo(() => sliceToRange(history, range), [history, range]);
  const summary = useMemo(
    () => heroSummary(currentValueCents, sliced, history),
    [currentValueCents, sliced, history],
  );
  const sinceAdded = useMemo(() => growthSinceAdded(lines), [lines]);
  const avgHold = useMemo(() => averageHoldMonths(lines, now), [lines, now]);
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

  const costBasisCents = useMemo(() => {
    let total = 0;
    let any = false;
    for (const line of lines) {
      if (line.costBasisTotalCents == null) continue;
      any = true;
      total += line.costBasisTotalCents;
    }
    return any ? total : null;
  }, [lines]);

  // Unrealized gain is measured only over the holdings that HAVE a basis —
  // subtracting a partial basis from the full sealed value would report the
  // unpriced holdings' entire value as profit.
  const unrealizedCents = useMemo(() => {
    let gain = 0;
    let any = false;
    for (const line of lines) {
      if (line.unrealizedPnlCents == null) continue;
      any = true;
      gain += line.unrealizedPnlCents;
    }
    return any ? gain : null;
  }, [lines]);

  const sharePct =
    collectionTotalCents > 0 ? (currentValueCents / collectionTotalCents) * 100 : null;

  return (
    <div className="cg-cd-hero">
      <div className="cg-cd-hero-value">
        <h2 className="cg-cd-eyebrow">Sealed value</h2>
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
            label="Cost basis"
            value={costBasisCents == null ? "—" : fmtDollars(costBasisCents)}
            title="What you paid for the sealed product you have logged a price for. Copies added without a price are not counted."
          />
          <HeroStat
            label="Unrealized gain"
            value={unrealizedCents == null ? "—" : fmtDeltaDollars(unrealizedCents)}
            delta={unrealizedCents}
            title="Current value against cost basis, over the holdings that have one."
          />
          <HeroStat
            label="Since added"
            value={sinceAdded == null ? "—" : fmtPct(sinceAdded)}
            delta={sinceAdded}
            title="Today's value against what the same product was worth when you added it. Market movement — not profit, which depends on what you paid."
          />
          <HeroStat
            label="Avg. hold"
            value={avgHold == null ? "—" : formatMonths(avgHold)}
            title={
              avgHold == null
                ? "Shown once a holding records when it was acquired."
                : "Quantity-weighted average time your sealed product has been held."
            }
          />
          <HeroStat
            label="Share of collection"
            value={sharePct == null ? "—" : `${Math.round(sharePct)}%`}
            title="Sealed value as a share of your whole collection."
          />
        </dl>
      </div>

      <div className="cg-cd-hero-chart">
        <div className="cg-cd-section-head">
          <h2 className="cg-cd-eyebrow">Sealed value history</h2>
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
            sealed value above stays free.
          </LockedPanel>
        ) : historyLoading ? (
          <SkeletonRows count={3} />
        ) : sliced.length < 2 ? (
          <p className="cg-cd-empty">
            Your sealed value history starts building from your first day with sealed product
            in the collection — one snapshot is recorded daily. Check back tomorrow.
          </p>
        ) : (
          <>
            <ValueChart
              points={sliced}
              gradientId={gradientId}
              hoverIndex={hoverIndex}
              onHoverIndex={setHoverIndex}
              allTimeHighCents={summary.allTimeHighCents}
              offPeakPct={summary.offPeakPct}
              bands="single"
              seriesLabel="Sealed value"
              markers={markers}
            />
            {/* The callout is the plain change over the window. It is
                deliberately NOT "booster boxes drove +$210": the snapshot has
                no per-line split, so any attribution here would be invented. */}
            {summary.changeCents != null && (
              <p className="cg-cd-chart-callout">
                Sealed value {summary.changeCents >= 0 ? "is up" : "is down"}{" "}
                {fmtDollars(Math.abs(summary.changeCents))} over the {rangeCaption(range)}.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** "4 months" / "1 yr 3 mo" — hold time reads badly past a year in months alone. */
export function formatMonths(months: number): string {
  const whole = Math.round(months);
  if (whole < 12) return `${whole} ${whole === 1 ? "month" : "months"}`;
  const years = Math.floor(whole / 12);
  const rest = whole % 12;
  return rest === 0 ? `${years} ${years === 1 ? "yr" : "yrs"}` : `${years} yr ${rest} mo`;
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
