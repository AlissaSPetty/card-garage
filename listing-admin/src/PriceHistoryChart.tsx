import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { supabase } from "./supabaseClient";
import type { TcgFinish } from "./tcgFinishScope";
import { isAskingSource } from "./soldCompSource";
import { releaseChartBands, releaseDayKey } from "./priceDiscovery";
import { Chip, ChipRow, Delta, SectionHead, Segmented, Skeleton } from "./ui";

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

/** How far back to look, in days. "all" is the full series. */
export type HistoryRange = 30 | 60 | 90 | 365 | "all";

const CARD_RANGES: readonly { value: HistoryRange; label: string }[] = [
  { value: 30, label: "30 days" },
  { value: 60, label: "60 days" },
  { value: 90, label: "90 days" },
  { value: 365, label: "1 year" },
  { value: "all", label: "All time" },
];
const BOX_RANGES: readonly { value: HistoryRange; label: string }[] = [
  { value: 30, label: "30 days" },
  { value: "all", label: "Since release" },
];

function localDayKey(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function fmtDayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: y === new Date().getFullYear() ? undefined : "numeric",
  });
}

function fmtDollars(v: number): string {
  const whole = v >= 100 || Number.isInteger(v);
  return v.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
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
export function windowSeriesByDays(points: ChartPoint[], range: number | "all"): ChartPoint[] {
  if (range === "all" || points.length === 0) return points;
  const last = points[points.length - 1].day;
  const [y, m, d] = last.split("-").map(Number);
  const cutoff = new Date(y, m - 1, d);
  cutoff.setDate(cutoff.getDate() - (range - 1));
  const cutoffKey = localDayKey(cutoff.toISOString());
  return points.filter((p) => p.day >= cutoffKey);
}

type Series = "raw" | "graded";

async function fetchHistory(cardId: string, series: Series): Promise<PriceHistoryRow[]> {
  const { data, error } = await supabase
    .from("card_price_history")
    .select("card_type, series, price_cents, observed_at, source, grade, sample_size")
    .eq("card_id", cardId)
    .in("series", series === "raw" ? ["tcgplayer", "ebay_sold"] : ["graded_sold"])
    // Newest first, so a very long history loses its oldest days, not this month.
    .order("observed_at", { ascending: false })
    .limit(4000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as PriceHistoryRow[]).reverse();
}

export type PriceHistoryChartProps = {
  cardId: string;
  /** Show this version's price, */
  finish?: string;
  /** or this grade's ("PSA 9"). */
  grade?: string;
  /** Marks release week and the settling-in weeks. */
  releaseDate?: string | null;
  isSealed?: boolean;
};

type Shown = { day: string; main?: number; sold?: number };

/** Price history for one version or grade: one line, plus eBay sales as a dashed one. */
export default function PriceHistoryChart({
  cardId,
  finish,
  grade,
  releaseDate = null,
  isSealed = false,
}: PriceHistoryChartProps) {
  const [range, setRange] = useState<HistoryRange>(30);
  const [pickedGrade, setPickedGrade] = useState<{ from?: string; grade: string } | null>(null);
  const series: Series = finish ? "raw" : "graded";
  const history = useQuery({
    queryKey: ["card-price-history", cardId, series],
    queryFn: () => fetchHistory(cardId, series),
    staleTime: 1000 * 60 * 10,
  });

  const built = useMemo(
    // Asking prices are not sales, so they never join the eBay line.
    () => buildDailySeries((history.data ?? []).filter((r) => r.series !== "ebay_sold" || !isAskingSource(r.source))),
    [history.data],
  );

  // Tapping a grade in the list above moves the chart too.
  const chips = built.grades.slice(0, 3);
  if (grade && built.grades.includes(grade) && !chips.includes(grade)) chips.unshift(grade);
  const wanted = pickedGrade && pickedGrade.from === grade ? pickedGrade.grade : grade;
  const shownGrade = wanted && built.grades.includes(wanted) ? wanted : chips[0];

  const { shown, hasTcg } = useMemo(() => {
    const mainKey = finish ?? shownGrade ?? "";
    const sKey = finish ? `${finish} (sold)` : "";
    const num = (v: unknown) => (typeof v === "number" ? v : undefined);
    let points = windowSeriesByDays(built.points, range).map(
      (p): Shown => ({ day: p.day, main: num(p[mainKey]), sold: num(p[sKey]) }),
    );
    const tcg = points.some((p) => p.main != null);
    // Without a TCGplayer price the eBay line is the only one, so it leads.
    if (!tcg) points = points.map((p) => ({ day: p.day, main: p.sold }));
    const first = points.findIndex((p) => p.main != null || p.sold != null);
    return { shown: first < 0 ? [] : points.slice(first), hasTcg: tcg };
  }, [built.points, range, finish, shownGrade]);

  const release = releaseDayKey(releaseDate);
  const bands =
    shown.length > 1 ? releaseChartBands(releaseDate, isSealed, shown[0].day, shown[shown.length - 1].day) : null;

  const line = shown.filter((p): p is Shown & { main: number } => p.main != null);
  const first = line[0];
  const last = line[line.length - 1];
  const enough = line.length > 1;
  const hasSold = hasTcg && shown.some((p) => p.sold != null);
  const label = finish ? (isSealed ? "" : `${finish}, `) : `${shownGrade}, `;
  const what = !finish ? "average eBay sale" : hasTcg ? "TCGplayer price" : "eBay sales";
  const fullLine = `${label}${what}`;
  const ranges = isSealed ? BOX_RANGES : CARD_RANGES;
  const rangeWords =
    range === "all"
      ? release && first && first.day <= release
        ? "since release"
        : `since ${first ? fmtDayLabel(first.day) : "the start"}`
      : range === 365
        ? "in a year"
        : `in ${range} days`;

  return (
    <section className="cp-history">
      <SectionHead title="Price history" />
      {!finish && chips.length > 1 && (
        <ChipRow label="Grade on the chart">
          {chips.map((g) => (
            <Chip key={g} pressed={g === shownGrade} onClick={() => setPickedGrade({ from: grade, grade: g })}>
              {g}
            </Chip>
          ))}
        </ChipRow>
      )}
      {enough && (
        <p className="cp-history-change">
          <Delta cents={Math.round((last.main - first.main) * 100)} after={rangeWords} />
        </p>
      )}
      <Segmented
        label="Time range"
        value={String(range)}
        onChange={(v) => setRange(ranges.find((r) => String(r.value) === v)!.value)}
        options={ranges.map((r) => ({ value: String(r.value), label: r.label }))}
        className="cp-ranges"
      />
      {history.isPending ? (
        <Skeleton height={190} className="cp-gap" />
      ) : history.isError ? (
        <p className="cx-sub" role="alert">
          Price history didn’t load.{" "}
          <button type="button" className="cx-link" onClick={() => void history.refetch()}>
            Try again
          </button>
        </p>
      ) : !enough ? (
        <p className="cx-sub">
          Not enough price history yet. We save a price every night, except for cards under $0.99.
        </p>
      ) : (
        <>
          <p className="cx-sr">
            {fullLine}, {fmtDayLabel(first.day)} to today: from {fmtDollars(first.main)} to {fmtDollars(last.main)}.
            Lowest {fmtDollars(Math.min(...line.map((p) => p.main)))}, highest{" "}
            {fmtDollars(Math.max(...line.map((p) => p.main)))}.
          </p>
          <div className="cp-chart" aria-hidden="true">
            <ResponsiveContainer width="100%" height={200}>
              <ComposedChart data={shown} margin={{ top: 10, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false}>
                <CartesianGrid vertical={false} stroke="var(--cx-line)" />
                {bands?.discovery && (
                  <ReferenceArea {...bands.discovery} fill="var(--cx-link)" fillOpacity={0.05} ifOverflow="hidden" />
                )}
                {bands?.launch && (
                  <ReferenceArea {...bands.launch} fill="var(--cx-link)" fillOpacity={0.12} ifOverflow="hidden" />
                )}
                {bands?.releaseDay && (
                  <ReferenceLine
                    x={bands.releaseDay}
                    stroke="var(--cx-muted)"
                    strokeDasharray="2 3"
                    label={{ value: "Release", position: "insideTopLeft", fontSize: 12, fill: "var(--cx-muted)" }}
                  />
                )}
                <XAxis
                  dataKey="day"
                  ticks={[shown[0].day, shown[shown.length - 1].day]}
                  interval={0}
                  tick={<DayTick lastDay={shown[shown.length - 1].day} />}
                  axisLine={false}
                  tickLine={false}
                  height={26}
                />
                <YAxis
                  tickFormatter={fmtDollars}
                  tick={{ fontSize: 12, fill: "var(--cx-muted)" }}
                  tickCount={3}
                  width={56}
                  domain={["auto", "auto"]}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ stroke: "var(--cx-muted)", strokeWidth: 1 }}
                  content={<ChartTip main={what} />}
                  isAnimationActive={false}
                />
                <Area
                  type="linear"
                  dataKey="main"
                  stroke="var(--cx-link)"
                  strokeWidth={2.2}
                  fill="var(--cx-link)"
                  fillOpacity={0.12}
                  dot={false}
                  activeDot={{ r: 5, fill: "var(--cx-link)", stroke: "var(--cx-bg)", strokeWidth: 2 }}
                  connectNulls
                  isAnimationActive={false}
                />
                {hasSold && (
                  <Line
                    type="linear"
                    dataKey="sold"
                    stroke="var(--cx-link)"
                    strokeWidth={1.8}
                    strokeDasharray="4 5"
                    dot={false}
                    activeDot={{ r: 4, fill: "var(--cx-link)", stroke: "var(--cx-bg)", strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="cx-sub cp-chart-note">
            {fullLine}.{hasSold && " The dashed line is what it sold for on eBay."}
            {bands?.launch && " The shaded part is release week, when prices jump around."} Days with no change keep the
            last price.
          </p>
        </>
      )}
    </section>
  );
}

function DayTick({ x, y, payload, lastDay }: { x?: number; y?: number; payload?: { value: string }; lastDay: string }) {
  if (!payload) return null;
  const isLast = payload.value === lastDay;
  return (
    <text x={x} y={(y ?? 0) + 14} textAnchor={isLast ? "end" : "start"} fontSize={12} fill="var(--cx-muted)">
      {isLast ? "Today" : fmtDayLabel(payload.value)}
    </text>
  );
}

function ChartTip({
  active,
  payload,
  main,
}: {
  active?: boolean;
  payload?: readonly { payload?: Shown }[];
  main: string;
}) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div className="cp-tip">
      <span>{fmtDayLabel(p.day)}</span>
      {p.main != null && (
        <b>
          {fmtDollars(p.main)} <i>{main}</i>
        </b>
      )}
      {p.sold != null && (
        <b>
          {fmtDollars(p.sold)} <i>eBay sales</i>
        </b>
      )}
    </div>
  );
}
