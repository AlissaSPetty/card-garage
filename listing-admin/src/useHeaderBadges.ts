import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * Nav badge counts for the global SiteHeader.
 *
 * - Deals badge: total active BIN listings under comp — a head/count read of
 *   the public `market_deal_finder` view (anon-readable by design). Cached
 *   loosely; the number only needs to be roughly current.
 * - Alerts badge: the signed-in user's alert_subscriptions that have fired
 *   (`last_triggered_at` set). There is no per-notification "unread" concept in
 *   the schema, so "triggered" is the honest available signal for the dot/count.
 *
 * Both fail soft to 0 (a badge is chrome, never worth surfacing an error), and
 * both hide at 0 in the header per the design's zero-state rule.
 */

const DEALS_BADGE_KEY = ["header-badge", "deals"] as const;
const ALERTS_BADGE_PREFIX = "header-badge-alerts";

export function useDealsBadgeCount(): number {
  const { data } = useQuery<number>({
    queryKey: DEALS_BADGE_KEY,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("market_deal_finder")
        .select("*", { count: "exact", head: true });
      if (error) return 0;
      return count ?? 0;
    },
  });
  return data ?? 0;
}

export function useAlertsBadgeCount(userId: string | undefined): number {
  const { data } = useQuery<number>({
    queryKey: [ALERTS_BADGE_PREFIX, userId],
    enabled: Boolean(userId),
    staleTime: 60 * 1000,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("alert_subscriptions")
        .select("*", { count: "exact", head: true })
        .eq("user_id", userId as string)
        .not("last_triggered_at", "is", null);
      if (error) return 0;
      return count ?? 0;
    },
  });
  return data ?? 0;
}
