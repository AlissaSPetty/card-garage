import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * The header bell's number: the user's alerts that have fired (there is no
 * unread state in the schema). Fails soft to 0, since a badge is only chrome.
 */

const ALERTS_BADGE_PREFIX = "header-badge-alerts";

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
