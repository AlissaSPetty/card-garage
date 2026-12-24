import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminPage from "./AdminPage";

/**
 * /admin as a whole: three tabs, only the active one mounted. On Health the digest leads, the pipeline table follows, and one failing table never blanks or misreports another.
 */

type Reply = { data: unknown; error: unknown; count?: number | null };
const state = vi.hoisted(() => ({
  replies: {} as Record<string, unknown>,
  hang: new Set<string>(),
  budgetDays: [] as string[],
  tables: new Set<string>(),
  selects: [] as string[],
}));

vi.mock("./SoldCompOutlierPanel", () => ({
  OUTLIER_ROWS_KEY: "admin-sold-comp-outliers",
  default: () => <section>outlier-panel</section>,
}));
vi.mock("./SealedMsrpPanel", () => ({ default: () => <section>msrp-panel</section> }));
vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      state.tables.add(table);
      const settled = state.hang.has(table)
        ? new Promise(() => {})
        : Promise.resolve(state.replies[table] ?? { data: [], error: null, count: 0 });
      const proxy: unknown = new Proxy(settled, {
        get(target, prop) {
          if (prop === "then" || prop === "catch" || prop === "finally") {
            return (target as never as Record<string, () => void>)[prop as string]!.bind(target);
          }
          return (...args: unknown[]) => {
            if (prop === "select") state.selects.push(`${table} ${JSON.stringify(args[1] ?? {})}`);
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
let goBack: () => void;
function Where() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  goBack = () => navigate(-1);
  return <output data-testid="url">{pathname + search}</output>;
}
function open(url = "/admin") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Where />
        <AdminPage session={{} as never} theme="light" setTheme={() => {}} onSignOut={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const row = (stage: string) => screen.getByRole("rowheader", { name: stage }).closest("tr")!;
const budget = (label: string) =>
  within(row("API budgets")).getAllByRole("listitem").find((li) => li.textContent?.startsWith(label))!;
const settle = () => waitFor(() => expect(client.isFetching()).toBe(0));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(NOW));
  state.hang.clear();
  state.budgetDays = [];
  state.tables.clear();
  state.selects = [];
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
    expect([...document.querySelectorAll("section")].slice(0, 2).map((el) => el.className)).toEqual(["admin-digest", "admin-pipe"]);
  });

  it("keeps the sections in order, and closed ones request nothing", async () => {
    state.replies.cron_http_errors = ok([{ job_name: "job-a", status_code: 500, response: "x", detected_at: NOW }], 1);
    state.replies.tcgcsv_ingest_failed_groups = ok([{ group_id: 1, name: "Set A", attempts: 1, max_attempts: 5, last_attempt_at: NOW, last_error: "x", acknowledged_at: null, acknowledged_error: null }]);
    open();
    await settle();
    expect([...document.querySelectorAll("section")].map((el) => el.querySelector("h2")?.textContent ?? el.textContent)).toEqual([
      "Health",
      "Pipeline",
      "Failed scheduled jobs, last 7 days",
      "Failed Catalog Groups1",
      "Refused sold prices",
      "Ingest runs: 0 failed in 7 days",
    ]);
    expect(state.tables).not.toContain("sold_comp_guard_rejections");
  });

  const selectedTab = () => screen.getByRole("tab", { selected: true }).textContent;
  const url = () => screen.getByTestId("url").textContent;

  it.each([
    ["/admin", "Health"],
    ["/admin?tab=health", "Health"],
    ["/admin?tab=nope", "Health"],
    ["/admin?tab=review", "Review"],
    ["/admin?tab=catalog", "Catalog"],
  ])("opens %s on %s (BR-3.1)", async (at, tab) => {
    open(at);
    await settle();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Admin");
    expect(selectedTab()).toBe(tab);
  });

  it("keeps the tab in the URL, and Back returns to the one before (AC-3.1)", async () => {
    open("/admin?x=1");
    fireEvent.click(screen.getByRole("tab", { name: "Review" }));
    expect(url()).toBe("/admin?x=1&tab=review");
    expect(screen.getByText("outlier-panel")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Review" })); // no second history entry
    fireEvent.keyDown(screen.getByRole("tab", { name: "Review" }), { key: "ArrowRight" });
    expect(url()).toBe("/admin?x=1&tab=catalog");
    act(() => goBack());
    expect(selectedTab()).toBe("Review");
    act(() => goBack());
    expect(selectedTab()).toBe("Health");
    fireEvent.click(screen.getByRole("tab", { name: "Catalog" }));
    fireEvent.click(screen.getByRole("tab", { name: "Health" }));
    expect(url()).toBe("/admin?x=1");
    await settle();
  });

  it("requests nothing from the other tabs on Health, and outliers only as a count (AC-3.2)", async () => {
    open();
    await settle();
    expect(screen.queryByText(/outlier-panel|msrp-panel|Searches that found nothing/)).toBeNull();
    expect(state.tables).not.toContain("admin_search_zero_results");
    expect(state.selects.filter((s) => s.startsWith("admin_sold_comp_outlier"))).toEqual([
      'admin_sold_comp_outliers {"count":"exact","head":true}',
    ]);
  });

  it("mounts only the active tab's sections", async () => {
    open("/admin?tab=catalog");
    await settle();
    expect([...document.querySelectorAll("section")].map((el) => el.querySelector("h2")?.textContent ?? el.textContent)).toEqual([
      "Searches that found nothing",
      "msrp-panel",
    ]);
    expect([...state.tables].sort()).toEqual(["admin_search_zero_results", "admin_sold_comp_outliers"]);
  });

  it.each<[string, Reply, string]>([
    ["131 left", ok(null, 131), "Review 131 to review"],
    ["none left", ok(null, 0), "Review"],
    ["an error", { data: null, error: { message: "boom" }, count: null }, "Review"],
    ["no count", ok(null, null), "Review"],
  ])("badges Review with %s (BR-3.3)", async (_why, reply, text) => {
    state.replies.admin_sold_comp_outliers = reply;
    open();
    await settle();
    await waitFor(() => expect(screen.getAllByRole("tab")[1].textContent).toBe(text));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves out cron errors and failed groups when there are none (AC-2.4)", async () => {
    open();
    await settle();
    expect(screen.queryByText(/Failed scheduled jobs|Failed Catalog Groups/)).toBeNull();
  });

  it("no longer shows or requests anomalies and dead letters (D3, D4)", async () => {
    open();
    await settle();
    expect(screen.queryByText(/Dead Letters|Catalog Ingest Anomalies|API Budgets \(today\)|Data Freshness/)).toBeNull();
    expect(state.tables).not.toContain("market_sold_finish_dead_letter");
    expect(state.tables).not.toContain("catalog_ingest_anomalies");
  });

  it("sums PPT's two rows and shows PriceCharting (AC-1.5, AC-1.6)", async () => {
    open();
    expect(await screen.findByText("5,774 / 10,500 (55%)")).toHaveClass("admin-stat-value--good");
    expect(within(budget("PriceCharting calls")).getByText("14,100 / 15,000 (94%)")).toHaveClass("admin-stat-value--errors");
    expect(within(budget("Sold-fetch calls")).getByText("3,700 / 5,000 (74%)")).toHaveClass("admin-stat-value--warn");
    expect(budget("Sold-fetch calls")).toHaveTextContent("· 1,300 tokens left");
    expect(budget("Browse getItem calls")).toHaveTextContent("none yet");
  });

  it("says a budget is loading, not unused, before the first answer", () => {
    state.hang.add("ppt_api_budget");
    open();
    expect(budget("PPT credits")).toHaveTextContent("Loading…");
    expect(budget("PPT credits")).not.toHaveTextContent("none yet");
  });

  it("leaves rows with no sold data out of the priced count and stale share (BR-1.8)", async () => {
    open();
    await settle();
    expect(row("Sold prices")).toHaveTextContent("12,781 priced comps · 5% stale (over 21 days)");
  });

  it.each([
    ["data_health_digest", ["Health", "Deal coverage"]],
    ["ingest_run_log", ["Catalog", "Ingest runs"]],
    ["market_sold_fetch_health", ["Sold worker"]],
    ["market_sold_queue_depth", ["Sold worker"]],
    ["market_sold_error_reasons", ["Sold worker"]],
    ["tcgcsv_ingest_failed_groups", ["Failed Catalog Groups"]],
    ["listing_catalog_meta", ["Catalog"]],
    ["admin_sold_source_summary", ["Sold prices"]],
    ["ppt_api_budget", ["PPT credits"]],
    ["pricecharting_api_budget", ["PriceCharting calls"]],
    ["sold_fetch_budget", ["Sold-fetch calls"]],
    ["browse_getitem_budget", ["Browse getItem calls"]],
    ["admin_observed_coverage", ["Observed sales"]],
    ["market_observed_sold_summary", ["Observed sales"]],
    ["admin_sold_guard_rejection_summary", ["Refused sold prices"]],
    ["cron_http_errors", ["Failed scheduled jobs, last 7 days"]],
  ])("shows the error only where %s is used, and everything else (AC-1.7, AC-2.7)", async (table, places) => {
    state.replies[table] = { data: null, error: { message: "boom" }, count: null };
    open();
    await settle();
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((a) => a.textContent)).toEqual(places.map(() => "Couldn't load this: boom"));
    alerts.forEach((a, i) => expect(a.closest("li, tr, section")).toHaveTextContent(places[i]));
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.getByText("Pipeline")).toBeInTheDocument();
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
    expect(budget("PPT credits")).toHaveTextContent(/Couldn't load this: boom.*5,774 \/ 10,500 \(55%\)/);
    expect(row("Sold prices")).toHaveTextContent(/boom.*12,781 priced comps/);
    expect(within(row("Sold prices")).getByText("OK")).toBeInTheDocument();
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
    expect(budget("PPT credits")).toHaveTextContent("none yet");
  });
});
