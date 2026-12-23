import { beforeEach, describe, expect, it, vi } from "vitest";

const range = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());
vi.mock("./supabaseClient", () => ({ supabase: { from } }));

import { fetchRetailPriceSources } from "./retailPriceSource";

beforeEach(() => {
  range.mockReset();
  from.mockReset();
  const b = { select: () => b, in: () => b, order: () => b, range };
  from.mockReturnValue(b);
});

describe("fetchRetailPriceSources", () => {
  it("makes no request when no row has an MSRP", async () => {
    expect((await fetchRetailPriceSources([{ id: "a", retail_price_cents: null }])).size).toBe(0);
    expect(from).not.toHaveBeenCalled();
  });

  it("maps ids to their source", async () => {
    range.mockResolvedValue({ data: [{ id: "a", retail_price_source: "type_default" }], error: null });
    const out = await fetchRetailPriceSources([{ id: "a", retail_price_cents: 4999 }]);
    expect(out.get("a")).toBe("type_default");
  });

  it("falls back to an empty map on error, so the grid still loads", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    range.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect((await fetchRetailPriceSources([{ id: "a", retail_price_cents: 4999 }])).size).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
