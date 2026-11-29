import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCardDetailPrefetch } from "./useCardDetailPrefetch";

// ---------------------------------------------------------------------------
// Supabase mock
// ---------------------------------------------------------------------------
const mockFrom = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (table: string) => mockFrom(table),
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const CARD_ID = "card-abc";

const CARD_ROW = {
  id: CARD_ID,
  tcgplayer_product_id: 99,
  tcgplayer_price_cents: 250,
  name: "Charizard",
  card_set: "Base Set",
};

const SOLD_ROWS = [
  {
    id: "sc1",
    pokemon_card_image_id: CARD_ID,
    card_type: "Normal",
    average_price_cents: 250,
    sample_size: 10,
    updated_at: "2024-01-01T00:00:00Z",
  },
];

type Result = { data: unknown; error: { message: string } | null };

/**
 * Chainable + thenable stand-in for a PostgREST query builder (same shape as
 * CardDetailPage.test.tsx): any modifier call returns the builder, and
 * awaiting it (or calling maybeSingle) resolves with the given response.
 */
function makeBuilder(response: Result | Promise<Result>) {
  const promise = Promise.resolve(response);
  const builder: Record<string, unknown> = {
    maybeSingle: () =>
      promise.then(({ data, error }) => ({
        data: Array.isArray(data) ? (data[0] ?? null) : data,
        error,
      })),
    then: (
      onFulfilled?: (value: Result) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => promise.then(onFulfilled, onRejected),
  };
  for (const method of ["select", "eq"]) builder[method] = () => builder;
  return builder;
}

function tablesQueried(): string[] {
  return mockFrom.mock.calls.map((c) => c[0] as string);
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------
let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function setup() {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderHook(() => useCardDetailPrefetch(), { wrapper });
}

beforeEach(() => {
  vi.useFakeTimers();
  mockFrom.mockReset();
  mockFrom.mockImplementation((table: string) => {
    if (table === "pokemon_card_images_with_market_activity") {
      return makeBuilder({ data: CARD_ROW, error: null });
    }
    if (table === "market_sold_comps") {
      return makeBuilder({ data: SOLD_ROWS, error: null });
    }
    return makeBuilder({ data: [], error: null });
  });
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe("useCardDetailPrefetch", () => {
  it("seeds identity + sold-comps into the TanStack cache once the debounce elapses", async () => {
    const { result } = setup();
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    expect(tablesQueried()).toEqual([]);

    await vi.advanceTimersByTimeAsync(199);
    expect(tablesQueried()).toEqual([]); // debounce window not over yet

    await vi.advanceTimersByTimeAsync(1);
    expect(queryClient.getQueryData(["card-detail-identity", CARD_ID])).toEqual(CARD_ROW);
    expect(queryClient.getQueryData(["card-detail-sold-comps", CARD_ID])).toEqual(SOLD_ROWS);
    expect(new Set(tablesQueried())).toEqual(
      new Set(["pokemon_card_images_with_market_activity", "market_sold_comps"]),
    );
  });

  it("cancelPrefetchCardDetail before the debounce elapses suppresses the fetch", async () => {
    const { result } = setup();
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    await vi.advanceTimersByTimeAsync(100);
    act(() => {
      result.current.cancelPrefetchCardDetail(CARD_ID);
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(tablesQueried()).toEqual([]);
  });

  it("a repeat call within the window resets the debounce (fast scan across tiles)", async () => {
    const { result } = setup();
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    await vi.advanceTimersByTimeAsync(150);
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    // 300ms after the first call, but only 150ms after the second.
    await vi.advanceTimersByTimeAsync(150);
    expect(tablesQueried()).toEqual([]);

    await vi.advanceTimersByTimeAsync(60); // 210ms after the second call
    expect(new Set(tablesQueried())).toEqual(
      new Set(["pokemon_card_images_with_market_activity", "market_sold_comps"]),
    );
  });

  it("drops the 4th in-flight prefetch when the concurrency cap (3) is reached", async () => {
    // Identity fetches hang until we resolve them, so the in-flight cap is
    // observable. One shared promise settles all three at once.
    let resolveIdentity!: (value: Result) => void;
    const identityPromise = new Promise<Result>((resolve) => {
      resolveIdentity = resolve;
    });
    mockFrom.mockImplementation((table: string) =>
      table === "pokemon_card_images_with_market_activity"
        ? makeBuilder(identityPromise)
        : makeBuilder({ data: SOLD_ROWS, error: null }),
    );

    const identityCalls = () =>
      tablesQueried().filter((t) => t === "pokemon_card_images_with_market_activity").length;

    const { result } = setup();
    for (const id of ["c1", "c2", "c3"]) {
      act(() => {
        result.current.prefetchCardDetail(id);
      });
    }
    await vi.advanceTimersByTimeAsync(200);
    expect(identityCalls()).toBe(3); // one hung identity query each

    // c4's debounce elapses while all three are still in flight — the fetch
    // is skipped for this pass (the hook drops, it does not requeue).
    act(() => {
      result.current.prefetchCardDetail("c4");
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(identityCalls()).toBe(3);

    // Once the first pass settles, the slot frees and a fresh prefetch runs.
    await act(async () => {
      resolveIdentity({ data: CARD_ROW, error: null });
    });
    act(() => {
      result.current.prefetchCardDetail("c4");
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(identityCalls()).toBe(4);
  });

  it("does not re-fetch while the cache entry is still fresh (60s staleTime)", async () => {
    const { result } = setup();
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(tablesQueried()).toHaveLength(2);

    // Second hover over the same tile moments later: the fresh cache entry
    // short-circuits both prefetches.
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(tablesQueried()).toHaveLength(2);
  });

  it("re-fetches once the cache entry goes stale (past the 60s staleTime)", async () => {
    const { result } = setup();
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(tablesQueried()).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(60_000); // entry is now stale
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(tablesQueried()).toHaveLength(4);
  });

  it("a failed prefetch is NOT cached as a value (error stays an error)", async () => {
    // Regression: the queryFns used to discard the Supabase error and return
    // data ?? null / data ?? [], so a failed request cached null / [] as a
    // SUCCESS for 60s — and CardDetailPage's hadCached check then rendered a
    // cached null as "no such card" with no error message (the IDB-persisted
    // copy could outlive the session).
    mockFrom.mockImplementation(() =>
      makeBuilder({ data: null, error: { message: "boom" } }),
    );
    const { result } = setup();
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    await vi.advanceTimersByTimeAsync(200);
    // Entry absent, not null — so CardDetailPage's own fetch + error path
    // still runs when the card page opens.
    expect(queryClient.getQueryData(["card-detail-identity", CARD_ID])).toBeUndefined();
    expect(queryClient.getQueryData(["card-detail-sold-comps", CARD_ID])).toBeUndefined();
    // …and the failure is recorded as a failure.
    expect(
      queryClient.getQueryState(["card-detail-identity", CARD_ID])?.error?.message,
    ).toBe("boom");
  });

  it("a failing prefetch calls each table exactly once (no retry)", async () => {
    mockFrom.mockImplementation(() =>
      makeBuilder({ data: null, error: { message: "boom" } }),
    );
    // Retries ON at the client level — only the hook's own retry:false can
    // stop them. (setup()'s client disables retries, which would make this
    // test pass even if the hook dropped retry:false.)
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: 3, retryDelay: 10 } },
    });
    const { result } = renderHook(() => useCardDetailPrefetch(), { wrapper });
    act(() => {
      result.current.prefetchCardDetail(CARD_ID);
    });
    await vi.advanceTimersByTimeAsync(200 + 1_000); // debounce + time for any retries
    const calls = tablesQueried();
    expect(calls.filter((t) => t === "pokemon_card_images_with_market_activity")).toHaveLength(1);
    expect(calls.filter((t) => t === "market_sold_comps")).toHaveLength(1);
  });
});
