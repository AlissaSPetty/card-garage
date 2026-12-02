// Price-discovery three-copy parity (plan docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md,
// PR 3). Runs BOTH TS copies — the frontend (listing-admin/src/priceDiscovery.ts)
// and the Edge copy (_shared/listing/price_discovery.ts) — over the shared
// hand-derived case table, and asserts the window constants agree. The SQL
// copy (price_discovery_day / price_discovery_phase, 20261100000000) is pinned
// to the SAME table by __tests__/integration/priceDiscovery.integration.test.ts,
// so no copy can drift without one of these failing.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fe from "../../listing-admin/src/priceDiscovery";
import * as edge from "../../supabase/functions/_shared/listing/price_discovery";

type Case = {
  name: string;
  release_date: string | null;
  as_of: string;
  is_sealed: boolean;
  expected_day: number | null;
  expected_phase: "presale" | "launch_week" | "discovery" | "settled" | null;
};

const CASES: Case[] = JSON.parse(
  readFileSync(join(__dirname, "../fixtures/priceDiscoveryCases.json"), "utf8"),
).cases;

const COPIES = [
  ["frontend", fe],
  ["edge", edge],
] as const;

/** First and last millisecond of the `as_of` UTC day — both must agree (calendar days, not elapsed ms). */
const instantsOf = (asOf: string): number[] => {
  const start = Date.parse(`${asOf}T00:00:00.000Z`);
  return [start, start + 12 * 3600_000, start + 24 * 3600_000 - 1];
};

describe("price-discovery constants agree across the TS copies", () => {
  it("frontend === edge", () => {
    expect(edge.LAUNCH_WEEK_LAST_DAY).toBe(fe.LAUNCH_WEEK_LAST_DAY);
    expect(edge.PRICE_DISCOVERY_SINGLES_DAYS).toBe(fe.PRICE_DISCOVERY_SINGLES_DAYS);
    expect(edge.PRICE_DISCOVERY_SEALED_DAYS).toBe(fe.PRICE_DISCOVERY_SEALED_DAYS);
  });

  it("match the plan's values (7 / 60 / 45)", () => {
    expect(edge.LAUNCH_WEEK_LAST_DAY).toBe(7);
    expect(edge.PRICE_DISCOVERY_SINGLES_DAYS).toBe(60);
    expect(edge.PRICE_DISCOVERY_SEALED_DAYS).toBe(45);
  });
});

describe("fixture shape", () => {
  it("has ~30 cases and covers every phase plus NULL", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(25);
    const phases = new Set(CASES.map((c) => c.expected_phase));
    expect(phases).toEqual(new Set(["presale", "launch_week", "discovery", "settled", null]));
  });

  it("covers every boundary day for singles and sealed", () => {
    for (const sealed of [false, true]) {
      const days = new Set(CASES.filter((c) => c.is_sealed === sealed).map((c) => c.expected_day));
      for (const n of [-1, 0, 7, 8, 44, 45, 59, 60]) expect(days).toContain(n);
    }
  });
});

describe.each(COPIES)("%s copy over the shared fixture", (_label, mod) => {
  it.each(CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    for (const t of instantsOf(c.as_of)) {
      expect(mod.priceDiscoveryDay(c.release_date, t)).toBe(c.expected_day);
      expect(mod.priceDiscoveryPhase(c.release_date, c.is_sealed, t)).toBe(
        c.expected_phase ?? "null",
      );
    }
  });

  it("inLaunchWeek is presale OR launch_week only", () => {
    expect(mod.inLaunchWeek("presale")).toBe(true);
    expect(mod.inLaunchWeek("launch_week")).toBe(true);
    expect(mod.inLaunchWeek("discovery")).toBe(false);
    expect(mod.inLaunchWeek("settled")).toBe(false);
    expect(mod.inLaunchWeek("null")).toBe(false);
  });

  it("is silent on an absent / unparseable release date", () => {
    for (const r of [undefined, "", "not a date"]) {
      expect(mod.priceDiscoveryDay(r, 0)).toBeNull();
      expect(mod.priceDiscoveryPhase(r, false, 0)).toBe("null");
    }
  });
});
