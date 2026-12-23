import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HealthDigestPanel from "./HealthDigestPanel";
import type { DigestIssue, DigestRow } from "./healthDigest";

const state = vi.hoisted(() => ({
  respond: (() => Promise.resolve({ data: [], error: null })) as () => Promise<unknown>,
  asked: [] as unknown[],
}));
vi.mock("../supabaseClient", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        order: (...by: unknown[]) => ({
          limit: (n: number) => {
            state.asked = [...by, n];
            return state.respond();
          },
        }),
      }),
    }),
  },
}));

const http: DigestIssue = { severity: "critical", code: "cron_http_failures", detail: "3 calls failed" };
const rows = (end: string, n: number, over: Record<string, DigestIssue[] | null> = {}): DigestRow[] =>
  Array.from({ length: n }, (_, i) => new Date(Date.parse(`${end}T00:00:00Z`) - i * 864e5).toISOString().slice(0, 10))
    .filter((d) => over[d] !== null)
    .map((d) => {
      const issues = over[d] ?? [];
      return { day_utc: d, ran_at: `${d}T13:00:00Z`, healthy: !issues.length, issue_count: issues.length, issues };
    });

let client: QueryClient;
function show(data: DigestRow[], now: string) {
  vi.setSystemTime(new Date(now));
  state.respond = () => Promise.resolve({ data, error: null });
  return mount();
}
function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <HealthDigestPanel />
    </QueryClientProvider>
  );
  const { rerender } = render(tree());
  return { rerender: () => rerender(tree()) };
}
const cells = () => within(screen.getByRole("list", { name: "Last 30 days" })).getAllByRole("listitem");
const MISSED = "Today's health check didn't run. It was due at 13:00 UTC.";

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe("HealthDigestPanel", () => {
  it("says Healthy with the run time (AC-1.1)", async () => {
    show(rows("2026-12-22", 40), "2026-12-22T15:00:00Z");
    expect(await screen.findByText("Healthy")).toBeInTheDocument();
    expect(screen.getByText("Checked 2h ago")).toBeInTheDocument();
    expect(screen.getByText("No issues in the last 7 days.")).toBeInTheDocument();
  });

  it("stays Healthy today but lists this week's critical with its dates (AC-1.2)", async () => {
    show(rows("2026-12-22", 40, { "2026-12-21": [http], "2026-12-19": [http] }), "2026-12-22T15:00:00Z");
    expect(await screen.findByText("Healthy")).toBeInTheDocument();
    const item = screen.getByText("Scheduled jobs failed").closest("li")!;
    expect(item).toHaveTextContent("Critical");
    expect(item).toHaveTextContent("Dec 21, Dec 19");
    expect(item).toHaveTextContent("3 calls failed");
  });

  it("gives every day its date and state as text (AC-1.3, AC-1.10)", async () => {
    show(
      rows("2026-12-22", 40, { "2026-12-15": null, "2026-12-18": null, "2026-12-20": [http], "2026-12-11": [{ ...http, severity: "warn" }] }),
      "2026-12-23T12:00:00Z",
    );
    await screen.findByText("Healthy");
    const text = cells().map((c) => c.textContent);
    expect(text).toHaveLength(30);
    expect(text).toEqual(
      expect.arrayContaining(["Dec 15: didn't run", "Dec 18: didn't run", "Dec 20: critical", "Dec 11: warnings", "Dec 22: healthy", "Dec 23: not run yet"]),
    );
    expect(cells()[0]).toHaveAttribute("title", text[0]!);
  });

  it.each([
    ["2026-12-23T12:00:00Z", false],
    ["2026-12-23T14:00:00Z", true],
  ])("with no row for today at %s, missed warning: %s (AC-1.4)", async (now, warns) => {
    show(rows("2026-12-22", 40), now);
    await screen.findByText("Healthy");
    expect(screen.queryByText(MISSED) !== null).toBe(warns);
  });

  it("doesn't call a run missed until it has looked after 13:15", async () => {
    const { rerender } = show(rows("2026-12-22", 40), "2026-12-23T12:00:00Z");
    await screen.findByText("Healthy");
    // The tab sat unfocused: time passed, nothing was fetched.
    vi.setSystemTime(new Date("2026-12-23T14:00:00Z"));
    rerender();
    expect(screen.getByText("Checked 1d ago")).toBeInTheDocument();
    expect(screen.queryByText(MISSED)).toBeNull();
    expect(cells().at(-1)).toHaveTextContent("Dec 23: not run yet");
    await act(() => client.refetchQueries());
    expect(await screen.findByText(MISSED)).toBeInTheDocument();
    expect(cells().at(-1)).toHaveTextContent("Dec 23: didn't run");
  });

  it("asks for the newest rows, and more than the strip shows", async () => {
    show(rows("2026-12-22", 40), "2026-12-22T15:00:00Z");
    await screen.findByText("Healthy");
    expect(state.asked).toEqual(["day_utc", { ascending: false }, 40]);
  });

  it("is loading, not empty, before the first answer", () => {
    state.respond = () => new Promise(() => {});
    mount();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByText("No health checks recorded yet.")).toBeNull();
  });

  it("says so when nothing is recorded", async () => {
    show([], "2026-12-23T14:00:00Z");
    expect(await screen.findByText("No health checks recorded yet.")).toBeInTheDocument();
    expect(screen.queryByText(MISSED)).toBeNull();
  });

  it("shows an error with no strip and no old verdict", async () => {
    show(rows("2026-12-22", 40), "2026-12-22T15:00:00Z");
    await screen.findByText("Healthy");
    state.respond = () => Promise.resolve({ data: null, error: { message: "statement timeout" } });
    await act(() => client.refetchQueries());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load this: statement timeout"));
    expect(screen.queryByText("Healthy")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("keeps showing the error while it retries", async () => {
    state.respond = () => Promise.resolve({ data: null, error: { message: "boom" } });
    mount();
    await screen.findByRole("alert");
    state.respond = () => new Promise(() => {});
    act(() => void client.refetchQueries());
    await waitFor(() => expect(client.isFetching()).toBe(1));
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
    expect(screen.queryByText("Loading…")).toBeNull();
  });
});
