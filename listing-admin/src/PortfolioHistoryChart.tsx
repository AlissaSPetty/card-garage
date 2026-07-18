import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { usePortfolioHistory, type PortfolioSnapshotPoint } from "./usePortfolioHistory";

function fmtDayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function fmtDollars(v: number): string {
  return `$${v.toFixed(2)}`;
}

type ChartPoint = { day: string; total: number };

function toChartPoints(rows: PortfolioSnapshotPoint[]): ChartPoint[] {
  return rows.map((r) => ({ day: r.snapshotDate, total: r.totalValueCents / 100 }));
}

export type PortfolioHistoryChartProps = {
  userId: string;
};

export default function PortfolioHistoryChart({ userId }: PortfolioHistoryChartProps) {
  const { data, isLoading } = usePortfolioHistory(userId);
  const points = useMemo(() => toChartPoints(data ?? []), [data]);

  return (
    <div className="cd-section">
      <div className="cd-section-head">
        <h3>Portfolio Value History</h3>
        <span className="text-muted text-sm">Last 90 days</span>
      </div>
      {isLoading ? (
        <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>
          Loading history…
        </p>
      ) : points.length < 2 ? (
        <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>
          Not enough history yet — check back after a couple of days.
        </p>
      ) : (
        <div style={{ padding: "0.75rem 0 0.5rem" }}>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={points} margin={{ top: 4, right: 16, bottom: 4, left: 4 }}>
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
              <XAxis dataKey="day" tickFormatter={fmtDayLabel} minTickGap={32} tick={{ fontSize: 11 }} />
              <YAxis tickFormatter={fmtDollars} tick={{ fontSize: 11 }} width={64} domain={["auto", "auto"]} />
              <Tooltip
                formatter={(value) => (typeof value === "number" ? fmtDollars(value) : String(value ?? ""))}
                labelFormatter={(label) => fmtDayLabel(typeof label === "string" ? label : "")}
              />
              <Line
                type="monotone"
                dataKey="total"
                name="Portfolio value"
                stroke="oklch(72% 0.18 300)"
                dot={false}
                strokeWidth={2}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
