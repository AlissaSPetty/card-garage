import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ZeroResultSearchesPanel from "./ZeroResultSearchesPanel";

const state = vi.hoisted(() => ({ reply: {} as { data: unknown; error: unknown }, calls: [] as string[] }));

vi.mock("../supabaseClient", () => ({
  supabase: {
    from: () => {
      const settled = Promise.resolve(state.reply);
      const proxy: unknown = new Proxy({}, {
        get(_target, prop) {
          if (prop === "then") return settled.then.bind(settled);
          return (...args: unknown[]) => {
            state.calls.push(`${String(prop)} ${args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")}`);
            return proxy;
          };
        },
      });
      return proxy;
    },
  },
}));

const search = (text: string, over: object = {}) => ({
  query_sample: text, query_normalized: text.toLowerCase(), parse_split_a_number: false,
  catalog_mode: "singles", hits: 1, last_seen_at: "2026-12-22T13:00:00Z", ...over,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => search(`q${i}z`));
const BOOM = { data: null, error: { message: "boom" } };

let client: QueryClient;
async function open(data: unknown[]) {
  if (data.length || !state.reply.error) state.reply = { data, error: null };
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><ZeroResultSearchesPanel /></QueryClientProvider>);
  await waitFor(() => expect(client.isFetching()).toBe(0));
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-22T15:00:00Z"));
  state.reply = { data: [], error: null };
  state.calls = [];
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe("ZeroResultSearchesPanel", () => {
  it("asks for the last 14 days, most repeated first", async () => {
    await open([]);
    expect(state.calls.find((c) => c.startsWith("gte"))).toMatch(/^gte last_seen_at 2026-12-08T15:00/);
    expect(state.calls.filter((c) => c.startsWith("order"))).toEqual([
      'order hits {"ascending":false}', 'order last_seen_at {"ascending":false}',
    ]);
    expect(screen.getByText("No failed searches in the last 14 days.")).toBeInTheDocument();
    expect(screen.getByText("Last 14 days. Partial words are hidden.")).toBeInTheDocument();
  });

  it("shows each search, where it failed, how often and when", async () => {
    await open([search("Mew 199/165", { parse_split_a_number: true, hits: 1200 }), search("etb xx", { catalog_mode: "sealed" })]);
    const [first, second] = within(screen.getByRole("table", { name: "Searches that found nothing" })).getAllByRole("row").slice(1);
    expect([...first.children].map((c) => c.textContent)).toEqual(["Mew 199/165Read as a card number", "Cards", "1,200", "2h ago"]);
    expect([...second.children].map((c) => c.textContent)).toEqual(["etb xx", "Sealed", "1", "2h ago"]);
  });

  it.each([[50, null], [51, "Showing the 50 most repeated of 51."]])("caps %i rows at 50 and says so", async (n, text) => {
    await open(many(n));
    expect(screen.getAllByRole("row")).toHaveLength(51);
    expect(screen.queryByText(/^Showing/)?.textContent ?? null).toBe(text);
  });

  it("shows a load error instead of an empty list, and keeps old rows under a later one", async () => {
    state.reply = BOOM;
    await open([]);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load this: boom");
    expect(screen.queryByText(/No failed searches|Loading/)).toBeNull();
    state.reply = { data: [search("etb xx")], error: null };
    await act(() => client.refetchQueries());
    expect(await screen.findByText("etb xx")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    state.reply = BOOM;
    await act(() => client.refetchQueries());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("etb xx")).toBeInTheDocument();
  });
});
