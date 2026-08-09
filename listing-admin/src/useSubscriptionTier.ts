import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { BILLING_QUERY_PREFIX } from "./billingQuery";
import { normalizeTier, type SubscriptionTier } from "./tierConfig";

/**
 * MVP-03: the signed-in user's billing tier for UI gating. Shares the
 * [BILLING_QUERY_PREFIX, userId] cache key with the Settings Plan & billing
 * section / CollectionPage's tier gate (already excluded from IDB persistence in
 * main.tsx), selecting just `tier` like CollectionPage does. Fail-closed:
 * "free" until the row resolves — use `tierReady` to avoid flashing the
 * locked state at paid users while the query is in flight.
 *
 * Server enforcement is the real gate (migration 20260807000000); this hook
 * only decides what the UI renders.
 */
export function useSubscriptionTier(userId: string | undefined): {
  tier: SubscriptionTier;
  tierReady: boolean;
} {
  const { data, isPending } = useQuery<{ tier: string } | null>({
    queryKey: [BILLING_QUERY_PREFIX, userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_subscriptions")
        .select("tier")
        .eq("user_id", userId as string)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });

  return {
    tier: normalizeTier(data?.tier),
    tierReady: !userId || !isPending,
  };
}
