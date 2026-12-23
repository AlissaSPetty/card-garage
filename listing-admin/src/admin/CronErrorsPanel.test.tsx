import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CronErrorsPanel from "./CronErrorsPanel";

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
const row = (job_name: string, over: object = {}) => ({
  job_name, status_code: 502, response: "Bad gateway", detected_at: "2026-12-22T13:00:00Z", ...over,
});
let failures: Reply, timeouts: Reply, rows: Reply;

let client: QueryClient;
const settle = () => waitFor(() => expect(client.isFetching()).toBe(0));
async function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><CronErrorsPanel /></QueryClientProvider>);
  await settle();
}
const heading = () => screen.queryByRole("heading", { name: "Failed scheduled jobs, last 7 days" });
const cells = () => screen.getAllByRole("row").slice(1).map((tr) => within(tr).getAllByRole("cell").map((td) => td.textContent));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(NOW));
  state.requests = [];
  failures = { count: 0 };
  timeouts = { count: 0 };
  rows = { data: [] };
  state.reply = (request) =>
    !request.includes("head") ? rows : request.includes(".eq(response, request timed out)") ? timeouts : failures;
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe("CronErrorsPanel", () => {
  it("renders nothing when there is nothing (AC-2.4)", async () => {
    await open();
    expect(document.querySelector("section")).toBeNull();
  });

  it("groups the last 7 days by job (AC-2.5)", async () => {
    failures = { count: 3 };
    timeouts = { count: 68 };
    rows = { data: [row("alerts"), row("/alerts", { detected_at: "2026-12-21T13:00:00Z" }), row("sold", { status_code: null, response: "", detected_at: "2026-12-20T13:00:00Z" })] };
    await open();
    expect(heading()).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Job", "Failures", "Last failure", "Last response"]);
    expect(cells()).toEqual([
      ["alerts", "2", "2h ago", "502 Bad gateway"],
      ["sold", "1", "2d ago", "\u2014"],
    ]);
    expect(screen.getByText("68 more timed out but were delivered.")).toBeInTheDocument();
    expect(screen.queryByText(/Showing the newest/)).toBeNull();
  });

  it("asks for 7 days and leaves out missing Vault secrets, on every request", async () => {
    await open();
    expect(state.requests).toHaveLength(3);
    for (const request of state.requests) {
      expect(request).toContain(".gte(detected_at, 2026-12-15T15:00:0");
      expect(request).toContain(".not(response, like, Vault secret missing%)");
    }
    const list = state.requests.find((r) => !r.includes("head"))!;
    expect(list).toContain(".neq(response, request timed out)");
    expect(list).toContain(".order(detected_at, {\"ascending\":false}).limit(1000)");
    expect(state.requests.filter((r) => r.includes(".neq(response, request timed out)"))).toHaveLength(2);
  });

  it.each([
    [0, 5, "5 timed out but were delivered."],
    [0, 1, "1 timed out but was delivered."],
    [1, 1, "1 more timed out but was delivered."],
  ])("words %i failures and %i timeouts", async (failed, timed, text) => {
    failures = { count: failed };
    timeouts = { count: timed };
    rows = { data: failed ? [row("a")] : [] };
    await open();
    expect(heading()).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryAllByRole("table")).toHaveLength(failed);
  });

  it("says when there are more failures than it lists", async () => {
    failures = { count: 1234 };
    rows = { data: Array.from({ length: 1000 }, () => row("a")) };
    await open();
    expect(screen.getByText("Showing the newest 1,000 of 1,234.")).toBeInTheDocument();
    expect(cells()[0][1]).toBe("1,000");
  });

  it("cuts a long response and keeps the full text on hover", async () => {
    failures = { count: 1 };
    rows = { data: [row("a", { response: "x".repeat(300) })] };
    await open();
    expect(cells()[0][3]).toBe(`502 ${"x".repeat(100)}…`);
    expect(screen.getByTitle("x".repeat(300))).toBeInTheDocument();
  });

  it.each([
    ["failure count", () => (failures = BOOM), "boom"],
    ["timeout count", () => (timeouts = BOOM), "boom"],
    ["list", () => (rows = BOOM), "boom"],
    ["failure count's number", () => (failures = { count: null }), "count missing"],
    ["timeout count's number", () => (timeouts = { count: null }), "count missing"],
  ])("shows the title and an error when the %s is missing", async (_name, fail, message) => {
    fail();
    await open();
    expect(heading()).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(`Couldn't load this: ${message}`);
  });

  it("keeps the last table under a later error (BR-2.4)", async () => {
    failures = { count: 1 };
    rows = { data: [row("a")] };
    await open();
    failures = BOOM;
    await act(() => client.refetchQueries());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(cells()).toHaveLength(1);
  });
});
