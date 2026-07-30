import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn((_fn: string, _args?: Record<string, unknown>) =>
  Promise.resolve({ data: null, error: null }),
);

vi.mock("./supabaseClient", () => ({
  supabase: { rpc: (fn: string, args?: Record<string, unknown>) => rpc(fn, args) },
  supabaseUrl: "http://localhost",
  supabaseAnonKey: "anon",
}));

const {
  logZeroResultSearch,
  normalizeSearchQuery,
  resetZeroResultSessionMemory,
  shouldLogZeroResult,
} = await import("./searchTelemetry");

beforeEach(() => {
  rpc.mockClear();
  rpc.mockImplementation(() => Promise.resolve({ data: null, error: null }));
  resetZeroResultSessionMemory();
});

describe("normalizeSearchQuery", () => {
  it("lowercases, collapses whitespace and trims", () => {
    expect(normalizeSearchQuery("  Charizard   EX  ")).toBe("charizard ex");
  });

  it("truncates at the length the SQL side caps", () => {
    expect(normalizeSearchQuery("x".repeat(200))).toHaveLength(80);
  });
});

describe("shouldLogZeroResult", () => {
  it("ignores queries too short to be a real attempt", () => {
    // Someone mid-typing, not a failed lookup — logging prefixes of a query
    // that eventually succeeds would bury the signal.
    expect(shouldLogZeroResult("c")).toBe(false);
    expect(shouldLogZeroResult("ch")).toBe(false);
    expect(shouldLogZeroResult("cha")).toBe(true);
  });

  it("ignores blank input", () => {
    expect(shouldLogZeroResult("   ")).toBe(false);
  });
});

describe("logZeroResultSearch", () => {
  it("sends the query alongside how the omnibox parsed it", async () => {
    await logZeroResultSearch({ query: "Charizard 999/165" });

    expect(rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(fn).toBe("log_zero_result_search");
    // The parse is the point: without it a parser bug is indistinguishable
    // from a genuine catalog gap.
    expect(args).toMatchObject({
      p_query: "Charizard 999/165",
      p_parsed_name: "Charizard",
      p_parsed_number: 999,
      p_parsed_set_total: 165,
      p_catalog_mode: "singles",
    });
  });

  it("reports a given query only once per session", async () => {
    await logZeroResultSearch({ query: "Charizard 999/165" });
    await logZeroResultSearch({ query: "Charizard 999/165" });
    // Case and spacing differences are the same query.
    await logZeroResultSearch({ query: "  charizard   999/165 " });

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("does not double-count when two settled renders race in one tick", async () => {
    // The claim happens before the await, so both callers cannot pass the gate.
    await Promise.all([
      logZeroResultSearch({ query: "Pikachu 404/100" }),
      logZeroResultSearch({ query: "Pikachu 404/100" }),
    ]);

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("passes the filter context through", async () => {
    await logZeroResultSearch({
      query: "Charizard",
      hadSeriesFilter: true,
      hadSetFilter: true,
    });

    const [, args] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(args).toMatchObject({ p_had_series_filter: true, p_had_set_filter: true });
  });

  it("truncates an over-long query instead of sending it whole", async () => {
    await logZeroResultSearch({ query: "z".repeat(200) });

    const [, args] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect((args.p_query as string).length).toBe(80);
  });

  it("never throws when the write fails", async () => {
    rpc.mockImplementation(() => Promise.reject(new Error("network down")));

    // Telemetry must not surface as a broken grid.
    await expect(logZeroResultSearch({ query: "Charizard 999/165" })).resolves.toBeUndefined();
  });

  it("skips a query too short to log without calling out", async () => {
    await logZeroResultSearch({ query: "ch" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
