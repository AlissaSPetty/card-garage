import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { DEFAULT_DEAL_FILTERS, useDealFinder } from "./useDealFinder";

const or = vi.hoisted(() => vi.fn());
vi.mock("./supabaseClient", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "gte", "order"]) q[m] = () => q;
  q.or = (f: string) => (or(f), q);
  q.limit = () => Promise.resolve({ data: [], error: null });
  return { supabase: { from: () => q } };
});

it("keeps deals whose source publishes no sale count", async () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useDealFinder(DEFAULT_DEAL_FILTERS), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(or).toHaveBeenCalledWith("sold_sample_size.is.null,sold_sample_size.gte.2");
});
