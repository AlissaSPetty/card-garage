import { useMemo } from "react";
import { useUserAlerts } from "../useAlerts";
import { useWatchlist } from "../useWatchlist";
import { useAlertCardData } from "./useAlertCardData";
import { buildAlertRows, type AlertRow } from "./alertsModel";

/**
 * useWishlistData — the read side of the Price Alerts page's WISHLIST tab.
 *
 * The wishlist is the user's watchlist (the card-detail star / `watchlist`
 * table). Every watched card renders a table row so the user can add a price
 * alert inline; a watched card that already carries alerts shows them as chips.
 *
 * Rows are the same `AlertRow` shape as the ALL tab, so `AlertsTable` renders
 * both — a watched-but-unalerted card comes back with an empty chip list, i.e.
 * just the "+ ADD" affordance. `buildAlertRows`'s `extraCardIds` seeds those
 * alert-less rows; the alert list is scoped to watched cards so an alerted card
 * the user is NOT watching doesn't leak into this tab.
 */

export type WishlistData = {
  singles: AlertRow[];
  sealed: AlertRow[];
  watchedCount: number;
  costBasisByKey: ReadonlyMap<string, number>;
  isLoading: boolean;
  error: Error | null;
};

export function useWishlistData(userId: string | undefined): WishlistData {
  const watchlistQuery = useWatchlist(userId);
  const alertsQuery = useUserAlerts(userId);

  const watchedIds = useMemo(
    () => [...(watchlistQuery.data ?? [])].sort(),
    [watchlistQuery.data],
  );
  const watchedSet = useMemo(() => new Set(watchedIds), [watchedIds]);

  const alertsOnWatched = useMemo(
    () => (alertsQuery.data ?? []).filter((a) => watchedSet.has(a.pokemon_card_image_id)),
    [alertsQuery.data, watchedSet],
  );

  const cardData = useAlertCardData(userId, watchedIds);

  const { singles, sealed } = useMemo(
    () =>
      buildAlertRows(
        alertsOnWatched,
        cardData.cardMeta,
        cardData.soldByKey,
        cardData.history,
        watchedIds,
      ),
    [alertsOnWatched, cardData.cardMeta, cardData.soldByKey, cardData.history, watchedIds],
  );

  const isLoading =
    watchlistQuery.isLoading || alertsQuery.isLoading || cardData.isCardDataLoading;

  const error =
    (watchlistQuery.error as Error | null) ??
    (alertsQuery.error as Error | null) ??
    cardData.error ??
    null;

  return {
    singles,
    sealed,
    watchedCount: watchedIds.length,
    costBasisByKey: cardData.costBasisByKey,
    isLoading,
    error,
  };
}
