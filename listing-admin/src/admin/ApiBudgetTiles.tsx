import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { budgetTone, formatBudget, sumBudgetRows, utcDay, type BudgetRow } from "./apiBudgets";
import { LoadError, useLoadError } from "./LoadError";
import { useNow } from "./useNow";

const BUDGETS = [
  { table: "ppt_api_budget", label: "PPT credits", columns: "calls_used, daily_cap" },
  { table: "pricecharting_api_budget", label: "PriceCharting calls", columns: "calls_used, daily_cap" },
  { table: "sold_fetch_budget", label: "Sold-fetch calls", columns: "calls_used, daily_cap, tokens_available" },
  { table: "browse_getitem_budget", label: "Browse getItem calls", columns: "calls_used, daily_cap" },
] as const;

/** Each tile loads on its own, so one failing table marks only itself. */
function BudgetTile({ table, label, columns, day }: (typeof BUDGETS)[number] & { day: string }) {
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
  const budget = query.data ? sumBudgetRows(query.data) : null;
  const tone = budget && budgetTone(budget.calls_used, budget.daily_cap);

  return (
    <div className="admin-stat">
      <LoadError error={error} />
      {(query.data || !error) && (
        <span className={`admin-stat-value${tone ? ` admin-stat-value--${tone}` : ""}`}>
          {!query.data
            ? "Loading…"
            : !budget
              ? "No calls yet"
              : formatBudget(budget.calls_used, budget.daily_cap) +
                (budget.tokens_available != null
                  ? ` · ${budget.tokens_available.toLocaleString("en-US")} tokens left`
                  : "")}
        </span>
      )}
      <span className="admin-stat-label">{label}</span>
    </div>
  );
}

export default function ApiBudgetTiles() {
  const day = utcDay(useNow());
  return (
    <div className="admin-stat-row">
      {BUDGETS.map((b) => (
        <BudgetTile key={b.table} {...b} day={day} />
      ))}
    </div>
  );
}
