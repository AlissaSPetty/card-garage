/**
 * attachCardRarity() — the BIN crawl's rarity re-read for RPC rows
 * (sealed-unit-identity prerequisite). Chunked `.in()` (<= RARITY_IN_CHUNK ids
 * per call), merged by id, and FAIL-CLOSED: a read error is returned and the
 * caller writes nothing.
 */
import {
  attachCardRarity,
  RARITY_IN_CHUNK,
} from "../../supabase/functions/_shared/listing/card_rarity";

type Call = { table: string; op: string; cols?: string; ids?: string[] };

function makeAdmin(rarity: Record<string, string | null>, failOnCall: number | null = null) {
  const calls: Call[] = [];
  let reads = 0;
  const writeOp = (table: string, op: string) => () => {
    calls.push({ table, op });
    return Promise.resolve({ data: null, error: null });
  };
  return {
    calls,
    admin: {
      from: (table: string) => ({
        select: (cols: string) => ({
          in: (_col: string, ids: string[]) => {
            reads++;
            calls.push({ table, op: "select", cols, ids });
            if (failOnCall !== null && reads === failOnCall) {
              return Promise.resolve({ data: null, error: { message: "boom" } });
            }
            return Promise.resolve({
              data: ids.filter((id) => id in rarity).map((id) => ({ id, rarity: rarity[id] })),
              error: null,
            });
          },
        }),
        insert: writeOp(table, "insert"),
        upsert: writeOp(table, "upsert"),
        update: writeOp(table, "update"),
        delete: writeOp(table, "delete"),
      }),
    },
  };
}

describe("attachCardRarity", () => {
  it("merges rarity by id and keeps the other fields", async () => {
    const { admin } = makeAdmin({ a: null, b: "Promo" });
    const res = await attachCardRarity(admin, [
      { id: "a", name: "Base Set Booster Box", card_number: "" },
      { id: "b", name: "Psychic Energy (2017 Unnumbered)", card_number: "" },
    ]);
    expect(res.error).toBeNull();
    expect(res.cards).toEqual([
      { id: "a", name: "Base Set Booster Box", card_number: "", rarity: null },
      { id: "b", name: "Psychic Energy (2017 Unnumbered)", card_number: "", rarity: "Promo" },
    ]);
  });

  it(`chunks the .in() at ${RARITY_IN_CHUNK} ids`, async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `id${i}`);
    const { admin, calls } = makeAdmin(Object.fromEntries(ids.map((id) => [id, "Rare"])));
    const res = await attachCardRarity(admin, ids.map((id) => ({ id })));
    expect(calls.map((c) => c.ids!.length)).toEqual([120, 120, 10]);
    expect(calls.every((c) => c.table === "pokemon_card_images" && c.cols === "id, rarity")).toBe(true);
    expect(res.cards!.every((c) => c.rarity === "Rare")).toBe(true);
  });

  it("no rows → no read", async () => {
    const { admin, calls } = makeAdmin({});
    const res = await attachCardRarity(admin, []);
    expect(res).toEqual({ cards: [], error: null });
    expect(calls).toHaveLength(0);
  });

  it("a failed read (any chunk) returns the error, no cards, and writes nothing", async () => {
    const ids = Array.from({ length: 130 }, (_, i) => `id${i}`);
    const { admin, calls } = makeAdmin(Object.fromEntries(ids.map((id) => [id, null])), 2);
    const res = await attachCardRarity(admin, ids.map((id) => ({ id })));
    expect(res.cards).toBeNull();
    expect(res.error).toMatch(/rarity read: boom/);
    expect(calls.filter((c) => c.op !== "select")).toHaveLength(0);
  });
});

describe("market-comps-ingest wiring", () => {
  // The Deno entrypoint is not importable under Jest; pin the fail-closed shape
  // in its source: the rarity read sits before any ingest and returns 500.
  const src = require("fs").readFileSync(
    require("path").join(__dirname, "../../supabase/functions/market-comps-ingest/index.ts"),
    "utf8",
  ) as string;

  it("re-reads rarity for RPC rows and fails the batch on error before ingesting", () => {
    const at = src.indexOf("await attachCardRarity(");
    expect(at).toBeGreaterThan(-1);
    expect(src.slice(at, at + 400)).toMatch(/withRarity\.error !== null\) \{\s*return json\(\{ error: withRarity\.error \}, 500\);/);
    expect(at).toBeLessThan(src.indexOf("ingestOneCardMarketComps(admin"));
  });

  it("id mode selects rarity directly", () => {
    expect(src).toContain('.select("id, name, card_set, card_number, rarity")');
  });

  it("card-fetch selects rarity", () => {
    const cf = require("fs").readFileSync(
      require("path").join(__dirname, "../../supabase/functions/market-comps-card-fetch/index.ts"),
      "utf8",
    ) as string;
    expect(cf).toMatch(/\.select\("id, name, card_set, card_number, rarity, /);
  });
});
