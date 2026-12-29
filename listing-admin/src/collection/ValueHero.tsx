import { useMemo, type ReactNode } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import type { PortfolioSnapshotPoint } from "../usePortfolioHistory";
import { addDaysToDayKey } from "../priceDiscovery";
import { setDisplayName } from "../setKinds";
import { Btn, Delta, Hero, Note, Segmented, Skeleton, Unlock, formatMoney } from "../ui";
import {
  RANGE_KEYS,
  historyForScope,
  launchMarkers,
  rangeStartLaunchSet,
  type RangeKey,
} from "./collectionMetrics";
import {
  RANGE_LABEL,
  addedPins,
  chartSeries,
  dayLabel,
  rangeChange,
  type ChartPoint,
  type Kind,
} from "./collectionView";
import ValueChart from "./ValueChart";

/** "(0%)" next to a real amount reads like a mistake. */
const wholePercent = (p: number | null) => (p != null && Math.abs(p) >= 0.5 ? p : null);

const dayKey = (at: number) => new Date(at).toISOString().slice(0, 10);

/** The big number, how it changed, and the chart. */
export default function ValueHero({
  lines,
  info,
  isBinder,
  history,
  historyState,
  onRetryHistory,
  hasHistory,
  trialAvailable,
  kind,
  onKind,
  range,
  onRange,
}: {
  lines: readonly PortfolioLine[];
  info: ReactNode;
  isBinder: boolean;
  history: readonly PortfolioSnapshotPoint[];
  historyState: "loading" | "failed" | "ready";
  onRetryHistory: () => void;
  /** False: the chart is a paid extra this person doesn't have. */
  hasHistory: boolean;
  trialAvailable: boolean;
  kind: Kind;
  onKind: (k: Kind) => void;
  range: RangeKey;
  onRange: (r: RangeKey) => void;
}) {
  const mixed = lines.some((l) => l.isSealed) && lines.some((l) => !l.isSealed);
  const shown: Kind = mixed && hasHistory ? kind : "all";
  const mine = useMemo(
    () => (shown === "all" ? lines : lines.filter((l) => l.isSealed === (shown === "boxes"))),
    [lines, shown],
  );
  const total = mine.reduce((s, l) => s + l.lineTotalCents, 0);
  const points = useMemo(
    () => historyForScope(history, shown === "all" ? "all" : shown === "cards" ? "singles" : "sealed"),
    [history, shown],
  );
  const ever = useMemo(() => chartSeries(points, "1Y", total), [points, total]);
  const series = useMemo(() => chartSeries(points, range, total), [points, range, total]);
  const change = rangeChange(series, range);

  const title =
    shown === "cards"
      ? isBinder
        ? "The cards in this binder are worth"
        : "Your cards are worth"
      : shown === "boxes"
        ? isBinder
          ? "The boxes in this binder are worth"
          : "Your boxes are worth"
        : isBinder
          ? "This binder is worth"
          : "Your collection is worth";

  return (
    <Hero className="co-value">
      <h1 className="co-value-title">
        {title} <span className="co-total">{formatMoney(total)}</span>
      </h1>
      {hasHistory && historyState === "ready" && change && (
        <p className="co-change">
          <Delta cents={change.cents} percent={wholePercent(change.percent)} after={change.after} />
        </p>
      )}
      {!hasHistory && <p className="co-info">{info}</p>}

      {!hasHistory ? (
        <Unlock nativeNote="Value charts come with a paid plan. Your total stays free." trialAvailable={trialAvailable}>
          See {isBinder ? "this binder" : "your collection"} over 30, 60, 90 days or a year, and which
          cards moved it.
        </Unlock>
      ) : (
        <>
          {mixed && (
            <Segmented<Kind>
              label="What to count"
              options={[
                { value: "all", label: "Everything" },
                { value: "cards", label: "Cards" },
                { value: "boxes", label: "Boxes" },
              ]}
              value={shown}
              onChange={onKind}
            />
          )}
          {historyState === "loading" ? (
            <Skeleton height={270} className="co-chart-wait" />
          ) : historyState === "failed" ? (
            <Note
              role="alert"
              title="We couldn’t load your chart"
              actions={
                <Btn size="sm" onClick={onRetryHistory}>
                  Try again
                </Btn>
              }
            >
              Your total above is still right.
            </Note>
          ) : ever.length < 2 ? (
            <Note title="Your chart starts tomorrow">
              We save your total once a day. Come back tomorrow to see the first change.
            </Note>
          ) : (
            <ChartBlock {...{ mine, series, range, onRange, total }} />
          )}
          <p className="co-info">{info}</p>
        </>
      )}
    </Hero>
  );
}

function ChartBlock({
  mine,
  series,
  range,
  onRange,
  total,
}: {
  mine: readonly PortfolioLine[];
  series: ChartPoint[];
  range: RangeKey;
  onRange: (r: RangeKey) => void;
  total: number;
}) {
  const first = series[0]!;
  const last = series[series.length - 1]!;
  const pins = useMemo(() => addedPins(mine, first.at, last.at), [mine, first.at, last.at]);
  const firstDay = dayKey(first.at);
  const launches = useMemo(
    () => launchMarkers(mine, total, firstDay, dayKey(last.at)).filter((m) => m.kind === "launch"),
    [mine, total, firstDay, last.at],
  );
  const startsInLaunch = rangeStartLaunchSet(mine, total, firstDay);
  const rows = useMemo(() => {
    const n = Math.min(7, series.length);
    return Array.from({ length: n }, (_, i) => series[Math.round((i / Math.max(1, n - 1)) * (series.length - 1))]!);
  }, [series]);
  const launchNames = [...new Set(launches.map((m) => setDisplayName(m.setName)))];
  return (
    <>
      <Segmented<RangeKey>
        label="Time range"
        options={RANGE_KEYS.map((value) => ({ value, label: RANGE_LABEL[value] }))}
        value={range}
        onChange={onRange}
      />
      {series.length < 2 ? (
        <Note>We don’t have enough days saved for this range yet.</Note>
      ) : (
        <>
          <ValueChart
            series={series}
            pins={pins}
            bands={launches.map((m) => ({
              from: Date.parse(m.x1),
              to: Math.min(last.at, Date.parse(addDaysToDayKey(m.x2, 1))),
            }))}
            label={`Value from ${dayLabel(first.at)}, ${formatMoney(first.cents)}, to today, ${formatMoney(last.cents)}.`}
          />
          {pins.length > 0 && <p className="co-cap">Pictures show when you added something.</p>}
          {startsInLaunch ? (
            <p className="co-cap">
              This starts in the week {setDisplayName(startsInLaunch)} came out, when prices run high.
            </p>
          ) : (
            launchNames.length > 0 && (
              <p className="co-cap">Shaded: the week {launchNames.join(" and ")} came out. Prices jump around then.</p>
            )
          )}
          <details className="co-more">
            <summary>See the numbers</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Worth</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p, i) => (
                  <tr key={p.at}>
                    <td>{i === rows.length - 1 ? "Today" : dayLabel(p.at)}</td>
                    <td>{formatMoney(p.cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </>
  );
}
