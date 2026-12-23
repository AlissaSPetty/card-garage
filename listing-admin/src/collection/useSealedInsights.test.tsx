import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GHOST_PAGE_SIZE,
  useSealedGhostPage,
  useSealedInsights,
  useSealedProductMeta,
} from "./useSealedInsights";
import type { PortfolioLine } from "../usePortfolioValuation";

/**
 * React-level coverage for the sealed enrichment reads.
 *
 * `sealedMetrics.test.ts` covers the pure derivations; this file covers what
 * only exists in the hook body — that ids are chunked before they reach the
 * URL, that the ghost list is a cumulative paged range with a unique tiebreak,
 * that owned products are excluded from the catalog rows client-side, and that
 * the result survives the Map round trip a hydrated IndexedDB cache subjects it
 * to. Same builder-mock shape as `useCollectionInsightsQueries.test.tsx`.
 */

const calls = vi.hoisted(() => ({ log: [] as { table: string; ops: Record<string, unknown[]> }[] }));
const responses = vi.hoisted(() => ({
  byTable: new Map<string, Array<{ data: unknown; error: null; count?: number }>>(),
}));

vi.mock("../supabaseClient", () => ({
  supabase: { from: (table: string) => builder(table) },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function builder(table: string) {
  const ops: Record<string, unknown[]> = {};
  calls.log.push({ table, ops });
  const queue = responses.byTable.get(table) ?? [];
  const result = queue.shift() ?? { data: [], error: null };
  const settled = Promise.resolve(result);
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
  return proxy as never;
}

const VIEW = "pokemon_sealed_products_browse";

function queue(...results: { data: unknown[]; count?: number }[]) {
  responses.byTable.set(
    VIEW,
    results.map((r) => ({ data: r.data, error: null, count: r.count })),
  );
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const requests = () => calls.log.filter((c) => c.table === VIEW);

function row(over: Record<string, unknown> = {}) {
  return {
    id: "prod-1",
    name: "Booster Box",
    category: "booster_box",
    retail_price_cents: null,
    is_unreleased: false,
    tcgplayer_price_cents: 12_000,
    ...over,
  };
}

function line(over: Partial<PortfolioLine> = {}): PortfolioLine {
  return { cardId: "prod-1", isSealed: true, ...over } as PortfolioLine;
}

beforeEach(() => {
  calls.log.length = 0;
  responses.byTable.clear();
});

describe("useSealedProductMeta", () => {
  it("splits 300 ids into 120-sized chunks so the filter fits in the URL", async () => {
    const ids = Array.from({ length: 300 }, (_, i) => `prod-${i}`);
    queue({ data: [] }, { data: [] }, { data: [] });

    const { result } = renderHook(() => useSealedProductMeta(ids, true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(requests().map((c) => (c.ops.in?.[1] as string[]).length)).toEqual([120, 120, 60]);
  });

  it("orders on the unique key, because the paging is unsound without a total order", async () => {
    queue({ data: [] });
    const { result } = renderHook(() => useSealedProductMeta(["a"], true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(requests()[0]!.ops.order?.[0]).toBe("id");
  });

  it("keys the taxonomy by product id, carrying MSRP and the unreleased flag", async () => {
    queue({
      data: [
        row({ id: "a", category: "elite_trainer_box", retail_price_cents: 4_999 }),
        row({ id: "b", category: null, is_unreleased: true }),
      ],
    });
    responses.byTable.set("pokemon_card_images", [
      { data: [{ id: "a", retail_price_source: "type_default" }], error: null },
    ]);

    const { result } = renderHook(() => useSealedProductMeta(["a", "b"], true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toBeInstanceOf(Map);
    expect(result.current.data!.get("a")).toEqual({
      category: "elite_trainer_box",
      retailPriceCents: 4_999,
      retailPriceSource: "type_default",
      isUnreleased: false,
    });
    // Only products that have an MSRP are looked up.
    const lookup = calls.log.find((c) => c.table === "pokemon_card_images")!;
    expect(lookup.ops.in?.[1]).toEqual(["a"]);
    expect(result.current.data!.get("b")!.category).toBeNull();
    expect(result.current.data!.get("b")!.isUnreleased).toBe(true);
  });

  it("fires nothing when disabled or when there is nothing to enrich", async () => {
    renderHook(() => useSealedProductMeta(["a"], false), { wrapper });
    renderHook(() => useSealedProductMeta([], true), { wrapper });
    await new Promise((r) => setTimeout(r, 10));
    expect(requests()).toHaveLength(0);
  });
});

describe("useSealedGhostPage", () => {
  it("requests a cumulative range so LOAD MORE appends rather than replaces", async () => {
    queue({ data: [], count: 4412 });
    const { result } = renderHook(() => useSealedGhostPage(3, new Set(), true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(requests()[0]!.ops.range).toEqual([0, 3 * GHOST_PAGE_SIZE - 1]);
  });

  it("orders by price with a unique id tiebreak, so pages cannot drift", async () => {
    queue({ data: [], count: 0 });
    const { result } = renderHook(() => useSealedGhostPage(1, new Set(), true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const ops = requests()[0]!.ops;
    // The proxy records the last call per operator; both orders were issued,
    // and the tiebreak must be the one that lands last.
    expect(ops.order?.[0]).toBe("id");
    expect(ops.select?.[1]).toEqual({ count: "exact" });
  });

  it("excludes owned products client-side, never with an unbounded not.in filter", async () => {
    queue({ data: [row({ id: "owned" }), row({ id: "free" })], count: 2 });
    const { result } = renderHook(
      () => useSealedGhostPage(1, new Set(["owned"]), true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data!.rows.map((r) => r.id)).toEqual(["free"]);
    // The total is the catalog's, not the filtered page's — the footer counts
    // tracked products, and a filtered count would shrink as you buy things.
    expect(result.current.data!.total).toBe(2);
    expect(requests()[0]!.ops.not).toBeUndefined();
  });

  it("reports a zero total rather than crashing when the count header is absent", async () => {
    queue({ data: [row()] });
    const { result } = renderHook(() => useSealedGhostPage(1, new Set(), true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.total).toBe(0);
  });

  it("does not fire while disabled — the catalog count is a full-table read", async () => {
    renderHook(() => useSealedGhostPage(1, new Set(), false), { wrapper });
    await new Promise((r) => setTimeout(r, 10));
    expect(requests()).toHaveLength(0);
  });
});

describe("useSealedInsights", () => {
  it("fires nothing at all under a non-sealed scope", async () => {
    renderHook(
      () => useSealedInsights([line()], { enabled: false, ownership: "all", page: 1 }),
      { wrapper },
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(requests()).toHaveLength(0);
  });

  it("skips the catalog query under OWNED but still enriches the holdings", async () => {
    queue({ data: [row({ id: "prod-1" })] });
    const { result } = renderHook(
      () => useSealedInsights([line()], { enabled: true, ownership: "owned", page: 1 }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.metaByCardId.size).toBe(1));

    expect(requests()).toHaveLength(1);
    expect(result.current.ghostRows).toEqual([]);
    expect(result.current.ghostTotal).toBe(0);
  });

  it("de-duplicates owned ids before they reach the filter", async () => {
    queue({ data: [] });
    const { result } = renderHook(
      () =>
        useSealedInsights([line(), line(), line({ cardId: "prod-2" })], {
          enabled: true,
          ownership: "owned",
          page: 1,
        }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(requests()[0]!.ops.in?.[1]).toEqual(["prod-1", "prod-2"]);
  });

  it("recovers a Map from a cache entry that hydrated as a plain object", async () => {
    // What an IndexedDB entry written by an older build looks like coming back:
    // `JSON.stringify(new Map())` is `{}`, so the hook's own type lies and
    // `.get is not a function` reaches the modules unless asMap() intervenes.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    client.setQueryData(["collection-sealed-meta", "prod-1"], {
      "prod-1": { category: "booster_box", retailPriceCents: null, isUnreleased: false },
    });

    const { result } = renderHook(
      () => useSealedInsights([line()], { enabled: true, ownership: "owned", page: 1 }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );

    await waitFor(() => expect(result.current.metaByCardId.size).toBe(1));
    expect(result.current.metaByCardId.get("prod-1")!.category).toBe("booster_box");
  });

  it("does not hold the owned holdings behind the catalog page beside them", async () => {
    queue({ data: [row({ id: "prod-1" })] });
    const { result } = renderHook(
      () => useSealedInsights([line()], { enabled: true, ownership: "all", page: 1 }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.metaByCardId.size).toBe(1);
  });
});
