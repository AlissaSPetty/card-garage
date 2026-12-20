import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  gradedKey,
  useGradedCollectionAdjust,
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

describe("useGradedCollectionAdjust", () => {
  it("uses the personal RPC when no binder is active", async () => {
    mockRpc.mockResolvedValue({ data: 1, error: null });
    const { wrapper, queryClient } = makeHarness();
    queryClient.setQueryData(userGradedCollectionQueryKey(USER_ID, null), {});

    const { result } = renderHook(() => useGradedCollectionAdjust(USER_ID), { wrapper });
    act(() => {
      result.current.mutate({ cardId: CARD_ID, company: "PSA", grade: "10", delta: 1 });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith("graded_collection_adjust_quantity", {
      p_card_id: CARD_ID,
      p_company: "PSA",
      p_grade: "10",
      p_delta: 1,
    });
  });

  it("routes a binder write to binder_graded_adjust_quantity and reconciles the binder-scoped cache", async () => {
    mockRpc.mockResolvedValue({ data: 3, error: null });
    const { wrapper, queryClient } = makeHarness();
    const key = userGradedCollectionQueryKey(USER_ID, BINDER_ID);
    queryClient.setQueryData<GradedCollectionQuantities>(key, {
      [gradedKey(CARD_ID, "PSA", "10")]: 1,
    });

    const { result } = renderHook(
      () => useGradedCollectionAdjust(USER_ID, BINDER_TARGET),
      { wrapper },
    );
    act(() => {
      result.current.mutate({ cardId: CARD_ID, company: "PSA", grade: "10", delta: 1 });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith("binder_graded_adjust_quantity", {
      p_collection_id: BINDER_ID,
      p_card_id: CARD_ID,
      p_company: "PSA",
      p_grade: "10",
      p_delta: 1,
    });
    expect(queryClient.getQueryData<GradedCollectionQuantities>(key)).toEqual({
      [gradedKey(CARD_ID, "PSA", "10")]: 3,
    });
  });

  it("falls back to the personal RPC when the binder RPC refuses a personal collection (ZB042)", async () => {
    mockRpc
      .mockResolvedValueOnce({ data: null, error: { code: "ZB042", message: "personal" } })
      .mockResolvedValueOnce({ data: 2, error: null });
    const { wrapper } = makeHarness();

    const { result } = renderHook(
      () => useGradedCollectionAdjust(USER_ID, BINDER_TARGET),
      { wrapper },
    );
    act(() => {
      result.current.mutate({ cardId: CARD_ID, company: "CGC", grade: "9.5", delta: 1 });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockRpc).toHaveBeenCalledTimes(2);
    expect(mockRpc.mock.calls[0][0]).toBe("binder_graded_adjust_quantity");
    expect(mockRpc.mock.calls[1]).toEqual([
      "graded_collection_adjust_quantity",
      { p_card_id: CARD_ID, p_company: "CGC", p_grade: "9.5", p_delta: 1 },
    ]);
    expect(result.current.data).toBe(2);
  });

  it("surfaces other binder errors without falling back, rolling the optimistic update back", async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { code: "ZB041", message: "This binder is archived and read-only" },
    });
    const { wrapper, queryClient } = makeHarness();
    const key = userGradedCollectionQueryKey(USER_ID, BINDER_ID);
    queryClient.setQueryData<GradedCollectionQuantities>(key, {});

    const { result } = renderHook(
      () => useGradedCollectionAdjust(USER_ID, BINDER_TARGET),
      { wrapper },
    );
    act(() => {
      result.current.mutate({ cardId: CARD_ID, company: "PSA", grade: "10", delta: 1 });
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(result.current.error?.message).toBe("This binder is archived and read-only");
    expect(queryClient.getQueryData(key)).toEqual({});
  });
});
