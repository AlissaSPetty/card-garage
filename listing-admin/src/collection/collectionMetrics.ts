/**
 * collectionMetrics.ts — pure derivations behind the `/collection` detail page
 * (the "Ledger" direction of the 2026-07-26 design handoff).
 *
 * Everything here is a function of data the page already fetches:
 * `PortfolioLine[]` from usePortfolioValuation, snapshot points from
 * usePortfolioHistory, and the enrichment rows from useCollectionInsights.
 * No queries, no React — so every number on the page is unit-testable.
 *
 * Naming: `*Cents` is always an integer count of cents; percentages are 0–100
 * numbers, never 0–1 fractions.
 */

import type { PortfolioLine } from "../usePortfolioValuation";
import {
  isRealSoldSource,
  soldCompCappedAtTcg,
  soldTrustAssessment,
  type SoldTrustTier,
} from "../soldCompSource";
import type { TcgValueBasis } from "../tcgFinishScope";
import {
  LAUNCH_WEEK_LAST_DAY,
  PRICE_DISCOVERY_SEALED_DAYS,
  PRICE_DISCOVERY_SINGLES_DAYS,
  addDaysToDayKey,
  inLaunchWeek,
  priceDiscoveryPhase,
  releaseDayKey,
} from "../priceDiscovery";

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/**
 * Whole-dollar money, the page's default. The hero, every breakdown value and
 * every group total use this — a 400-row collection reads as noise when every
 * figure carries cents, and the design's Space Mono figures are sized for
 * `$7,412`, not `$7,412.00`. Per-unit prices keep cents via `fmtCents`.
 */
export function fmtDollars(cents: number | null | undefined): string {
  if (cents == null) return "—";
  const sign = cents < 0 ? "−" : "";
  return `${sign}$${Math.round(Math.abs(cents) / 100).toLocaleString("en-US")}`;
}

/** Signed whole-dollar delta: `+$612`, `−$41`, `$0`. */
export function fmtDeltaDollars(cents: number | null | undefined): string {
  if (cents == null) return "—";
  if (cents === 0) return "$0";
  const sign = cents > 0 ? "+" : "−";
  return `${sign}$${Math.round(Math.abs(cents) / 100).toLocaleString("en-US")}`;
}

/** Signed percentage to one decimal: `+9.0%`, `−13.2%`. */
export function fmtPct(pct: number | null | undefined, decimals = 1): string {
  if (pct == null || !Number.isFinite(pct)) return "—";
  const sign = pct > 0 ? "+" : pct < 0 ? "−" : "";
  return `${sign}${Math.abs(pct).toFixed(decimals)}%`;
}

/** Directional class suffix for a signed number: gain / loss / flat. */
export type Direction = "up" | "down" | "flat";

export function directionOf(value: number | null | undefined): Direction {
  if (value == null || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

/** Percent change from `from` to `to`; null when `from` is 0 or missing. */
export function pctChange(from: number | null, to: number | null): number | null {
  if (from == null || to == null || from === 0) return null;
  return ((to - from) / Math.abs(from)) * 100;
}

// ---------------------------------------------------------------------------
// Holding identity
// ---------------------------------------------------------------------------

/**
 * Stable key for one holding. A card owned in several finishes AND several
 * grades is several holdings — the same identity the valuation hook keys on,
 * repeated here so list state (expanded rows, optimistic quantities) agrees.
 */
export function holdingKey(line: PortfolioLine): string {
  return `${line.cardId}::${line.cardType}`;
}

/** True for a graded slab holding (as opposed to a raw finish). */
export function isGraded(line: PortfolioLine): boolean {
  return line.gradingCompany != null;
}

// ---------------------------------------------------------------------------
// View modes
// ---------------------------------------------------------------------------

/** Which module set the page renders. Re-exported from CollectionChrome. */
export type ScopeMode = "singles" | "sealed" | "all";

const UNGROUPED_LABEL = "Unattributed";

// ---------------------------------------------------------------------------
// Value confidence
// ---------------------------------------------------------------------------

export type ConfidenceBand = "real" | "market" | "price-discovery" | "estimated" | "stale";

/** Sold values older than this are reported as stale by the banner. */
export const CONFIDENCE_STALE_DAYS = 14;

/**
 * A graded summary needs at least this many recorded graded sales to read as
 * "real" rather than "estimated" — the graded counterpart of THIN_SAMPLE_MIN.
 * Graded sales are rarer than raw, so the same low floor is used; below it the
 * per-grade aggregate is too thin to stand behind.
 */
export const GRADED_CONFIDENCE_MIN_SALES = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * True when a TCGplayer price basis is a REAL market price rather than an
 * asking fallback.
 *
 * - `market` — TCGplayer's own average of recent TCGplayer sales. Real.
 * - `legacy` — the card-level `tcgplayer_price_cents` scalar (sealed product,
 *   and the Normal fallback on cards with no per-finish detail). Its upstream
 *   chain is `marketPrice`-first and the column does not record which field it
 *   took, so the basis is UNKNOWN. Counted as market-backed deliberately: it is
 *   a real TCGplayer catalog price, and the app's standing convention for an
 *   unknown basis is silence rather than an accusation (`tcgPriceBasisBadge`
 *   and `soldMetaDescriptionPhrase` both say nothing rather than guess). The
 *   opposite default would file every legacy-priced sealed box under
 *   "guesswork". Sealed almost always resolves to a real `market`/`low` basis
 *   anyway — the by-finish JSON is populated for sealed products too — so this
 *   is a narrow tail.
 * - `low` / `direct` — the lowest current listing / TCGplayer Direct price.
 *   ASKING prices, not sales: NOT market-backed.
 * - `null` — no price, or no basis recorded: not market-backed.
 */
export function tcgMarketBackedBasis(basis: TcgValueBasis | null | undefined): boolean {
  return basis === "market" || basis === "legacy";
}

/** True when the line's displayed value rests on a real TCGplayer market price. */
function tcgMarketBacked(line: PortfolioLine): boolean {
  return line.tcgUnitCents != null && tcgMarketBackedBasis(line.tcgBasis);
}

/**
 * True when this holding's TCGplayer price is in a PRICE-DISCOVERY window —
 * the full discovery window (launch week + the rest), not just launch week,
 * so this stays exactly as informative as the old 30-day singles-only check.
 *
 * SEALED IS INCLUDED (45-day window) as of the price-discovery plan PR 1,
 * 2026-12-01 — the old exclusion was based on a 1.01× measurement that turned
 * out to be n=1, measured inside the launch-window price freeze; re-measured
 * at 1.5–1.8× at day 0 (see `priceDiscovery.ts`). Graded slabs are priced off
 * `graded_card_sold_summaries`, not the TCG price, and already carry their
 * own band, so they're excluded here regardless of release date.
 */
function isPriceDiscoveryLine(line: PortfolioLine, now: number): boolean {
  if (line.gradingCompany != null) return false;
  const phase = priceDiscoveryPhase(line.setReleaseDate, line.isSealed, now);
  return phase === "presale" || phase === "launch_week" || phase === "discovery";
}

/**
 * The band for a holding whose value rests on the TCGplayer price rather than
 * on a sold comp.
 *
 * `price-discovery` is tested FIRST, ahead of `market`, and that ordering is
 * the whole point of the band: a presale row HAS a `market_cents`, so
 * `tcgPrimaryBasis()` calls it `market` and this function used to file the
 * most-wrong holding in the portfolio under the most trustworthy label
 * ("TCGplayer's own average of recent sales"). It supersedes `estimated` too —
 * both mean "do not bank on this", and naming the discovery window is
 * strictly more informative than "estimated".
 */
function tcgRestingBand(line: PortfolioLine, now: number): ConfidenceBand {
  if (isPriceDiscoveryLine(line, now)) return "price-discovery";
  return tcgMarketBacked(line) ? "market" : "estimated";
}

/**
 * True when the sold comp — not the TCG price — is the number on screen.
 *
 * MIRRORS `blendUnitValueCents()` in usePortfolioValuation.ts: value is
 * `max(tcg, sold)` except a comp `soldCompCappedAtTcg` names (an ASKING comp)
 * is capped at the TCG price, so it never drives the value while a TCG price
 * exists. Both call the same predicate, which keeps them in sync — this
 * decides which input a band is a statement ABOUT, so a capped line bands on
 * the TCG price (`market`).
 */
export function soldCompDrivesValue(line: PortfolioLine): boolean {
  const sold = line.soldUnitCents;
  if (sold == null) return false;
  const tcg = line.tcgUnitCents;
  if (tcg == null) return true;
  if (soldCompCappedAtTcg(line.soldTrust?.source, sold, tcg)) return false;
  return sold > tcg;
}

/**
 * Which confidence band one holding's value falls in.
 *
 * - `real` — a recent, high-trust comp from a REAL SOLD source for this exact
 *   card and finish. The value shown is that comp or the TCGplayer market
 *   price, whichever is higher.
 * - `market` — the value rests on a real TCGplayer market price: no eBay comp
 *   at all, an asking comp capped at that price, or a comp too weak to stand
 *   behind that sits below it. **Not guesswork** — TCGplayer's market price is
 *   an average of TCGplayer sales, which is why it is no longer lumped in with
 *   "estimated": it covers the large majority of priced singles, so filing it
 *   as a guess told a normal collector that most of their portfolio was made
 *   up.
 * - `price-discovery` — the value rests on a TCGplayer price for a card or
 *   sealed product still in its price-discovery window (60 days singles, 45
 *   sealed). Tested AHEAD of `market`: a launch-window row has a real
 *   `market_cents`, so it would otherwise be badged the most trustworthy band
 *   while being the most-wrong number in the portfolio. NOT counted as
 *   "backed".
 * - `estimated` — no real market price behind the number: an asking-only TCG
 *   fallback (`low`/`direct`) or no TCG price, a weak/asking comp driving the
 *   value, or a graded holding priced at its raw floor.
 * - `stale` — the value rests on data too old to assert today.
 *
 * Staleness is measured off `checkedAt` (`coalesce(last_checked_at,
 * updated_at)`), never `updated_at` alone: a verified-empty recheck bumps only
 * last_checked_at, so an updated_at window reports rechecked rows as stale
 * forever. Stale is still checked BEFORE the trust tier — an old high-trust
 * comp reads as stale rather than real — but ONLY when that comp is what the
 * value rests on. An old comp sitting UNDER a nightly-synced TCG market price
 * is not what the reader is looking at, and calling that number stale would be
 * a second, opposite misattribution.
 *
 * A `market` line is therefore never `stale`: per-line TCG freshness is not
 * carried on a PortfolioLine (there is no per-card catalog-sync timestamp in
 * the valuation query), and the catalog re-syncs nightly, so there is no
 * honest per-holding staleness claim to make about it.
 *
 * Graded slabs are priced off `graded_card_sold_summaries`, not
 * market_sold_comps, so they carry their own signal (`gradedTrust`): a
 * raw-floor estimate (no summary at the grade) is a guess and reads
 * "estimated"; a well-sampled, fresh graded summary is real graded sold data
 * and reads "real". PPT is the only graded source, so it is the ground truth
 * here — holding graded to a first-party bar it can never meet would leave
 * every slab permanently "estimated". Graded never reaches `market`: the raw
 * TCG price is a floor for a slab, not a price for it.
 */
export function confidenceBandFor(line: PortfolioLine, now = Date.now()): ConfidenceBand {
  if (line.gradingCompany != null) {
    if (line.valueBasis === "raw_estimate") return "estimated";
    const graded = line.gradedTrust;
    if (graded == null) return "estimated";
    const gradedMs = new Date(graded.updatedAt).getTime();
    if (!Number.isFinite(gradedMs)) return "stale";
    if (now - gradedMs > CONFIDENCE_STALE_DAYS * DAY_MS) return "stale";
    return graded.saleCount >= GRADED_CONFIDENCE_MIN_SALES ? "real" : "estimated";
  }
  if (line.valueBasis === "raw_estimate") return "estimated";

  const trust = line.soldTrust;
  if (trust == null) return tcgRestingBand(line, now);

  const checkedMs = new Date(trust.checkedAt).getTime();
  const stale =
    !Number.isFinite(checkedMs) || now - checkedMs > CONFIDENCE_STALE_DAYS * DAY_MS;
  const compDrivesValue = soldCompDrivesValue(line);

  if (stale) {
    if (compDrivesValue) return "stale";
    return tcgRestingBand(line, now);
  }

  const tier: SoldTrustTier = soldTrustAssessment({
    source: trust.source,
    confidence: trust.confidence,
    sampleSize: trust.sampleSize,
    updatedAt: trust.updatedAt,
    // Plausibility is judged per-finish against the TCG baseline by the
    // caller-facing helpers; a holding whose comp lost the guard would not
    // have been stored, so nothing to re-flag here.
    flagged: false,
    // An uncorroborated comp (disagrees with its finish's TCG market) is Low
    // here exactly as on the trust meter, so it can never band `real` —
    // except an observed comp, which soldTrustAssessment exempts
    // (uncorroboratedDemotes), so it bands exactly as its tier says.
    corroboration: trust.corroboration,
    corroborationMarketCents: trust.corroborationMarketCents,
  }, now).tier;
  // `isRealSoldSource` is redundant with tier "high" today (only real sold
  // sources start high in soldTrustBase) and is stated anyway: "real" must
  // never come to mean an asking source that got promoted.
  if (tier === "high" && isRealSoldSource(trust.source)) return "real";
  // A weak comp that IS the number on screen is exactly the guesswork the
  // estimated band is for; one sitting under the TCG market price is not.
  if (compDrivesValue) return "estimated";
  return tcgRestingBand(line, now);
}

// ---------------------------------------------------------------------------
// Hero: range windows and the value series
// ---------------------------------------------------------------------------

export type RangeKey = "30D" | "60D" | "90D" | "1Y";

export const RANGE_KEYS: readonly RangeKey[] = ["30D", "60D", "90D", "1Y"];

const RANGE_DAYS: Record<RangeKey, number> = { "30D": 30, "60D": 60, "90D": 90, "1Y": 365 };

export function rangeDays(range: RangeKey): number {
  return RANGE_DAYS[range];
}

export type ValuePoint = {
  date: string;
  totalCents: number;
  rawCents: number;
  gradedCents: number;
};

/**
 * Snapshot rows → plotted bands, for the scope the page is showing.
 *
 * The chart has to describe the same collection as the total printed above it.
 * Plotting the whole portfolio under a Singles or Sealed scope is not a smaller
 * bug than a wrong number — the reader takes the line as the history of the
 * figure it sits under.
 *
 * `graded_value_cents` is read straight off the snapshot rather than derived as
 * `total - (singles + sealed)`: the writer rounds each band independently, so
 * the subtraction absorbed every rounding difference into the graded band and
 * could go negative on an all-raw collection. The subtraction survives only as
 * the fallback for pre-Phase-4 rows, where the column is null.
 *
 * Bands by scope:
 * - `all` — raw + graded over the whole portfolio.
 * - `singles` — everything that is not sealed, split raw/graded. (Graded is
 *   singles by construction: sealed product cannot be slabbed.)
 * - `sealed` — one band. Snapshots store a single aggregate `sealed_value_cents`
 *   with no per-product-line split, so a stacked-by-line series is not
 *   available; one honest band beats a fabricated legend.
 */
export function historyForScope(
  points: readonly {
    snapshotDate: string;
    totalValueCents: number;
    singlesValueCents: number;
    sealedValueCents: number;
    gradedValueCents: number | null;
  }[],
  scope: ScopeMode,
): ValuePoint[] {
  return points.map((point) => {
    if (scope === "sealed") {
      const sealed = Math.max(0, point.sealedValueCents);
      return { date: point.snapshotDate, totalCents: sealed, rawCents: sealed, gradedCents: 0 };
    }
    const derived = point.totalValueCents - (point.singlesValueCents + point.sealedValueCents);
    const gradedCents = Math.max(0, point.gradedValueCents ?? derived);
    const totalCents =
      scope === "singles"
        ? Math.max(0, point.totalValueCents - point.sealedValueCents)
        : point.totalValueCents;
    return {
      date: point.snapshotDate,
      totalCents,
      // Clamped: on a pre-Phase-4 row the derived graded band can exceed the
      // scoped total, and a negative raw band would render as an inverted area.
      rawCents: Math.max(0, totalCents - gradedCents),
      gradedCents: Math.min(gradedCents, totalCents),
    };
  });
}

/** Slice a snapshot series to the selected range (inclusive of today). */
export function sliceToRange(
  points: readonly ValuePoint[],
  range: RangeKey,
  now = Date.now(),
): ValuePoint[] {
  const cutoff = now - (rangeDays(range) + 1) * DAY_MS;
  return points.filter((p) => {
    const ms = new Date(`${p.date}T00:00:00Z`).getTime();
    return Number.isFinite(ms) && ms >= cutoff;
  });
}

/**
 * Per-holding change since it entered the collection: today's unit value
 * against its unit value at add. Null when the holding has no acquisition-time
 * value — copies added before capture existed, or whose value was recorded
 * after the fact, which says nothing about the period held.
 */
export function holdingGrowthPct(line: PortfolioLine): number | null {
  if (line.valueAtAddUnitCents == null || line.unitValueCents == null) return null;
  if (line.valueAtAddUnitCents <= 0) return null;
  return pctChange(line.valueAtAddUnitCents, line.unitValueCents);
}

// ---------------------------------------------------------------------------
// Launch markers (price-discovery plan A.5)
// ---------------------------------------------------------------------------

/** A held set's share of the current total at or above which its launch window is marked. */
export const LAUNCH_MARKER_MIN_SHARE = 0.05;

export type LaunchMarker = {
  setName: string;
  kind: "launch" | "discovery";
  /** Inclusive `YYYY-MM-DD` bounds, already clamped to the visible range. */
  x1: string;
  x2: string;
  title: string;
};

type HeldSet = { setName: string; releaseDay: string; valueCents: number; anySingle: boolean };

/** Held sets with a known release date and ≥ LAUNCH_MARKER_MIN_SHARE of `totalCents`. */
function significantHeldSets(lines: readonly PortfolioLine[], totalCents: number): HeldSet[] {
  if (totalCents <= 0) return [];
  const bySet = new Map<string, HeldSet>();
  for (const line of lines) {
    if (!line.cardSet) continue;
    const releaseDay = releaseDayKey(line.setReleaseDate);
    if (releaseDay == null) continue;
    const held = bySet.get(line.cardSet) ?? {
      setName: line.cardSet,
      releaseDay,
      valueCents: 0,
      anySingle: false,
    };
    held.valueCents += line.lineTotalCents;
    if (!line.isSealed) held.anySingle = true;
    bySet.set(line.cardSet, held);
  }
  return [...bySet.values()].filter((h) => h.valueCents / totalCents >= LAUNCH_MARKER_MIN_SHARE);
}

/**
 * Shaded bands for the value chart: each significant held set's launch week
 * (days 0–7) plus a fainter band for the rest of its discovery window (60 d
 * when any single from it is held, else the 45-day sealed window), clamped to
 * `firstDay..lastDay` and omitted when outside it. Read-time marking from
 * `setReleaseDate` — snapshots store totals only, so no schema change.
 */
export function launchMarkers(
  lines: readonly PortfolioLine[],
  totalCents: number,
  firstDay: string,
  lastDay: string,
): LaunchMarker[] {
  const out: LaunchMarker[] = [];
  for (const held of significantHeldSets(lines, totalCents)) {
    const windowDays = held.anySingle ? PRICE_DISCOVERY_SINGLES_DAYS : PRICE_DISCOVERY_SEALED_DAYS;
    const parts: Array<[LaunchMarker["kind"], string, string, string]> = [
      [
        "launch",
        held.releaseDay,
        addDaysToDayKey(held.releaseDay, LAUNCH_WEEK_LAST_DAY),
        `${held.setName} launch week, when prices were still settling.`,
      ],
      [
        "discovery",
        addDaysToDayKey(held.releaseDay, LAUNCH_WEEK_LAST_DAY + 1),
        addDaysToDayKey(held.releaseDay, windowDays - 1),
        `${held.setName} was new, and prices were still settling.`,
      ],
    ];
    for (const [kind, a, b, title] of parts) {
      const x1 = a < firstDay ? firstDay : a;
      const x2 = b > lastDay ? lastDay : b;
      if (x1 <= x2) out.push({ setName: held.setName, kind, x1, x2, title });
    }
  }
  return out;
}

/**
 * The significant held set whose launch week (days 0–7) contains `firstDay`,
 * the start of the selected range — the range-change figure then starts from
 * a launch price and gets a footnote. Null when none.
 */
export function rangeStartLaunchSet(
  lines: readonly PortfolioLine[],
  totalCents: number,
  firstDay: string,
): string | null {
  for (const held of significantHeldSets(lines, totalCents)) {
    if (firstDay >= held.releaseDay && firstDay <= addDaysToDayKey(held.releaseDay, LAUNCH_WEEK_LAST_DAY)) {
      return held.setName;
    }
  }
  return null;
}

/**
 * Distinct cards held in launch week (presale or days 0–7) whose TCG delta is
 * NULL, so "Net today" / Movers leave them out (the delta gate, plan PR 3,
 * NULLs launch-week deltas). Keyed on the NULL delta rather than the phase
 * alone, so the caption never claims an exclusion that isn't happening.
 * Graded lines are skipped (not TCG-valued).
 */
export function launchWeekUncountedCards(lines: readonly PortfolioLine[], now: number = Date.now()): number {
  const ids = new Set<string>();
  for (const line of lines) {
    if (line.gradingCompany != null || line.deltaCents != null) continue;
    if (inLaunchWeek(priceDiscoveryPhase(line.setReleaseDate, line.isSealed, now))) ids.add(line.cardId);
  }
  return ids.size;
}

// ---------------------------------------------------------------------------
// Set completion
// ---------------------------------------------------------------------------

export type CompletionMode = "base" | "art";

/**
 * Whether a card number belongs to the *base* numbered set rather than the
 * art/secret rares printed above the set total.
 *
 * Derived from the printed fraction the catalog stores in `card_number`
 * ("238/191" → numerator 238 above a 191-card set → a secret). When the number
 * carries no denominator there is nothing to compare against, so the card
 * counts as base — under-counting secrets is the safer error here, since the
 * alternative silently shrinks the denominator and inflates every completion
 * percentage on the page.
 */
export function isBaseSetNumber(cardNumber: string | null | undefined): boolean {
  if (cardNumber == null) return true;
  const match = cardNumber.trim().match(/^(\d{1,5})\s*\/\s*(\d{1,5})$/);
  if (!match) return true;
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return true;
  }
  return numerator <= denominator;
}

export type SetCompletionRow = {
  setName: string;
  owned: number;
  total: number;
  /** 0–100. */
  pct: number;
  remaining: number;
};

/**
 * One checklist card. `id` is the catalog row id; it is what an UNNUMBERED
 * checklist card (a set made entirely of unnumbered cards — see
 * setChecklistRows in catalogKind.ts) is matched on, since it has no number.
 */
export type SetCatalogCard = { id?: string; cardNumber: string | null };

/**
 * The key both sides of the completion fraction are matched on: the printed
 * number when there is one (so the several finishes/rows sharing a number
 * count as one owned card, as before), else the card id. Blank numbers are
 * unnumbered, matching `isSingleCard`. `null` when there is nothing to match.
 */
export function setChecklistKey(card: { id?: string | null; cardNumber: string | null | undefined }): string | null {
  const number = (card.cardNumber ?? "").trim();
  if (number !== "") return number;
  return card.id ? `id:${card.id}` : null;
}

/**
 * Completion for one set under the selected keying.
 *
 * `base` counts only the numbered base set on both sides of the fraction;
 * `art` counts everything. The toggle is page-level by design — flipping it
 * must move the denominator and the owned count together, or the percentage
 * becomes incoherent.
 */
export function setCompletion(
  setName: string,
  catalog: readonly SetCatalogCard[],
  ownedCardNumbers: ReadonlySet<string>,
  mode: CompletionMode,
): SetCompletionRow {
  const inScope = catalog.filter(
    (c) => mode === "art" || isBaseSetNumber(c.cardNumber),
  );
  const total = inScope.length;
  const owned = inScope.filter((c) => {
    const key = setChecklistKey(c);
    return key != null && ownedCardNumbers.has(key);
  }).length;
  return {
    setName,
    owned,
    total,
    pct: total > 0 ? (owned / total) * 100 : 0,
    remaining: Math.max(0, total - owned),
  };
}

// ---------------------------------------------------------------------------
// Holdings list: grouping, sorting, filtering
// ---------------------------------------------------------------------------

export type HoldingsGrouping = "set" | "series" | "none";

export function matchesQuery(line: PortfolioLine, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [line.name, line.cardSet, line.series, line.cardNumber, line.cardType]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(q);
}

export type HoldingsGroup = {
  key: string;
  name: string;
  lines: PortfolioLine[];
  totalCents: number;
  /** Summed 24h move across the group; null when no member has one. */
  deltaCents: number | null;
};

/**
 * Bucket holdings for the list. `none` returns a single unnamed group so the
 * renderer has one shape to handle rather than two.
 */
export function groupHoldings(
  lines: readonly PortfolioLine[],
  grouping: HoldingsGrouping,
): HoldingsGroup[] {
  if (grouping === "none") {
    return lines.length === 0
      ? []
      : [
          {
            key: "__all__",
            name: "",
            lines: lines.slice(),
            totalCents: lines.reduce((sum, l) => sum + l.lineTotalCents, 0),
            deltaCents: sumDeltas(lines),
          },
        ];
  }

  const buckets = new Map<string, PortfolioLine[]>();
  for (const line of lines) {
    const name =
      (grouping === "set" ? line.cardSet : line.series) ??
      (line.isSealed ? "Sealed product" : UNGROUPED_LABEL);
    const bucket = buckets.get(name) ?? [];
    bucket.push(line);
    buckets.set(name, bucket);
  }

  return Array.from(buckets, ([name, groupLines]) => ({
    key: name,
    name,
    lines: groupLines,
    totalCents: groupLines.reduce((sum, l) => sum + l.lineTotalCents, 0),
    deltaCents: sumDeltas(groupLines),
  })).sort((a, b) => b.totalCents - a.totalCents);
}

/**
 * Summed 24h move. Deliberately counts each CARD once even when it is held in
 * several finishes or grades: the delta column is card-level, so adding it per
 * holding would multiply one card's move by its number of printings.
 */
function sumDeltas(lines: readonly PortfolioLine[]): number | null {
  const seen = new Set<string>();
  let sum = 0;
  let any = false;
  for (const line of lines) {
    if (line.deltaCents == null || seen.has(line.cardId)) continue;
    // The delta column is the TCGplayer move, but a line whose value is driven
    // by a sold comp is PINNED to that comp — a TCG move does not change the
    // number this figure sits under, so counting it reported a change the
    // portfolio never made. Left unguarded it could also exceed the holding's
    // whole value (Lugia 149/147: a -$3,100 TCG move on a $2,166 sold-driven
    // holding read as "Net today -$3,100"), which is impossible on its face.
    // Not marked `seen`: another finish of the same card may still be
    // TCG-driven and is the honest carrier of that card's move.
    if (soldCompDrivesValue(line)) continue;
    seen.add(line.cardId);
    sum += line.deltaCents * line.quantity;
    any = true;
  }
  return any ? sum : null;
}

/** Portfolio-wide net move today, same card-once rule as group totals. */
export function netTodayCents(lines: readonly PortfolioLine[]): number | null {
  return sumDeltas(lines);
}

export type Mover = {
  line: PortfolioLine;
  deltaCents: number;
  /**
   * The move as a percentage of the TCGplayer price it was measured against —
   * i.e. of YESTERDAY's TCG price, so a drop is bounded by -100%. Measuring it
   * against `unitValueCents` mixed bases: that value can be a sold comp, and
   * dividing a TCG move by a sold-driven value produced figures past -100%
   * (a -$3,100 move on a $2,166 blended value read as -143%).
   */
  deltaPct: number | null;
};

/**
 * Biggest 24h movers among owned cards, largest absolute move first, one entry
 * per card. Gains and drops are interleaved deliberately: the module answers
 * "what moved", and splitting it into two lists buries a big drop under a
 * heading most people scroll past.
 */
export function topMovers(lines: readonly PortfolioLine[], limit: number): Mover[] {
  const byCard = new Map<string, PortfolioLine>();
  for (const line of lines) {
    if (line.deltaCents == null || line.deltaCents === 0) continue;
    const existing = byCard.get(line.cardId);
    if (existing == null || line.lineTotalCents > existing.lineTotalCents) {
      byCard.set(line.cardId, line);
    }
  }
  return Array.from(byCard.values())
    .map((line) => ({
      line,
      deltaCents: line.deltaCents as number,
      deltaPct: (() => {
        const delta = line.deltaCents as number;
        // Prior TCG price = today's TCG price minus today's move.
        const priorTcg = line.tcgUnitCents == null ? null : line.tcgUnitCents - delta;
        if (priorTcg == null || priorTcg <= 0) return null;
        return (delta / priorTcg) * 100;
      })(),
    }))
    .sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents))
    .slice(0, limit);
}

/** "N holdings in launch week aren't counted in today's change." (plan A.5). */
export function launchWeekCaption(count: number): string | null {
  if (count <= 0) return null;
  return `${count} ${count === 1 ? "holding" : "holdings"} in launch week ${count === 1 ? "isn't" : "aren't"} counted in today's change.`;
}
