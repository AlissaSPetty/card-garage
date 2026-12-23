import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FailedGroupsPanel from "./FailedGroupsPanel";

type Reply = { data?: unknown; error?: unknown; count?: number | null };
const state = vi.hoisted(() => ({
  /** Every request sent, as "table.select(...).eq(...)". */
  requests: [] as string[],
  reply: (_request: string): unknown => undefined,
  rpc: [] as unknown[],
}));

vi.mock("../supabaseClient", () => ({
  supabase: {
    rpc: (...args: unknown[]) => {
      state.rpc.push(args);
      return Promise.resolve({ error: null });
    },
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
const group = (over: object = {}) => ({
  group_id: 7, name: "Set A", attempts: 2, max_attempts: 5, last_attempt_at: "2026-12-22T13:00:00Z", last_error: "no prices",
  acknowledged_at: null, acknowledged_by: null, acknowledged_note: null, acknowledged_error: null, ...over,
});
const ACKED = { acknowledged_at: NOW, acknowledged_error: "no prices" };
let reply: Reply;

let client: QueryClient;
const settle = () => waitFor(() => expect(client.isFetching()).toBe(0));
async function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><FailedGroupsPanel /></QueryClientProvider>);
  await settle();
}
const title = () => screen.getByRole("heading", { level: 2 }).textContent;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(NOW));
  state.requests = [];
  state.rpc = [];
  reply = { data: [group()] };
  state.reply = () => reply;
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe("FailedGroupsPanel", () => {
  it("renders nothing when no group failed (AC-2.4)", async () => {
    reply = { data: [] };
    await open();
    expect(document.querySelector("section")).toBeNull();
  });

  it("lists failed groups and counts the unacknowledged ones", async () => {
    reply = { data: [group(), group({ group_id: 8, name: "Set B", ...ACKED })] };
    await open();
    expect(title()).toBe("Failed Catalog Groups1(1 acknowledged)");
    expect(screen.getByRole("cell", { name: "Set A" }).closest("tr")).toHaveTextContent("2 / 52h agono pricesAcknowledge");
    expect(screen.getByRole("cell", { name: "Set B" }).closest("tr")).toHaveTextContent("✓ acknowledged");
  });

  it.each([
    ["Acknowledge", {}, "acknowledge_failed_catalog_group"],
    ["Un-ack", ACKED, "unacknowledge_failed_catalog_group"],
  ])("%s sends the group id and reloads (AC-2.6)", async (button, over, rpc) => {
    reply = { data: [group(over)] };
    await open();
    fireEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(state.requests).toHaveLength(2));
    expect(state.rpc).toEqual([[rpc, { p_group_id: 7 }]]);
  });

  it("counts an acknowledged group again when its error changes", async () => {
    reply = { data: [group({ ...ACKED, last_error: "something else" })] };
    await open();
    expect(title()).toBe("Failed Catalog Groups1");
    expect(screen.getByRole("button", { name: "Acknowledge" })).toBeInTheDocument();
  });

  it("shows the title and the error when loading fails, and keeps rows it had", async () => {
    reply = BOOM;
    await open();
    expect(title()).toBe("Failed Catalog Groups");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load this: boom");
    reply = { data: [group()] };
    await act(() => client.refetchQueries());
    reply = BOOM;
    await act(() => client.refetchQueries());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Set A" })).toBeInTheDocument();
  });
});
