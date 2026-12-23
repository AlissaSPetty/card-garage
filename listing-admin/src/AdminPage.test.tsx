import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminPage from "./AdminPage";

/**
 * /admin as a whole: the digest leads, the budget and freshness numbers are
 * right, and one failing table never blanks or misreports another.
 */

type Reply = { data: unknown; error: unknown; count?: number | null };
const state = vi.hoisted(() => ({
  replies: {} as Record<string, unknown>,
  hang: new Set<string>(),
  budgetDays: [] as string[],
}));

vi.mock("./SoldCompOutlierPanel", () => ({ default: () => <section>outlier-panel</section> }));
vi.mock("./SealedMsrpPanel", () => ({ default: () => <section>msrp-panel</section> }));
vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      const settled = state.hang.has(table)
        ? new Promise(() => {})
        : Promise.resolve(state.replies[table] ?? { data: [], error: null, count: 0 });
      const proxy: unknown = new Proxy(settled, {
        get(target, prop) {
          if (prop === "then" || prop === "catch" || prop === "finally") {
            return (target as never as Record<string, () => void>)[prop as string]!.bind(target);
          }
          return (...args: unknown[]) => {
            if (prop === "eq" && args[0] === "day_utc") state.budgetDays.push(`${table} ${String(args[1])}`);
            return proxy;
          };
        },
      });
      return proxy;
    },
  },
}));

const ok = (data: unknown, count: number | null = null): Reply => ({ data, error: null, count });
const NOW = "2026-12-22T15:00:00Z";

let client: QueryClient;
function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AdminPage session={{} as never} theme="light" setTheme={() => {}} onSignOut={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const tile = (label: string) => screen.getByText(label).closest<HTMLElement>(".admin-stat")!;
const settle = () => waitFor(() => expect(client.isFetching()).toBe(0));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(NOW));
  state.hang.clear();
  state.budgetDays = [];
  state.replies = {
    data_health_digest: ok([{ day_utc: "2026-12-22", ran_at: "2026-12-22T13:00:00Z", healthy: true, issue_count: 0, issues: [] }]),
    listing_catalog_meta: ok({ tcgcsv_catalog_generation: 7, tcgcsv_ingest_running: false, updated_at: NOW }),
    market_sold_fetch_health: ok({ runs_24h: 9, items_dequeued: 9, processed: 9, empty_results: 0, errors: 0, time_budget_hits: 0, api_budget_hits: 0, last_run_at: NOW }),
    market_sold_queue_depth: ok({ queued_total: 0, queued_ready: 0, queued_leased: 0, oldest_ready_enqueued_at: null, stuck_at_attempt_cap: 0, dead_letter_total: 0 }),
    admin_observed_coverage: ok({ events_30d: 5, qty_delta_30d: 5, cards_with_events_30d: 4 }),
    market_observed_sold_summary: ok(null, 3),
    admin_sold_guard_rejection_summary: ok(null),
    admin_sold_source_summary: ok([
      { source: "pricecharting", total: 12781, fresh_7d: 8548, aging_21d: 3636, stale_21d: 597, empty_placeholders: 0, priced_stale_21d: 597, most_recent_updated_at: NOW },
      { source: "legacy", total: 9922, fresh_7d: 220, aging_21d: 144, stale_21d: 9558, empty_placeholders: 9920, priced_stale_21d: 2, most_recent_updated_at: null },
    ]),
    ppt_api_budget: ok([{ calls_used: 150, daily_cap: 2500 }, { calls_used: 5624, daily_cap: 8000 }]),
    pricecharting_api_budget: ok([{ calls_used: 14100, daily_cap: 15000 }]),
    sold_fetch_budget: ok([{ calls_used: 3700, daily_cap: 5000, tokens_available: 1300 }]),
    browse_getitem_budget: ok([]),
  };
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe("AdminPage", () => {
  it("opens with the health digest", async () => {
    open();
    await screen.findByText("Healthy");
    expect(screen.getAllByRole("heading", { level: 2 })[0]).toHaveTextContent("Health");
    expect(document.querySelector("section")).toHaveClass("admin-digest");
  });

  it("sums PPT's two rows and shows PriceCharting (AC-1.5, AC-1.6)", async () => {
    open();
    expect(await screen.findByText("5,774 / 10,500 (55%)")).toHaveClass("admin-stat-value--good");
    expect(within(tile("PriceCharting calls")).getByText("14,100 / 15,000 (94%)")).toHaveClass("admin-stat-value--errors");
    expect(within(tile("Sold-fetch calls")).getByText("3,700 / 5,000 (74%) · 1,300 tokens left")).toHaveClass("admin-stat-value--warn");
    expect(tile("Browse getItem calls")).toHaveTextContent("No calls yet");
  });

  it("says a budget is loading, not unused, before the first answer", () => {
    state.hang.add("ppt_api_budget");
    open();
    expect(tile("PPT credits")).toHaveTextContent("Loading…");
    expect(tile("PPT credits")).not.toHaveTextContent("No calls yet");
  });

  it("leaves rows with no sold data out of freshness (BR-1.8)", async () => {
    open();
    await screen.findByText("No sold data found");
    expect(tile("priced comps")).toHaveTextContent("12,781");
    expect(tile("fresh (≤7d)")).toHaveTextContent("8,548 (67%)");
    expect(tile("empty (no data found)")).toHaveTextContent("9,920");
  });

  it.each([
    ["data_health_digest", "Health"],
    ["ingest_run_log", "Ingest Run Log"],
    ["market_sold_fetch_health", "Sold Comps Worker"],
    ["market_sold_queue_depth", "Sold Comps Worker"],
    ["market_sold_error_reasons", "Sold Comps Worker"],
    ["tcgcsv_ingest_failed_groups", "Failed Catalog Groups"],
    ["listing_catalog_meta", "Ingest Health"],
    ["admin_sold_source_summary", "Sold Comp Data Freshness"],
    ["ppt_api_budget", "PPT credits"],
    ["pricecharting_api_budget", "PriceCharting calls"],
    ["sold_fetch_budget", "Sold-fetch calls"],
    ["browse_getitem_budget", "Browse getItem calls"],
    ["market_sold_finish_dead_letter", "Dead Letters"],
    ["admin_observed_coverage", "Observed Sales Coverage"],
    ["market_observed_sold_summary", "Observed Sales Coverage"],
    ["catalog_ingest_anomalies", "Catalog Ingest Anomalies"],
    ["admin_sold_guard_rejection_summary", "Sold Write-Guard Rejections"],
    ["admin_sold_guard_rejection_breakdown", "Sold Write-Guard Rejections"],
    ["admin_sold_guard_rejection_daily", "Sold Write-Guard Rejections"],
    ["sold_comp_guard_rejections", "Sold Write-Guard Rejections"],
    ["cron_http_errors", "Cron HTTP Errors"],
  ])("shows one error in its own section, and everything else, when %s fails (AC-1.7)", async (table, place) => {
    state.replies[table] = { data: null, error: { message: "boom" }, count: null };
    open();
    await settle();
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((a) => a.textContent)).toEqual(["Couldn't load this: boom"]);
    expect(alerts[0].closest(".admin-stat, section, header")).toHaveTextContent(place);
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.getByText("outlier-panel")).toBeInTheDocument();
    if (table !== "data_health_digest") expect(screen.getByText("Healthy")).toBeInTheDocument();
    if (table !== "ppt_api_budget") expect(screen.getByText("5,774 / 10,500 (55%)")).toBeInTheDocument();
  });

  it("keeps the last numbers under the error when a refresh fails", async () => {
    open();
    await screen.findByText("5,774 / 10,500 (55%)");
    await settle();
    state.replies.ppt_api_budget = state.replies.admin_sold_source_summary = { data: null, error: { message: "boom" } };
    await act(() => client.refetchQueries());
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    expect(tile("PPT credits")).toHaveTextContent("Couldn't load this: boom5,774 / 10,500 (55%)");
    expect(tile("priced comps")).toHaveTextContent("12,781");
  });

  it.each([
    ["an empty error message", { data: null, error: { message: "" }, count: null }, "no details from the server"],
    ["no count at all", { data: null, error: null, count: null }, "count missing"],
  ])("doesn't show 0 usable cards for %s", async (_name, reply, message) => {
    state.replies.market_observed_sold_summary = reply;
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(`Couldn't load this: ${message}`);
    expect(screen.queryByText(/cards usable/)).toBeNull();
  });

  it("asks for the new day's budgets after midnight UTC (AC-1.8)", async () => {
    vi.setSystemTime(new Date("2026-12-22T23:59:30Z"));
    open();
    await screen.findByText("5,774 / 10,500 (55%)");
    expect(new Set(state.budgetDays.map((d) => d.split(" ")[1]))).toEqual(new Set(["2026-12-22"]));
    state.budgetDays = [];
    state.replies.ppt_api_budget = ok([]);
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    await settle();
    expect(state.budgetDays).toContain("ppt_api_budget 2026-12-23");
    expect(tile("PPT credits")).toHaveTextContent("No calls yet");
  });
});
