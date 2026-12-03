import {
  chartGeometry,
  fmtAxisDollars,
  fmtDollars,
  gridlineValues,
  type LaunchMarker,
  type ValuePoint,
} from "./collectionMetrics";

/**
 * ValueChart.tsx — the hand-drawn value-over-time chart, shared by the
 * portfolio hero and the sealed hero.
 *
 * Hand-rolled SVG rather than Recharts: it is at most two smooth area series
 * with no axis interaction beyond a hover marker, and pulling a charting
 * library onto this page's critical path to draw two paths would be the more
 * expensive choice (the singles rebuild deliberately dropped Recharts here).
 *
 * `bands` is the one real variation. The portfolio draws raw behind total so
 * the gap between the lines reads as the graded contribution; sealed draws a
 * single band, because snapshots store one aggregate `sealed_value_cents` with
 * no per-product-line split — the alternative would be a fabricated legend.
 */

export const CHART_WIDTH = 700;
export const CHART_HEIGHT = 212;

export type ValueChartProps = {
  points: readonly ValuePoint[];
  gradientId: string;
  hoverIndex: number | null;
  onHoverIndex: (index: number | null) => void;
  allTimeHighCents: number | null;
  offPeakPct: number | null;
  /** "raw-graded" splits the area; "single" draws one band with no legend. */
  bands?: "raw-graded" | "single";
  /** Names the series in the accessible label and the screen-reader summary. */
  seriesLabel?: string;
  /**
   * Shaded launch-week / discovery bands for held new sets (price-discovery
   * plan A.5, `launchMarkers()`), already clamped to the visible range.
   */
  markers?: readonly LaunchMarker[];
};

/**
 * x span (SVG units) of a marker over a possibly-gappy daily series: from the
 * first point on/after `x1` to the last point on/before `x2`. Null when no
 * plotted point falls inside the band.
 */
export function markerSpan(
  points: readonly ValuePoint[],
  marker: Pick<LaunchMarker, "x1" | "x2">,
  width: number,
): { x: number; w: number } | null {
  if (points.length < 2) return null;
  const start = points.findIndex((p) => p.date >= marker.x1);
  let end = -1;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i]!.date <= marker.x2) {
      end = i;
      break;
    }
  }
  if (start < 0 || end < 0 || start > end) return null;
  const step = width / (points.length - 1);
  // Pad half a step either side so a one-day band is still visible.
  const x = Math.max(0, start * step - step / 2);
  const right = Math.min(width, end * step + step / 2);
  return { x, w: Math.max(0, right - x) };
}

export default function ValueChart({
  points,
  gradientId,
  hoverIndex,
  onHoverIndex,
  allTimeHighCents,
  offPeakPct,
  bands = "raw-graded",
  seriesLabel = "Portfolio value",
  markers = [],
}: ValueChartProps) {
  const split = bands === "raw-graded";
  const totals = points.map((p) => p.totalCents);
  const raws = points.map((p) => p.rawCents);

  // Scale from zero: a value chart with a truncated baseline exaggerates every
  // wobble into a crash, which is exactly the misreading this page cannot
  // afford. The 1.08 headroom keeps the peak off the top edge.
  //
  // Guarded against an all-zero series: max 0 would divide every y by zero and
  // emit NaN into the path data, which renders as nothing at all.
  const max = Math.max(...totals, 0) * 1.08 || 1;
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
          aria-label={`${seriesLabel} over ${points.length} days, currently ${fmtDollars(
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

          {markers.map((m) => {
            const span = markerSpan(points, m, CHART_WIDTH);
            if (!span) return null;
            return (
              <rect
                key={`${m.setName}-${m.kind}`}
                className={`cg-cd-chart-launch cg-cd-chart-launch--${m.kind}`}
                x={span.x}
                y="0"
                width={span.w}
                height={CHART_HEIGHT}
              >
                <title>{m.title}</title>
              </rect>
            );
          })}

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

          {/* Single-band mode fills with the raw gradient and draws the raw
              stroke, so one band is the accent colour rather than the
              muted "total behind" treatment. */}
          <path
            d={totalGeo.area}
            fill={`url(#${gradientId}-${split ? "total" : "raw"})`}
          />
          {split && <path d={rawGeo.area} fill={`url(#${gradientId}-raw)`} />}
          {split && (
            <polyline className="cg-cd-chart-line-total" points={totalGeo.line} fill="none" />
          )}
          <polyline
            className={split ? "cg-cd-chart-line-raw" : "cg-cd-chart-line-total"}
            points={split ? rawGeo.line : totalGeo.line}
            fill="none"
          />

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
            {split && (
              <span className="cg-cd-chart-tip-split">
                <span className="cg-cd-legend-raw">Raw {fmtDollars(hovered.rawCents)}</span>
                <span className="cg-cd-legend-graded">
                  Graded {fmtDollars(hovered.gradedCents)}
                </span>
              </span>
            )}
          </div>
        )}
      </div>

      <div className="cg-cd-chart-xaxis" aria-hidden="true">
        {xAxisLabels(points).map((label, i) => (
          <span key={`${label}-${i}`}>{label}</span>
        ))}
      </div>

      <div className="cg-cd-chart-legend">
        {/* No legend in single-band mode: one band needs no key, and a legend
            listing product lines the series does not actually separate would
            be a claim the data cannot support. */}
        {split && (
          <>
            <span className="cg-cd-legend-item cg-cd-legend-raw">
              <i className="cg-cd-swatch cg-cd-swatch--accent" />
              Raw
            </span>
            <span className="cg-cd-legend-item cg-cd-legend-graded">
              <i className="cg-cd-swatch cg-cd-swatch--positive" />
              Graded
            </span>
          </>
        )}
        {markers.some((m) => m.kind === "launch" && markerSpan(points, m, CHART_WIDTH)) && (
          <span
            className="cg-cd-legend-item cg-cd-legend-launch"
            title={markers
              .filter((m) => m.kind === "launch")
              .map((m) => m.title)
              .join(" ")}
          >
            <i className="cg-cd-swatch cg-cd-swatch--launch" />
            Launch week
          </span>
        )}
        {allTimeHighCents != null && (
          <span className="cg-cd-chart-peak">
            All-time high <strong>{fmtDollars(allTimeHighCents)}</strong>
            {offPeakPct != null && ` · ${offPeakPct.toFixed(1)}% off peak`}
          </span>
        )}
      </div>

      <p className="sr-only">
        {seriesLabel} from {formatChartDate(points[0]!.date)} to{" "}
        {formatChartDate(points[points.length - 1]!.date)}, ending at{" "}
        {fmtDollars(points[points.length - 1]!.totalCents)}.
      </p>
    </>
  );
}

export function formatChartDate(date: string): string {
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
