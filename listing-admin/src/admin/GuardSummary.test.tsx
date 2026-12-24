import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GuardSummary from "./GuardSummary";

type Reply = { data?: unknown; error?: unknown; count?: number | null };
const state = vi.hoisted(() => ({
  /** Every request sent, as "table.select(...).eq(...)". */
  requests: [] as string[],
  reply: (_request: string): unknown => undefined,
}));

vi.mock("../supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      let request = table;
      const proxy: unknown = new Proxy({}, {
        get(_target, prop) {
          if (prop === "then") {
            state.requests.push(request);
            const settled = Promise.resolve({ data: null, error: null, count: null, ...(state.reply(request) as object) });
            return settled.then.bind(settled);
          }
          return (...args: unknown[]) => {
            request += `.${String(prop)}(${args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(", ")})`;
            return proxy;
          };
        },
      });
      return proxy;
    },
  },
}));

const BOOM: Reply = { error: { message: "boom" } };
const NOW = "2026-12-22T15:00:00Z";
const SUMMARY = {
  total_30d: 686, total_7d: 51, total_24h: 10, total_prev_7d: 55, distinct_cards_30d: 400,
  above_band_30d: 56, below_band_30d: 630, no_baseline_30d: 0, sub_dollar_30d: 0, browse_estimate_30d: 0, sample_capped_30d: 0,
  ratio_p50: 0.2, ratio_p90: 5, ratio_max: 9, oldest_rejected_at: null, newest_rejected_at: null,
  processed_24h: 3168, rejection_rate_pct: 0.3, identity_insufficient_24h: 10, identity_insufficient_7d: 124, identity_insufficient_30d: 479,
};
const DAILY = [["2026-12-20", 100], ["2026-12-21", 80], ["2026-12-22", 60]].map(([day, count]) => ({ day, count }));
const RECENT = {
  id: "r1", pokemon_card_image_id: "abcdef12-0000", card_type: "holofoil", source: "pricecharting", rejected_average_cents: 100,
  sample_size: null, baseline_market_cents: 900, baseline_low_cents: 200, baseline_high_cents: 3600, rejected_at: "2026-12-22T14:00:00Z",
};
let replies: Record<string, Reply>;

let client: QueryClient;
const settle = () => waitFor(() => expect(client.isFetching()).toBe(0));
async function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><GuardSummary /></MemoryRouter></QueryClientProvider>);
  await settle();
}
const summary = (over: object = {}) => {
  replies.admin_sold_guard_rejection_summary = { data: { ...SUMMARY, ...over } };
};
const line = () => document.querySelector(".gw-line")!.textContent;
const warning = () => document.querySelector(".admin-health-warning")?.textContent ?? null;
const toggle = () => screen.getByText("Show breakdown");
async function openBreakdown() {
  fireEvent.click(toggle());
  await waitFor(() => expect(state.requests.length).toBeGreaterThan(1));
  await settle();
}
const DETAILS = ["admin_sold_guard_rejection_breakdown", "admin_sold_guard_rejection_daily", "sold_comp_guard_rejections"];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(NOW));
  state.requests = [];
  replies = {
    admin_sold_guard_rejection_breakdown: {
      data: [
        { dimension: "band_side", label: "below 25% of baseline", count: 630 },
        { dimension: "band_side", label: "above 400% of baseline", count: 56 },
        { dimension: "baseline_price", label: "$1-$5", count: 300 },
        { dimension: "source", label: "pricecharting", count: 600 },
      ],
    },
    admin_sold_guard_rejection_daily: { data: DAILY },
    sold_comp_guard_rejections: { data: [RECENT] },
  };
  summary();
  state.reply = (request) => replies[request.split(".")[0]];
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe("GuardSummary", () => {
  it("is one neutral line for a quiet guard (AC-2.1)", async () => {
    await open();
    expect(line()).toBe(
      "51 sold prices refused in 7 days (55 the week before). 0.3% of today's checks. 124 more skipped: too few listings matched the card.",
    );
    expect(warning()).toBeNull();
  });

  it("warns at a high refusal rate (AC-2.2)", async () => {
    summary({ total_24h: 64, processed_24h: 3168 });
    await open();
    expect(line()).toContain("2% of today's checks.");
    expect(warning()).toBe("Refusal rate is high. Check the breakdown for one set or source driving it.");
  });

  it("never shows 2% without the warning", async () => {
    summary({ total_24h: 62 });
    await open();
    expect(line()).toContain("1.9% of today's checks.");
    expect(warning()).toBeNull();
  });

  it("warns when refusals sit inside the allowed range", async () => {
    summary({ below_band_30d: 629 });
    await open();
    expect(warning()).toBe("Refused prices fall inside the allowed range. The guard and this report disagree.");
  });

  it("uses the singular, and leaves out zero skipped", async () => {
    summary({ total_7d: 1, identity_insufficient_7d: 0 });
    await open();
    expect(line()).toBe("1 sold price refused in 7 days (55 the week before). 0.3% of today's checks.");
  });

  it("says when nothing was checked, and works without the identity columns", async () => {
    summary({ total_24h: 0, processed_24h: 0, rejection_rate_pct: null, identity_insufficient_7d: undefined });
    await open();
    expect(line()).toBe("51 sold prices refused in 7 days (55 the week before). No checks in the last 24 hours.");
    expect(warning()).toBeNull();
  });

  it("has no toggle when nothing was refused in 30 days", async () => {
    summary({ total_30d: 0, total_7d: 0, total_24h: 0, above_band_30d: 0, below_band_30d: 0, identity_insufficient_7d: 3 });
    await open();
    expect(line()).toBe("No sold prices refused in 30 days. 3 more skipped: too few listings matched the card.");
    expect(screen.queryByText("Show breakdown")).toBeNull();
  });

  it("requests the details only once opened (AC-2.3)", async () => {
    await open();
    expect(state.requests).toEqual(["admin_sold_guard_rejection_summary.select(*).maybeSingle()"]);
    await openBreakdown();
    expect(state.requests.slice(1).map((r) => r.split(".")[0])).toEqual(DETAILS);
    expect(screen.getByText("Why they were refused")).toBeInTheDocument();
    expect(screen.getByText("PriceCharting", { selector: ".gw-bar-label" })).toBeInTheDocument();
  });

  it("lists only price refusals, not identity skips (BR-2.3)", async () => {
    await open();
    await openBreakdown();
    expect(state.requests.find((r) => r.startsWith("sold_comp_guard_rejections"))).toContain(".is(reason, null)");
  });

  it("stays open when a toggle inside it closes, and unmounts when closed itself", async () => {
    await open();
    await openBreakdown();
    const inner = screen.getByText("How to read this");
    fireEvent.click(inner);
    await waitFor(() => expect(inner.closest("details")).toHaveAttribute("open"));
    fireEvent.click(inner);
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.getByText("Why they were refused")).toBeInTheDocument();
    fireEvent.click(toggle());
    await waitFor(() => expect(screen.queryByText("Why they were refused")).toBeNull());
  });

  it("comes back closed, requesting nothing, after the 30-day count drops to 0 and returns", async () => {
    await open();
    await openBreakdown();
    summary({ total_30d: 0 });
    await act(() => client.refetchQueries());
    await waitFor(() => expect(screen.queryByText("Show breakdown")).toBeNull());
    summary();
    state.requests = [];
    await act(() => client.refetchQueries({ queryKey: ["admin-guard-summary"] }));
    expect(await screen.findByText("Show breakdown")).toBeInTheDocument();
    await settle();
    expect(toggle().closest("details")).not.toHaveAttribute("open");
    expect(state.requests).toEqual(["admin_sold_guard_rejection_summary.select(*).maybeSingle()"]);
  });

  it("draws bars and the average on one scale", async () => {
    await open();
    await openBreakdown();
    const share = (el: Element) => Number((el as HTMLElement).style.getPropertyValue("--share"));
    expect([...document.querySelectorAll(".gw-col-bar")].map(share)).toEqual([1, 0.8, 0.6]);
    expect(share(document.querySelector(".gw-mean")!)).toBeCloseTo(0.8);
    expect(screen.getByText("avg 80")).toBeInTheDocument();
  });

  it.each([
    ["rounds to 0", [1, 0, 0]],
    ["is 0", [0, 0, 0]],
  ])("leaves out the average line when it %s", async (_name, counts) => {
    replies.admin_sold_guard_rejection_daily = { data: DAILY.map((d, i) => ({ ...d, count: counts[i] })) };
    await open();
    await openBreakdown();
    expect(document.querySelectorAll(".gw-col-bar")).toHaveLength(3);
    expect(document.querySelector(".gw-mean")).toBeNull();
    expect(document.body.innerHTML).not.toContain("NaN");
  });

  it.each(DETAILS)("says so inside the breakdown when %s fails, and keeps the line", async (table) => {
    replies[table] = BOOM;
    await open();
    await openBreakdown();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(within(toggle().closest("details")!).getByRole("alert")).toHaveTextContent("Couldn't load this: boom");
    expect(line()).toContain("51 sold prices refused");
    expect(screen.getByText("cards affected")).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("shows a load error, then keeps the last line under a later one", async () => {
    replies.admin_sold_guard_rejection_summary = BOOM;
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load this: boom");
    expect(document.querySelector(".gw-line")).toBeNull();
    summary();
    await act(() => client.refetchQueries());
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    replies.admin_sold_guard_rejection_summary = BOOM;
    await act(() => client.refetchQueries());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(line()).toContain("51 sold prices refused");
  });
});
