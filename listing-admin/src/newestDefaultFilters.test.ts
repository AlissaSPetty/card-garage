import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("./supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import {
  fetchNewestDefaultGridGroupFilters,
  resetNewestDefaultFiltersMemo,
} from "./newestDefaultFilters";

const ROWS = [{ series_group: "me", card_set: "ME06: Delta Reign" }];

describe("fetchNewestDefaultGridGroupFilters", () => {
  beforeEach(() => {
    rpc.mockReset();
    resetNewestDefaultFiltersMemo();
    window.__earlyDefaultFilters = undefined;
  });

  it("adopts the index.html prefetch without an RPC call", async () => {
    window.__earlyDefaultFilters = Promise.resolve(ROWS);
    await expect(fetchNewestDefaultGridGroupFilters()).resolves.toEqual(ROWS);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("falls back to one RPC when the prefetch failed (resolved null)", async () => {
    window.__earlyDefaultFilters = Promise.resolve(null);
    rpc.mockResolvedValue({ data: ROWS, error: null });
    await expect(fetchNewestDefaultGridGroupFilters()).resolves.toEqual(ROWS);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("newest_default_grid_group_filters");
  });

  it("shares one request across concurrent and later callers within the TTL", async () => {
    rpc.mockResolvedValue({ data: ROWS, error: null });
    const [a, b] = await Promise.all([
      fetchNewestDefaultGridGroupFilters(),
      fetchNewestDefaultGridGroupFilters(),
    ]);
    const c = await fetchNewestDefaultGridGroupFilters();
    expect(a).toEqual(ROWS);
    expect(b).toEqual(ROWS);
    expect(c).toEqual(ROWS);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("refetches after the memo TTL", async () => {
    vi.useFakeTimers();
    try {
      rpc.mockResolvedValue({ data: ROWS, error: null });
      await fetchNewestDefaultGridGroupFilters();
      vi.advanceTimersByTime(5 * 60 * 1000 + 1);
      await fetchNewestDefaultGridGroupFilters();
      expect(rpc).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects on an RPC error and evicts it so the next caller retries", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    await expect(fetchNewestDefaultGridGroupFilters()).rejects.toEqual({ message: "boom" });
    rpc.mockResolvedValueOnce({ data: ROWS, error: null });
    await expect(fetchNewestDefaultGridGroupFilters()).resolves.toEqual(ROWS);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
