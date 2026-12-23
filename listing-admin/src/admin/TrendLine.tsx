import { trendSegments, trendSummary } from "./pipelineRows";

const WIDTH = 96;
const HEIGHT = 24;

/**
 * A 30-day line that breaks where a day is missing. The shared `Sparkline`
 * can't: it draws one line, and its colors exist only under `.cg-cd`. Neutral
 * on purpose, since "up" is bad for some of these numbers.
 */
export function TrendLine({
  values,
  format,
  label,
}: {
  values: (number | null)[];
  format: (n: number) => string;
  label: string;
}) {
  const summary = trendSummary(values, format);
  if (!summary) return <span className="text-muted text-xs">No history yet</span>;
  return (
    <span className="admin-pipe-trend" title={`${label}, last 30 days: ${summary}`}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} aria-hidden="true">
        {trendSegments(values, WIDTH, HEIGHT).map((points) => (
          <polyline key={points} points={points} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <span className="text-xs">
        <span className="sr-only">{label}, last 30 days: </span>
        {summary}
      </span>
    </span>
  );
}
