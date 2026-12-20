import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const limit = vi.fn();
const select = vi.fn(() => ({ limit }));
const from = vi.fn(() => ({ select }));
vi.mock("./supabaseClient", () => ({ supabase: { from: (...a: unknown[]) => from(...(a as [])) } }));

import { DEALS_BADGE_CAP, useDealsBadgeCount } from "./useHeaderBadges";

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe("useDealsBadgeCount", () => {
  beforeEach(() => {
    limit.mockReset();
    select.mockClear();
    from.mockClear();
  });

  it("reads a bounded row set, never a full exact count", async () => {
    limit.mockResolvedValue({ data: [{}, {}, {}], error: null });
    const { result } = renderHook(() => useDealsBadgeCount(), { wrapper });
    await waitFor(() => expect(result.current).toBe(3));
    expect(from).toHaveBeenCalledWith("market_deal_finder");
    expect(select).toHaveBeenCalledWith("pokemon_card_image_id");
    expect(select).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ count: expect.anything() }));
    expect(limit).toHaveBeenCalledWith(DEALS_BADGE_CAP);
  });

  it("returns the cap when there are at least that many deals (header shows 99+)", async () => {
    limit.mockResolvedValue({ data: Array.from({ length: DEALS_BADGE_CAP }, () => ({})), error: null });
    const { result } = renderHook(() => useDealsBadgeCount(), { wrapper });
    await waitFor(() => expect(result.current).toBe(DEALS_BADGE_CAP));
    expect(DEALS_BADGE_CAP).toBeGreaterThan(99);
  });

  it("fails soft to 0 on an error (e.g. statement timeout)", async () => {
    limit.mockResolvedValue({ data: null, error: { code: "57014" } });
    const { result } = renderHook(() => useDealsBadgeCount(), { wrapper });
    await waitFor(() => expect(limit).toHaveBeenCalled());
    expect(result.current).toBe(0);
  });
});
