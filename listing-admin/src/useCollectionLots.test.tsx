import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuickAdjustLot, type CollectionLot } from "./useCollectionLots";
import { collectionKeyPart } from "./activeCollection";
import {
  collectionKey,
  userCollectionQueryKey,
  type CollectionQuantities,
} from "./useCollection";
import {
  gradedKey,
  userGradedCollectionQueryKey,
  type GradedCollectionQuantities,
} from "./useGradedCollection";

const mockRpc = vi.fn();

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: vi.fn(),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

const USER_ID = "user-1";
const CARD_ID = "card-1";
const BINDER_ID = "binder-1";
const BINDER_TARGET = { collectionId: BINDER_ID, binderId: BINDER_ID };

/** Mirrors the module-private lotsKey() in useCollectionLots.ts. */
const lotsKey = (collectionId: string | null) =>
  ["collection-lots", USER_ID, collectionKeyPart(collectionId), CARD_ID] as const;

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
  mockRpc.mockReset();
});

describe("useQuickAdjustLot — graded in a shared binder", () => {
  it("routes to binder_graded_adjust_quantity and paints no optimistic lot row", async () => {
    let resolveRpc!: (v: unknown) => void;
    mockRpc.mockReturnValue(new Promise((resolve) => (resolveRpc = resolve)));
    const { wrapper, queryClient } = makeHarness();
    queryClient.setQueryData<CollectionLot[]>(lotsKey(BINDER_ID), []);
    const gKey = userGradedCollectionQueryKey(USER_ID, BINDER_ID);
    queryClient.setQueryData<GradedCollectionQuantities>(gKey, {});

    const { result } = renderHook(
      () => useQuickAdjustLot(USER_ID, CARD_ID, BINDER_TARGET),
      { wrapper },
    );
    act(() => {
      result.current.mutate({
        cardId: CARD_ID,
        cardType: "Normal",
        delta: 1,
        gradingCompany: "PSA",
        grade: "10",
      });
    });

    // Optimistic graded quantity lands; no optimistic lot row is painted.
    await waitFor(() =>
      expect(queryClient.getQueryData<GradedCollectionQuantities>(gKey)).toEqual({
        [gradedKey(CARD_ID, "PSA", "10")]: 1,
      }),
    );
    expect(queryClient.getQueryData<CollectionLot[]>(lotsKey(BINDER_ID))).toEqual([]);

    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith("binder_graded_adjust_quantity", {
      p_collection_id: BINDER_ID,
      p_card_id: CARD_ID,
      p_company: "PSA",
      p_grade: "10",
      p_delta: 1,
    });

    act(() => resolveRpc({ data: 1, error: null }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("falls back to collection_quick_adjust_lot on ZB042", async () => {
    mockRpc
      .mockResolvedValueOnce({ data: null, error: { code: "ZB042", message: "personal" } })
      .mockResolvedValueOnce({ data: null, error: null });
    const { wrapper } = makeHarness();

    const { result } = renderHook(
      () => useQuickAdjustLot(USER_ID, CARD_ID, BINDER_TARGET),
      { wrapper },
    );
    act(() => {
      result.current.mutate({
        cardId: CARD_ID,
        cardType: "Normal",
        delta: 1,
        gradingCompany: "BGS",
        grade: "9.5",
      });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockRpc).toHaveBeenCalledTimes(2);
    expect(mockRpc.mock.calls[0][0]).toBe("binder_graded_adjust_quantity");
    expect(mockRpc.mock.calls[1]).toEqual([
      "collection_quick_adjust_lot",
      {
        p_card_id: CARD_ID,
        p_card_type: "Normal",
        p_delta: 1,
        p_grading_company: "BGS",
        p_grade: "9.5",
      },
    ]);
  });

  it("surfaces a non-ZB042 binder error and rolls back the graded quantity", async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { code: "ZB040", message: "Not a member of this collection" },
    });
    const { wrapper, queryClient } = makeHarness();
    const gKey = userGradedCollectionQueryKey(USER_ID, BINDER_ID);
    queryClient.setQueryData<GradedCollectionQuantities>(gKey, {});

    const { result } = renderHook(
      () => useQuickAdjustLot(USER_ID, CARD_ID, BINDER_TARGET),
      { wrapper },
    );
    act(() => {
      result.current.mutate({
        cardId: CARD_ID,
        cardType: "Normal",
        delta: 1,
        gradingCompany: "PSA",
        grade: "10",
      });
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(gKey)).toEqual({});
  });
});

describe("useQuickAdjustLot — raw in a shared binder (unchanged)", () => {
  it("routes to binder_adjust_quantity with no optimistic lot row", async () => {
    let resolveRpc!: (v: unknown) => void;
    mockRpc.mockReturnValue(new Promise((resolve) => (resolveRpc = resolve)));
    const { wrapper, queryClient } = makeHarness();
    queryClient.setQueryData<CollectionLot[]>(lotsKey(BINDER_ID), []);
    const cKey = userCollectionQueryKey(USER_ID, BINDER_ID);
    queryClient.setQueryData<CollectionQuantities>(cKey, {});

    const { result } = renderHook(
      () => useQuickAdjustLot(USER_ID, CARD_ID, BINDER_TARGET),
      { wrapper },
    );
    act(() => {
      result.current.mutate({ cardId: CARD_ID, cardType: "Holo", delta: 1 });
    });
    await waitFor(() =>
      expect(queryClient.getQueryData<CollectionQuantities>(cKey)).toEqual({
        [collectionKey(CARD_ID, "Holo")]: 1,
      }),
    );
    expect(queryClient.getQueryData<CollectionLot[]>(lotsKey(BINDER_ID))).toEqual([]);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith("binder_adjust_quantity", {
      p_collection_id: BINDER_ID,
      p_card_id: CARD_ID,
      p_card_type: "Holo",
      p_delta: 1,
    });
    act(() => resolveRpc({ data: 1, error: null }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("falls back to collection_quick_adjust_lot on ZB042", async () => {
    mockRpc
      .mockResolvedValueOnce({ data: null, error: { code: "ZB042", message: "personal" } })
      .mockResolvedValueOnce({ data: null, error: null });
    const { wrapper } = makeHarness();
    const { result } = renderHook(
      () => useQuickAdjustLot(USER_ID, CARD_ID, BINDER_TARGET),
      { wrapper },
    );
    act(() => {
      result.current.mutate({ cardId: CARD_ID, cardType: "Normal", delta: -1 });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockRpc.mock.calls.map((c) => c[0])).toEqual([
      "binder_adjust_quantity",
      "collection_quick_adjust_lot",
    ]);
  });
});

describe("useQuickAdjustLot — personal collection (unchanged)", () => {
  it("graded quick-add uses collection_quick_adjust_lot and paints an optimistic lot row", async () => {
    let resolveRpc!: (v: unknown) => void;
    mockRpc.mockReturnValue(new Promise((resolve) => (resolveRpc = resolve)));
    const { wrapper, queryClient } = makeHarness();
    queryClient.setQueryData<CollectionLot[]>(lotsKey(null), []);

    const { result } = renderHook(() => useQuickAdjustLot(USER_ID, CARD_ID), { wrapper });
    act(() => {
      result.current.mutate({
        cardId: CARD_ID,
        cardType: "Normal",
        delta: 1,
        gradingCompany: "PSA",
        grade: "10",
      });
    });
    await waitFor(() =>
      expect(queryClient.getQueryData<CollectionLot[]>(lotsKey(null))).toHaveLength(1),
    );
    expect(mockRpc).toHaveBeenCalledWith("collection_quick_adjust_lot", {
      p_card_id: CARD_ID,
      p_card_type: "Normal",
      p_delta: 1,
      p_grading_company: "PSA",
      p_grade: "10",
    });
    act(() => resolveRpc({ data: null, error: null }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });
});
