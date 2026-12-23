import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { sumBudgetRows, utcDay, type BudgetRow } from "./apiBudgets";
import { useLoadError } from "./LoadError";
import { useNow } from "./useNow";

const BUDGETS = [
  { table: "ppt_api_budget", label: "PPT credits", columns: "calls_used, daily_cap" },
  { table: "pricecharting_api_budget", label: "PriceCharting calls", columns: "calls_used, daily_cap" },
  { table: "sold_fetch_budget", label: "Sold-fetch calls", columns: "calls_used, daily_cap, tokens_available" },
  { table: "browse_getitem_budget", label: "Browse getItem calls", columns: "calls_used, daily_cap" },
] as const;

export type BudgetState = {
  label: string;
  /** undefined until loaded; null when there were no calls yet today. */
  budget: BudgetRow | null | undefined;
  error: unknown;
};

function useBudget({ table, label, columns }: (typeof BUDGETS)[number], day: string): BudgetState {
  const query = useQuery({
    queryKey: ["admin-api-budget-v2", table, day],
    queryFn: async () => {
      // A list, never maybeSingle(): PPT has two rows a day, which errors there.
      const { data, error } = await supabase.from(table).select(columns).eq("day_utc", day);
      if (error) throw error;
      return (data ?? []) as unknown as BudgetRow[];
    },
    refetchInterval: 60_000,
  });
  const error = useLoadError(query);
  return { label, budget: query.data && sumBudgetRows(query.data), error };
}

/** Today's (UTC) API budgets. Each loads on its own, so one failing table marks only itself. */
export function useApiBudgets(): BudgetState[] {
  const day = utcDay(useNow());
  // BUDGETS is a constant, so the hook order never changes.
  return BUDGETS.map((b) => useBudget(b, day));
}
