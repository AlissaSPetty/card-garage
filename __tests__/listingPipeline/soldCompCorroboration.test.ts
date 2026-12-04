// TCG-corroboration rule (sold-source-corroboration Part 1, 2026-12-01): the
// frontend copy, pinned to the shared case table. The SQL copy
// (public.sold_comp_corroboration, 20261086000000) is pinned to the SAME table
// by __tests__/integration/soldCompCorroboration.integration.test.ts, so the
// two cannot drift without one of these failing.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CORROBORATION_MIN_MARKET_CENTS,
  soldCompCorroboration,
  soldCompCorroborationFromCents,
  type SoldCompCorroboration,
} from "../../listing-admin/src/soldCompSource";
import { LOW_VALUE_PRICE_THRESHOLD_CENTS } from "../../supabase/functions/_shared/listing/low_value_guard";

type Case = {
  name: string;
  comp_cents: number | null;
  card_type: string;
  prices_by_finish: Record<string, unknown> | null;
  /** Price-discovery PR 6: dated cases run the launch-week-aware path. */
  set_release_date?: string | null;
  as_of?: string;
  expected: SoldCompCorroboration;
};

const CASES: Case[] = JSON.parse(
  readFileSync(join(__dirname, "../fixtures/soldCompCorroborationCases.json"), "utf8"),
).cases;

describe("soldCompCorroboration — shared case table", () => {
  it("covers every class", () => {
    const classes = new Set(CASES.map((c) => c.expected));
    expect([...classes].sort()).toEqual(["cant_tell", "corroborated", "near", "uncorroborated"]);
  });

  it.each(CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const card = {
      tcgplayer_prices_by_finish: c.prices_by_finish,
      // A card-level scalar is always present here: the rule must ignore it.
      tcgplayer_price_cents: 1000,
    };
    if (c.as_of !== undefined) {
      // Dated case (PR 6): `as_of` (UTC midnight) plays `now`, exactly as the
      // SQL copy's p_as_of.
      expect(
        soldCompCorroboration(
          c.comp_cents,
          c.card_type,
          { ...card, set_release_date: c.set_release_date ?? null },
          Date.parse(`${c.as_of}T00:00:00Z`),
        ),
      ).toBe(c.expected);
    } else {
      expect(soldCompCorroboration(c.comp_cents, c.card_type, card)).toBe(c.expected);
    }
  });

  it("has at least 6 dated (launch-week) cases, and they reach both sides of day 7/8", () => {
    const dated = CASES.filter((c) => c.as_of !== undefined);
    expect(dated.length).toBeGreaterThanOrEqual(6);
    expect(new Set(dated.map((c) => c.expected))).toEqual(
      new Set(["cant_tell", "uncorroborated", "corroborated"]),
    );
  });

  it("an undated card is unchanged by `now` (no release date = no phase)", () => {
    const card = { tcgplayer_prices_by_finish: { Normal: { market_cents: 1000 } } };
    expect(soldCompCorroboration(2500, "Normal", card, Date.parse("2026-12-10T00:00:00Z"))).toBe("uncorroborated");
    expect(soldCompCorroboration(2500, "Normal", { ...card, set_release_date: null })).toBe("uncorroborated");
  });
});

describe("soldCompCorroborationFromCents", () => {
  it("uses the same low-value line as the Edge / SQL threshold", () => {
    expect(CORROBORATION_MIN_MARKET_CENTS).toBe(LOW_VALUE_PRICE_THRESHOLD_CENTS);
  });

  it("is neutral on non-finite input", () => {
    expect(soldCompCorroborationFromCents(Number.NaN, 1000, null)).toBe("cant_tell");
    expect(soldCompCorroborationFromCents(1000, Number.NaN, null)).toBe("cant_tell");
    expect(soldCompCorroborationFromCents(1000, -5, null)).toBe("cant_tell");
    expect(soldCompCorroborationFromCents(1000, undefined, undefined)).toBe("cant_tell");
  });
});
