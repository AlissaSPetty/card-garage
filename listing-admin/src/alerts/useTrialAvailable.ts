import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { BILLING_QUERY_PREFIX } from "../billingQuery";

/**
 * True only for someone who has never subscribed (the same flag checkout uses to
 * grant a trial). False while unknown, so a trial is never promised by mistake.
 */
export function useTrialAvailable(userId: string | undefined): boolean {
  const { data } = useQuery({
    // Under the billing prefix so it is never persisted to IndexedDB.
    queryKey: [BILLING_QUERY_PREFIX, userId, "trial"],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_subscriptions")
        .select("had_paid_subscription")
        .eq("user_id", userId as string)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.had_paid_subscription === true;
    },
  });
  return data === false;
}
