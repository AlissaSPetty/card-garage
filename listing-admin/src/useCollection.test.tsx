import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectionKey,
  fetchUserCollection,
  useCollectionAdjust,
  useCollectionQuantities,
  userCollectionQueryKey,
  type CollectionQuantities,
} from "./useCollection";

const mockFrom = vi.fn();
const mockRpc = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

const USER_ID = "user-1";
const CARD_ID = "card-1";

function selectChain(rows: unknown[], error: { message: string } | null = null) {
  return {
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        order: vi.fn().mockReturnValue({
          range: vi.fn().mockResolvedValue({ data: rows, error }),
        }),
      }),
    }),
  };
}

function makeHarness() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

beforeEach(() => {
  mockFrom.mockReset();
  mockRpc.mockReset();
});

describe("fetchUserCollection", () => {
  it("builds a cardId::finish quantity map", async () => {
    mockFrom.mockReturnValue(
      selectChain([
        { pokemon_card_image_id: CARD_ID, card_type: "Normal", quantity: 2 },
        { pokemon_card_image_id: CARD_ID, card_type: "Holo", quantity: 1 },
        { pokemon_card_image_id: "card-2", card_type: "Reverse Holo", quantity: 4 },
      ]),
    );
    const map = await fetchUserCollection(USER_ID);
    expect(map).toEqual({
      [collectionKey(CARD_ID, "Normal")]: 2,
      [collectionKey(CARD_ID, "Holo")]: 1,
      [collectionKey("card-2", "Reverse Holo")]: 4,
    });
    expect(mockFrom).toHaveBeenCalledWith("user_collection_cards");
  });

  it("throws on a fetch error", async () => {
    mockFrom.mockReturnValue(selectChain([], { message: "boom" }));
    await expect(fetchUserCollection(USER_ID)).rejects.toThrow("boom");
  });
});

describe("useCollectionQuantities", () => {
  it("loads quantities into the user-scoped key", async () => {
    mockFrom.mockReturnValue(
      selectChain([
        { pokemon_card_image_id: CARD_ID, card_type: "Normal", quantity: 3 },
      ]),
    );
    const { wrapper, queryClient } = makeHarness();
    const { result } = renderHook(() => useCollectionQuantities(USER_ID), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      [collectionKey(CARD_ID, "Normal")]: 3,
    });
    expect(
      queryClient.getQueryData(userCollectionQueryKey(USER_ID, null)),
    ).toBeDefined();
  });

  it("stays disabled without a userId", () => {
    const { wrapper } = makeHarness();
    const { result } = renderHook(() => useCollectionQuantities(undefined), {
      wrapper,
    });
    expect(result.current.fetchStatus).toBe("idle");
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe("useCollectionAdjust", () => {
  function seed(queryClient: QueryClient, data: CollectionQuantities) {
    queryClient.setQueryData(userCollectionQueryKey(USER_ID, null), data);
  }

  it("applies the optimistic increment before the RPC resolves, then reconciles", async () => {
    let resolveRpc!: (v: unknown) => void;
    mockRpc.mockReturnValue(new Promise((resolve) => (resolveRpc = resolve)));
    const { wrapper, queryClient } = makeHarness();
    seed(queryClient, {});

    const { result } = renderHook(() => useCollectionAdjust(USER_ID), { wrapper });
    act(() => {
      result.current.mutate({ cardId: CARD_ID, cardType: "Holo", delta: 1 });
    });

    // Optimistic value lands immediately.
    await waitFor(() =>
      expect(
        queryClient.getQueryData<CollectionQuantities>(
          userCollectionQueryKey(USER_ID, null),
        ),
      ).toEqual({ [collectionKey(CARD_ID, "Holo")]: 1 }),
    );
    expect(mockRpc).toHaveBeenCalledWith("collection_adjust_quantity", {
      p_card_id: CARD_ID,
      p_card_type: "Holo",
      p_delta: 1,
    });

    // Server says the authoritative quantity is 5 (e.g. another tab added too).
    act(() => resolveRpc({ data: 5, error: null }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(
      queryClient.getQueryData<CollectionQuantities>(
        userCollectionQueryKey(USER_ID, null),
      ),
    ).toEqual({ [collectionKey(CARD_ID, "Holo")]: 5 });
  });

  it("rolls back the optimistic update when the RPC errors", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "rls denied" } });
    const { wrapper, queryClient } = makeHarness();
    seed(queryClient, { [collectionKey(CARD_ID, "Normal")]: 2 });

    const { result } = renderHook(() => useCollectionAdjust(USER_ID), { wrapper });
    act(() => {
      result.current.mutate({ cardId: CARD_ID, cardType: "Normal", delta: 1 });
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("rls denied");
    expect(
      queryClient.getQueryData<CollectionQuantities>(
        userCollectionQueryKey(USER_ID, null),
      ),
    ).toEqual({ [collectionKey(CARD_ID, "Normal")]: 2 });
  });

  it("removes the key when a decrement reaches zero", async () => {
    mockRpc.mockResolvedValue({ data: 0, error: null });
    const { wrapper, queryClient } = makeHarness();
    seed(queryClient, { [collectionKey(CARD_ID, "Normal")]: 1 });

    const { result } = renderHook(() => useCollectionAdjust(USER_ID), { wrapper });
    act(() => {
      result.current.mutate({ cardId: CARD_ID, cardType: "Normal", delta: -1 });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(
      queryClient.getQueryData<CollectionQuantities>(
        userCollectionQueryKey(USER_ID, null),
      ),
    ).toEqual({});
  });

  it("treats a decrement on nothing owned as a no-op at quantity 0", async () => {
    mockRpc.mockResolvedValue({ data: 0, error: null });
    const { wrapper, queryClient } = makeHarness();
    seed(queryClient, {});

    const { result } = renderHook(() => useCollectionAdjust(USER_ID), { wrapper });
    act(() => {
      result.current.mutate({ cardId: CARD_ID, cardType: "Normal", delta: -1 });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(
      queryClient.getQueryData<CollectionQuantities>(
        userCollectionQueryKey(USER_ID, null),
      ),
    ).toEqual({});
  });

  it("skips reconciliation while a later adjustment for the same card+finish is in flight", async () => {
    const resolvers: Array<(v: unknown) => void> = [];
    mockRpc.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { wrapper, queryClient } = makeHarness();
    seed(queryClient, {});

    const { result } = renderHook(() => useCollectionAdjust(USER_ID), { wrapper });
    act(() => {
      result.current.mutate({ cardId: CARD_ID, cardType: "Holo", delta: 1 });
      result.current.mutate({ cardId: CARD_ID, cardType: "Holo", delta: 1 });
    });
    await waitFor(() => expect(resolvers.length).toBe(2));
    // Optimistic count reflects both clicks.
    expect(
      queryClient.getQueryData<CollectionQuantities>(
        userCollectionQueryKey(USER_ID, null),
      ),
    ).toEqual({ [collectionKey(CARD_ID, "Holo")]: 2 });

    // First response (qty 1) must NOT regress the count while the second is pending.
    act(() => resolvers[0]({ data: 1, error: null }));
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(
      queryClient.getQueryData<CollectionQuantities>(
        userCollectionQueryKey(USER_ID, null),
      ),
    ).toEqual({ [collectionKey(CARD_ID, "Holo")]: 2 });

    // Final response reconciles to the authoritative value.
    act(() => resolvers[1]({ data: 2, error: null }));
    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(
      queryClient.getQueryData<CollectionQuantities>(
        userCollectionQueryKey(USER_ID, null),
      ),
    ).toEqual({ [collectionKey(CARD_ID, "Holo")]: 2 });
  });
});
