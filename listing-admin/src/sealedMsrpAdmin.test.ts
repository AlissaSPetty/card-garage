import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEALED_MSRP_FILTERS,
  NO_CATEGORY,
  applySealedMsrpFilters,
  countMatching,
  isFarFromMarket,
  parseDollars,
  parseNameSearch,
  sealedMsrpCoverage,
  sealedMsrpPreview,
  sealedMsrpResultSummary,
  type SealedMsrpCount,
  type SealedMsrpFilters,
  type SealedMsrpRow,
} from "./sealedMsrpAdmin";

describe("parseDollars", () => {
  it.each([
    ["49.99", 4999],
    ["$49.99", 4999],
    ["  $ 49.99 ", 4999],
    ["1,299.99", 129999],
    ["$1,299", 129900],
    ["1299.99", 129999],
    ["49.9", 4990],
    ["49", 4900],
    ["0.01", 1],
    ["10,000.00", 1_000_000],
    // Amounts where multiplying a float by 100 gives the wrong cents.
    ["1.15", 115],
    ["8.41", 841],
    ["19.99", 1999],
    ["1.005", null],
    ["4.35", 435],
    ["1110.10", 111010],
  ])("%s", (input, cents) => {
    expect(parseDollars(input).cents).toBe(cents);
  });

  it.each([
    ["", /Enter a price/],
    ["   ", /Enter a price/],
    ["0", /more than \$0/],
    ["0.00", /more than \$0/],
    ["10000.01", /can't be more than/],
    ["99999999999999999999999", /can't be more than/],
    ["49.999", /at most 2 decimal/],
    ["-5", /dollar amount/],
    ["$-5", /dollar amount/],
    ["abc", /dollar amount/],
    ["49.99 USD", /dollar amount/],
    ["49.", /dollar amount/],
    [".99", /dollar amount/],
    ["1e3", /dollar amount/],
    ["0x10", /dollar amount/],
    ["12,99", /dollar amount/],
    ["1,2999", /dollar amount/],
    ["49.99.99", /dollar amount/],
    ["$$5", /dollar amount/],
    ["Infinity", /dollar amount/],
  ])("rejects %j", (input, error) => {
    const r = parseDollars(input);
    expect(r.cents).toBeNull();
    expect(r.error).toMatch(error);
  });

  it("round-trips every cent value up to $200", () => {
    for (let c = 1; c <= 20_000; c++) expect(parseDollars((c / 100).toFixed(2)).cents).toBe(c);
  });
});

it("isFarFromMarket is strict at 10x and a tenth, and silent without a TCG price", () => {
  expect(isFarFromMarket(1000, 100)).toBe(false);
  expect(isFarFromMarket(1001, 100)).toBe(true);
  expect(isFarFromMarket(100, 1000)).toBe(false);
  expect(isFarFromMarket(99, 1000)).toBe(true);
  expect(isFarFromMarket(999_999, null)).toBe(false);
  expect(isFarFromMarket(999_999, 0)).toBe(false);
});

describe("filters", () => {
  const run = (over: Partial<SealedMsrpFilters>) => {
    const calls: string[] = [];
    const builder: Record<string, unknown> = {};
    for (const m of ["eq", "in", "is", "ilike", "not", "order"]) {
      builder[m] = (...args: unknown[]) => {
        calls.push([m, ...args.map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a)))].join(" "));
        return builder;
      };
    }
    applySealedMsrpFilters(builder as never, { ...DEFAULT_SEALED_MSRP_FILTERS, ...over });
    return calls;
  };
  const DESC = '{"ascending":false,"nullsFirst":false}';

  it("defaults to missing from Sword & Shield onward, highest TCG price first (BR-3.8)", () => {
    expect(run({})).toEqual(["eq status missing", 'in era ["swsh","sv_me"]', `order tcgplayer_price_cents ${DESC}`, "order id"]);
  });

  it("combines every filter and sorts by release", () => {
    expect(
      run({ status: null, era: "swsh", category: "elite_trainer_box", search: "elite trainer -center", sort: "release" }),
    ).toEqual([
      "eq era swsh",
      "eq category elite_trainer_box",
      "ilike name %elite%",
      "ilike name %trainer%",
      "not name ilike %center%",
      `order set_release_date ${DESC}`,
      "order id",
    ]);
  });

  it("matches products with no category, and escapes LIKE wildcards", () => {
    expect(run({ category: NO_CATEGORY, search: "50%_\\" })).toEqual(
      expect.arrayContaining(["is category null", "ilike name %50\\%\\_\\\\%"]),
    );
  });

  it("ignores blanks and a lone minus, and keeps inner hyphens", () => {
    expect(parseNameSearch("  3-Pack   - -case ")).toEqual({ include: ["3-Pack"], exclude: ["case"] });
    expect(parseNameSearch("")).toEqual({ include: [], exclude: [] });
  });
});

describe("counts", () => {
  const counts: SealedMsrpCount[] = [
    { era: "swsh", category: "elite_trainer_box", status: "missing", n: 40 },
    { era: "swsh", category: null, status: "manual", n: 3 },
    { era: "sv_me", category: "elite_trainer_box", status: "estimate", n: 50 },
    { era: "sv_me", category: null, status: "blanked", n: 5 },
    { era: "sv_me", category: null, status: "override", n: 2 },
  ];

  it("sums any filter combination", () => {
    const all = { status: null, era: null, category: null };
    expect(countMatching(counts, all)).toBe(100);
    expect(countMatching(counts, { ...all, era: "swsh", category: "elite_trainer_box" })).toBe(40);
    expect(countMatching(counts, { ...all, category: NO_CATEGORY })).toBe(10);
  });

  it("counts the Sword & Shield onward group as both of its eras, and nothing older (AC-3.9)", () => {
    const withOlder: SealedMsrpCount[] = [...counts, { era: "older", category: null, status: "missing", n: 999 }];
    expect(countMatching(withOlder, { status: null, era: "swsh_on", category: null })).toBe(100);
    expect(countMatching(withOlder, { status: "missing", era: "swsh_on", category: null })).toBe(40);
    expect(countMatching(withOlder, { status: "missing", era: "older", category: null })).toBe(999);
  });

  it("counts blanked products as not priced", () => {
    expect(sealedMsrpCoverage(counts)).toEqual({
      total: 100, priced: 55, handEntered: 5, estimate: 50, missing: 40, blanked: 5, percent: "55.0%",
    });
    expect(sealedMsrpCoverage(counts, "swsh")).toMatchObject({ total: 43, priced: 3, percent: "7.0%" });
    expect(sealedMsrpCoverage(counts, "older")).toMatchObject({ total: 0, percent: "—" });
  });
});

describe("preview and result", () => {
  const row = (over: Partial<SealedMsrpRow>): SealedMsrpRow => ({
    id: "x", name: "Box", card_set: null, category: null, set_release_date: null, era: "swsh",
    tcgplayer_price_cents: null, retail_price_cents: null, status: "missing", ...over,
  });
  const selection = [
    row({ id: "a" }),
    row({ id: "b", status: "estimate", retail_price_cents: 5000 }),
    row({ id: "c", status: "blanked" }),
    row({ id: "d", status: "manual", retail_price_cents: 5999 }),
    row({ id: "e", status: "override", retail_price_cents: 5000 }),
    row({ id: "f", status: "manual", retail_price_cents: 5000 }),
  ];

  it("skips hand-entered prices by default and says so", () => {
    const p = sealedMsrpPreview(selection, 5000, false);
    // An estimate at the same price still changes: it becomes hand-entered.
    expect(p).toMatchObject({ change: 3, handEntered: 2, headline: "Set $50.00 on 3 products." });
    expect(p.notes).toEqual([
      "2 hand-entered prices will be skipped.",
      "1 product already at this price.",
      '1 product marked "No MSRP" will get this price.',
    ]);
  });

  it("includes them with overwrite", () => {
    const p = sealedMsrpPreview(selection, 5000, true);
    expect(p.change).toBe(5);
    expect(p.notes[0]).toBe("2 hand-entered prices will be replaced.");
  });

  it("says when nothing would change", () => {
    const p = sealedMsrpPreview([selection[3]], 5000, false);
    expect(p).toMatchObject({ change: 0, headline: "Nothing to change in this selection." });
  });

  it("warns about prices far from market, only for products that will change", () => {
    const far = (id: string, status: SealedMsrpRow["status"]) =>
      row({ id, name: `Far ${id}`, status, retail_price_cents: status === "manual" ? 1 : null, tcgplayer_price_cents: 100_000 });
    const p = sealedMsrpPreview([far("1", "missing"), far("2", "manual"), row({ id: "3" })], 5000, false);
    expect(p.notes.at(-1)).toMatch(/for 1 product \(Far 1\)/);
  });

  it("summarises what the RPC did", () => {
    expect(
      sealedMsrpResultSummary("set", { processed: 27, skipped: { hand_entered: 5, unchanged: 1, not_sealed: 2 } }, 3999),
    ).toBe("Set $39.99 on 27 products. Skipped: 5 hand-entered prices, 1 already up to date, 2 not in the sealed catalog.");
    expect(sealedMsrpResultSummary("clear", { processed: 1, skipped: { hand_entered: 0 } })).toBe("Cleared the MSRP on 1 product.");
    expect(sealedMsrpResultSummary("blank", { processed: 1 })).toBe("Marked 1 product as having no MSRP.");
  });
});

