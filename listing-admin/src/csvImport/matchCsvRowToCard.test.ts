import { beforeEach, describe, expect, it, vi } from "vitest";
import { matchSealedCsvRow, matchSinglesCsvRow } from "./matchCsvRowToCard";

const mockFrom = vi.fn();

vi.mock("../supabaseClient", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

function singlesChain(rows: unknown[], error: { message: string } | null = null) {
  return {
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        ilike: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue({ data: rows, error }),
        }),
      }),
    }),
  };
}

function sealedChain(rows: unknown[], error: { message: string } | null = null) {
  return {
    select: vi.fn().mockReturnValue({
      ilike: vi.fn().mockReturnValue({
        or: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue({ data: rows, error }),
        }),
      }),
    }),
  };
}

beforeEach(() => {
  mockFrom.mockReset();
});

describe("matchSinglesCsvRow", () => {
  it("matches a single unambiguous candidate", async () => {
    mockFrom.mockReturnValue(
      singlesChain([{ id: "c1", name: "Charizard", card_set: "Base Set", card_number: "4/102" }]),
    );
    const result = await matchSinglesCsvRow({ name: "Charizard", set: "Base Set", cardNumber: "4" });
    expect(result).toEqual({
      status: "matched",
      card: { id: "c1", name: "Charizard", card_set: "Base Set", card_number: "4/102" },
    });
  });

  it("normalizes card_number to its leading numeric token before comparing", async () => {
    // DB stores "4/102", CSV row only has the bare "4" — should still match.
    mockFrom.mockReturnValue(
      singlesChain([
        { id: "c1", name: "Charizard", card_set: "Base Set", card_number: "4/102" },
        { id: "c2", name: "Charizard Reprint", card_set: "Base Set", card_number: "40/102" },
      ]),
    );
    const result = await matchSinglesCsvRow({ name: "Charizard", set: "Base Set", cardNumber: "4" });
    expect(result).toEqual({ status: "matched", card: expect.objectContaining({ id: "c1" }) });
  });

  it("returns ambiguous when more than one candidate remains after filtering", async () => {
    mockFrom.mockReturnValue(
      singlesChain([
        { id: "c1", name: "Pikachu", card_set: "Base Set", card_number: "58/102" },
        { id: "c2", name: "Pikachu", card_set: "Base Set", card_number: "58/102" },
      ]),
    );
    const result = await matchSinglesCsvRow({ name: "Pikachu", set: "Base Set", cardNumber: "58" });
    expect(result.status).toBe("ambiguous");
    if (result.status === "ambiguous") expect(result.candidates).toHaveLength(2);
  });

  it("returns not_found when no rows come back", async () => {
    mockFrom.mockReturnValue(singlesChain([]));
    const result = await matchSinglesCsvRow({ name: "Nonexistent", set: "Base Set", cardNumber: "1" });
    expect(result).toEqual({ status: "not_found" });
  });

  it("throws on a Supabase error", async () => {
    mockFrom.mockReturnValue(singlesChain([], { message: "boom" }));
    await expect(
      matchSinglesCsvRow({ name: "Charizard", set: "Base Set", cardNumber: "4" }),
    ).rejects.toBeTruthy();
  });

  it("sanitizes %, _, and \\ out of the ilike search pattern", async () => {
    const ilikeMock = vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue({ data: [], error: null }) });
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ ilike: ilikeMock }) }),
    });
    await matchSinglesCsvRow({ name: "Char_izard%100\\", set: "Base Set", cardNumber: "4" });
    expect(ilikeMock).toHaveBeenCalledWith("name", "%Charizard100%");
  });

  it("returns not_found without querying when the name sanitizes to blank", async () => {
    const result = await matchSinglesCsvRow({ name: "%%%", set: "Base Set", cardNumber: "4" });
    expect(result).toEqual({ status: "not_found" });
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe("matchSealedCsvRow", () => {
  it("matches a sealed product (blank card_number) and excludes singles with the same name substring", async () => {
    mockFrom.mockReturnValue(
      sealedChain([
        { id: "s1", name: "Base Set Booster Box", card_set: "Base Set", card_number: null },
        { id: "c1", name: "Base Set Booster Box Promo Card", card_set: "Base Set", card_number: "1/102" },
      ]),
    );
    const result = await matchSealedCsvRow({ name: "Base Set Booster Box" });
    expect(result).toEqual({
      status: "matched",
      card: { id: "s1", name: "Base Set Booster Box", card_set: "Base Set", card_number: null },
    });
  });

  it("returns not_found when every match has a card_number (no sealed rows)", async () => {
    mockFrom.mockReturnValue(sealedChain([{ id: "c1", name: "Foo", card_set: "Set", card_number: "1" }]));
    const result = await matchSealedCsvRow({ name: "Foo" });
    expect(result).toEqual({ status: "not_found" });
  });

  it("applies a server-side card_number is-null-or-blank filter, not just the client-side one", async () => {
    const orMock = vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue({ data: [], error: null }) });
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({ ilike: vi.fn().mockReturnValue({ or: orMock }) }),
    });
    await matchSealedCsvRow({ name: "Booster Box" });
    expect(orMock).toHaveBeenCalledWith("card_number.is.null,card_number.eq.");
  });
});
