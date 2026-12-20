import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  QUICK_ADD_LIMIT,
  QUICK_ADD_MIN_CHARS,
  useQuickAdd,
  useQuickAddSearch,
} from "./useQuickAddSearch";

/**
 * The search half of quick-add. The panel's rendering is covered in
 * HoldingsList.test.tsx; what matters here is that it never offers a card the
 * collector already owns (that reads as a bug and invites double-counting),
 * that a short prefix doesn't fire a half-catalog query, and that the add goes
 * through the LOT rpc rather than a bare quantity bump.
 */

const state = vi.hoisted(() => ({ rows: [] as unknown[], calls: [] as Record<string, unknown[]>[] }));
const rpc = vi.hoisted(() => vi.fn());

vi.mock("../supabaseClient", () => ({
  supabase: {
    from: () => {
      const ops: Record<string, unknown[]> = {};
      state.calls.push(ops);
      const settled = Promise.resolve({ data: state.rows, error: null });
      const proxy: unknown = new Proxy(settled, {
        get(target, prop) {
          if (prop === "then" || prop === "catch" || prop === "finally") {
            return (target as never as Record<string, () => void>)[prop as string]!.bind(target);
          }
          return (...args: unknown[]) => {
            ops[prop as string] = args;
            return proxy;
          };
        },
      });
      return proxy;
    },
    rpc: (...args: unknown[]) => rpc(...args),
  },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function card(id: string, name: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name,
    card_number: "1/131",
    card_set: "Prismatic Evolutions",
    series: "Scarlet & Violet",
    image_url: null,
    tcgplayer_price_cents: 1000,
    tcgplayer_prices_by_finish: { Normal: { market_cents: 1000 } },
    ...over,
  };
}

beforeEach(() => {
  state.rows = [];
  state.calls.length = 0;
  rpc.mockReset();
  rpc.mockResolvedValue({ error: null });
});

describe("useQuickAddSearch", () => {
  it("does not query on a prefix shorter than the minimum", async () => {
    const { result } = renderHook(() => useQuickAddSearch("um", new Set()), { wrapper });
    await waitFor(() => expect(result.current.enabled).toBe(false));
    expect(state.calls).toHaveLength(0);
    expect("um".length).toBeLessThan(QUICK_ADD_MIN_CHARS);
  });

  it("queries nothing when OWNED ONLY is on", async () => {
    state.rows = [card("a", "Umbreon ex")];
    const { result } = renderHook(() => useQuickAddSearch("umbreon", new Set(), true), {
      wrapper,
    });
    await waitFor(() => expect(result.current.enabled).toBe(false));
    expect(state.calls).toHaveLength(0);
    expect(result.current.candidates).toHaveLength(0);
  });

  it("returns unowned matches", async () => {
    state.rows = [card("a", "Umbreon ex"), card("b", "Umbreon VMAX")];
    const { result } = renderHook(() => useQuickAddSearch("umbreon", new Set()), { wrapper });
    await waitFor(() => expect(result.current.candidates).toHaveLength(2));
    expect(result.current.candidates.map((c) => c.name)).toEqual(["Umbreon ex", "Umbreon VMAX"]);
  });

  it("never offers a card that is already a holding", async () => {
    state.rows = [card("a", "Umbreon ex"), card("b", "Umbreon VMAX")];
    const { result } = renderHook(() => useQuickAddSearch("umbreon", new Set(["a"])), { wrapper });
    await waitFor(() => expect(result.current.candidates).toHaveLength(1));
    expect(result.current.candidates[0]!.id).toBe("b");
  });

  it("caps the offer even when the catalog matches broadly", async () => {
    state.rows = Array.from({ length: 20 }, (_, i) => card(`c${i}`, `Card ${i}`));
    const { result } = renderHook(() => useQuickAddSearch("card", new Set()), { wrapper });
    await waitFor(() => expect(result.current.candidates.length).toBeGreaterThan(0));
    expect(result.current.candidates).toHaveLength(QUICK_ADD_LIMIT);
  });

  it("treats a product with no card number as sealed, with a single finish", async () => {
    state.rows = [card("box", "Booster Box", { card_number: null, tcgplayer_prices_by_finish: null })];
    const { result } = renderHook(() => useQuickAddSearch("booster", new Set()), { wrapper });
    await waitFor(() => expect(result.current.candidates).toHaveLength(1));
    expect(result.current.candidates[0]!.isSealed).toBe(true);
    expect(result.current.candidates[0]!.finishes).toEqual(["Normal"]);
  });

  it("treats an unnumbered card WITH a rarity as a single, not sealed (20261116000000)", async () => {
    state.rows = [
      card("vm", "Victory Medal - 2010-2011 (Battle Road Spring)", {
        card_number: null,
        rarity: "Promo",
      }),
    ];
    const { result } = renderHook(() => useQuickAddSearch("victory medal", new Set()), { wrapper });
    await waitFor(() => expect(result.current.candidates).toHaveLength(1));
    expect(result.current.candidates[0]!.isSealed).toBe(false);
    // Its real TCGplayer finishes (not the sealed ["Normal"] placeholder path).
    expect(result.current.candidates[0]!.finishes).toEqual(["Normal"]);
  });

  it("always yields at least one finish, so a card can never be unaddable", async () => {
    state.rows = [
      card("x", "Odd Card", { tcgplayer_prices_by_finish: null, tcgplayer_price_cents: null }),
    ];
    const { result } = renderHook(() => useQuickAddSearch("odd", new Set()), { wrapper });
    await waitFor(() => expect(result.current.candidates).toHaveLength(1));
    expect(result.current.candidates[0]!.finishes.length).toBeGreaterThan(0);
  });
});

describe("useQuickAdd", () => {
  it("writes through collection_add_lot with no purchase price", async () => {
    const { result } = renderHook(() => useQuickAdd("user-1"), { wrapper });
    result.current.mutate({ cardId: "a", cardType: "Holo" });
    await waitFor(() => expect(rpc).toHaveBeenCalled());

    // A bare collection_adjust_quantity() bump creates no lot row — the exact
    // divergence collection_backfill_unlotted_lots() exists to repair.
    expect(rpc.mock.calls[0]![0]).toBe("collection_add_lot");
    const args = rpc.mock.calls[0]![1] as Record<string, unknown>;
    expect(args.p_card_id).toBe("a");
    expect(args.p_card_type).toBe("Holo");
    expect(args.p_quantity).toBe(1);
    // Null price → the table trigger stamps market value at add, so the
    // holding still yields a cost basis, labelled "(est.)".
    expect(args.p_price_cents).toBeNull();
  });

  it("invalidates the lots read too, so the new row shows its captured value at add", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const invalidated: unknown[] = [];
    vi.spyOn(client, "invalidateQueries").mockImplementation((filters) => {
      invalidated.push((filters as { queryKey?: unknown })?.queryKey);
      return Promise.resolve();
    });
    const { result } = renderHook(() => useQuickAdd("user-1"), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    result.current.mutate({ cardId: "a", cardType: "Normal" });
    await waitFor(() => expect(invalidated.length).toBeGreaterThan(0));

    // Quantities alone are not enough: the captured market-value-at-add that
    // produces the "(est.)" label lives in the lots read.
    // "personal" is the collection-scope segment every collection cache key
    // carries since collaborative binders landed (collectionKeyPart(null)).
    expect(invalidated).toContainEqual([
      "portfolio-valuation-lots",
      "user-1",
      "personal",
    ]);
  });

  it("refuses to write when signed out", async () => {
    const { result } = renderHook(() => useQuickAdd(undefined), { wrapper });
    result.current.mutate({ cardId: "a", cardType: "Normal" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(rpc).not.toHaveBeenCalled();
  });
});
