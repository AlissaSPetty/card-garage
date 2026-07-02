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

/**
 * Row from the unified price-history contract view `card_price_history`
 * (DATA_STRUCTURE_PLAN item 5) — the ONLY history surface the frontend
 * reads. card_type arrives normalized to the canonical finish vocabulary.
 */
export type PriceHistoryRow = {
  card_type: string;
  series: "tcgplayer" | "ebay_sold" | "graded_sold";
  price_cents: number | null;
  observed_at: string;
};

const KNOWN_FINISHES: readonly TcgFinish[] = ["Normal", "Holo", "Reverse Holo"];

const FINISH_COLORS: Record<TcgFinish, string> = {
  Normal: "#2563eb",
  Holo: "#d97706",
  "Reverse Holo": "#059669",
};

/** Chart data key for a sold-series line. */
function soldKey(finish: TcgFinish): string {
  return `${finish} (sold)`;
}

type ChartPoint = {
  /** YYYY-MM-DD (local); other keys are per-line dollar values. */
  [key: string]: number | string | undefined;
  day: string;
};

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
 * Both history series are change-only (and the TCGplayer one is pruned to
 * ~1 row/day beyond 48h), so days without a change have no row. Collapse to
 * the last value per day per line, then forward-fill so every day from the
 * first observation to today has a value — a true price-per-day series.
 */
export function buildDailySeries(rows: PriceHistoryRow[]): {
  points: ChartPoint[];
  finishes: TcgFinish[];
  soldFinishes: TcgFinish[];
} {
  // last value per (line key, day); rows arrive ordered by observed_at asc
  const byKey = new Map<string, Map<string, number>>();
  const finishSet = new Set<TcgFinish>();
  const soldSet = new Set<TcgFinish>();
  for (const r of rows) {
    const finish = KNOWN_FINISHES.find((f) => f === r.card_type);
    if (!finish || r.price_cents == null) continue;
    let key: string;
    if (r.series === "tcgplayer") {
      key = finish;
      finishSet.add(finish);
    } else if (r.series === "ebay_sold") {
      key = soldKey(finish);
      soldSet.add(finish);
    } else {
      continue; // graded_sold is a future scatter toggle, not a line
    }
    let days = byKey.get(key);
    if (!days) {
      days = new Map();
      byKey.set(key, days);
    }
    days.set(localDayKey(r.observed_at), r.price_cents / 100);
  }
  if (byKey.size === 0) return { points: [], finishes: [], soldFinishes: [] };

  let firstDay = "9999-99-99";
  for (const days of byKey.values()) {
    for (const day of days.keys()) {
      if (day < firstDay) firstDay = day;
    }
  }

  const points: ChartPoint[] = [];
  const lastValue = new Map<string, number>();
  const [fy, fm, fd] = firstDay.split("-").map(Number);
  const cursor = new Date(fy, fm - 1, fd);
  const todayKey = localDayKey(new Date().toISOString());
  for (;;) {
    const dayKey = localDayKey(cursor.toISOString());
    const point: ChartPoint = { day: dayKey };
    for (const [key, days] of byKey) {
      const v = days.get(dayKey);
      if (v != null) lastValue.set(key, v);
      const filled = lastValue.get(key);
      if (filled != null) point[key] = filled;
    }
    points.push(point);
    if (dayKey >= todayKey) break;
    cursor.setDate(cursor.getDate() + 1);
  }

  return {
    points,
    finishes: KNOWN_FINISHES.filter((f) => finishSet.has(f)),
    soldFinishes: KNOWN_FINISHES.filter((f) => soldSet.has(f)),
  };
}

export type PriceHistoryChartProps = {
  cardId: string;
  compact?: boolean;
};

export default function PriceHistoryChart({ cardId, compact }: PriceHistoryChartProps) {
  const [rows, setRows] = useState<PriceHistoryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setError(null);
    void (async () => {
      const { data, error: e } = await supabase
        .from("card_price_history")
        .select("card_type, series, price_cents, observed_at")
        .eq("card_id", cardId)
        .in("series", ["tcgplayer", "ebay_sold"])
        .order("observed_at", { ascending: true })
        .limit(4000);
      if (cancelled) return;
      if (e) {
        setError(e.message);
        return;
      }
      setRows((data ?? []) as PriceHistoryRow[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [cardId]);

  const { points, finishes, soldFinishes } = useMemo(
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
        <span className="text-muted text-sm">
          TCGplayer market price{soldFinishes.length > 0 ? " + eBay sold (dashed)" : ""} · per finish
        </span>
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
              {soldFinishes.map((finish) => (
                <Line
                  key={soldKey(finish)}
                  type="stepAfter"
                  dataKey={soldKey(finish)}
                  stroke={FINISH_COLORS[finish]}
                  strokeDasharray="5 4"
                  dot={false}
                  strokeWidth={1.5}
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
