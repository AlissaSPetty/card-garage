import { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { supabase } from "./supabaseClient";
import type { TcgFinish } from "./tcgFinishScope";

export type SnapshotRow = {
  sub_type_name: string;
  market_price_cents: number | null;
  ingested_at: string;
};

/** tcgcsv subTypeName → display finish (must agree with tcgFinishScope naming). */
const SUBTYPE_TO_FINISH: Record<string, TcgFinish> = {
  Normal: "Normal",
  Holofoil: "Holo",
  "Reverse Holofoil": "Reverse Holo",
};

const FINISH_COLORS: Record<TcgFinish, string> = {
  Normal: "#2563eb",
  Holo: "#d97706",
  "Reverse Holo": "#059669",
};

type ChartPoint = {
  /** YYYY-MM-DD (local) */
  day: string;
} & Partial<Record<TcgFinish, number>>;

function localDayKey(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function fmtDayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function fmtDollars(v: number): string {
  return `$${v.toFixed(2)}`;
}

/**
 * Snapshots are change-only (and pruned to ~1 row/day beyond 48h), so days
 * without a price change have no row. Collapse to the last snapshot per day
 * per finish, then forward-fill so every day from the first snapshot to today
 * has a price — a true price-per-day series.
 */
export function buildDailySeries(rows: SnapshotRow[]): {
  points: ChartPoint[];
  finishes: TcgFinish[];
} {
  // last value per (finish, day); rows arrive ordered by ingested_at asc
  const byFinish = new Map<TcgFinish, Map<string, number>>();
  for (const r of rows) {
    const finish = SUBTYPE_TO_FINISH[r.sub_type_name];
    if (!finish || r.market_price_cents == null) continue;
    let days = byFinish.get(finish);
    if (!days) {
      days = new Map();
      byFinish.set(finish, days);
    }
    days.set(localDayKey(r.ingested_at), r.market_price_cents / 100);
  }
  if (byFinish.size === 0) return { points: [], finishes: [] };

  let firstDay = "9999-99-99";
  for (const days of byFinish.values()) {
    for (const day of days.keys()) {
      if (day < firstDay) firstDay = day;
    }
  }

  const points: ChartPoint[] = [];
  const lastValue = new Map<TcgFinish, number>();
  const [fy, fm, fd] = firstDay.split("-").map(Number);
  const cursor = new Date(fy, fm - 1, fd);
  const todayKey = localDayKey(new Date().toISOString());
  for (;;) {
    const dayKey = localDayKey(cursor.toISOString());
    const point: ChartPoint = { day: dayKey };
    for (const [finish, days] of byFinish) {
      const v = days.get(dayKey);
      if (v != null) lastValue.set(finish, v);
      const filled = lastValue.get(finish);
      if (filled != null) point[finish] = filled;
    }
    points.push(point);
    if (dayKey >= todayKey) break;
    cursor.setDate(cursor.getDate() + 1);
  }

  const order: TcgFinish[] = ["Normal", "Holo", "Reverse Holo"];
  return {
    points,
    finishes: order.filter((f) => byFinish.has(f)),
  };
}

export type PriceHistoryChartProps = {
  cardId: string;
  compact?: boolean;
};

export default function PriceHistoryChart({ cardId, compact }: PriceHistoryChartProps) {
  const [rows, setRows] = useState<SnapshotRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setError(null);
    void (async () => {
      const { data, error: e } = await supabase
        .from("tcgplayer_price_snapshots")
        .select("sub_type_name, market_price_cents, ingested_at")
        .eq("pokemon_card_image_id", cardId)
        .order("ingested_at", { ascending: true })
        .limit(2000);
      if (cancelled) return;
      if (e) {
        setError(e.message);
        return;
      }
      setRows((data ?? []) as SnapshotRow[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [cardId]);

  const { points, finishes } = useMemo(
    () => buildDailySeries(rows ?? []),
    [rows],
  );

  if (compact) {
    if (rows === null || points.length < 2) return null;
    return (
      <div className="cd-hero-chart">
        <ResponsiveContainer width="100%" height={110}>
          <LineChart data={points} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
            <XAxis dataKey="day" hide />
            <YAxis hide domain={["auto", "auto"]} />
            {finishes.map((finish) => (
              <Line
                key={finish}
                type="monotone"
                dataKey={finish}
                stroke={FINISH_COLORS[finish]}
                dot={false}
                strokeWidth={2}
                connectNulls
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div className="cd-section">
      <div className="cd-section-head">
        <h3>Price History</h3>
        <span className="text-muted text-sm">TCGplayer market price · per finish</span>
      </div>
      {error ? (
        <p className="error" style={{ padding: "0.75rem 1rem" }}>{error}</p>
      ) : rows === null ? (
        <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>Loading price history…</p>
      ) : points.length < 2 ? (
        <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>
          Not enough price history yet — check back after a couple of catalog ingests.
        </p>
      ) : (
        <div style={{ padding: "0.75rem 0 0.5rem" }}>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart
              data={points}
              margin={{ top: 4, right: 16, bottom: 4, left: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
              <XAxis
                dataKey="day"
                tickFormatter={fmtDayLabel}
                minTickGap={32}
                tick={{ fontSize: 11 }}
              />
              <YAxis
                tickFormatter={fmtDollars}
                tick={{ fontSize: 11 }}
                width={58}
                domain={["auto", "auto"]}
              />
              <Tooltip
                formatter={(value) =>
                  typeof value === "number" ? fmtDollars(value) : String(value ?? "")
                }
                labelFormatter={(label) =>
                  fmtDayLabel(typeof label === "string" ? label : "")
                }
              />
              <Legend />
              {finishes.map((finish) => (
                <Line
                  key={finish}
                  type="stepAfter"
                  dataKey={finish}
                  stroke={FINISH_COLORS[finish]}
                  dot={false}
                  strokeWidth={2}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
