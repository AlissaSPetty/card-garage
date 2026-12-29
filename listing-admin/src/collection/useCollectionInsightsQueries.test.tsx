import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useEbayListingByHolding,
  useSalesVelocity,
  useSetCatalog,
  useWatchedCardDetails,
} from "./useCollectionInsights";

/**
 * React-level coverage for the six enrichment reads.
 *
 * `useCollectionInsights.test.ts` covers the pure helpers and
 * `__tests__/integration/collectionDetail.integration.test.ts` covers the real
 * column shapes and RLS posture. Neither runs the hooks, so nothing until now
 * asserted the parts that only exist in the hook body: that ids are actually
 * chunked before they reach the URL, that a paged read keeps paging, that the
 * results come back as real Maps keyed the way the modules index them, and
 * that the paid gates keep the query from firing at all.
 */

const calls = vi.hoisted(() => ({ log: [] as { table: string; ops: Record<string, unknown[]> }[] }));
const responses = vi.hoisted(() => ({
  byTable: new Map<string, Array<{ data: unknown; error: { message: string } | null }>>(),
}));

vi.mock("../supabaseClient", () => ({
  supabase: { from: (table: string) => builder(table) },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

/**
 * PostgREST-style builder that records every operator it was handed. Each
 * `.from()` pops the next queued response for that table, so a test can queue
 * one response per expected request and assert the request count exactly —
 * that is what makes "did it chunk?" and "did it keep paging?" observable.
 */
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

function queue(table: string, ...results: unknown[][]) {
  responses.byTable.set(
    table,
    results.map((data) => ({ data, error: null })),
  );
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const requestsTo = (table: string) => calls.log.filter((c) => c.table === table);

beforeEach(() => {
  calls.log.length = 0;
  responses.byTable.clear();
});

describe("useEbayListingByHolding", () => {
  it("splits 300 ids into 120-sized chunks so the filter fits in the URL", async () => {
    const ids = Array.from({ length: 300 }, (_, i) => `card-${i}`);
    queue("market_rss_cards", [], [], []);

    const { result } = renderHook(() => useEbayListingByHolding(ids), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const sent = requestsTo("market_rss_cards").map((c) => (c.ops.in?.[1] as string[]).length);
    expect(sent).toEqual([120, 120, 60]);
  });

  it("uses the linked listing's own price, never the row's average", async () => {
    const row = (id: string, type: string, prices: unknown, url: string | null = "u") => ({
      pokemon_card_image_id: id,
      card_type: type,
      price_cents_history: prices,
      average_price_cents: 650,
      listing_url: url,
      updated_at: null,
    });
    queue("market_rss_cards", [
      row("a", "Holo", [400, 900]),
      row("a", "Normal", [700]),
      // No price, a price of zero and a missing link are not listings to send anyone to.
      row("b", "Normal", []),
      row("c", "Normal", [0]),
      row("d", "Normal", [500], null),
    ]);

    const { result } = renderHook(() => useEbayListingByHolding(["a", "b", "c", "d"]), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const map = result.current.data!;
    expect(map).toBeInstanceOf(Map);
    // The newest price in the ring belongs to the linked listing.
    expect(map.get("a::Holo")?.priceCents).toBe(900);
    // Versions are never mixed.
    expect(map.get("a::Normal")?.priceCents).toBe(700);
    expect([...map.keys()]).toEqual(["a::Holo", "a::Normal"]);
  });

  it("leaves out listings that failed the card check and ones not seen lately", async () => {
    queue("market_rss_cards", []);
    const { result } = renderHook(() => useEbayListingByHolding(["a"]), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const { ops } = requestsTo("market_rss_cards")[0]!;
    expect(ops.is).toEqual(["listing_mismatch_reason", null]);
    expect(ops.gte?.[0]).toBe("updated_at");
  });

  it("does not fire with no holdings", async () => {
    const { result } = renderHook(() => useEbayListingByHolding([]), { wrapper });
    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(requestsTo("market_rss_cards")).toHaveLength(0);
  });
});

describe("useSalesVelocity", () => {
  it("sums quantity per card over the 30-day window", async () => {
    queue("market_observed_sales", [
      { pokemon_card_image_id: "a", quantity: 3 },
      { pokemon_card_image_id: "a", quantity: 2 },
      { pokemon_card_image_id: "b", quantity: 1 },
    ]);

    const { result } = renderHook(() => useSalesVelocity(["a", "b"]), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data!.get("a")).toBe(5);
    expect(result.current.data!.get("b")).toBe(1);
  });

  it("bounds the read to 30 days and orders it, so the paging is sound", async () => {
    queue("market_observed_sales", []);
    const { result } = renderHook(() => useSalesVelocity(["a"]), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const ops = requestsTo("market_observed_sales")[0]!.ops;
    // Without the window, a hot mover's entire accumulated history returns on
    // every page load; without the order, page 2 of a paged read is undefined.
    expect(ops.gte?.[0]).toBe("observed_at");
    expect(ops.order?.[0]).toBe("id");
    // Identity-flagged sales (20261110000000) are not sales of this card.
    expect(ops.is).toEqual(["listing_mismatch_reason", null]);
    const since = new Date(ops.gte![1] as string).getTime();
    const days = (Date.now() - since) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);
  });

  it("keeps paging until a short page comes back", async () => {
    const full = Array.from({ length: 1000 }, () => ({ pokemon_card_image_id: "a", quantity: 1 }));
    queue("market_observed_sales", full, [{ pokemon_card_image_id: "a", quantity: 1 }]);

    const { result } = renderHook(() => useSalesVelocity(["a"]), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(requestsTo("market_observed_sales")).toHaveLength(2);
    expect(result.current.data!.get("a")).toBe(1001);
  });
});

describe("useSetCatalog", () => {
  it("counts only numbered singles when the set has any, per set, as the denominator", async () => {
    queue("pokemon_card_images", [
      { id: "1", card_number: "1", rarity: "Common", name: "Bulbasaur" },
      { id: "2", card_number: "2", rarity: "Common", name: "Ivysaur" },
      // An unnumbered energy in a numbered set is NOT on the checklist.
      { id: "e", card_number: null, rarity: "Common", name: "Grass Energy" },
      // Sealed product (no rarity) never counts.
      { id: "box", card_number: null, rarity: null, name: "Booster Box" },
    ]);

    const { result } = renderHook(() => useSetCatalog(["Base Set"]), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data!.get("Base Set")).toEqual([
      { id: "1", cardNumber: "1" },
      { id: "2", cardNumber: "2" },
    ]);
    const ops = requestsTo("pokemon_card_images")[0]!.ops;
    // No server-side card_number filter any more: unnumbered singles are
    // classified client-side (the base table has no is_single column).
    expect(ops.not).toBeUndefined();
    expect(ops.select).toEqual(["id, card_number, rarity, name"]);
    // A tiebreak is required: card_number repeats within a set, and a
    // non-total order makes page 2 of the denominator undefined.
    expect(ops.order?.[0]).toBe("id");
  });

  it("checklists an all-unnumbered set by every single, excluding code cards", async () => {
    queue("pokemon_card_images", [
      { id: "m1", card_number: null, rarity: "Promo", name: "Pikachu" },
      { id: "m2", card_number: "", rarity: "Promo", name: "Charmander" },
      { id: "code", card_number: null, rarity: "Code Card", name: "Code Card" },
      { id: "box", card_number: null, rarity: null, name: "My First Battle" },
    ]);

    const { result } = renderHook(() => useSetCatalog(["My First Battle"]), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data!.get("My First Battle")).toEqual([
      { id: "m1", cardNumber: null },
      { id: "m2", cardNumber: "" },
    ]);
  });
});

describe("useWatchedCardDetails", () => {
  it("returns a Map keyed by card id", async () => {
    queue("pokemon_card_images", [
      { id: "w1", name: "Watched", image_url: null, card_number: "4", card_set: "Base Set", tcgplayer_price_cents: 900 },
    ]);

    const { result } = renderHook(() => useWatchedCardDetails(["w1"]), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toBeInstanceOf(Map);
    expect(result.current.data!.get("w1")?.name).toBe("Watched");
  });
});
