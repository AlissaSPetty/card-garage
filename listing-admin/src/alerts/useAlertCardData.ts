import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { chunkedIn } from "../idChunks";
import { averageCostBasisUnitCentsByKey } from "../usePortfolioValuation";
import {
  type AlertCardMeta,
  type AlertHistoryPoint,
  type AlertSoldComp,
} from "./alertsModel";

/**
 * useAlertCardData — the shared read side behind the Price Alerts page tables.
 *
 * Given a list of card ids, fetches everything a table row needs and joins it
 * into the lookup maps `buildAlertRows` consumes: card identity + current TCG
 * price/delta (pokemon_card_images), current sold average (market_sold_comps),
 * the 90-day sparkline series (card_price_history), and the user's cost basis
 * (user_collection_card_lots) for the editor's "what I paid" suggestions.
 *
 * Both `useAlertsData` (the ALL tab: the user's alerted cards) and
 * `useWishlistData` (the WISHLIST tab: the user's watched cards) call this with
 * their own id list, so the column contract lives in exactly one place. Every
 * id-list read is chunked (idChunks) — a Shop-tier alert list can hold 100
 * cards and a watchlist is unbounded, both past the PostgREST URL-length
 * ceiling for a single `.in()`.
 */

const HISTORY_WINDOW_DAYS = 90;

function ninetyDaysAgoIso(): string {
  return new Date(Date.now() - HISTORY_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export type AlertCardData = {
  cardMeta: ReadonlyMap<string, AlertCardMeta>;
  soldByKey: ReadonlyMap<string, AlertSoldComp>;
  history: AlertHistoryPoint[];
  /** Cost basis per `collectionKey(cardId, finish)` for editor suggestions. */
  costBasisByKey: ReadonlyMap<string, number>;
  /** True while the identity/sold reads the rows depend on are in flight. */
  isCardDataLoading: boolean;
  error: Error | null;
};

export function useAlertCardData(
  userId: string | undefined,
  cardIds: readonly string[],
): AlertCardData {
  const ids = useMemo(() => [...cardIds], [cardIds]);
  const hasCards = ids.length > 0;

  const cardsQuery = useQuery({
    queryKey: ["alert-carddata-cards", ids],
    enabled: hasCards,
    queryFn: async () => {
      const rows = await chunkedIn(ids, async (chunk, from, to) => {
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
    queryKey: ["alert-carddata-sold", ids],
    enabled: hasCards,
    queryFn: async () => {
      const rows = await chunkedIn(ids, async (chunk, from, to) => {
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
    queryKey: ["alert-carddata-history", ids],
    enabled: hasCards,
    queryFn: async () => {
      const since = ninetyDaysAgoIso();
      const rows = await chunkedIn(ids, async (chunk, from, to) => {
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
  // lots is one small query; enabled whenever there is any card to show.
  const lotsQuery = useQuery({
    queryKey: ["alert-carddata-lots", userId],
    enabled: Boolean(userId) && hasCards,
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

  const costBasisByKey = useMemo(
    () => averageCostBasisUnitCentsByKey(lotsQuery.data ?? []),
    [lotsQuery.data],
  );

  const isCardDataLoading = hasCards && (cardsQuery.isLoading || soldQuery.isLoading);

  const error =
    (cardsQuery.error as Error | null) ??
    (soldQuery.error as Error | null) ??
    (historyQuery.error as Error | null) ??
    null;

  return { cardMeta, soldByKey, history, costBasisByKey, isCardDataLoading, error };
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
