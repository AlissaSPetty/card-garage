import { useEffect, useMemo, useState, type Key } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { supabase } from "./supabaseClient";
import type { TcgFinish } from "./tcgFinishScope";
import { isFirstPartySoldSource, soldSourceMeta } from "./soldCompSource";
import { releaseChartBands } from "./priceDiscovery";

/**
 * Row from the unified price-history contract view `card_price_history`
 * (DATA_STRUCTURE_PLAN item 5) — the ONLY history surface the frontend
 * reads. card_type arrives normalized to the canonical finish vocabulary.
 * grade ('PSA 10') is set only on graded_sold rows (contract reopened by the
 * graded-cards plan, migration 20260724000000). Graded series are keyed by
 * grade, NEVER by card_type — a graded row's card_type is just the primary
 * finish at write time.
 */
export type PriceHistoryRow = {
  card_type: string;
  series: "tcgplayer" | "ebay_sold" | "graded_sold";
  price_cents: number | null;
  observed_at: string;
  source: string | null;
  grade?: string | null;
  sample_size?: number | null;
};

const KNOWN_FINISHES: readonly TcgFinish[] = ["Normal", "Holo", "Reverse Holo"];

const FINISH_COLORS: Record<TcgFinish, string> = {
  Normal: "#2563eb",
  Holo: "#d97706",
  "Reverse Holo": "#059669",
};

/** Reserved palette for graded lines — distinct from every FINISH_COLORS hue. */
const GRADE_COLORS = [
  "#92400e", // brown
  "#db2777", // pink
  "#0891b2", // cyan
  "#65a30d", // lime
  "#475569", // slate
  "#e11d48", // rose
];

export function gradeColor(index: number): string {
  return GRADE_COLORS[index % GRADE_COLORS.length];
}

/** Grades visible by default when the graded toggle is first enabled. */
export const DEFAULT_VISIBLE_GRADES = 3;

/** Chart data key for a sold-series line. */
function soldKey(finish: TcgFinish): string {
  return `${finish} (sold)`;
}

/** Companion data key holding the source of a real (non-forward-filled) sold point. */
function soldSourceKey(finish: TcgFinish): string {
  return `${soldKey(finish)}__source`;
}

export type ChartPoint = {
  /** YYYY-MM-DD (local); other keys are per-line dollar values or `${soldKey}__source` markers. */
  [key: string]: number | string | undefined;
  day: string;
};

/** Selectable history window. "all" is the full series — kept alongside the
 *  fixed windows per the UI-overhaul Regression Guard (§10). */
export type HistoryRange = 7 | 30 | 90 | 180 | "all";

export const HISTORY_RANGES: ReadonlyArray<{ value: HistoryRange; label: string; aria: string }> = [
  { value: 7, label: "7D", aria: "7 days" },
  { value: 30, label: "30D", aria: "30 days" },
  { value: 90, label: "90D", aria: "90 days" },
  { value: 180, label: "180D", aria: "180 days" },
  { value: "all", label: "All", aria: "Full history" },
];

export const DEFAULT_HISTORY_RANGE: HistoryRange = 90;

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
  /** Graded line keys ('PSA 10'), sorted by summed sample_size descending. */
  grades: string[];
} {
  // last value per (line key, day); rows arrive ordered by observed_at asc
  const byKey = new Map<string, Map<string, number>>();
  // source of the real (non-forward-filled) sold row landed on a given day, per finish
  const sourceByDayKey = new Map<TcgFinish, Map<string, string | null>>();
  const finishSet = new Set<TcgFinish>();
  const soldSet = new Set<TcgFinish>();
  // summed sample_size per grade label — ranks default-visible graded lines
  const gradeSamples = new Map<string, number>();
  for (const r of rows) {
    if (r.price_cents == null) continue;
    let key: string;
    if (r.series === "graded_sold") {
      // Keyed by grade label, never by finish (see PriceHistoryRow docblock).
      if (!r.grade) continue;
      key = r.grade;
      gradeSamples.set(key, (gradeSamples.get(key) ?? 0) + (r.sample_size ?? 1));
    } else {
      const finish = KNOWN_FINISHES.find((f) => f === r.card_type);
      if (!finish) continue;
      if (r.series === "tcgplayer") {
        key = finish;
        finishSet.add(finish);
      } else {
        key = soldKey(finish);
        soldSet.add(finish);
      }
    }
    let days = byKey.get(key);
    if (!days) {
      days = new Map();
      byKey.set(key, days);
    }
    const dayKey = localDayKey(r.observed_at);
    days.set(dayKey, r.price_cents / 100);
    if (r.series === "ebay_sold") {
      const finish = KNOWN_FINISHES.find((f) => f === r.card_type)!;
      let sourceDays = sourceByDayKey.get(finish);
      if (!sourceDays) {
        sourceDays = new Map();
        sourceByDayKey.set(finish, sourceDays);
      }
      sourceDays.set(dayKey, r.source);
    }
  }
  if (byKey.size === 0) {
    return { points: [], finishes: [], soldFinishes: [], grades: [] };
  }

  // The sold line for a finish never starts before PokemonPriceTracker's
  // first sold value for that finish (if PPT never has one, no trim applies —
  // nothing to gate on). Early observed-only data is deliberately withheld
  // until PPT anchors the series.
  const pptFirstDayByFinish = new Map<TcgFinish, string>();
  for (const [finish, sourceDays] of sourceByDayKey) {
    let first: string | null = null;
    for (const [dayKey, source] of sourceDays) {
      if (source && source.startsWith("pokemonpricetracker") && (!first || dayKey < first)) {
        first = dayKey;
      }
    }
    if (first) pptFirstDayByFinish.set(finish, first);
  }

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
    for (const finish of soldSet) {
      const sKey = soldKey(finish);
      const pptFirst = pptFirstDayByFinish.get(finish);
      if (pptFirst != null && dayKey < pptFirst) {
        // Before PPT's first anchor for this finish — don't show the line yet.
        delete point[sKey];
        continue;
      }
      const tcgVal = point[finish];
      const soldVal = point[sKey];
      if (typeof tcgVal === "number" && typeof soldVal === "number" && soldVal > tcgVal * 1.2) {
        // >20% above TCG's price that day — likely a stale/bad comp; hide the point.
        delete point[sKey];
        continue;
      }
      const realSource = sourceByDayKey.get(finish)?.get(dayKey);
      if (realSource !== undefined) {
        point[soldSourceKey(finish)] = realSource ?? "";
      }
    }
    points.push(point);
    if (dayKey >= todayKey) break;
    cursor.setDate(cursor.getDate() + 1);
  }

  return {
    points,
    finishes: KNOWN_FINISHES.filter((f) => finishSet.has(f)),
    soldFinishes: KNOWN_FINISHES.filter((f) => soldSet.has(f)),
    grades: [...gradeSamples.keys()].sort((a, b) => {
      const diff = (gradeSamples.get(b) ?? 0) - (gradeSamples.get(a) ?? 0);
      return diff !== 0 ? diff : a.localeCompare(b);
    }),
  };
}

/**
 * Windows a contiguous daily series to the last `range` days. The full series
 * is fetched once; this is a pure display filter over it (the query is
 * unchanged). "all" returns every point — the full-series view stays reachable.
 */
export function windowSeriesByDays(points: ChartPoint[], range: HistoryRange): ChartPoint[] {
  if (range === "all" || points.length === 0) return points;
  const last = points[points.length - 1].day;
  const [y, m, d] = last.split("-").map(Number);
  const cutoff = new Date(y, m - 1, d);
  cutoff.setDate(cutoff.getDate() - (range - 1));
  const cutoffKey = localDayKey(cutoff.toISOString());
  return points.filter((p) => p.day >= cutoffKey);
}

export type PriceHistoryChartProps = {
  cardId: string;
  /**
   * Whether the card has graded summaries (CardDetailPage already fetched
   * them) — gates the "Show graded" toggle without an extra existence probe.
   */
  hasGradedData?: boolean;
  /**
   * Set release date + sealed flag (price-discovery plan A.3): shade launch
   * week (days 0–7, darker) and the rest of the discovery window (lighter),
   * with a "Release" line at day 0 — only where they intersect the visible
   * range. Omit for no markers.
   */
  releaseDate?: string | null;
  isSealed?: boolean;
};

export default function PriceHistoryChart({
  cardId,
  hasGradedData = false,
  releaseDate = null,
  isSealed = false,
}: PriceHistoryChartProps) {
  const [rows, setRows] = useState<PriceHistoryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showGraded, setShowGraded] = useState(false);
  // null until the lazy graded query resolves (fires on first toggle-on)
  const [gradedRows, setGradedRows] = useState<PriceHistoryRow[] | null>(null);
  // null = default selection (top DEFAULT_VISIBLE_GRADES by sample size)
  const [selectedGrades, setSelectedGrades] = useState<Set<string> | null>(null);
  const [range, setRange] = useState<HistoryRange>(DEFAULT_HISTORY_RANGE);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setError(null);
    setShowGraded(false);
    setGradedRows(null);
    setSelectedGrades(null);
    void (async () => {
      const { data, error: e } = await supabase
        .from("card_price_history")
        .select("card_type, series, price_cents, observed_at, source")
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

  // Lazy second query — contract-compliant ("display work adds series toggles
  // over this view"): fires once, the first time the graded toggle is enabled.
  useEffect(() => {
    if (!showGraded || gradedRows !== null) return;
    let cancelled = false;
    void (async () => {
      const { data, error: e } = await supabase
        .from("card_price_history")
        .select("card_type, series, price_cents, observed_at, source, grade, sample_size")
        .eq("card_id", cardId)
        .eq("series", "graded_sold")
        .order("observed_at", { ascending: true })
        .limit(4000);
      if (cancelled) return;
      if (e) {
        setError(e.message);
        return;
      }
      setGradedRows((data ?? []) as PriceHistoryRow[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [showGraded, gradedRows, cardId]);

  const mergedRows = useMemo(
    () => (showGraded && gradedRows ? [...(rows ?? []), ...gradedRows] : rows ?? []),
    [rows, gradedRows, showGraded],
  );

  const { points, finishes, soldFinishes, grades } = useMemo(
    () => buildDailySeries(mergedRows),
    [mergedRows],
  );

  // Client-side window over the full fetched series — the "All" option keeps
  // the full-series view (Regression Guard).
  const windowedPoints = useMemo(() => windowSeriesByDays(points, range), [points, range]);

  const releaseBands = useMemo(
    () =>
      windowedPoints.length >= 2
        ? releaseChartBands(
            releaseDate,
            isSealed,
            windowedPoints[0]!.day,
            windowedPoints[windowedPoints.length - 1]!.day,
          )
        : null,
    [releaseDate, isSealed, windowedPoints],
  );

  const visibleGrades = useMemo(() => {
    if (!showGraded) return [];
    if (selectedGrades == null) return grades.slice(0, DEFAULT_VISIBLE_GRADES);
    return grades.filter((g) => selectedGrades.has(g));
  }, [showGraded, grades, selectedGrades]);

  const toggleGrade = (grade: string) => {
    setSelectedGrades((prev) => {
      const next = new Set(prev ?? grades.slice(0, DEFAULT_VISIBLE_GRADES));
      if (next.has(grade)) next.delete(grade);
      else next.add(grade);
      return next;
    });
  };

  return (
    <div className="cd-section">
      <div className="cd-section-head">
        <h3>Price History</h3>
        <span className="text-muted text-sm" style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
          TCGplayer market price{soldFinishes.length > 0 ? " + eBay sold (dashed)" : ""} · per finish
          {hasGradedData && (
            <button
              type="button"
              className="secondary"
              aria-pressed={showGraded}
              onClick={() => setShowGraded((v) => !v)}
              style={{ fontSize: "0.8em", padding: "0.15rem 0.5rem" }}
            >
              {showGraded ? "Hide graded" : "Show graded"}
            </button>
          )}
        </span>
      </div>
      {soldFinishes.length > 0 ? (
        <span className="text-muted text-sm" style={{ padding: "0 1rem", display: "block" }}>
          Solid dots = our own confirmed sales (observed) · hollow dots = a third-party estimate (PokemonPriceTracker)
        </span>
      ) : null}
      {showGraded && gradedRows !== null && grades.length === 0 ? (
        <span className="text-muted text-sm" style={{ padding: "0 1rem", display: "block" }}>
          No graded price history yet for this card.
        </span>
      ) : null}
      {showGraded && grades.length > 0 ? (
        <span className="text-sm" style={{ padding: "0.25rem 1rem", display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
          {grades.map((grade) => {
            const active = visibleGrades.includes(grade);
            return (
              <button
                key={grade}
                type="button"
                className="secondary graded-chart-chip"
                aria-pressed={active}
                onClick={() => toggleGrade(grade)}
                style={{
                  fontSize: "0.78em",
                  padding: "0.1rem 0.5rem",
                  borderRadius: "999px",
                  opacity: active ? 1 : 0.55,
                  borderColor: active ? gradeColor(grades.indexOf(grade)) : undefined,
                }}
              >
                {grade}
              </button>
            );
          })}
        </span>
      ) : null}
      {error ? (
        <p className="error" style={{ padding: "0.75rem 1rem" }}>{error}</p>
      ) : rows === null ? (
        <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>Loading price history…</p>
      ) : points.length < 2 ? (
        <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>
          Not enough price history to chart. Cards under $0.99 are excluded from price
          history tracking; other cards gain history with each nightly catalog ingest.
        </p>
      ) : (
        <div style={{ padding: "0.75rem 0 0.5rem" }}>
          <div className="cd-hist-ranges" role="group" aria-label="Price history range">
            {HISTORY_RANGES.map(({ value, label, aria }) => (
              <button
                key={String(value)}
                type="button"
                className={`cd-hist-range${range === value ? " cd-hist-range--active" : ""}`}
                aria-pressed={range === value}
                aria-label={aria}
                onClick={() => setRange(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="chart-forward-fill-note">
            Days without new data carry the previous price forward. Only days with
            available price data are shown.
          </p>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart
              data={windowedPoints}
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
                formatter={(value, name, item) => {
                  const formatted = typeof value === "number" ? fmtDollars(value) : String(value ?? "");
                  const payload = (item as { payload?: ChartPoint })?.payload;
                  const src = payload?.[`${String(name)}__source`];
                  const meta = typeof src === "string" && src ? soldSourceMeta(src) : null;
                  return meta ? `${formatted} · ${meta.label}` : formatted;
                }}
                labelFormatter={(label) =>
                  fmtDayLabel(typeof label === "string" ? label : "")
                }
              />
              <Legend />
              {releaseBands?.discovery && (
                <ReferenceArea
                  x1={releaseBands.discovery.x1}
                  x2={releaseBands.discovery.x2}
                  fill="var(--cg-accent, #7c3aed)"
                  fillOpacity={0.06}
                  ifOverflow="hidden"
                  label={{ value: "Price discovery", position: "insideTopRight", fontSize: 10 }}
                />
              )}
              {releaseBands?.launch && (
                <ReferenceArea
                  x1={releaseBands.launch.x1}
                  x2={releaseBands.launch.x2}
                  fill="var(--cg-accent, #7c3aed)"
                  fillOpacity={0.14}
                  ifOverflow="hidden"
                  label={{ value: "Launch week", position: "insideTopLeft", fontSize: 10 }}
                />
              )}
              {releaseBands?.releaseDay && (
                <ReferenceLine
                  x={releaseBands.releaseDay}
                  stroke="var(--cg-text-muted, #6b7280)"
                  strokeDasharray="2 3"
                  label={{ value: "Release", position: "insideBottomLeft", fontSize: 10 }}
                />
              )}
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
                  legendType="line"
                />
              ))}
              {visibleGrades.map((grade) => (
                <Line
                  key={grade}
                  type="stepAfter"
                  dataKey={grade}
                  stroke={gradeColor(grades.indexOf(grade))}
                  dot={false}
                  strokeWidth={1.5}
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
                  dot={(dotProps: {
                    cx?: number;
                    cy?: number;
                    payload?: ChartPoint;
                    key?: Key | null;
                  }) => {
                    const src = dotProps.payload?.[soldSourceKey(finish)];
                    const dotKey = dotProps.key ?? undefined;
                    if (!src || dotProps.cx == null || dotProps.cy == null) {
                      return <g key={dotKey} />;
                    }
                    const filled = isFirstPartySoldSource(String(src));
                    return (
                      <circle
                        key={dotKey}
                        cx={dotProps.cx}
                        cy={dotProps.cy}
                        r={3}
                        fill={filled ? FINISH_COLORS[finish] : "var(--surface)"}
                        stroke={FINISH_COLORS[finish]}
                        strokeWidth={1.5}
                      />
                    );
                  }}
                  strokeWidth={1.5}
                  connectNulls
                  isAnimationActive={false}
                  legendType="circle"
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
