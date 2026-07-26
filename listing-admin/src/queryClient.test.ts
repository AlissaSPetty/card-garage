import { describe, expect, it } from "vitest";
import { __testables } from "./queryClient";

const { serializeCache, deserializeCache } = __testables;

/**
 * Regression guard for the crash "binByHolding.get is not a function": the
 * collection insight queries cache Maps, and a plain JSON round trip through
 * the IndexedDB persister flattened them to `{}`.
 */
describe("persisted cache serialization", () => {
  const roundTrip = (data: unknown): unknown => {
    const client = {
      timestamp: 0,
      buster: "",
      clientState: { mutations: [], queries: [{ queryKey: ["k"], state: { data } }] },
    } as never;
    const back = deserializeCache(serializeCache(client)) as {
      clientState: { queries: { state: { data: unknown } }[] };
    };
    return back.clientState.queries[0]!.state.data;
  };

  it("revives a Map with its entries intact", () => {
    const data = roundTrip(new Map([["card::normal", { priceCents: 1200 }]]));
    expect(data).toBeInstanceOf(Map);
    expect((data as Map<string, { priceCents: number }>).get("card::normal")).toEqual({
      priceCents: 1200,
    });
  });

  it("revives a Set", () => {
    const data = roundTrip(new Set(["a", "b"]));
    expect(data).toBeInstanceOf(Set);
    expect((data as Set<string>).has("b")).toBe(true);
  });

  it("revives Maps nested inside a Map's values", () => {
    const data = roundTrip(new Map([["outer", new Map([["inner", 1]])]])) as Map<
      string,
      Map<string, number>
    >;
    expect(data.get("outer")).toBeInstanceOf(Map);
    expect(data.get("outer")!.get("inner")).toBe(1);
  });

  it("leaves ordinary arrays and objects alone", () => {
    expect(roundTrip({ rows: [{ id: "a" }], count: 1 })).toEqual({ rows: [{ id: "a" }], count: 1 });
  });

  it("preserves an empty Map rather than dropping it to an object", () => {
    expect(roundTrip(new Map())).toBeInstanceOf(Map);
  });
});
