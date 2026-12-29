import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSetTotal } from "./setTotals";

const h = vi.hoisted(() => ({ requests: [] as string[][], open: 0, most: 0, rowsOf: (_: string): unknown[] => [], fail: false }));

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        in: (_: string, names: string[]) => ({
          order: () => ({
            range: async (from: number, to: number) => {
              h.requests.push(names);
              h.most = Math.max(h.most, ++h.open);
              await new Promise((r) => setTimeout(r, 10));
              h.open -= 1;
              if (h.fail) return { data: null, error: { message: "no" } };
              return { data: names.flatMap(h.rowsOf).slice(from, to + 1), error: null };
            },
          }),
        }),
      }),
    }),
  },
}));

const rows = (n: number) => (set: string) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${set}${i}`, card_set: set, card_number: `${i + 1}/${n}`, rarity: "Rare", name: "x", tcgplayer_price_cents: 100,
  }));

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(h, { requests: [], open: 0, most: 0, fail: false, rowsOf: rows(2) });
});
afterEach(() => void vi.useRealTimers());

describe("loadSetTotal", () => {
  it("shares requests, eight sets each, two at a time", async () => {
    const all = Promise.all(Array.from({ length: 30 }, (_, i) => loadSetTotal(`S${i}`)));
    await vi.runAllTimersAsync();
    expect((await all).every((t) => t.total === 2 && t.valueCents === 200)).toBe(true);
    expect(h.requests.map((r) => r.length)).toEqual([8, 8, 8, 6]);
    expect(h.most).toBe(2);
  });

  it("reads past the 1000-row cap", async () => {
    h.rowsOf = rows(700);
    const both = Promise.all([loadSetTotal("A"), loadSetTotal("B")]);
    await vi.runAllTimersAsync();
    expect(await both).toEqual([
      { total: 700, numberedOnly: true, valueCents: 70000 },
      { total: 700, numberedOnly: true, valueCents: 70000 },
    ]);
    expect(h.requests).toHaveLength(2);
  });

  it("fails only its own batch and keeps going", async () => {
    h.fail = true;
    const bad = loadSetTotal("A").catch(() => "failed");
    await vi.runAllTimersAsync();
    expect(await bad).toBe("failed");
    h.fail = false;
    const good = loadSetTotal("B");
    await vi.runAllTimersAsync();
    expect((await good).total).toBe(2);
  });
});
