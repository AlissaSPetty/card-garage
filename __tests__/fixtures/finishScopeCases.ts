// Shared fixture matrix for invariant #4 (the "finish tri-sync").
//
// `tcgplayerActiveFinishes()` exists in THREE hand-kept copies that must agree:
//   1. SQL      public.tcgplayer_active_finishes(uuid)
//               supabase/migrations/20260512010000_sold_comps_queue.sql:81
//   2. Edge     supabase/functions/_shared/listing/tcg_finish_scope.ts
//   3. Frontend listing-admin/src/tcgFinishScope.ts
//
// This matrix is the input side of both parity tests:
//   __tests__/listingPipeline/finishTriSync.test.ts        (Edge  <-> Frontend, pure)
//   __tests__/integration/finishTriSync.integration.test.ts (SQL <-> Frontend, DB-backed)
//
// The shared contract, for a non-null `tcgplayer_prices_by_finish`:
//   * A finish is ACTIVE when, under ANY of its accepted key spellings, ANY of
//     market_cents / low_cents / high_cents / direct_cents is a non-null number.
//         Normal       -> "Normal", "normal"
//         Holo         -> "Holofoil", "Holo", "holofoil"
//         Reverse Holo -> "Reverse Holofoil", "Reverse Holo", "reverse holofoil"
//   * A legacy card-level `tcgplayer_price_cents` ALSO makes Normal active,
//     when it is non-null and non-zero (0 is not a price signal).
//   * "Primary cents" = market_cents ?? low_cents ?? direct_cents  (NOT high_cents);
//     Normal's primary falls back to the legacy cents when the JSON has none.
//   * Normal is DROPPED when Normal and Holo are both active and their primary
//     cents are both non-null and equal (so only Holo is shown/comped).
//   * Output order is canonical: Normal, Holo, Reverse Holo.
//
// Values are deliberately realistic: numbers or null, never strings/garbage.
// SQL's `->>` (text, non-null for any JSON scalar) and TS's `typeof === "number"`
// treat junk differently, but junk is outside the shared domain and outside what
// tcgcsv can produce, so testing it would only pin an accident.
//
// One real drift was found by this matrix and FIXED on 2026-08-25: a legacy
// `tcgplayer_price_cents` of 0 made Normal active in both TypeScript copies
// (`!= null && Number.isFinite(...)`) while SQL's `coalesce(v_legacy, 0) != 0`
// read it as no signal at all. The TypeScript was aligned to the SQL — 0 is not
// a real price signal, which is also what `parseUsdToCents()` (>0) already
// enforces on the ingest side — so the legacy-0 cases below are now ordinary
// agreement cases, cross-compared like everything else.

export type TcgFinish = "Normal" | "Holo" | "Reverse Holo";

/** The order all three implementations emit. */
export const CANONICAL_FINISH_ORDER: readonly TcgFinish[] = [
  "Normal",
  "Holo",
  "Reverse Holo",
];

export type FinishScopeDivergence =
  /**
   * INTENDED. With `tcgplayer_prices_by_finish IS NULL` the SQL function folds
   * in a "TCG data hasn't arrived yet — don't delete any comps" fallback and
   * returns all three finishes. The TS copies keep that fallback in a SEPARATE
   * function (`marketCompFinishesFallback()`, gated by `cardHasTcgPricingScope()`
   * in tcg_finish_scope.ts), so `tcgplayerActiveFinishes()` itself returns only
   * what the card can prove. Not a bug: different layering of the same rule.
   */
  | "intended-null-raw-fallback";

export type FinishScopeCase = {
  /** human label, used as the test name */
  name: string;
  /** `pokemon_card_images.tcgplayer_prices_by_finish` (jsonb) */
  pricesByFinish: Record<string, unknown> | null;
  /** `pokemon_card_images.tcgplayer_price_cents` (int) */
  legacyCents: number | null;
  /** What BOTH TypeScript copies must return, in canonical order. */
  expectedTs: TcgFinish[];
  /**
   * What the SQL function must return (deduplicated, canonical order) when it
   * differs from `expectedTs`. Undefined means "SQL must agree with the TS".
   * Only ever set together with `divergence`.
   */
  expectedSql?: TcgFinish[];
  divergence?: FinishScopeDivergence;
};

/** tcgcsv writes all four subkeys per finish, most of them often null. */
function prices(v: {
  market?: number | null;
  low?: number | null;
  high?: number | null;
  direct?: number | null;
}): Record<string, number | null> {
  return {
    market_cents: v.market ?? null,
    low_cents: v.low ?? null,
    high_cents: v.high ?? null,
    direct_cents: v.direct ?? null,
  };
}

const ALL_THREE: TcgFinish[] = ["Normal", "Holo", "Reverse Holo"];

export const FINISH_SCOPE_CASES: FinishScopeCase[] = [
  // ---------------------------------------------------------------------
  // Key spellings — each finish alone, under each accepted spelling.
  // ---------------------------------------------------------------------
  {
    name: 'Normal via "Normal"',
    pricesByFinish: { Normal: prices({ market: 1000 }) },
    legacyCents: null,
    expectedTs: ["Normal"],
  },
  {
    name: 'Normal via "normal"',
    pricesByFinish: { normal: prices({ market: 1000 }) },
    legacyCents: null,
    expectedTs: ["Normal"],
  },
  {
    name: 'Holo via "Holofoil"',
    pricesByFinish: { Holofoil: prices({ market: 2500 }) },
    legacyCents: null,
    expectedTs: ["Holo"],
  },
  {
    name: 'Holo via "Holo"',
    pricesByFinish: { Holo: prices({ market: 2500 }) },
    legacyCents: null,
    expectedTs: ["Holo"],
  },
  {
    name: 'Holo via "holofoil"',
    pricesByFinish: { holofoil: prices({ market: 2500 }) },
    legacyCents: null,
    expectedTs: ["Holo"],
  },
  {
    name: 'Reverse Holo via "Reverse Holofoil"',
    pricesByFinish: { "Reverse Holofoil": prices({ market: 700 }) },
    legacyCents: null,
    expectedTs: ["Reverse Holo"],
  },
  {
    name: 'Reverse Holo via "Reverse Holo"',
    pricesByFinish: { "Reverse Holo": prices({ market: 700 }) },
    legacyCents: null,
    expectedTs: ["Reverse Holo"],
  },
  {
    name: 'Reverse Holo via "reverse holofoil"',
    pricesByFinish: { "reverse holofoil": prices({ market: 700 }) },
    legacyCents: null,
    expectedTs: ["Reverse Holo"],
  },

  // ---------------------------------------------------------------------
  // Which subkeys count as "active": ANY of the four, high_cents included.
  // ---------------------------------------------------------------------
  {
    name: "Normal active on high_cents alone (no primary)",
    pricesByFinish: { Normal: prices({ high: 1800 }) },
    legacyCents: null,
    expectedTs: ["Normal"],
  },
  {
    name: "Holo active on high_cents alone (no primary)",
    pricesByFinish: { Holofoil: prices({ high: 4200 }) },
    legacyCents: null,
    expectedTs: ["Holo"],
  },
  {
    name: "Normal active on low_cents alone",
    pricesByFinish: { Normal: prices({ low: 300 }) },
    legacyCents: null,
    expectedTs: ["Normal"],
  },
  {
    name: "Reverse Holo active on direct_cents alone",
    pricesByFinish: { "Reverse Holofoil": prices({ direct: 650 }) },
    legacyCents: null,
    expectedTs: ["Reverse Holo"],
  },

  // ---------------------------------------------------------------------
  // Not active: present but empty.
  // ---------------------------------------------------------------------
  {
    name: "finish present with every subkey null -> not active",
    pricesByFinish: { Normal: prices({}), Holofoil: prices({}) },
    legacyCents: null,
    expectedTs: [],
  },
  {
    name: "finish present with no subkeys at all -> not active",
    pricesByFinish: { Normal: {}, "Reverse Holofoil": {} },
    legacyCents: null,
    expectedTs: [],
  },
  {
    name: "empty prices object, no legacy -> nothing active",
    pricesByFinish: {},
    legacyCents: null,
    expectedTs: [],
  },
  {
    name: "unrecognised finish key is ignored",
    pricesByFinish: { "1st Edition Holofoil": prices({ market: 90000 }) },
    legacyCents: null,
    expectedTs: [],
  },

  // ---------------------------------------------------------------------
  // Legacy card-level cents.
  // ---------------------------------------------------------------------
  {
    name: "legacy cents alone makes Normal active (empty prices object)",
    pricesByFinish: {},
    legacyCents: 1500,
    expectedTs: ["Normal"],
  },
  {
    name: "legacy cents alone makes Normal active (Reverse-Holo-only JSON)",
    pricesByFinish: { "Reverse Holofoil": prices({ market: 700 }) },
    legacyCents: 1500,
    expectedTs: ["Normal", "Reverse Holo"],
  },
  {
    name: "legacy null does not make Normal active",
    pricesByFinish: { Holofoil: prices({ market: 2500 }) },
    legacyCents: null,
    expectedTs: ["Holo"],
  },
  {
    // The drift this matrix caught (fixed 2026-08-25): SQL has always read 0 as
    // "no signal" via `coalesce(v_legacy, 0) != 0`; both TS copies now do too.
    name: "legacy 0 is not a Normal signal (empty prices object)",
    pricesByFinish: {},
    legacyCents: 0,
    expectedTs: [],
  },
  {
    name: "legacy 0 is not a Normal signal (priced Holo present)",
    pricesByFinish: { Holofoil: prices({ market: 2500 }) },
    legacyCents: 0,
    expectedTs: ["Holo"],
  },

  // ---------------------------------------------------------------------
  // Drop Normal when it shares a primary with Holo.
  // ---------------------------------------------------------------------
  {
    name: "drop Normal: equal market_cents",
    pricesByFinish: {
      Normal: prices({ market: 1000 }),
      Holofoil: prices({ market: 1000 }),
    },
    legacyCents: null,
    expectedTs: ["Holo"],
  },
  {
    name: "keep both: market_cents differ by a cent",
    pricesByFinish: {
      Normal: prices({ market: 999 }),
      Holofoil: prices({ market: 1000 }),
    },
    legacyCents: null,
    expectedTs: ["Normal", "Holo"],
  },
  {
    name: "drop Normal: equal primaries reached via different subkeys (Normal low vs Holo market)",
    pricesByFinish: {
      Normal: prices({ low: 1200, high: 5000 }),
      Holofoil: prices({ market: 1200, low: 900 }),
    },
    legacyCents: null,
    expectedTs: ["Holo"],
  },
  {
    name: "drop Normal: equal primaries via direct_cents on both sides",
    pricesByFinish: {
      Normal: prices({ direct: 450, high: 900 }),
      Holofoil: prices({ direct: 450 }),
    },
    legacyCents: null,
    expectedTs: ["Holo"],
  },
  {
    name: "drop Normal: equal primaries under lowercase spellings",
    pricesByFinish: {
      normal: prices({ market: 815, low: 700, high: 1200, direct: 780 }),
      holofoil: prices({ market: 815, low: 640, high: 1400, direct: null }),
    },
    legacyCents: null,
    expectedTs: ["Holo"],
  },
  {
    name: "keep both: high_cents match but primaries differ (high is not the primary)",
    pricesByFinish: {
      Normal: prices({ market: 500, high: 9000 }),
      Holofoil: prices({ market: 1400, high: 9000 }),
    },
    legacyCents: null,
    expectedTs: ["Normal", "Holo"],
  },
  {
    name: "keep both: Normal is active on high_cents only, so it has no primary to compare",
    pricesByFinish: {
      Normal: prices({ high: 1000 }),
      Holofoil: prices({ market: 1000 }),
    },
    legacyCents: null,
    expectedTs: ["Normal", "Holo"],
  },
  {
    name: "drop Normal: Normal's primary comes from the legacy cents and equals Holo",
    pricesByFinish: { Holofoil: prices({ market: 2500 }) },
    legacyCents: 2500,
    expectedTs: ["Holo"],
  },
  {
    name: "keep both: legacy Normal primary differs from Holo",
    pricesByFinish: { Holofoil: prices({ market: 2500 }) },
    legacyCents: 2400,
    expectedTs: ["Normal", "Holo"],
  },
  {
    name: "drop rule is Normal-vs-Holo only: equal Normal and Reverse Holo are both kept",
    pricesByFinish: {
      Normal: prices({ market: 700 }),
      "Reverse Holofoil": prices({ market: 700 }),
    },
    legacyCents: null,
    expectedTs: ["Normal", "Reverse Holo"],
  },

  // ---------------------------------------------------------------------
  // Full shapes.
  // ---------------------------------------------------------------------
  {
    name: "all three finishes active with distinct prices",
    pricesByFinish: {
      Normal: prices({ market: 500, low: 400, high: 900, direct: 480 }),
      Holofoil: prices({ market: 2500, low: 2100, high: 4000, direct: 2450 }),
      "Reverse Holofoil": prices({ market: 700, low: 600, high: 1500, direct: 690 }),
    },
    legacyCents: 500,
    expectedTs: ALL_THREE,
  },
  {
    name: "all three present but Normal matches Holo -> Normal dropped, Reverse Holo kept",
    pricesByFinish: {
      Normal: prices({ market: 2500, low: 2200 }),
      Holofoil: prices({ market: 2500, low: 2000 }),
      "Reverse Holofoil": prices({ market: 700 }),
    },
    legacyCents: 2500,
    expectedTs: ["Holo", "Reverse Holo"],
  },
  {
    name: "realistic single-finish card: Normal fully populated plus legacy",
    pricesByFinish: { Normal: prices({ market: 129, low: 99, high: 800, direct: 120 }) },
    legacyCents: 129,
    expectedTs: ["Normal"],
  },

  // ---------------------------------------------------------------------
  // NULL raw — the one INTENDED SQL/TS divergence. See FinishScopeDivergence.
  // ---------------------------------------------------------------------
  {
    name: "null prices JSON with legacy cents",
    pricesByFinish: null,
    legacyCents: 1500,
    expectedTs: ["Normal"],
    expectedSql: ALL_THREE,
    divergence: "intended-null-raw-fallback",
  },
  {
    name: "null prices JSON with no legacy cents",
    pricesByFinish: null,
    legacyCents: null,
    expectedTs: [],
    expectedSql: ALL_THREE,
    divergence: "intended-null-raw-fallback",
  },
];

/** The domain where SQL and TS must agree exactly: non-null prices JSON. */
export const CROSS_COMPARABLE_CASES = FINISH_SCOPE_CASES.filter(
  (c) => c.pricesByFinish !== null && c.divergence == null,
);

export const NULL_RAW_CASES = FINISH_SCOPE_CASES.filter((c) => c.pricesByFinish === null);

/** Sorts a finish list into canonical order (all three copies already emit it). */
export function canonical(finishes: readonly string[]): string[] {
  return [...finishes].sort(
    (a, b) =>
      CANONICAL_FINISH_ORDER.indexOf(a as TcgFinish) -
      CANONICAL_FINISH_ORDER.indexOf(b as TcgFinish),
  );
}

/** The shape both TS copies take as their argument. */
export function cardArg(c: FinishScopeCase): {
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
  tcgplayer_price_cents: number | null;
} {
  return {
    tcgplayer_prices_by_finish: c.pricesByFinish,
    tcgplayer_price_cents: c.legacyCents,
  };
}
