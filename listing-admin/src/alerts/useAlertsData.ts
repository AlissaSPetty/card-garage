import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { chunkedIn } from "../idChunks";
import { collectionKey } from "../useCollection";
import { useUserAlerts, type AlertSubscription } from "../useAlerts";
import { useAlertCardData } from "./useAlertCardData";
import {
  bestDealByCard,
  buildAlertRows,
  type AlertDeal,
  type AlertHistoryPoint,
  type AlertRow,
} from "./alertsModel";

/**
 * useAlertsData — the read side of the Price Alerts page's ALL tab.
 *
 * Fetches the user's alert subscriptions, then joins the card identity + market
 * data every table row needs via the shared `useAlertCardData` hook, and folds
 * it all into per-card rows with `alertsModel.buildAlertRows`.
 */

export type AlertsData = {
  singles: AlertRow[];
  sealed: AlertRow[];
  alerts: AlertSubscription[];
  /** Cost basis per `collectionKey(cardId, finish)` for editor suggestions. */
  costBasisByKey: ReadonlyMap<string, number>;
  seriesByCard: ReadonlyMap<string, AlertHistoryPoint[]>;
  /** Live BIN deal per alerted card (biggest discount) — enables "Mark sold". */
  dealByCard: ReadonlyMap<string, AlertDeal>;
  isLoading: boolean;
  error: Error | null;
};

const DEAL_SELECT =
  "pokemon_card_image_id, card_type, bin_price_cents, bin_ebay_item_id, headline_discount_pct";

type DealFinderRow = {
  pokemon_card_image_id: string;
  card_type: string;
  bin_price_cents: number;
  bin_ebay_item_id: string | null;
  /** Discount vs the lower of comp / TCGplayer — the number DealCard shows. */
  headline_discount_pct: number;
};

export function useAlertsData(userId: string | undefined): AlertsData {
  const alertsQuery = useUserAlerts(userId);
  const alerts = useMemo(() => alertsQuery.data ?? [], [alertsQuery.data]);

  const cardIds = useMemo(
    () => [...new Set(alerts.map((a) => a.pokemon_card_image_id))].sort(),
    [alerts],
  );

  const cardData = useAlertCardData(userId, cardIds);

  // Live BIN deals for the alerted cards, so a row whose card is currently a
  // deal can offer "Mark sold". market_deal_finder owns all the quality gating
  // and is anon-readable; we just scope it to the alert card ids and keep the
  // biggest-discount deal per card. Chunked/paged like every other id-list read
  // (idChunks) — an ordered unique-ish key (bin_ebay_item_id) makes it sound.
  const dealsQuery = useQuery({
    queryKey: ["alert-deals", cardIds],
    enabled: cardIds.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const rows = await chunkedIn(cardIds, async (chunk, from, to) => {
        const r = await supabase
          .from("market_deal_finder")
          .select(DEAL_SELECT)
          .in("pokemon_card_image_id", chunk)
          // Only verifiable listings: a deal with no eBay item id can't be
          // marked sold, so it must not put a (dead) button on the row — and it
          // must not out-rank a lower-discount deal that IS verifiable.
          .not("bin_ebay_item_id", "is", null)
          .order("pokemon_card_image_id")
          .order("bin_ebay_item_id")
          .range(from, to);
        if (r.error) throw new Error(r.error.message);
        return (r.data ?? []) as DealFinderRow[];
      });
      return rows;
    },
  });

  const dealByCard = useMemo<ReadonlyMap<string, AlertDeal>>(() => {
    const deals: AlertDeal[] = (dealsQuery.data ?? []).map((r) => ({
      cardId: r.pokemon_card_image_id,
      cardType: r.card_type,
      ebayItemId: r.bin_ebay_item_id,
      binPriceCents: r.bin_price_cents,
      discountPct: r.headline_discount_pct,
    }));
    return bestDealByCard(deals);
  }, [dealsQuery.data]);

  const seriesByCard = useMemo(() => {
    const map = new Map<string, AlertHistoryPoint[]>();
    for (const p of cardData.history) {
      const list = map.get(p.cardId);
      if (list) list.push(p);
      else map.set(p.cardId, [p]);
    }
    return map;
  }, [cardData.history]);

  const { singles, sealed } = useMemo(
    () => buildAlertRows(alerts, cardData.cardMeta, cardData.soldByKey, cardData.history),
    [alerts, cardData.cardMeta, cardData.soldByKey, cardData.history],
  );

  const isLoading = alertsQuery.isLoading || cardData.isCardDataLoading;

  const error = (alertsQuery.error as Error | null) ?? cardData.error ?? null;

  return {
    singles,
    sealed,
    alerts,
    costBasisByKey: cardData.costBasisByKey,
    seriesByCard,
    dealByCard,
    isLoading,
    error,
  };
}

/** Cost-basis lookup key for a card + finish, matching collectionKey(). */
export function costBasisKey(cardId: string, finish: string): string {
  return collectionKey(cardId, finish);
}
