import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { chunkedIn } from "../idChunks";
import { collectionKey } from "../useCollection";
import { useUserAlerts, type AlertSubscription } from "../useAlerts";
import { GRADED_SUMMARY_SELECT, gradedDisplayPriceCents, type GradedSummaryRow } from "../gradedSummaries";
import { useAlertCardData } from "./useAlertCardData";
import { buildAlertRows, type AlertRow } from "./alertsModel";

/**
 * The read side of the alerts page: the user's subscriptions joined with card
 * identity and market data into one row per card (alertsModel.buildAlertRows).
 */

export type AlertsData = {
  singles: AlertRow[];
  sealed: AlertRow[];
  alerts: AlertSubscription[];
  /** Current price per `gradedKey`, for cards with graded alerts. */
  gradedCents: ReadonlyMap<string, number>;
  isLoading: boolean;
  error: Error | null;
  retry: () => void;
};

export function gradedKey(cardId: string, company: string, grade: string): string {
  return `${cardId}::${company}::${grade}`;
}

export function useAlertsData(userId: string | undefined): AlertsData {
  const alertsQuery = useUserAlerts(userId);
  const alerts = useMemo(() => alertsQuery.data ?? [], [alertsQuery.data]);

  const cardIds = useMemo(
    () => [...new Set(alerts.map((a) => a.pokemon_card_image_id))].sort(),
    [alerts],
  );
  const cardData = useAlertCardData(userId, cardIds);

  const gradedIds = useMemo(
    () => [...new Set(alerts.filter((a) => a.grading_company != null).map((a) => a.pokemon_card_image_id))].sort(),
    [alerts],
  );
  const gradedQuery = useQuery({
    queryKey: ["alert-carddata-graded", gradedIds],
    enabled: gradedIds.length > 0,
    queryFn: async () =>
      (await chunkedIn(gradedIds, async (chunk, from, to) => {
        const r = await supabase
          .from("graded_card_sold_summaries")
          .select(`pokemon_card_image_id, ${GRADED_SUMMARY_SELECT}`)
          .in("pokemon_card_image_id", chunk)
          .order("pokemon_card_image_id")
          .order("grading_company")
          .order("grade")
          .range(from, to);
        if (r.error) throw new Error(r.error.message);
        return r.data ?? [];
      })) as unknown as (GradedSummaryRow & { pokemon_card_image_id: string })[],
  });
  const gradedCents = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of gradedQuery.data ?? []) {
      const cents = gradedDisplayPriceCents(g);
      if (cents != null) map.set(gradedKey(g.pokemon_card_image_id, g.grading_company, g.grade), cents);
    }
    return map;
  }, [gradedQuery.data]);

  const { singles, sealed } = useMemo(
    () => buildAlertRows(alerts, cardData.cardMeta, cardData.soldByKey, cardData.history),
    [alerts, cardData.cardMeta, cardData.soldByKey, cardData.history],
  );

  const { refetch } = alertsQuery;
  const retry = useCallback(() => void refetch(), [refetch]);

  return {
    singles,
    sealed,
    alerts,
    gradedCents,
    isLoading: alertsQuery.isLoading || cardData.isCardDataLoading,
    error: (alertsQuery.error as Error | null) ?? cardData.error ?? null,
    retry,
  };
}

/** Cost-basis lookup key for a card + finish, matching collectionKey(). */
export function costBasisKey(cardId: string, finish: string): string {
  return collectionKey(cardId, finish);
}
