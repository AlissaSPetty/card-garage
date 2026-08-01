import { buildSparkGeometry } from "./alertsModel";

/**
 * A 90-day sparkline with the row's active thresholds drawn on it as dashed
 * lines (handoff §3.6). Distinct from the shared `Sparkline` primitive, which
 * draws a bare polyline — the threshold overlay is the point here.
 *
 * The stroke follows MARKET direction (up green / down rose), never the alert
 * state: a crossing is value-neutral (§2 colour rule). Renders nothing when
 * there are too few points, so an empty box never implies "flat".
 */
export default function AlertSparkline({
  values,
  thresholds,
  width = 150,
  height = 42,
}: {
  values: number[];
  thresholds: number[];
  width?: number;
  height?: number;
}) {
  const geo = buildSparkGeometry(values, thresholds, width, height);
  if (!geo) return null;
  return (
    <svg
      className={`cg-cd-alert-spark cg-cd-alert-spark--${geo.direction}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      preserveAspectRatio="none"
      role="img"
      aria-label="90-day price trend with your thresholds"
    >
      {geo.thresholdYs.map((y, i) => (
        <line
          key={i}
          x1={0}
          x2={width}
          y1={y}
          y2={y}
          className="cg-cd-alert-spark-thr"
          strokeDasharray="3 3"
        />
      ))}
      <polyline
        points={geo.points}
        fill="none"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={geo.dotX} cy={geo.dotY} r={2.4} className="cg-cd-alert-spark-dot" />
    </svg>
  );
}
