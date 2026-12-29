import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import type { PortfolioLine } from "../usePortfolioValuation";
import { holdingKey, rangeDays, type RangeKey } from "./collectionMetrics";
import {
  drivingSeries,
  holdingChange,
  type ChartPoint,
  type HoldingChange,
  type PriceSeriesName,
} from "./collectionView";
import { asMap } from "./useCollectionInsights";

/** Only the most valuable holdings: a price history for every card would be far too much. */
export const CHANGE_LINES = 60;
const CARDS_PER_READ = 5;
const PAGE = 1000;
const DAY_MS = 86_400_000;
/** Prices are not saved every day, so read a little before the range to find its first price. */
const LEAD_DAYS = 45;

type Row = {
  card_id: string;
  card_type: string | null;
  grade: string | null;
  price_cents: number | null;
  observed_at: string;
};

const pointsKey = (series: string, cardId: string, kind: string) => `${series}|${cardId}|${kind}`;

async function readSeries(series: PriceSeriesName, ids: readonly string[], since: string): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("card_price_history")
      .select("card_id, card_type, grade, price_cents, observed_at")
      .in("card_id", ids as string[])
      .eq("series", series)
      .gte("observed_at", since)
      .order("observed_at", { ascending: true })
      .order("card_id", { ascending: true })
      .order("card_type", { ascending: true })
      .order("grade", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as Row[];
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

/**
 * Price change per holding over the range, keyed by `holdingKey`. Price history
 * is a paid feature, so `enabled` must carry the plan check.
 */
export function usePriceChanges(lines: readonly PortfolioLine[], range: RangeKey, enabled: boolean) {
  const top = useMemo(
    () => lines.filter((l) => l.lineTotalCents > 0 && drivingSeries(l)).slice(0, CHANGE_LINES),
    [lines],
  );
  const reads = useMemo(() => {
    const bySeries = new Map<PriceSeriesName, Set<string>>();
    for (const l of top) {
      const s = drivingSeries(l)!;
      bySeries.set(s, (bySeries.get(s) ?? new Set()).add(l.cardId));
    }
    return [...bySeries].flatMap(([series, set]) => {
      const ids = [...set].sort();
      const out: { series: PriceSeriesName; ids: string[] }[] = [];
      for (let i = 0; i < ids.length; i += CARDS_PER_READ) out.push({ series, ids: ids.slice(i, i + CARDS_PER_READ) });
      return out;
    });
  }, [top]);

  // 30 and 60 days are cut from the same 90-day read.
  const days = range === "1Y" ? 365 : 90;
  const query = useQuery({
    queryKey: ["collection-price-changes", days, reads.map((r) => `${r.series}:${r.ids.join(",")}`).join("|")],
    enabled: enabled && reads.length > 0,
    staleTime: 30 * 60_000,
    queryFn: async (): Promise<Map<string, ChartPoint[]>> => {
      const since = new Date(Date.now() - (days + LEAD_DAYS) * DAY_MS).toISOString();
      const out = new Map<string, ChartPoint[]>();
      const pages = await Promise.all(
        reads.map(async (r) => ({ series: r.series, rows: await readSeries(r.series, r.ids, since) })),
      );
      for (const { series, rows } of pages) {
        for (const r of rows) {
          if (r.price_cents == null) continue;
          const kind = series === "graded_sold" ? r.grade : r.card_type;
          const key = pointsKey(series, r.card_id, kind ?? "");
          const list = out.get(key) ?? [];
          list.push({ at: Date.parse(r.observed_at), cents: r.price_cents });
          out.set(key, list);
        }
      }
      return out;
    },
  });

  const changes = useMemo(() => {
    const points = asMap<ChartPoint[]>(query.data);
    const out = new Map<string, HoldingChange>();
    const start = Math.floor(Date.now() / DAY_MS) * DAY_MS - rangeDays(range) * DAY_MS;
    for (const line of top) {
      const change = holdingChange(
        line,
        points.get(pointsKey(drivingSeries(line)!, line.cardId, line.cardType)) ?? [],
        start,
      );
      if (change) out.set(holdingKey(line), change);
    }
    return out;
  }, [query.data, top, range]);

  return { changes, isLoading: query.isLoading, error: query.error, refetch: query.refetch };
}
