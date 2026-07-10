import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * POST-04 sold-threshold + POST-05 hot-mover-entry alert hooks. Mirrors the
 * useCollection.ts shape: one cache entry per user, optimistic create/delete
 * via RPC-free direct table writes (RLS already scopes everything to the
 * caller's own rows).
 */

export const USER_ALERTS_QUERY_PREFIX = "user-alerts";

export function userAlertsQueryKey(userId: string) {
  return [USER_ALERTS_QUERY_PREFIX, userId] as const;
}

export type AlertKind =
  | "sold_above"
  | "sold_below"
  | "hot_mover_enter"
  | "graded_sold_above"
  | "graded_sold_below";

export type AlertSubscription = {
  id: string;
  pokemon_card_image_id: string;
  card_type: string;
  alert_kind: AlertKind;
  threshold_cents: number | null;
  /** Set only on graded_sold_above/graded_sold_below rows. */
  grading_company: string | null;
  grade: string | null;
  last_triggered_at: string | null;
  created_at: string;
};

const ALERT_SELECT =
  "id, pokemon_card_image_id, card_type, alert_kind, threshold_cents, grading_company, grade, last_triggered_at, created_at";

export async function fetchUserAlerts(userId: string): Promise<AlertSubscription[]> {
  const { data, error } = await supabase
    .from("alert_subscriptions")
    .select(ALERT_SELECT)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as AlertSubscription[];
}

export function useUserAlerts(userId: string | undefined) {
  return useQuery({
    queryKey: userAlertsQueryKey(userId ?? "anonymous"),
    queryFn: () => fetchUserAlerts(userId as string),
    enabled: Boolean(userId),
  });
}

export type CreateAlertVars = {
  cardId: string;
  cardType: string;
  alertKind: AlertKind;
  /** Required for sold/graded threshold kinds; omit for hot_mover_enter. */
  thresholdCents?: number;
  /** Required (with grade) for graded kinds; omit otherwise. */
  gradingCompany?: string;
  grade?: string;
};

export function useCreateAlert(userId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation<AlertSubscription, Error, CreateAlertVars>({
    mutationFn: async ({ cardId, cardType, alertKind, thresholdCents, gradingCompany, grade }) => {
      if (!userId) throw new Error("Not signed in");
      const { data, error } = await supabase
        .from("alert_subscriptions")
        .insert({
          user_id: userId,
          pokemon_card_image_id: cardId,
          card_type: cardType,
          alert_kind: alertKind,
          threshold_cents: thresholdCents ?? null,
          grading_company: gradingCompany ?? null,
          grade: grade ?? null,
        })
        .select(ALERT_SELECT)
        .single();
      if (error) throw new Error(error.message);
      return data as AlertSubscription;
    },
    onSuccess: () => {
      if (!userId) return;
      void queryClient.invalidateQueries({ queryKey: userAlertsQueryKey(userId) });
    },
  });
}

export function findHotMoverAlert(
  alerts: AlertSubscription[] | undefined,
  cardId: string,
): AlertSubscription | undefined {
  return alerts?.find((a) => a.alert_kind === "hot_mover_enter" && a.pokemon_card_image_id === cardId);
}

export function useDeleteAlert(userId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, { alertId: string }>({
    mutationFn: async ({ alertId }) => {
      const { error } = await supabase.from("alert_subscriptions").delete().eq("id", alertId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      if (!userId) return;
      void queryClient.invalidateQueries({ queryKey: userAlertsQueryKey(userId) });
    },
  });
}
