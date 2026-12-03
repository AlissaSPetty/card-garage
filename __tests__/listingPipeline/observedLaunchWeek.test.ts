/**
 * Price-discovery PR 5 (plan B.2): the observed-sales comp drops launch-week
 * sales once enough later sales exist, and launch-week empties don't count
 * toward the 365-day dormant tier.
 *
 *   - observedSummaryCut()       (price_discovery.ts) — when to read the
 *                                 post-launch-week summary, and from when.
 *   - observedSummaryMeetsBar()  — the leg's unchanged acceptance bar.
 *   - soldEmptyDormancy()        — empty-streak bookkeeping (operator 5.3).
 *   - tryObservedSoldFallback()  — the leg itself against a PostgREST stub:
 *                                 which summary wins, raw.launch_week_included,
 *                                 no extra RPC outside days 8-97, RPC failure
 *                                 degrades to the old behaviour.
 *
 * `supabase_admin.ts` / `ebay_env.ts` are factory-mocked for the same reason as
 * priceChartingFallback.test.ts (Deno-only specifiers / bare `Deno` global).
 * `ppt_sold_guard.ts` is a pass-through spy so these tests are about WHICH
 * summary reaches the plausibility gate, not the gate itself.
 */
jest.mock("../../supabase/functions/_shared/listing/supabase_admin.ts", () => ({
  serviceClient: () => {
    throw new Error("serviceClient must not be called from this leg");
  },
}));
jest.mock("../../supabase/functions/_shared/listing/ebay_env.ts", () => ({
  ebayApiOrigin: () => "https://api.ebay.com",
  ebayOAuthTokenUrl: () => "https://api.ebay.com/identity/v1/oauth2/token",
  ebayUseSandbox: () => false,
}));
const pptSoldAcceptableSpy = jest.fn((..._args: unknown[]) => true);
jest.mock("../../supabase/functions/_shared/listing/ppt_sold_guard.ts", () => ({
  pptSoldAcceptable: (...args: unknown[]) => pptSoldAcceptableSpy(...args),
}));

import {
  LAUNCH_WEEK_LAST_DAY,
  OBSERVED_SUMMARY_WINDOW_DAYS,
  observedSummaryCut,
} from "../../supabase/functions/_shared/listing/price_discovery";
import {
  observedSummaryMeetsBar,
  type ObservedSoldSummaryRow,
  soldEmptyDormancy,
  tryObservedSoldFallback,
} from "../../supabase/functions/_shared/listing/market_sold_comps_ingest_card";
import type { PokemonCardCompSource } from "../../supabase/functions/_shared/listing/market_comps";

const DAY = 24 * 60 * 60 * 1000;
const RELEASE = "2026-10-01";
const RELEASE_MS = Date.UTC(2026, 9, 1);
/** 00:00 UTC of day N. */
const dayStart = (n: number) => RELEASE_MS + n * DAY;
const CUT_ISO = "2026-10-09T00:00:00.000Z";

describe("observedSummaryCut", () => {
  it("is null with no / an unparseable release date", () => {
    expect(observedSummaryCut(null, dayStart(20))).toBeNull();
    expect(observedSummaryCut(undefined, dayStart(20))).toBeNull();
    expect(observedSummaryCut("", dayStart(20))).toBeNull();
    expect(observedSummaryCut("not-a-date", dayStart(20))).toBeNull();
  });

  it("is null in presale and every launch-week day (0-7)", () => {
    expect(observedSummaryCut(RELEASE, dayStart(-30))).toBeNull();
    expect(observedSummaryCut(RELEASE, dayStart(-1))).toBeNull();
    for (let n = 0; n <= LAUNCH_WEEK_LAST_DAY; n++) {
      expect(observedSummaryCut(RELEASE, dayStart(n))).toBeNull();
      expect(observedSummaryCut(RELEASE, dayStart(n) + 12 * 60 * 60 * 1000)).toBeNull();
    }
  });

  it("is release + 8 days at 00:00 UTC on day 8 and day 50", () => {
    expect(observedSummaryCut(RELEASE, dayStart(8) + 5 * 60 * 60 * 1000)).toBe(CUT_ISO);
    expect(observedSummaryCut(RELEASE, dayStart(50))).toBe(CUT_ISO);
    expect(CUT_ISO).toBe(new Date(dayStart(LAUNCH_WEEK_LAST_DAY + 1)).toISOString());
  });

  it("is null from day 98 (the 90-day window no longer reaches launch week)", () => {
    expect(OBSERVED_SUMMARY_WINDOW_DAYS).toBe(90);
    expect(observedSummaryCut(RELEASE, dayStart(98))).toBeNull();
    expect(observedSummaryCut(RELEASE, dayStart(200))).toBeNull();
    expect(observedSummaryCut(RELEASE, dayStart(97) + 12 * 60 * 60 * 1000)).toBe(CUT_ISO);
  });

  it("flips at the exact boundary instants", () => {
    // Launch week ends: last ms of day 7 -> null; first instant of day 8 -> cut.
    expect(observedSummaryCut(RELEASE, dayStart(8) - 1)).toBeNull();
    expect(observedSummaryCut(RELEASE, dayStart(8))).toBe(CUT_ISO);
    // Horizon: cut > now - 90 d holds until the last ms of day 97.
    expect(observedSummaryCut(RELEASE, dayStart(98) - 1)).toBe(CUT_ISO);
    expect(observedSummaryCut(RELEASE, dayStart(98))).toBeNull();
  });

  it("keys on the UTC calendar day of a timestamp-shaped release value", () => {
    expect(observedSummaryCut("2026-10-01T23:00:00Z", dayStart(8))).toBe(CUT_ISO);
  });
});

describe("observedSummaryMeetsBar", () => {
  const now = dayStart(40);
  const recent = new Date(now - 2 * DAY).toISOString();
  it("needs >= 3 events or >= 1 user_confirmed", () => {
    expect(observedSummaryMeetsBar({ sample_size: 3, user_confirmed_count: 0, most_recent_observed_at: recent }, now)).toBe(true);
    expect(observedSummaryMeetsBar({ sample_size: 2, user_confirmed_count: 0, most_recent_observed_at: recent }, now)).toBe(false);
    expect(observedSummaryMeetsBar({ sample_size: 1, user_confirmed_count: 1, most_recent_observed_at: recent }, now)).toBe(true);
    expect(observedSummaryMeetsBar({ sample_size: 2, user_confirmed_count: null, most_recent_observed_at: recent }, now)).toBe(false);
  });
  it("needs the most recent event within 30 days", () => {
    const at = (ms: number) => ({ sample_size: 5, user_confirmed_count: 0, most_recent_observed_at: new Date(ms).toISOString() });
    expect(observedSummaryMeetsBar(at(now - 30 * DAY), now)).toBe(true);
    expect(observedSummaryMeetsBar(at(now - 30 * DAY - 1), now)).toBe(false);
    expect(observedSummaryMeetsBar({ sample_size: 5, user_confirmed_count: 0, most_recent_observed_at: "garbage" }, now)).toBe(false);
  });
  it("is false for no row", () => {
    expect(observedSummaryMeetsBar(null, now)).toBe(false);
  });
});

describe("soldEmptyDormancy (operator decision 5.3)", () => {
  it("launch week: the prior streak is written back and the card never parks dormant", () => {
    expect(soldEmptyDormancy(0, { launchWeek: true, isHighValue: false })).toEqual({ streak: 0, dormant: false });
    expect(soldEmptyDormancy(2, { launchWeek: true, isHighValue: false })).toEqual({ streak: 2, dormant: false });
    expect(soldEmptyDormancy(null, { launchWeek: true, isHighValue: false })).toEqual({ streak: 0, dormant: false });
    // Even a prior >= 3 (counted before this rule shipped) does not park it.
    expect(soldEmptyDormancy(5, { launchWeek: true, isHighValue: false })).toEqual({ streak: 5, dormant: false });
  });
  it("day 8+: increments as before and parks at 3 unless high-value", () => {
    expect(soldEmptyDormancy(0, { launchWeek: false, isHighValue: false })).toEqual({ streak: 1, dormant: false });
    expect(soldEmptyDormancy(undefined, { launchWeek: false, isHighValue: false })).toEqual({ streak: 1, dormant: false });
    expect(soldEmptyDormancy(1, { launchWeek: false, isHighValue: false })).toEqual({ streak: 2, dormant: false });
    expect(soldEmptyDormancy(2, { launchWeek: false, isHighValue: false })).toEqual({ streak: 3, dormant: true });
    expect(soldEmptyDormancy(2, { launchWeek: false, isHighValue: true })).toEqual({ streak: 3, dormant: false });
  });
});

// ---------------------------------------------------------------------------
// tryObservedSoldFallback against a PostgREST-shaped stub
// ---------------------------------------------------------------------------

type Row = ObservedSoldSummaryRow;

function summary(over: Partial<Row>, now: number): Row {
  return {
    sample_size: 3,
    average_price_cents: 1000,
    min_price_cents: 900,
    max_price_cents: 1100,
    most_recent_price_cents: 1000,
    most_recent_observed_at: new Date(now - DAY).toISOString(),
    confidence_avg: 1,
    user_confirmed_count: 0,
    ...over,
  };
}

function makeAdmin(opts: { view: Row | null; since?: Row[] | null; sinceError?: { message: string } }) {
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const from = jest.fn((table: string) => {
    if (table !== "market_observed_sold_summary") throw new Error(`unexpected table ${table}`);
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: opts.view, error: null }),
    };
    return chain;
  });
  const rpc = jest.fn(async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    if (opts.sinceError) return { data: null, error: opts.sinceError };
    return { data: opts.since ?? [], error: null };
  });
  // deno-lint-ignore no-explicit-any -- the leg only touches the stubbed calls
  return { admin: { from, rpc } as any, rpcCalls };
}

const card = (release: string | null): PokemonCardCompSource => ({
  id: "card-1",
  name: "Test Card",
  card_set: "Test Set",
  card_number: "001/100",
  set_release_date: release,
});

describe("tryObservedSoldFallback — launch-week cut", () => {
  let logSpy: jest.SpyInstance;
  let errSpy: jest.SpyInstance;
  beforeEach(() => {
    pptSoldAcceptableSpy.mockClear();
    logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
    errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    logSpy.mockRestore();
    errSpy.mockRestore();
  });

  const now = dayStart(30);
  const FULL = summary({ sample_size: 6, average_price_cents: 2500 }, now); // launch week inflates the median
  const POST_OK = summary({ sample_size: 3, average_price_cents: 1000 }, now);

  it("no release date: the view row, no RPC, no flag (exactly as before)", async () => {
    const { admin, rpcCalls } = makeAdmin({ view: FULL, since: [POST_OK] });
    const r = await tryObservedSoldFallback(admin, card(null), "Normal", false, now);
    expect(rpcCalls).toHaveLength(0);
    expect(r?.averageCents).toBe(2500);
    expect(r?.raw).toEqual({ source: "observed" });
  });

  it("launch week (day 5): the view row, no RPC", async () => {
    const lwNow = dayStart(5);
    const { admin, rpcCalls } = makeAdmin({ view: summary({ sample_size: 4 }, lwNow) });
    const r = await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, lwNow);
    expect(rpcCalls).toHaveLength(0);
    expect(r?.raw).toEqual({ source: "observed" });
  });

  it("day 98+: the view row, no RPC", async () => {
    const lateNow = dayStart(120);
    const { admin, rpcCalls } = makeAdmin({ view: summary({}, lateNow) });
    await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, lateNow);
    expect(rpcCalls).toHaveLength(0);
  });

  it("day 8-97 with enough post-launch events: the post-launch summary replaces the view row", async () => {
    const { admin, rpcCalls } = makeAdmin({ view: FULL, since: [POST_OK] });
    const r = await tryObservedSoldFallback(admin, card(RELEASE), "Holo", false, now);
    expect(rpcCalls).toEqual([
      {
        fn: "market_observed_sold_summary_since",
        args: { p_card_id: "card-1", p_card_type: "Holo", p_since: CUT_ISO },
      },
    ]);
    expect(r).toMatchObject({ averageCents: 1000, sampleSize: 3, source: "observed" });
    expect(r?.raw).toEqual({ source: "observed" });
    // The plausibility gate judged the post-launch summary, not the full one.
    expect(pptSoldAcceptableSpy).toHaveBeenCalledTimes(1);
    expect(pptSoldAcceptableSpy.mock.calls[0][0]).toBe(1000);
    expect(pptSoldAcceptableSpy.mock.calls[0][1]).toBe(3);
  });

  it("a single user_confirmed post-launch event is enough", async () => {
    const post = summary({ sample_size: 1, user_confirmed_count: 1, average_price_cents: 1200 }, now);
    const { admin } = makeAdmin({ view: FULL, since: [post] });
    const r = await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, now);
    expect(r?.averageCents).toBe(1200);
  });

  it("not enough post-launch events: the full summary, flagged launch_week_included", async () => {
    const post = summary({ sample_size: 2, average_price_cents: 1000 }, now);
    const { admin } = makeAdmin({ view: FULL, since: [post] });
    const r = await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, now);
    expect(r).toMatchObject({ averageCents: 2500, sampleSize: 6 });
    expect(r?.raw).toEqual({ source: "observed", launch_week_included: true });
    expect(logSpy).toHaveBeenCalledWith(
      "[observed_sold_fallback] launch_week_included",
      expect.stringContaining('"post_launch_sample":2'),
    );
  });

  it("no post-launch events at all: the full summary, flagged", async () => {
    const { admin } = makeAdmin({ view: FULL, since: [] });
    const r = await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, now);
    expect(r?.averageCents).toBe(2500);
    expect(r?.raw).toEqual({ source: "observed", launch_week_included: true });
  });

  it("post-launch stale (latest > 30 d) does not meet the bar: falls back, flagged", async () => {
    const midNow = dayStart(60);
    const full = summary({ sample_size: 5, most_recent_observed_at: new Date(midNow - DAY).toISOString() }, midNow);
    const post = summary({ sample_size: 3, most_recent_observed_at: new Date(midNow - 31 * DAY).toISOString() }, midNow);
    const { admin } = makeAdmin({ view: full, since: [post] });
    const r = await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, midNow);
    expect(r?.sampleSize).toBe(5);
    expect(r?.raw).toEqual({ source: "observed", launch_week_included: true });
  });

  it("no flag when the full row holds no launch-week events (same sample both ways)", async () => {
    const full = summary({ sample_size: 2, user_confirmed_count: 1 }, now);
    const post = summary({ sample_size: 2, user_confirmed_count: 0 }, now);
    const { admin } = makeAdmin({ view: full, since: [post] });
    const r = await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, now);
    expect(r?.sampleSize).toBe(2);
    expect(r?.raw).toEqual({ source: "observed" });
  });

  it("an RPC error degrades to the old behaviour: the view row, no flag, no throw", async () => {
    const { admin, rpcCalls } = makeAdmin({ view: FULL, sinceError: { message: "function does not exist" } });
    const r = await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, now);
    expect(rpcCalls).toHaveLength(1);
    expect(r?.averageCents).toBe(2500);
    expect(r?.raw).toEqual({ source: "observed" });
    expect(errSpy).toHaveBeenCalledWith("observed summary since read error:", "function does not exist");
  });

  it("a full row below the bar returns null without spending the RPC", async () => {
    const { admin, rpcCalls } = makeAdmin({ view: summary({ sample_size: 2 }, now), since: [POST_OK] });
    expect(await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, now)).toBeNull();
    expect(rpcCalls).toHaveLength(0);
  });

  it("the plausibility gate still rejects the chosen summary", async () => {
    pptSoldAcceptableSpy.mockReturnValueOnce(false);
    const insert = jest.fn(async () => ({ error: null }));
    const { admin } = makeAdmin({ view: FULL, since: [POST_OK] });
    const baseFrom = admin.from;
    admin.from = jest.fn((t: string) => (t === "sold_comp_guard_rejections" ? { insert } : baseFrom(t)));
    expect(await tryObservedSoldFallback(admin, card(RELEASE), "Normal", false, now)).toBeNull();
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ rejected_average_cents: 1000, sample_size: 3 }));
  });
});
