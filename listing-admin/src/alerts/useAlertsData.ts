import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { chunkedIn } from "../idChunks";
import { collectionKey } from "../useCollection";
import { averageCostBasisUnitCentsByKey } from "../usePortfolioValuation";
import { useUserAlerts, type AlertSubscription } from "../useAlerts";
import {
  buildAlertRows,
  type AlertCardMeta,
  type AlertHistoryPoint,
  type AlertRow,
  type AlertSoldComp,
} from "./alertsModel";

/**
 * useAlertsData — the read side of the Price Alerts page.
 *
 * Fetches everything the two tables need for the user's alerts and joins it in
 * `alertsModel.buildAlertRows`: card identity + current TCG price/delta
 * (pokemon_card_images), current sold average (market_sold_comps), the 90-day
 * sparkline series (card_price_history), and the user's cost basis
 * (user_collection_card_lots) for the editor's "what I paid" suggestions.
 *
 * Every id-list read is chunked (idChunks) — an alert list on the Shop tier can
 * hold 100 cards, past the PostgREST URL-length ceiling for a single `.in()`.
 */

const HISTORY_WINDOW_DAYS = 90;

function ninetyDaysAgoIso(): string {
  return new Date(Date.now() - HISTORY_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export type AlertsData = {
  singles: AlertRow[];
  sealed: AlertRow[];
  alerts: AlertSubscription[];
  /** Cost basis per `collectionKey(cardId, finish)` for editor suggestions. */
  costBasisByKey: ReadonlyMap<string, number>;
  seriesByCard: ReadonlyMap<string, AlertHistoryPoint[]>;
  isLoading: boolean;
  error: Error | null;
};

export function useAlertsData(userId: string | undefined): AlertsData {
  const alertsQuery = useUserAlerts(userId);
  const alerts = useMemo(() => alertsQuery.data ?? [], [alertsQuery.data]);

  const cardIds = useMemo(
    () => [...new Set(alerts.map((a) => a.pokemon_card_image_id))].sort(),
    [alerts],
  );

  const cardsQuery = useQuery({
    queryKey: ["alerts-cards", cardIds],
    enabled: cardIds.length > 0,
    queryFn: async () => {
      const rows = await chunkedIn(cardIds, async (chunk, from, to) => {
        const r = await supabase
          .from("pokemon_card_images")
          .select(
            "id, name, card_number, card_set, image_url, tcgplayer_price_cents, tcgplayer_delta_normal_cents, tcgplayer_delta_holo_cents, tcgplayer_delta_reverse_holo_cents",
          )
          .in("id", chunk)
          .order("id")
          .range(from, to);
        if (r.error) throw new Error(r.error.message);
        return r.data ?? [];
      });
      return rows as CardRow[];
    },
  });

  const soldQuery = useQuery({
    queryKey: ["alerts-sold", cardIds],
    enabled: cardIds.length > 0,
    queryFn: async () => {
      const rows = await chunkedIn(cardIds, async (chunk, from, to) => {
        const r = await supabase
          .from("market_sold_comps")
          .select("id, pokemon_card_image_id, card_type, average_price_cents, sample_size, source")
          .in("pokemon_card_image_id", chunk)
          .order("id")
          .range(from, to);
        if (r.error) throw new Error(r.error.message);
        return r.data ?? [];
      });
      return rows as SoldRow[];
    },
  });

  const historyQuery = useQuery({
    queryKey: ["alerts-history", cardIds],
    enabled: cardIds.length > 0,
    queryFn: async () => {
      const since = ninetyDaysAgoIso();
      const rows = await chunkedIn(cardIds, async (chunk, from, to) => {
        const r = await supabase
          .from("card_price_history")
          .select("card_id, card_type, series, price_cents, observed_at")
          .in("card_id", chunk)
          .in("series", ["ebay_sold", "tcgplayer"])
          .gte("observed_at", since)
          .order("observed_at")
          .order("card_id")
          .order("card_type")
          .range(from, to);
        if (r.error) throw new Error(r.error.message);
        return r.data ?? [];
      });
      return rows as HistoryRow[];
    },
  });

  // Cost basis for the editor's "what I paid" suggestions. Whole-collection
  // lots is one small query; enabled whenever the user has any alerts.
  const lotsQuery = useQuery({
    queryKey: ["alerts-lots", userId],
    enabled: Boolean(userId) && cardIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_collection_card_lots")
        .select("pokemon_card_image_id, card_type, quantity, price_cents, grading_company, grade")
        .eq("user_id", userId as string);
      if (error) throw new Error(error.message);
      return (data ?? []) as LotRow[];
    },
  });

  const cardMeta = useMemo(() => {
    const map = new Map<string, AlertCardMeta>();
    for (const row of cardsQuery.data ?? []) {
      map.set(row.id, {
        id: row.id,
        name: row.name,
        cardNumber: row.card_number,
        cardSet: row.card_set,
        imageUrl: row.image_url,
        tcgPriceCents: row.tcgplayer_price_cents,
        deltaByFinish: {
          Normal: row.tcgplayer_delta_normal_cents,
          Holo: row.tcgplayer_delta_holo_cents,
          "Reverse Holo": row.tcgplayer_delta_reverse_holo_cents,
        },
      });
    }
    return map;
  }, [cardsQuery.data]);

  const soldByKey = useMemo(() => {
    const map = new Map<string, AlertSoldComp>();
    for (const row of soldQuery.data ?? []) {
      map.set(`${row.pokemon_card_image_id}::${row.card_type}`, {
        cardId: row.pokemon_card_image_id,
        cardType: row.card_type,
        averagePriceCents: row.average_price_cents,
        sampleSize: row.sample_size,
        source: row.source,
      });
    }
    return map;
  }, [soldQuery.data]);

  const history = useMemo<AlertHistoryPoint[]>(
    () =>
      (historyQuery.data ?? []).map((r) => ({
        cardId: r.card_id,
        cardType: r.card_type,
        series: r.series,
        priceCents: r.price_cents,
        observedAt: r.observed_at,
      })),
    [historyQuery.data],
  );

  const seriesByCard = useMemo(() => {
    const map = new Map<string, AlertHistoryPoint[]>();
    for (const p of history) {
      const list = map.get(p.cardId);
      if (list) list.push(p);
      else map.set(p.cardId, [p]);
    }
    return map;
  }, [history]);

  const costBasisByKey = useMemo(
    () => averageCostBasisUnitCentsByKey(lotsQuery.data ?? []),
    [lotsQuery.data],
  );

  const { singles, sealed } = useMemo(
    () => buildAlertRows(alerts, cardMeta, soldByKey, history),
    [alerts, cardMeta, soldByKey, history],
  );

  const isLoading =
    alertsQuery.isLoading ||
    (cardIds.length > 0 && (cardsQuery.isLoading || soldQuery.isLoading));

  const error =
    (alertsQuery.error as Error | null) ??
    (cardsQuery.error as Error | null) ??
    (soldQuery.error as Error | null) ??
    (historyQuery.error as Error | null) ??
    null;

  return {
    singles,
    sealed,
    alerts,
    costBasisByKey,
    seriesByCard,
    isLoading,
    error,
  };
}

/** Cost-basis lookup key for a card + finish, matching collectionKey(). */
export function costBasisKey(cardId: string, finish: string): string {
  return collectionKey(cardId, finish);
}

type CardRow = {
  id: string;
  name: string;
  card_number: string | null;
  card_set: string | null;
  image_url: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_delta_normal_cents: number | null;
  tcgplayer_delta_holo_cents: number | null;
  tcgplayer_delta_reverse_holo_cents: number | null;
};

type SoldRow = {
  id: string;
  pokemon_card_image_id: string;
  card_type: string;
  average_price_cents: number | null;
  sample_size: number | null;
  source: string | null;
};

type HistoryRow = {
  card_id: string;
  card_type: string;
  series: string;
  price_cents: number | null;
  observed_at: string;
};

type LotRow = {
  pokemon_card_image_id: string;
  card_type: string;
  quantity: number;
  price_cents: number | null;
  grading_company: string | null;
  grade: string | null;
};
