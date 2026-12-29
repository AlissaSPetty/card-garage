import { buildSparkGeometry } from "./alertsModel";

/**
 * 90-day trend with the card's alert prices drawn as dashed lines. Renders
 * nothing with too few points, so an empty box never reads as "flat".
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
      className={`sd-spark`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      preserveAspectRatio="none"
      role="img"
      aria-label="Price over 90 days, with your alert prices"
    >
      {geo.thresholdYs.map((y, i) => (
        <line
          key={i}
          x1={0}
          x2={width}
          y1={y}
          y2={y}
          className="sd-spark-thr"
          strokeDasharray="3 3"
        />
      ))}
      <polyline
        points={geo.points}
        fill="none"
        strokeWidth={1.5}
        stroke="currentColor"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={geo.dotX} cy={geo.dotY} r={2.4} className="sd-spark-dot" />
    </svg>
  );
}
