import { beforeEach, describe, expect, it, vi } from "vitest";
import { matchSealedCsvRow, matchSinglesCsvRow } from "./matchCsvRowToCard";

const mockFrom = vi.fn();

vi.mock("../supabaseClient", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

type Call = { method: string; args: unknown[] };
type Attempt = { rows: unknown[]; error: { message: string } | null; calls: Call[] };

/**
 * Both matchers now make up to TWO queries — the strict phrase match, then the
 * tokenized word-boundary match only if the first found nothing — so the mock
 * records one attempt per `from()` and can hand each a different row set.
 */
function mockQueries(results: Array<{ rows?: unknown[]; error?: { message: string } | null }>) {
  const attempts: Attempt[] = [];
  mockFrom.mockImplementation(() => {
    const spec = results[attempts.length] ?? {};
    const attempt: Attempt = { rows: spec.rows ?? [], error: spec.error ?? null, calls: [] };
    attempts.push(attempt);
    const record =
      (method: string) =>
      (...args: unknown[]) => {
        attempt.calls.push({ method, args });
        return proxy;
      };
    const proxy: Record<string, unknown> = {
      select: record("select"),
      eq: record("eq"),
      ilike: record("ilike"),
      filter: record("filter"),
      or: record("or"),
      limit: (...args: unknown[]) => {
        attempt.calls.push({ method: "limit", args });
        return Promise.resolve({ data: attempt.rows, error: attempt.error });
      },
    };
    return proxy;
  });
  return attempts;
}

/** Args of every call to `method` in one attempt. */
const argsFor = (attempt: Attempt, method: string) =>
  attempt.calls.filter((c) => c.method === method).map((c) => c.args);

/** The word-boundary name patterns one attempt ANDed, in order. */
const namePatterns = (attempt: Attempt) =>
  attempt.calls
    .filter((c) => c.method === "filter" && c.args[0] === "name" && c.args[1] === "imatch")
    .map((c) => c.args[2]);

beforeEach(() => {
  mockFrom.mockReset();
});

describe("matchSinglesCsvRow", () => {
  it("matches a single unambiguous candidate", async () => {
    mockQueries([
      { rows: [{ id: "c1", name: "Charizard", card_set: "Base Set", card_number: "4/102" }] },
    ]);
    const result = await matchSinglesCsvRow({ name: "Charizard", set: "Base Set", cardNumber: "4" });
    expect(result).toEqual({
      status: "matched",
      card: { id: "c1", name: "Charizard", card_set: "Base Set", card_number: "4/102" },
    });
  });

  it("normalizes card_number to its leading numeric token before comparing", async () => {
    // DB stores "4/102", CSV row only has the bare "4" — should still match.
    mockQueries([
      {
        rows: [
          { id: "c1", name: "Charizard", card_set: "Base Set", card_number: "4/102" },
          { id: "c2", name: "Charizard Reprint", card_set: "Base Set", card_number: "40/102" },
        ],
      },
    ]);
    const result = await matchSinglesCsvRow({ name: "Charizard", set: "Base Set", cardNumber: "4" });
    expect(result).toEqual({ status: "matched", card: expect.objectContaining({ id: "c1" }) });
  });

  it("returns ambiguous when more than one candidate remains after filtering", async () => {
    mockQueries([
      {
        rows: [
          { id: "c1", name: "Pikachu", card_set: "Base Set", card_number: "58/102" },
          { id: "c2", name: "Pikachu", card_set: "Base Set", card_number: "58/102" },
        ],
      },
    ]);
    const result = await matchSinglesCsvRow({ name: "Pikachu", set: "Base Set", cardNumber: "58" });
    expect(result.status).toBe("ambiguous");
    if (result.status === "ambiguous") expect(result.candidates).toHaveLength(2);
  });

  it("returns not_found when no rows come back from either attempt", async () => {
    mockQueries([{ rows: [] }, { rows: [] }]);
    const result = await matchSinglesCsvRow({ name: "Nonexistent", set: "Base Set", cardNumber: "1" });
    expect(result).toEqual({ status: "not_found" });
  });

  it("throws on a Supabase error", async () => {
    mockQueries([{ error: { message: "boom" } }]);
    await expect(
      matchSinglesCsvRow({ name: "Charizard", set: "Base Set", cardNumber: "4" }),
    ).rejects.toBeTruthy();
  });

  it("sanitizes %, _, and \\ out of the ilike search pattern", async () => {
    const attempts = mockQueries([{ rows: [] }, { rows: [] }]);
    await matchSinglesCsvRow({ name: "Char_izard%100\\", set: "Base Set", cardNumber: "4" });
    expect(argsFor(attempts[0], "ilike")).toEqual([["name", "%Charizard100%"]]);
  });

  it("returns not_found without querying when the name reduces to nothing", async () => {
    mockQueries([]);
    const result = await matchSinglesCsvRow({ name: "%%%", set: "Base Set", cardNumber: "4" });
    expect(result).toEqual({ status: "not_found" });
    // Neither attempt has anything to search on, so neither costs a round trip.
    expect(mockFrom).not.toHaveBeenCalled();
  });

  // ── Strict phrase first, tokenized fallback second ────────────────────────
  // Order is the whole point: the tokenized match returns a SUPERSET, so
  // running it first could turn a row that imports cleanly today into
  // `ambiguous` — a silent regression inside an import.
  it("never runs the tokenized query when the strict phrase already matched", async () => {
    const attempts = mockQueries([
      { rows: [{ id: "c1", name: "Charizard", card_set: "Base Set", card_number: "4/102" }] },
    ]);
    await matchSinglesCsvRow({ name: "Charizard", set: "Base Set", cardNumber: "4" });
    expect(attempts).toHaveLength(1);
    expect(namePatterns(attempts[0])).toEqual([]);
  });

  it("keeps an ambiguous strict result rather than widening it", async () => {
    const attempts = mockQueries([
      {
        rows: [
          { id: "c1", name: "Pikachu", card_set: "Base Set", card_number: "58/102" },
          { id: "c2", name: "Pikachu", card_set: "Base Set", card_number: "58/102" },
        ],
      },
    ]);
    const result = await matchSinglesCsvRow({ name: "Pikachu", set: "Base Set", cardNumber: "58" });
    expect(result.status).toBe("ambiguous");
    expect(attempts).toHaveLength(1);
  });

  it("falls back to the tokenized match on not_found, keeping the set + number scoping", async () => {
    // "Mr Mime" as typed in a CSV; the catalog stores "Mr. Mime", so the phrase
    // match finds nothing and the fallback is the only way this row imports.
    const attempts = mockQueries([
      { rows: [] },
      { rows: [{ id: "c1", name: "Mr. Mime", card_set: "Base Set", card_number: "6/102" }] },
    ]);
    const result = await matchSinglesCsvRow({ name: "Mr Mime", set: "Base Set", cardNumber: "6" });
    expect(result).toEqual({ status: "matched", card: expect.objectContaining({ id: "c1" }) });
    expect(attempts).toHaveLength(2);
    expect(namePatterns(attempts[1])).toEqual(["\\ymr\\y", "\\ymime\\y"]);
    // Every other scoping survives the second attempt.
    expect(argsFor(attempts[1], "eq")).toEqual([["card_set", "Base Set"]]);
    expect(argsFor(attempts[1], "ilike")).toEqual([]);
    expect(argsFor(attempts[1], "limit")).toEqual([[50]]);
  });

  it("still applies the card_number filter to the fallback's rows", async () => {
    const attempts = mockQueries([
      { rows: [] },
      {
        rows: [
          { id: "c1", name: "Mr. Mime", card_set: "Base Set", card_number: "6/102" },
          { id: "c2", name: "Mr. Mime", card_set: "Base Set", card_number: "22/102" },
        ],
      },
    ]);
    const result = await matchSinglesCsvRow({ name: "Mr Mime", set: "Base Set", cardNumber: "22" });
    expect(result).toEqual({ status: "matched", card: expect.objectContaining({ id: "c2" }) });
    expect(attempts).toHaveLength(2);
  });
});

describe("matchSealedCsvRow", () => {
  it("matches a sealed product (blank card_number) and excludes singles with the same name substring", async () => {
    mockQueries([
      {
        rows: [
          { id: "s1", name: "Base Set Booster Box", card_set: "Base Set", card_number: null },
          {
            id: "c1",
            name: "Base Set Booster Box Promo Card",
            card_set: "Base Set",
            card_number: "1/102",
          },
        ],
      },
    ]);
    const result = await matchSealedCsvRow({ name: "Base Set Booster Box" });
    expect(result).toEqual({
      status: "matched",
      card: { id: "s1", name: "Base Set Booster Box", card_set: "Base Set", card_number: null },
    });
  });

  it("returns not_found when every match has a card_number (no sealed rows)", async () => {
    mockQueries([
      { rows: [{ id: "c1", name: "Foo", card_set: "Set", card_number: "1" }] },
      { rows: [{ id: "c1", name: "Foo", card_set: "Set", card_number: "1" }] },
    ]);
    const result = await matchSealedCsvRow({ name: "Foo" });
    expect(result).toEqual({ status: "not_found" });
  });

  it("applies a server-side card_number is-null-or-blank filter, not just the client-side one", async () => {
    const attempts = mockQueries([{ rows: [] }, { rows: [] }]);
    await matchSealedCsvRow({ name: "Booster Box" });
    // On BOTH attempts — the fallback widens the name match only.
    for (const attempt of attempts) {
      expect(argsFor(attempt, "or")).toEqual([["card_number.is.null,card_number.eq."]]);
    }
  });

  it("falls back to the tokenized match on not_found, so word order stops mattering", async () => {
    // A CSV that writes the set before the product name: the phrase match needs
    // the catalog's exact word order, the tokenized one does not.
    const attempts = mockQueries([
      { rows: [] },
      {
        rows: [
          {
            id: "s1",
            name: "Surging Sparks Elite Trainer Box",
            card_set: "SV - Surging Sparks",
            card_number: null,
          },
        ],
      },
    ]);
    const result = await matchSealedCsvRow({ name: "Elite Trainer Box Surging" });
    expect(result).toEqual({ status: "matched", card: expect.objectContaining({ id: "s1" }) });
    expect(namePatterns(attempts[1])).toEqual([
      "\\yelite\\y",
      "\\ytrainer\\y",
      "\\ybox\\y",
      "\\ysurging\\y",
    ]);
    expect(argsFor(attempts[1], "ilike")).toEqual([]);
  });

  it("never runs the tokenized query when the strict phrase already matched", async () => {
    const attempts = mockQueries([
      {
        rows: [{ id: "s1", name: "Base Set Booster Box", card_set: "Base Set", card_number: null }],
      },
    ]);
    await matchSealedCsvRow({ name: "Base Set Booster Box" });
    expect(attempts).toHaveLength(1);
  });

  it("returns not_found without querying when the name reduces to nothing", async () => {
    mockQueries([]);
    expect(await matchSealedCsvRow({ name: "%%%" })).toEqual({ status: "not_found" });
    expect(mockFrom).not.toHaveBeenCalled();
  });
});
