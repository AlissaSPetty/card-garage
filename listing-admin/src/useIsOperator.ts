import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

export const IS_OPERATOR_QUERY_PREFIX = "is-operator";

/**
 * Reads profiles.is_operator for the signed-in user. RLS lets a user read
 * only their own row, and the server-side gate is the real enforcement
 * (operator-scoped policies + view predicates from migration
 * 20260702120000) — this hook exists purely so the UI doesn't render an
 * admin surface that would come back empty.
 *
 * Exclude IS_OPERATOR_QUERY_PREFIX from IDB persistence in main.tsx (same
 * treatment as BILLING_QUERY_PREFIX) so a revoked operator doesn't keep a
 * cached `true` across sessions.
 */
export function useIsOperator(userId: string | undefined) {
  const { data, isPending } = useQuery({
    queryKey: [IS_OPERATOR_QUERY_PREFIX, userId],
    enabled: Boolean(userId),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("is_operator")
        .eq("id", userId as string)
        .maybeSingle();
      if (error) throw error;
      return data?.is_operator === true;
    },
  });

  return {
    isOperator: data === true,
    /** true once the flag has resolved (or there is no user to resolve). */
    isOperatorReady: !userId || !isPending,
  };
}
