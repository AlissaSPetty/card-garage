import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/**
 * Nav badge counts for the global SiteHeader.
 *
 * - Deals badge: active BIN listings under comp, capped at DEALS_BADGE_CAP —
 *   a bounded row read of the public `market_deal_finder` view (anon-readable
 *   by design), never a full count. Cached loosely; the number only needs to
 *   be roughly current.
 * - Alerts badge: the signed-in user's alert_subscriptions that have fired
 *   (`last_triggered_at` set). There is no per-notification "unread" concept in
 *   the schema, so "triggered" is the honest available signal for the dot/count.
 *
 * Both fail soft to 0 (a badge is chrome, never worth surfacing an error), and
 * both hide at 0 in the header per the design's zero-state rule.
 */

const DEALS_BADGE_KEY = ["header-badge", "deals"] as const;
const ALERTS_BADGE_PREFIX = "header-badge-alerts";
/** One past the header's "99+" display cap — see useDealsBadgeCount. */
export const DEALS_BADGE_CAP = 100;

export function useDealsBadgeCount(): number {
  const { data } = useQuery<number>({
    queryKey: DEALS_BADGE_KEY,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      // Bounded read, NOT a count (2026-12-20). `count: "exact"` over the
      // whole view (5-table join + per-row lateral fns) hit the anon 8 s
      // statement_timeout (57014) on EVERY page load in prod — the badge always
      // fell back to 0 while holding a pooled connection for 8 s during the
      // home page's critical path. `count: "planned"` timed out too. The
      // header renders anything over 99 as "99+" (SiteHeader badgeText), so
      // the first DEALS_BADGE_CAP rows carry exactly the information the badge
      // can show; an unordered LIMIT lets Postgres stop early (~0.4 s live).
      const { data, error } = await supabase
        .from("market_deal_finder")
        .select("pokemon_card_image_id")
        .limit(DEALS_BADGE_CAP);
      if (error) return 0;
      return data?.length ?? 0;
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
