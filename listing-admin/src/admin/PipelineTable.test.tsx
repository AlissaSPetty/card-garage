import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PipelineTable from "./PipelineTable";

type Reply = { data: unknown; error: unknown; count?: number | null };
const state = vi.hoisted(() => ({
  replies: {} as Record<string, unknown>,
  hang: new Set<string>(),
  calls: [] as string[],
}));

vi.mock("../supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      const settled = state.hang.has(table) ? new Promise(() => {}) : Promise.resolve(state.replies[table]);
      const proxy: unknown = new Proxy(settled, {
        get(target, prop) {
          if (prop === "then" || prop === "catch" || prop === "finally") {
            return (target as never as Record<string, () => void>)[prop as string]!.bind(target);
          }
          return (...args: unknown[]) => {
            state.calls.push(`${table}.${String(prop)}(${args.map(String).join(", ")})`);
            return proxy;
          };
        },
      });
      return proxy;
    },
  },
}));

const ok = (data: unknown, count: number | null = null): Reply => ({ data, error: null, count });
const BOOM: Reply = { data: null, error: { message: "boom" }, count: null };
const NOW = "2026-12-22T15:00:00Z";
const digest = (day: string, stale: number | null, deal: number | null = 95.9, codes: string[] = []) => ({
  day_utc: day,
  issues: codes.map((code) => ({ severity: "warn", code, detail: "" })),
  stale,
  qty: 1056,
  deal,
});
const HEALTH = { runs_24h: 144, processed: 3168, errors: 0 };
const QUEUE = { oldest_ready_enqueued_at: "2026-12-21T16:00:00Z", stuck_at_attempt_cap: 0, dead_letter_total: 0 };
const PRICES = { source: "pricecharting", total: 1000, fresh_7d: 0, aging_21d: 0, stale_21d: 0, empty_placeholders: 0, priced_stale_21d: 100, most_recent_updated_at: null };

let client: QueryClient;
async function open(settled = true) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><PipelineTable /></QueryClientProvider>);
  if (settled) await waitFor(() => expect(client.isFetching()).toBe(0));
}
const row = (stage: string) => screen.getByRole("rowheader", { name: stage }).closest("tr")!;
const status = (stage: string) => row(stage).querySelector(".admin-pipe-status")!.textContent;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(NOW));
  state.hang.clear();
  state.calls = [];
  state.replies = {
    listing_catalog_meta: ok({ tcgcsv_catalog_generation: 433, tcgcsv_ingest_running: false }),
    ingest_run_log: ok([{ ran_at: "2026-12-22T11:00:00Z" }]),
    market_sold_fetch_health: ok(HEALTH),
    market_sold_queue_depth: ok(QUEUE),
    market_sold_error_reasons: ok([]),
    admin_sold_source_summary: ok([PRICES]),
    admin_observed_coverage: ok({ qty_delta_30d: 1056 }),
    market_observed_sold_summary: ok(null, 108),
    data_health_digest: ok([digest("2026-12-22", 9.5), digest("2026-12-21", 9.4), digest("2026-12-19", 9.3), digest("2026-12-18", 9.2)]),
    ppt_api_budget: ok([{ calls_used: 150, daily_cap: 2500 }, { calls_used: 5624, daily_cap: 8000 }]),
    pricecharting_api_budget: ok([{ calls_used: 3007, daily_cap: 15000 }]),
    sold_fetch_budget: ok([{ calls_used: 10, daily_cap: 5000, tokens_available: 1300 }]),
    browse_getitem_budget: ok([]),
  };
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe("PipelineTable", () => {
  it("shows every stage", async () => {
    await open();
    expect(row("Catalog")).toHaveTextContent("Generation 433 · Idle · finalized 4h ago");
    expect(row("Sold worker")).toHaveTextContent("3,168 processed, 0 errors in 24 h · oldest ready 23h ago · 0 dead-lettered");
    expect(row("Sold worker")).not.toHaveTextContent(/stuck|Errors by reason/);
    expect(row("Sold prices")).toHaveTextContent("1,000 priced comps · 10% stale (over 21 days)");
    expect(row("Observed sales")).toHaveTextContent("1,056 confirmed sales in 30 days · 108 cards usable");
    expect(row("Deal coverage")).toHaveTextContent("95.9% of eligible cards fresh (Dec 22)");
    expect(row("API budgets")).toHaveTextContent("PPT credits 5,774 / 10,500 (55%)");
    expect(row("API budgets")).toHaveTextContent("Browse getItem calls: none yet");
    expect(screen.getAllByText("OK")).toHaveLength(6);
    expect(state.calls).toContain("ingest_run_log.eq(function_name, catalog-finalize)");
    expect(state.calls).toContain("ingest_run_log.eq(ok, true)");
  });

  it("uses the singular for one", async () => {
    state.replies.market_sold_fetch_health = ok({ ...HEALTH, errors: 1 });
    state.replies.admin_observed_coverage = ok({ qty_delta_30d: 1 });
    state.replies.market_observed_sold_summary = ok(null, 1);
    await open();
    expect(row("Sold worker")).toHaveTextContent("3,168 processed, 1 error in 24 h");
    expect(row("Observed sales")).toHaveTextContent("1 confirmed sale in 30 days · 1 card usable");
  });

  it("reads single digest metrics, never the whole object", async () => {
    await open();
    const select = state.calls.find((c) => c.startsWith("data_health_digest.select"))!;
    expect(select).toMatch(/stale:metrics->stale_ratio_pct, qty:metrics->qty_delta_30d, deal:metrics->deal_coverage_pct/);
    expect(select).not.toMatch(/metrics(?!->)/);
  });

  it("draws a missed day as a gap (BR-2.9)", async () => {
    await open();
    expect(row("Sold prices").querySelectorAll("polyline")).toHaveLength(2);
    expect(row("Sold prices")).toHaveTextContent("Stale share, last 30 days: 9.2% to 9.5%");
    expect(row("Catalog").querySelector("svg")).toBeNull();
  });

  it.each<[string, string, Reply, string]>([
    ["finalize is over 26 h old", "Catalog", ok([{ ran_at: "2026-12-21T12:59:00Z" }]), "ingest_run_log"],
    ["no finalize is on record", "Catalog", ok([]), "ingest_run_log"],
    ["the worker didn't run", "Sold worker", ok({ runs_24h: 0, processed: 0, errors: 0 }), "market_sold_fetch_health"],
    ["errors pass processed", "Sold worker", ok({ runs_24h: 9, processed: 10, errors: 11 }), "market_sold_fetch_health"],
    ["items are stuck", "Sold worker", ok({ ...QUEUE, stuck_at_attempt_cap: 3 }), "market_sold_queue_depth"],
    ["over 25% is stale", "Sold prices", ok([{ ...PRICES, priced_stale_21d: 251 }]), "admin_sold_source_summary"],
    ["nothing was observed", "Observed sales", ok({ qty_delta_30d: 0 }), "admin_observed_coverage"],
    ["the digest reports low coverage", "Deal coverage", ok([digest("2026-12-22", 9, 50, ["deal_coverage_low"])]), "data_health_digest"],
    ["a budget is at 90%", "API budgets", ok([{ calls_used: 90, daily_cap: 100 }]), "browse_getitem_budget"],
  ])("says Check when %s", async (_why, stage, reply, table) => {
    state.replies[table] = reply;
    await open();
    expect(status(stage)).toBe("Check");
    expect(screen.getAllByText("OK")).toHaveLength(5);
  });

  it.each([
    ["dead_letter_backlog", "Sold worker", "0 dead-lettered"],
    ["qty_delta_stalled", "Observed sales", "108 cards usable · no new sales in 3 days (Dec 22)"],
  ])("says Check when the newest digest reports %s", async (code, stage, text) => {
    state.replies.data_health_digest = ok([digest("2026-12-22", 9, 95, [code])]);
    await open();
    expect(status(stage)).toBe("Check");
    expect(row(stage).querySelector(".admin-pipe-now")!.textContent).toMatch(new RegExp(`${text.replace(/[()]/g, "\\$&")}$`));
    expect(screen.getAllByText("OK")).toHaveLength(5);
  });

  it("gives the reason for Check on its own when the sales counts fail to load", async () => {
    state.replies.data_health_digest = ok([digest("2026-12-22", 9, 95, ["qty_delta_stalled"])]);
    state.replies.admin_observed_coverage = BOOM;
    await open();
    expect(status("Observed sales")).toBe("Check");
    expect(row("Observed sales").querySelector(".admin-pipe-now")!.textContent).toBe(
      "Couldn't load this: boomno new sales in 3 days (Dec 22)",
    );
  });

  it("ignores those two warnings in an older digest", async () => {
    state.replies.data_health_digest = ok([digest("2026-12-22", 9), digest("2026-12-21", 9, 95, ["dead_letter_backlog", "qty_delta_stalled"])]);
    await open();
    expect(screen.getAllByText("OK")).toHaveLength(6);
    expect(row("Observed sales")).not.toHaveTextContent("no new sales");
  });

  it("ignores an old low-coverage warning", async () => {
    state.replies.data_health_digest = ok([digest("2026-12-22", 9), digest("2026-12-21", 9, 50, ["deal_coverage_low"])]);
    await open();
    expect(status("Deal coverage")).toBe("OK");
  });

  it.each([
    ["listing_catalog_meta", "Catalog", "OK", "finalized 4h ago"],
    ["ingest_run_log", "Catalog", "Unknown", "Generation 433"],
    ["market_sold_fetch_health", "Sold worker", "Unknown", "0 dead-lettered"],
    ["market_sold_queue_depth", "Sold worker", "Unknown", "3,168 processed"],
    ["market_sold_error_reasons", "Sold worker", "OK", "3,168 processed"],
    ["admin_sold_source_summary", "Sold prices", "Unknown", "9.2% to 9.5%"],
    ["admin_observed_coverage", "Observed sales", "Unknown", "1,056 to 1,056"],
    ["market_observed_sold_summary", "Observed sales", "Unknown", "1,056 to 1,056"],
    ["ppt_api_budget", "API budgets", "Unknown", "3,007 / 15,000"],
  ])("when %s fails, only the %s row says so and keeps what loaded (AC-2.7)", async (table, stage, expected, kept) => {
    state.replies[table] = BOOM;
    await open();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(within(row(stage)).getByRole("alert")).toHaveTextContent("Couldn't load this: boom");
    expect(row(stage)).toHaveTextContent(kept);
    expect(status(stage)).toBe(expected);
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("still says Check when trouble loaded and another part failed", async () => {
    state.replies.market_sold_fetch_health = BOOM;
    state.replies.market_sold_queue_depth = ok({ ...QUEUE, stuck_at_attempt_cap: 3 });
    await open();
    expect(status("Sold worker")).toBe("Check");
    expect(row("Sold worker")).toHaveTextContent("3 stuck at cap");
  });

  it("judges cached values by when they were fetched, not by the clock", async () => {
    vi.setSystemTime(new Date("2026-12-22T23:30:00Z"));
    state.replies.ingest_run_log = ok([{ ran_at: "2026-12-21T22:30:00Z" }]); // 25 h; the limit is 26
    await open();
    const line = () => [...row("Sold prices").querySelectorAll("polyline")].map((p) => p.getAttribute("points"));
    const before = line();
    state.replies.ingest_run_log = BOOM;
    state.replies.data_health_digest = BOOM;
    vi.setSystemTime(new Date("2026-12-23T01:30:00Z"));
    await act(() => client.refetchQueries());
    await within(row("Catalog")).findByRole("alert");
    expect(status("Catalog")).toBe("OK");
    expect(line()).toEqual(before);
  });

  it("marks deal coverage and the trends when the digest fails", async () => {
    state.replies.data_health_digest = BOOM;
    await open();
    expect(within(row("Deal coverage")).getByRole("alert")).toBeInTheDocument();
    expect(status("Deal coverage")).toBe("Unknown");
    expect(screen.getAllByText("Couldn't load")).toHaveLength(3);
    expect(screen.queryByText("No history yet")).toBeNull();
    expect(status("Sold prices")).toBe("OK");
    expect(status("Sold worker")).toBe("OK");
    expect(status("Observed sales")).toBe("OK");
  });

  it("claims nothing while loading", async () => {
    Object.keys(state.replies).forEach((t) => state.hang.add(t));
    await open(false);
    ["Catalog", "Sold worker", "Sold prices", "Observed sales", "Deal coverage"].forEach((s) => {
      expect(row(s)).toHaveTextContent("Loading…");
      expect(status(s)).toBe("");
    });
    expect(within(row("API budgets")).getAllByText("Loading…")).toHaveLength(4);
    expect(row("API budgets")).not.toHaveTextContent("none yet");
  });

  it("has words for having nothing", async () => {
    Object.assign(state.replies, {
      ingest_run_log: ok([]),
      market_sold_fetch_health: ok({ runs_24h: 0, processed: 0, errors: 0 }),
      market_sold_queue_depth: ok({ oldest_ready_enqueued_at: null, dead_letter_total: 0 }),
      admin_sold_source_summary: ok([]),
      data_health_digest: ok([]),
    });
    await open();
    expect(row("Catalog")).toHaveTextContent("never finalized");
    expect(row("Sold worker")).toHaveTextContent("No runs in 24 h · queue empty · 0 dead-lettered");
    expect(row("Sold prices")).toHaveTextContent("0 priced comps");
    expect(status("Sold prices")).toBe("OK");
    expect(row("Deal coverage")).toHaveTextContent("No health checks recorded yet.");
    expect(status("Deal coverage")).toBe("");
    expect(screen.getAllByText("No history yet")).toHaveLength(3);
  });

  it("says when coverage wasn't measured, and lists error reasons", async () => {
    state.replies.data_health_digest = ok([digest("2026-12-22", 9, null)]);
    state.replies.market_sold_error_reasons = ok([{ reason: "no_data_source", count: 4 }, { reason: "timeout", count: 1 }]);
    await open();
    expect(row("Deal coverage")).toHaveTextContent("Not measured (Dec 22)");
    expect(status("Deal coverage")).toBe("");
    expect(row("Sold worker")).toHaveTextContent("Errors by reason: no_data_source 4 · timeout 1");
  });
});
