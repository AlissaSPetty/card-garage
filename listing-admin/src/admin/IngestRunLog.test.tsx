import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IngestRunLog, { friendlyName, RUN_LOG_FUNCTIONS } from "./IngestRunLog";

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
const run = (id: number, over: object = {}) => ({
  id, ran_at: "2026-12-22T11:00:00Z", function_name: "catalog-finalize", triggered_by: "cron", ok: true, done: true, duration_ms: 1500,
  items_processed: 3, items_skipped: null, items_failed: 0, rows_written: 12, error_summary: null, meta: { generation: 433 }, ...over,
});
let failed: Reply, fetchRun: Reply, finalizeRun: Reply, page: Reply;

let client: QueryClient;
const settle = () => waitFor(() => expect(client.isFetching()).toBe(0));
async function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><IngestRunLog /></QueryClientProvider>);
  await settle();
}
const title = () => screen.getByRole("heading", { level: 2 }).textContent;
const paged = () => state.requests.filter((r) => r.includes(".range("));
async function openRuns() {
  fireEvent.click(screen.getByText("Show runs"));
  await waitFor(() => expect(paged()).toHaveLength(1));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(NOW));
  state.requests = [];
  failed = { count: 5 };
  fetchRun = { data: [{ ran_at: "2026-12-22T11:00:00Z" }] };
  finalizeRun = { data: [{ ran_at: "2026-12-22T10:00:00Z" }] };
  page = { data: [run(1), run(2, { ok: false, error_summary: "timed out" })], count: 12 };
  state.reply = (request) =>
    request.includes(".range(") ? page
      : request.includes("head") ? failed
        : request.includes("pokemon-card-images-ingest") ? fetchRun : finalizeRun;
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe("IngestRunLog", () => {
  it("shows failed runs and the last good ones, without loading the table (BR-2.7)", async () => {
    await open();
    expect(title()).toBe("Ingest runs: 5 failed in 7 days");
    expect(screen.getByText("Catalog Fetch last succeeded 4h ago · Finalize last succeeded 5h ago")).toBeInTheDocument();
    expect(paged()).toHaveLength(0);
    const count = state.requests.find((r) => r.includes("head"))!;
    expect(count).toContain(".eq(ok, false).gte(ran_at, 2026-12-15T15:00:0");
  });

  it("loads the table when opened, and pages through it", async () => {
    await open();
    await openRuns();
    expect(paged()[0]).toContain(".range(0, 9)");
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByRole("cell", { name: "timed out" })).toBeInTheDocument();
    expect(screen.getByText(/^refreshed /)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(paged().at(-1)).toContain(".range(10, 19)"));
    await settle();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.click(screen.getByText("Show runs"));
    await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
  });

  it("says when a function has no successful run", async () => {
    finalizeRun = { data: [] };
    failed = { count: 0 };
    await open();
    expect(title()).toBe("Ingest runs: 0 failed in 7 days");
    expect(screen.getByText("Catalog Fetch last succeeded 4h ago · Finalize has no successful run on record")).toBeInTheDocument();
  });

  it.each([
    ["the request fails", BOOM, "boom"],
    ["there is no count", { count: null }, "count missing"],
  ])("doesn't claim a number when %s", async (_name, reply, message) => {
    failed = reply;
    await open();
    expect(title()).toBe("Ingest runs");
    expect(screen.getByRole("alert")).toHaveTextContent(`Couldn't load this: ${message}`);
    expect(screen.getByText(/Catalog Fetch last succeeded/)).toBeInTheDocument();
  });

  it("shows one error when every closed request fails", async () => {
    failed = fetchRun = finalizeRun = BOOM;
    await open();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("keeps what loaded when one last run fails", async () => {
    fetchRun = BOOM;
    await open();
    expect(title()).toBe("Ingest runs: 5 failed in 7 days");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText("Finalize last succeeded 5h ago")).toBeInTheDocument();
  });

  it("doesn't expect runs from the verifier, which only logs repairs", () => {
    expect(RUN_LOG_FUNCTIONS.map(friendlyName)).toEqual(["Catalog Fetch", "Finalize"]);
  });
});
