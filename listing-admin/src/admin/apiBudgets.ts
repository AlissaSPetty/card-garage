/** Daily API budget math for /admin. Pure. Budget days are UTC. */

export { utcDay } from "./healthDigest";

export type BudgetRow = { calls_used: number; daily_cap: number; tokens_available?: number | null };

/** PPT keeps one row per bucket per day; the others keep one. Null when there are none. */
export function sumBudgetRows(rows: BudgetRow[]): BudgetRow | null {
  if (rows.length === 0) return null;
  const tokens = rows.map((r) => r.tokens_available).filter((t): t is number => t != null);
  return {
    calls_used: rows.reduce((sum, r) => sum + r.calls_used, 0),
    daily_cap: rows.reduce((sum, r) => sum + r.daily_cap, 0),
    tokens_available: tokens.length ? tokens.reduce((a, b) => a + b, 0) : null,
  };
}

export function budgetTone(used: number, cap: number): "good" | "warn" | "errors" | null {
  if (cap <= 0) return null;
  const share = used / cap;
  if (share >= 0.9) return "errors";
  return share >= 0.7 ? "warn" : "good";
}

/** "5,774 / 10,500 (55%)" */
export function formatBudget(used: number, cap: number): string {
  const amounts = `${used.toLocaleString("en-US")} / ${cap.toLocaleString("en-US")}`;
  return cap > 0 ? `${amounts} (${Math.round((used / cap) * 100)}%)` : amounts;
}
