import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { BILLING_PERIOD_QUERY_PREFIX, DOWNGRADE_PREVIEW_QUERY_PREFIX } from "../billingQuery";

/** What `preview_downgrade_effects()` would archive, flip public and delete. */
export type DowngradePreview = {
  binders_to_archive: number;
  private_to_flip: number;
  alerts_to_delete: number;
  binders_over_collab_cap: number;
};

export function useBillingStatus(userId: string | undefined) {
  return useQuery<string | null>({
    queryKey: [BILLING_PERIOD_QUERY_PREFIX, userId],
    enabled: Boolean(userId),
    staleTime: 300_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_subscriptions")
        .select("status")
        .eq("user_id", userId as string)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data?.status as string | undefined) ?? null;
    },
  });
}

export function useDowngradePreview(userId: string | undefined, enabled: boolean) {
  return useQuery<DowngradePreview | null>({
    queryKey: [DOWNGRADE_PREVIEW_QUERY_PREFIX, userId],
    enabled: enabled && Boolean(userId),
    staleTime: 300_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("preview_downgrade_effects", {
        p_user_id: userId as string,
      });
      if (error) throw new Error(error.message);
      return (data as DowngradePreview | null) ?? null;
    },
  });
}

/** "Jan 4". Empty string when there is no date. */
export function shortDate(iso: string | null | undefined): string {
  const t = iso ? new Date(iso) : null;
  return t && Number.isFinite(t.getTime())
    ? t.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : "";
}
