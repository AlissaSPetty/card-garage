import { isSingleCard } from "./catalogKind";
import { useCallback, useEffect, useId, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { collectionKey, useCollectionQuantities } from "./useCollection";
import {
  gradedKey,
  parseGradedKey,
  useGradedCollectionQuantities,
} from "./useGradedCollection";
import { gradedDisplayPriceCents, type GradedSummaryRow } from "./gradedSummaries";
import {
  primaryPriceCentsForFinish,
  tcgCardLevelPriceBasis,
  tcgplayerActiveFinishes,
  tcgPrimaryBasisForFinish,
  type TcgFinish,
  type TcgValueBasis,
} from "./tcgFinishScope";
import { chunkedIn } from "./idChunks";
import { collectionKeyPart } from "./activeCollection";
import { acquisitionValueCents } from "./lotValueAtAdd";
import {
  corroborationBaseline,
  soldCompCappedAtTcg,
  soldCompCorroboration,
  type SoldCompCorroboration,
} from "./soldCompSource";

/**
 * POST-08 portfolio valuation — blends TCGplayer market price with the eBay
 * sold average, same finish as the collection row, falling back to TCG-only
 * when no sold comp exists yet (business rule: never mix finishes).
 *
 * POST-10 adds per-line unrealized gain/loss against the average cost basis
 * from user_collection_card_lots (null when a card+finish has no logged
 * lots). Portfolio-level value-over-time history lives in
 * usePortfolioHistory.ts, backed by the daily portfolio_value_snapshots
 * table (written server-side by the portfolio-snapshot Edge Function, which
 * must stay in sync with combineUnitValueCents() below).
 */

type OwnedCardRow = {
  id: string;
  name: string;
  image_url: string | null;
  card_number: string | null;
  card_set: string | null;
  series: string | null;
  rarity: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
  tcgplayer_card_max_abs_price_delta_cents: number | null;
  tcgplayer_card_price_delta_sign: number | null;
  set_release_date: string | null;
};

type SoldCompRow = {
  pokemon_card_image_id: string | null;
  card_type: string;
  average_price_cents: number | null;
  source: string | null;
  source_confidence: number | null;
  /** NULL = the source publishes no count (PriceCharting); 0 = verified empty. */
  sample_size: number | null;
  updated_at: string;
  last_checked_at: string | null;
};

type LotRow = {
  pokemon_card_image_id: string;
  card_type: string;
  quantity: number;
  price_cents: number | null;
  market_value_at_add_cents: number | null;
  market_value_at_add_captured_at: string | null;
  grading_company: string | null;
  grade: string | null;
  acquired_at: string | null;
  created_at?: string | null;
};

/** One dated batch of copies behind a holding. */
export type LineLot = {
  quantity: number;
  acquiredAt: string | null;
  createdAt: string | null;
  /** Null when no price was saved. */
  priceCents: number | null;
};

const LOTS_PAGE_SIZE = 1000;

/**
 * Raw trust inputs carried per holding so consumers can call
 * `soldTrustAssessment()` without re-querying `market_sold_comps`.
 * `checkedAt` is `coalesce(last_checked_at, updated_at)` — the only correct
 * freshness clock for sold comps (a verified-empty recheck bumps
 * last_checked_at alone, so an updated_at-only window reports empty
 * placeholders as stale forever).
 */
export type SoldTrustInputs = {
  source: string | null;
  confidence: number | null;
  /**
   * NULL when the comp's source publishes no sale count (PriceCharting). Kept
   * null rather than coerced to 0 — 0 means "verified empty", and a downstream
   * reader must not mistake "no count published" for "no sales found".
   * soldTrustAssessment() already treats both as "no thin-sample degrade".
   */
  sampleSize: number | null;
  /** Last time the stored VALUE changed. */
  updatedAt: string;
  /** coalesce(last_checked_at, updated_at) — last time we looked at all. */
  checkedAt: string;
  /**
   * TCG corroboration of the comp against its own finish's TCGplayer market
   * (`soldCompCorroboration`), so the collection's confidence band agrees with
   * the trust meter on the grid / card detail. Descriptive only — it does NOT
   * enter `blendUnitValueCents` (the valuation and its portfolio-snapshot
   * mirror are unchanged). Optional: absent reads as "no judgment".
   */
  corroboration?: SoldCompCorroboration;
  /** The TCG market the corroboration judged against (reason line). */
  corroborationMarketCents?: number | null;
};

/**
 * Trust inputs for a graded holding priced off a `graded_card_sold_summaries`
 * row. Graded prices have no first-party sold feed — PPT's per-grade aggregate
 * is the ground truth for slabs — so a well-sampled, fresh graded summary is
 * the graded equivalent of a "real" sold comp, distinct from a raw-floor
 * estimate (`valueBasis: "raw_estimate"`). Null on raw-floor and non-graded
 * lines. Drives the graded slab's own confidence band in
 * `collectionMetrics.confidenceBandFor`.
 */
export type GradedTrustInputs = {
  /** Recorded graded sales behind the summary. */
  saleCount: number;
  /** Summary's last update — the freshness clock, same 14d staleness rule as sold comps. */
  updatedAt: string;
};

export type PortfolioLine = {
  cardId: string;
  cardType: string;
  quantity: number;
  name: string;
  imageUrl: string | null;
  cardNumber: string | null;
  cardSet: string | null;
  series: string | null;
  rarity: string | null;
  /**
   * The set's release date (`pokemon_card_images.set_release_date`), null when
   * the catalog has none — including the groups deliberately pinned to NULL by
   * `set_release_date_override`. Carried so the confidence banding can tell a
   * price-discovery price from a settled one; see `priceDiscoveryPhase`.
   */
  setReleaseDate: string | null;
  isSealed: boolean;
  tcgUnitCents: number | null;
  /**
   * Where `tcgUnitCents` came from — `market` (TCGplayer's own sold-derived
   * average) vs the `low`/`direct` ASKING fallbacks vs the card-level `legacy`
   * scalar whose basis the catalog never recorded. Null when there is no TCG
   * price at all.
   *
   * Threaded here for the same reason `soldTrust`/`deltaCents` are: the
   * collection page's confidence banding must be able to tell a real market
   * price from an asking fallback, and the by-finish JSON it is derived from is
   * already on the query this hook makes. Purely descriptive — it does NOT
   * enter `blendUnitValueCents`, so the valuation (and its portfolio-snapshot
   * Edge mirror) is unchanged.
   */
  tcgBasis: TcgValueBasis | null;
  soldUnitCents: number | null;
  unitValueCents: number | null;
  lineTotalCents: number;
  soldMissing: boolean;
  /** The card only comes in this version, so naming it tells you nothing. */
  onlyVersion?: boolean;
  /**
   * Materialized 24h TCGplayer move for the card (magnitude + sign), the same
   * pair the catalog grid and Hot 24 read. Card-level, not per-finish — the
   * collection page's "movers today" module labels it as such.
   */
  deltaCents: number | null;
  /** Trust inputs for this holding's sold comp; null when there is no comp row. */
  soldTrust: SoldTrustInputs | null;
  /** Average cost basis per unit from user_collection_card_lots; null when the card+finish has no logged lots (POST-10 AC #1). */
  costBasisUnitCents: number | null;
  /** costBasisUnitCents * quantity; null when costBasisUnitCents is null. */
  costBasisTotalCents: number | null;
  /** lineTotalCents - costBasisTotalCents; null when costBasisTotalCents is null. */
  unrealizedPnlCents: number | null;
  /**
   * Market value per unit when the units were added (20260923000000, widened
   * by 20261003010000). Measured against `unitValueCents` this is "change since
   * added" — NOT a cost basis, and never to be shown as one.
   */
  valueAtAddUnitCents: number | null;
  /**
   * Units backing `valueAtAddUnitCents`. Below `quantity` when some copies were
   * added before capture existed, or carry a value recorded after the fact.
   * Zero when `valueAtAddUnitCents` is null.
   */
  valueAtAddQuantity: number;
  /**
   * Earliest `market_value_at_add_captured_at` among the lots backing
   * `valueAtAddUnitCents` (price-discovery plan A.5): when it falls in the
   * card's launch week, the since-added tooltip says the value at add was a
   * launch price. Optional so hand-built test lines needn't set it.
   */
  valueAtAddEarliestCapturedAt?: string | null;
  /**
   * Quantity-weighted mean acquisition date across the holding's lots; null
   * when the holding has no lot rows (or none carry a date). Sealed is a
   * hold-time story — the sealed hero's average hold and the "Held longest"
   * module both read this — so it rides on the query the page already makes
   * rather than costing a second fetch.
   */
  acquiredAt: string | null;
  /** When the copies were added. Empty or absent when nothing was dated (binder adds). */
  lots?: readonly LineLot[];
  /** Set on graded lines (graded-cards Phase 4): the holding's grade identity. */
  gradingCompany?: string;
  grade?: string;
  /** For graded lines: 'graded' when priced off a summary, 'raw_estimate' when falling back. */
  valueBasis?: "graded" | "raw_estimate";
  /**
   * Graded trust inputs when this graded line is priced off a summary; null on
   * a raw-floor graded line, and absent on non-graded lines. Lets a graded slab
   * carry its own confidence signal instead of the blanket "estimated".
   */
  gradedTrust?: GradedTrustInputs | null;
};

/** max(tcg, sold) with fallback to whichever is present; null when both missing. */
export function combineUnitValueCents(
  tcgCents: number | null,
  soldCents: number | null,
): number | null {
  if (tcgCents == null) return soldCents;
  if (soldCents == null) return tcgCents;
  return Math.max(tcgCents, soldCents);
}

/**
 * Portfolio blend for one raw single or sealed line: `combineUnitValueCents`
 * (the higher of TCG and sold), EXCEPT a comp `soldCompCappedAtTcg` names is
 * capped at the TCGplayer price: an asking-sourced comp (`browse_estimate`),
 * so a 4× asking outlier can't inflate the total — asking prices are what live
 * sellers WANT, which runs materially above sold. (The cheap-inflated PPT cap
 * was retired 2026-12-01 with PPT's raw comps; TCG corroboration deliberately
 * does NOT cap — operator decision, sold-source-corroboration Part 1.)
 * Any other real sold comp is left free to exceed TCG (genuine demand does).
 * With no TCG baseline the comp is all there is, so it stands.
 *
 * Mirrored in the portfolio-snapshot Edge Function (same sync contract as
 * `combineUnitValueCents`) so the daily history matches the live hero total.
 * Graded holdings do not pass through here — they blend via
 * `gradedUnitValueCents`, whose raw floor is a deliberately uncapped estimate.
 */
export function blendUnitValueCents(
  tcgCents: number | null,
  soldCents: number | null,
  soldSource: string | null | undefined,
): number | null {
  const combined = combineUnitValueCents(tcgCents, soldCents);
  if (combined == null) return null;
  if (soldCents != null && tcgCents != null && soldCompCappedAtTcg(soldSource, soldCents, tcgCents)) {
    return Math.min(combined, tcgCents);
  }
  return combined;
}

/**
 * Unit value for a graded holding (graded-cards Phase 4): the grade's summary
 * display price when one exists, else the raw blend as a floor estimate — a
 * graded copy is worth at least its raw counterpart, and a no-data grade must
 * not value at $0. Duplicated in the portfolio-snapshot Edge Function with a
 * sync comment (same contract as combineUnitValueCents).
 */
export function gradedUnitValueCents(
  summaryDisplayCents: number | null,
  rawTcgCents: number | null,
  rawSoldCents: number | null,
): { cents: number | null; basis: "graded" | "raw_estimate" } {
  if (summaryDisplayCents != null) return { cents: summaryDisplayCents, basis: "graded" };
  return {
    cents: combineUnitValueCents(rawTcgCents, rawSoldCents),
    basis: "raw_estimate",
  };
}

/**
 * The card's 24h move as one signed number. The catalog stores magnitude and
 * sign in separate materialized columns (`tcgplayer_card_max_abs_price_delta_cents`
 * / `_sign`); every consumer wants them recombined. Null when the card has no
 * recorded move, which is NOT the same as a move of zero.
 */
export function signedDeltaCents(card: {
  tcgplayer_card_max_abs_price_delta_cents?: number | null;
  tcgplayer_card_price_delta_sign?: number | null;
}): number | null {
  const magnitude = card.tcgplayer_card_max_abs_price_delta_cents;
  if (magnitude == null || magnitude === 0) return null;
  const sign = card.tcgplayer_card_price_delta_sign ?? 0;
  if (sign === 0) return null;
  return sign < 0 ? -magnitude : magnitude;
}

/** Narrows a sold-comp row to the trust inputs carried on a PortfolioLine. */
function soldTrustInputsFrom(
  row: SoldCompRow | undefined,
  card: OwnedCardRow,
): SoldTrustInputs | null {
  if (!row) return null;
  const corr = corroborationBaseline(row.card_type, card);
  return {
    source: row.source,
    confidence: row.source_confidence,
    sampleSize: row.sample_size ?? null,
    updatedAt: row.updated_at,
    checkedAt: row.last_checked_at ?? row.updated_at,
    // Launch-week aware (price-discovery PR 6): `card` carries set_release_date
    // (OWNED_CARDS_SELECT), so a presale / launch-week comp reads cant_tell.
    corroboration: soldCompCorroboration(row.average_price_cents, row.card_type, card),
    corroborationMarketCents: corr.marketCents,
  };
}

/** Keys a lot to its holding: graded lots key to the grade, never to the raw card_type line. */
function lotKey(lot: {
  pokemon_card_image_id: string;
  card_type: string;
  grading_company?: string | null;
  grade?: string | null;
}): string {
  return lot.grading_company != null && lot.grade != null
    ? gradedKey(lot.pokemon_card_image_id, lot.grading_company, lot.grade)
    : collectionKey(lot.pokemon_card_image_id, lot.card_type);
}

/**
 * Average cost basis per unit (cents), keyed by collectionKey(cardId, cardType).
 * Lots are supplementary (a stepper decrement doesn't delete lots — see
 * useCollectionLots.ts), so averaging over logged lots is the simplest basis
 * that doesn't assume FIFO/LIFO disposal.
 *
 * **Logged purchase prices only.** The market value captured at add
 * (20260923000000) is deliberately NOT a fallback here: a copy is usually not
 * acquired at market, so using it as cost reports a fabricated profit of about
 * zero on exactly the holdings whose real cost is unknown. It surfaces as
 * "change since added" instead (see averageValueAtAddUnitCentsByKey). A holding
 * with no priced lot is absent from this map — value only, P&L "—" (POST-10
 * AC #1).
 */
export function averageCostBasisUnitCentsByKey(
  lots: readonly {
    pokemon_card_image_id: string;
    card_type: string;
    quantity: number;
    price_cents: number | null;
    grading_company?: string | null;
    grade?: string | null;
  }[],
): Map<string, number> {
  const totals = new Map<string, { qty: number; costCents: number }>();
  for (const lot of lots) {
    if (lot.price_cents == null) continue;
    const key = lotKey(lot);
    const t = totals.get(key) ?? { qty: 0, costCents: 0 };
    t.qty += lot.quantity;
    t.costCents += lot.quantity * lot.price_cents;
    totals.set(key, t);
  }
  const out = new Map<string, number>();
  for (const [key, t] of totals) {
    if (t.qty > 0) out.set(key, t.costCents / t.qty);
  }
  return out;
}

export type ValueAtAdd = {
  /** Quantity-weighted mean market value per unit at the moment those units were added. */
  unitCents: number;
  /** Units backing it — may be fewer than the holding's quantity (see below). */
  quantity: number;
  /** Earliest capture timestamp among the lots counted (null when none carry one). */
  earliestCapturedAt: string | null;
};

/**
 * Average market value per unit *at the time each unit was added*, keyed as
 * `averageCostBasisUnitCentsByKey()` keys. Measured against today's unit value
 * this gives "change since added" — the thing the captured value is actually
 * evidence for.
 *
 * Only captures that genuinely date from acquisition count
 * (`acquisitionValueCents()`): a value recorded later — 20260923000000's
 * backfill, or a lot added with a backdated acquired_at — describes when it was
 * recorded, not the acquisition, and would report ~0% growth for a long-held
 * card. Coverage is therefore partial by design, which is why `quantity` rides
 * along: a caller weighting holdings against each other must weight by the
 * units that actually have a value, not by the holding's size.
 */
export function averageValueAtAddUnitCentsByKey(
  lots: readonly {
    pokemon_card_image_id: string;
    card_type: string;
    quantity: number;
    acquired_at?: string | null;
    market_value_at_add_cents?: number | null;
    market_value_at_add_captured_at?: string | null;
    grading_company?: string | null;
    grade?: string | null;
  }[],
): Map<string, ValueAtAdd> {
  const totals = new Map<string, { qty: number; valueCents: number; earliestMs: number | null }>();
  for (const lot of lots) {
    if (lot.quantity <= 0) continue;
    const cents = acquisitionValueCents({
      acquired_at: lot.acquired_at ?? "",
      market_value_at_add_cents: lot.market_value_at_add_cents ?? null,
      market_value_at_add_captured_at: lot.market_value_at_add_captured_at ?? null,
    });
    if (cents == null) continue;
    const key = lotKey(lot);
    const t = totals.get(key) ?? { qty: 0, valueCents: 0, earliestMs: null };
    t.qty += lot.quantity;
    t.valueCents += lot.quantity * cents;
    const capturedMs = lot.market_value_at_add_captured_at
      ? Date.parse(lot.market_value_at_add_captured_at)
      : NaN;
    if (Number.isFinite(capturedMs) && (t.earliestMs == null || capturedMs < t.earliestMs)) {
      t.earliestMs = capturedMs;
    }
    totals.set(key, t);
  }
  const out = new Map<string, ValueAtAdd>();
  for (const [key, t] of totals) {
    if (t.qty > 0) {
      out.set(key, {
        unitCents: t.valueCents / t.qty,
        quantity: t.qty,
        earliestCapturedAt: t.earliestMs == null ? null : new Date(t.earliestMs).toISOString(),
      });
    }
  }
  return out;
}

/**
 * Quantity-weighted mean acquisition date per holding, keyed exactly as
 * `averageCostBasisUnitCentsByKey()` keys (gradedKey for graded lots, else
 * collectionKey) so the two maps address the same holdings.
 *
 * Weighted rather than earliest-or-latest: a collector who bought one box in
 * 2023 and nine in 2026 has, in aggregate, been holding for months not years,
 * and "held longest" should say so. A key with no dated lots is absent from
 * the map — that is "unknown", not "acquired today".
 */
export function weightedAcquiredAtByKey(
  lots: readonly {
    pokemon_card_image_id: string;
    card_type: string;
    quantity: number;
    acquired_at?: string | null;
    grading_company?: string | null;
    grade?: string | null;
  }[],
): Map<string, string> {
  const totals = new Map<string, { qty: number; msWeighted: number }>();
  for (const lot of lots) {
    if (lot.acquired_at == null) continue;
    const ms = Date.parse(lot.acquired_at);
    if (!Number.isFinite(ms)) continue;
    // A zero/negative-quantity lot carries no weight but must not make the
    // whole holding read as undated, so it is skipped rather than counted.
    if (lot.quantity <= 0) continue;
    const key = lot.grading_company != null && lot.grade != null
      ? gradedKey(lot.pokemon_card_image_id, lot.grading_company, lot.grade)
      : collectionKey(lot.pokemon_card_image_id, lot.card_type);
    const t = totals.get(key) ?? { qty: 0, msWeighted: 0 };
    t.qty += lot.quantity;
    t.msWeighted += lot.quantity * ms;
    totals.set(key, t);
  }
  const out = new Map<string, string>();
  for (const [key, t] of totals) {
    if (t.qty > 0) out.set(key, new Date(Math.round(t.msWeighted / t.qty)).toISOString());
  }
  return out;
}

/**
 * `set_release_date` rides along for the launch-window confidence band
 * (`confidenceBandFor`): during a set's first weeks the TCGplayer price is a
 * presale number, and without this column nothing downstream could even tell
 * that a holding is new. Descriptive only — it does NOT enter
 * `blendUnitValueCents`, so the valuation and its portfolio-snapshot Edge
 * mirror are unchanged.
 */
const OWNED_CARDS_SELECT =
  "id, name, image_url, card_number, card_set, series, rarity, tcgplayer_price_cents, tcgplayer_prices_by_finish, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign, set_release_date";

/**
 * Sold-comp columns. The trust columns (source/confidence/sample/freshness)
 * ride along on the query the page already makes so the collection page's
 * value-confidence banner and per-row trust glyph cost no extra round trip.
 * Freshness reads `coalesce(last_checked_at, updated_at)` per the repo-wide
 * rule — a verified-empty recheck bumps only last_checked_at.
 */
const SOLD_COMPS_SELECT =
  "pokemon_card_image_id, card_type, average_price_cents, source, source_confidence, sample_size, updated_at, last_checked_at";

/**
 * `collectionId` scopes the whole valuation to one collection (collaborative
 * binders, 2026-09-05). It rides in every query key so switching binders
 * refetches rather than serving the previous binder's lines out of cache.
 * Null = the caller's personal collection (unscoped owner reads) — see
 * `fetchUserCollection`.
 */
export function usePortfolioValuation(
  userId: string | undefined,
  collectionId: string | null = null,
) {
  const queryClient = useQueryClient();
  const scope = collectionKeyPart(collectionId);
  const quantities = useCollectionQuantities(userId, collectionId);
  const gradedQuantities = useGradedCollectionQuantities(userId, collectionId);

  const ownedCardIds = useMemo(() => {
    const seen = new Set<string>();
    for (const key of Object.keys(quantities.data ?? {})) seen.add(key.split("::")[0]!);
    for (const key of Object.keys(gradedQuantities.data ?? {})) seen.add(key.split("::")[0]!);
    return Array.from(seen);
  }, [quantities.data, gradedQuantities.data]);

  const gradedOwnedCardIds = useMemo(() => {
    const seen = new Set<string>();
    for (const key of Object.keys(gradedQuantities.data ?? {})) seen.add(key.split("::")[0]!);
    return Array.from(seen);
  }, [gradedQuantities.data]);

  const cardsQueryKey = ["portfolio-valuation-cards", userId ?? "anonymous", ownedCardIds.join(",")] as const;
  const cardsQuery = useQuery({
    queryKey: cardsQueryKey,
    enabled: Boolean(userId) && ownedCardIds.length > 0,
    queryFn: async () =>
      chunkedIn<OwnedCardRow>(ownedCardIds, async (chunk, from, to) => {
        const { data, error } = await supabase
          .from("pokemon_card_images")
          .select(OWNED_CARDS_SELECT)
          .in("id", chunk)
          .order("id", { ascending: true })
          .range(from, to);
        if (error) throw new Error(error.message);
        return (data ?? []) as OwnedCardRow[];
      }),
  });

  const soldQueryKey = ["portfolio-valuation-sold", userId ?? "anonymous", ownedCardIds.join(",")] as const;
  const soldQuery = useQuery({
    queryKey: soldQueryKey,
    enabled: Boolean(userId) && ownedCardIds.length > 0,
    queryFn: async () =>
      chunkedIn<SoldCompRow>(ownedCardIds, async (chunk, from, to) => {
        const { data, error } = await supabase
          .from("market_sold_comps")
          .select(SOLD_COMPS_SELECT)
          .in("pokemon_card_image_id", chunk)
          .order("pokemon_card_image_id", { ascending: true })
          .order("card_type", { ascending: true })
          .range(from, to);
        if (error) throw new Error(error.message);
        return (data ?? []) as SoldCompRow[];
      }),
  });

  const lotsQueryKey = ["portfolio-valuation-lots", userId ?? "anonymous", scope] as const;
  const lotsQuery = useQuery({
    queryKey: lotsQueryKey,
    enabled: Boolean(userId),
    queryFn: async () => {
      const rows: LotRow[] = [];
      // PostgREST caps responses (default 1000 rows); page until a short page.
      for (let from = 0; ; from += LOTS_PAGE_SIZE) {
        let query = supabase
          .from("user_collection_card_lots")
          .select(
            "pokemon_card_image_id, card_type, quantity, price_cents, market_value_at_add_cents, market_value_at_add_captured_at, grading_company, grade, acquired_at, created_at",
          );
        // A binder's lots carry the OWNER's user_id, and RLS is now
        // member-or-public, so the two filters are alternatives, not a pair —
        // see the note in fetchUserCollection.
        query = collectionId == null
          ? query.eq("user_id", userId as string)
          : query.eq("collection_id", collectionId);
        const { data, error } = await query
          .order("id", { ascending: true })
          .range(from, from + LOTS_PAGE_SIZE - 1);
        if (error) throw new Error(error.message);
        const page = (data ?? []) as LotRow[];
        rows.push(...page);
        if (page.length < LOTS_PAGE_SIZE) break;
      }
      return rows;
    },
  });

  // Graded summaries for owned graded holdings (graded-cards Phase 4).
  const gradedSummariesQueryKey = [
    "portfolio-valuation-graded",
    userId ?? "anonymous",
    gradedOwnedCardIds.join(","),
  ] as const;
  const gradedSummariesQuery = useQuery({
    queryKey: gradedSummariesQueryKey,
    enabled: Boolean(userId) && gradedOwnedCardIds.length > 0,
    queryFn: async () =>
      chunkedIn<GradedSummaryRow & { pokemon_card_image_id: string }>(
        gradedOwnedCardIds,
        async (chunk, from, to) => {
          const { data, error } = await supabase
            .from("graded_card_sold_summaries")
            .select(
              "pokemon_card_image_id, grading_company, grade, sale_count, average_price_cents, median_price_cents, min_price_cents, max_price_cents, smart_price_cents, smart_price_confidence, market_trend, updated_at",
            )
            .in("pokemon_card_image_id", chunk)
            .order("pokemon_card_image_id", { ascending: true })
            .order("grading_company", { ascending: true })
            .order("grade", { ascending: true })
            .range(from, to);
          if (error) throw new Error(error.message);
          return (data ?? []) as (GradedSummaryRow & { pokemon_card_image_id: string })[];
        },
      ),
  });

  // Realtime: a sold-comp change for an owned card should update the
  // portfolio total within ~1s without a full page refetch (POST-08 AC #3).
  const ownedIdsRef = useRef<string[]>([]);
  ownedIdsRef.current = ownedCardIds;
  // Its own name: the last page’s channel is still closing when the next page opens one.
  const instance = useId();
  useEffect(() => {
    if (!userId) return;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const schedule = (pid: string | undefined) => {
      if (!pid || !ownedIdsRef.current.includes(pid)) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
        void queryClient.invalidateQueries({ queryKey: ["portfolio-valuation-sold", userId] });
      }, 800);
    };
    const ch = supabase
      .channel(`portfolio_valuation_sold_comps:${instance}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "market_sold_comps" },
        (payload) => {
          const row = (payload.new ?? payload.old) as { pokemon_card_image_id?: string } | null;
          schedule(row?.pokemon_card_image_id);
        },
      )
      .subscribe();
    return () => {
      if (debounce) clearTimeout(debounce);
      void supabase.removeChannel(ch);
    };
  }, [userId, queryClient, instance]);

  const costBasisUnitByKey = useMemo(
    () => averageCostBasisUnitCentsByKey(lotsQuery.data ?? []),
    [lotsQuery.data],
  );

  const acquiredAtByKey = useMemo(
    () => weightedAcquiredAtByKey(lotsQuery.data ?? []),
    [lotsQuery.data],
  );

  const lotsByKey = useMemo(() => {
    const out = new Map<string, LineLot[]>();
    for (const lot of lotsQuery.data ?? []) {
      if (lot.quantity <= 0) continue;
      const key = lotKey(lot);
      const list = out.get(key) ?? [];
      list.push({
        quantity: lot.quantity,
        acquiredAt: lot.acquired_at,
        createdAt: lot.created_at ?? null,
        priceCents: lot.price_cents,
      });
      out.set(key, list);
    }
    return out;
  }, [lotsQuery.data]);

  const valueAtAddByKey = useMemo(
    () => averageValueAtAddUnitCentsByKey(lotsQuery.data ?? []),
    [lotsQuery.data],
  );

  const lines = useMemo<PortfolioLine[]>(() => {
    const qty = quantities.data ?? {};
    const cardById = new Map((cardsQuery.data ?? []).map((c) => [c.id, c]));
    const soldByKey = new Map(
      (soldQuery.data ?? []).map((r) => [collectionKey(r.pokemon_card_image_id ?? "", r.card_type), r]),
    );

    const out: PortfolioLine[] = [];
    for (const [key, quantity] of Object.entries(qty)) {
      if (quantity <= 0) continue;
      const [cardId, cardType] = key.split("::") as [string, string];
      const card = cardById.get(cardId);
      if (!card) continue;
      // Not "blank card_number": an unnumbered single (Victory Medal, Jumbo
      // promo) added from the singles grid is a card, valued per finish
      // (catalogKind.ts, 20261116000000).
      const isSealed = !isSingleCard(card);
      const tcgUnitCents = isSealed
        ? card.tcgplayer_price_cents
        : primaryPriceCentsForFinish(card, cardType as TcgFinish);
      const activeFinishes = tcgplayerActiveFinishes(card);
      const soldRow = soldByKey.get(key);
      const soldUnitCents = soldRow?.average_price_cents ?? null;
      const unitValueCents = blendUnitValueCents(tcgUnitCents, soldUnitCents, soldRow?.source ?? null);
      const lineTotalCents = (unitValueCents ?? 0) * quantity;
      const costBasisUnitCents = costBasisUnitByKey.get(key) ?? null;
      const costBasisTotalCents =
        costBasisUnitCents == null ? null : Math.round(costBasisUnitCents * quantity);
      const valueAtAdd = valueAtAddByKey.get(key) ?? null;
      out.push({
        cardId,
        cardType,
        quantity,
        name: card.name,
        imageUrl: card.image_url,
        cardNumber: card.card_number,
        cardSet: card.card_set,
        series: card.series,
        rarity: card.rarity,
        setReleaseDate: card.set_release_date,
        isSealed,
        tcgUnitCents,
        tcgBasis: isSealed
          ? tcgCardLevelPriceBasis(card)
          : tcgPrimaryBasisForFinish(card, cardType as TcgFinish),
        soldUnitCents,
        unitValueCents,
        lineTotalCents,
        soldMissing: soldUnitCents == null,
        onlyVersion:
          !isSealed &&
          (activeFinishes.length === 0 ? cardType === "Normal" : activeFinishes.every((f) => f === cardType)) &&
          !Object.entries(qty).some(([k, n]) => n > 0 && k !== key && k.startsWith(`${cardId}::`)),
        deltaCents: signedDeltaCents(card),
        soldTrust: soldTrustInputsFrom(soldRow, card),
        costBasisUnitCents: costBasisUnitCents == null ? null : Math.round(costBasisUnitCents),
        costBasisTotalCents,
        unrealizedPnlCents: costBasisTotalCents == null ? null : lineTotalCents - costBasisTotalCents,
        valueAtAddUnitCents: valueAtAdd == null ? null : Math.round(valueAtAdd.unitCents),
        // Capped at the holding's current quantity: lots are supplementary, so
        // a card added and later stepped down still carries the original lot
        // rows and would otherwise over-weight itself in a portfolio figure.
        valueAtAddQuantity: valueAtAdd == null ? 0 : Math.min(valueAtAdd.quantity, quantity),
        valueAtAddEarliestCapturedAt: valueAtAdd?.earliestCapturedAt ?? null,
        acquiredAt: acquiredAtByKey.get(key) ?? null,
        lots: lotsByKey.get(key) ?? [],
      });
    }
    // Graded holdings (graded-cards Phase 4): valued off the grade's summary
    // display price, falling back to the raw blend as a floor estimate.
    const summaryByKey = new Map(
      (gradedSummariesQuery.data ?? []).map((r) => [
        gradedKey(r.pokemon_card_image_id, r.grading_company, r.grade),
        r,
      ]),
    );
    const maxSoldByCard = new Map<string, number>();
    for (const r of soldQuery.data ?? []) {
      if (r.pokemon_card_image_id == null || r.average_price_cents == null) continue;
      const prev = maxSoldByCard.get(r.pokemon_card_image_id);
      if (prev == null || r.average_price_cents > prev) {
        maxSoldByCard.set(r.pokemon_card_image_id, r.average_price_cents);
      }
    }
    for (const [key, quantity] of Object.entries(gradedQuantities.data ?? {})) {
      if (quantity <= 0) continue;
      const parsed = parseGradedKey(key);
      if (!parsed) continue;
      const card = cardById.get(parsed.cardId);
      if (!card) continue;
      const summary = summaryByKey.get(key) ?? null;
      const { cents: unitValueCents, basis } = gradedUnitValueCents(
        summary ? gradedDisplayPriceCents(summary) : null,
        card.tcgplayer_price_cents,
        maxSoldByCard.get(parsed.cardId) ?? null,
      );
      const lineTotalCents = (unitValueCents ?? 0) * quantity;
      const costBasisUnitCents = costBasisUnitByKey.get(key) ?? null;
      const costBasisTotalCents =
        costBasisUnitCents == null ? null : Math.round(costBasisUnitCents * quantity);
      const valueAtAdd = valueAtAddByKey.get(key) ?? null;
      out.push({
        cardId: parsed.cardId,
        cardType: `${parsed.company} ${parsed.grade}`,
        quantity,
        name: card.name,
        imageUrl: card.image_url,
        cardNumber: card.card_number,
        cardSet: card.card_set,
        series: card.series,
        rarity: card.rarity,
        setReleaseDate: card.set_release_date,
        isSealed: false,
        tcgUnitCents: card.tcgplayer_price_cents,
        // Graded lines are valued off the grade's summary (or the raw floor),
        // both card-level figures — so the card-level basis is the honest one.
        tcgBasis: tcgCardLevelPriceBasis(card),
        soldUnitCents: summary ? gradedDisplayPriceCents(summary) : null,
        unitValueCents,
        lineTotalCents,
        soldMissing: summary == null,
        deltaCents: signedDeltaCents(card),
        // A graded holding is priced off graded_card_sold_summaries, not
        // market_sold_comps — the raw comp's trust says nothing about it.
        soldTrust: null,
        costBasisUnitCents: costBasisUnitCents == null ? null : Math.round(costBasisUnitCents),
        costBasisTotalCents,
        unrealizedPnlCents: costBasisTotalCents == null ? null : lineTotalCents - costBasisTotalCents,
        valueAtAddUnitCents: valueAtAdd == null ? null : Math.round(valueAtAdd.unitCents),
        valueAtAddQuantity: valueAtAdd == null ? 0 : Math.min(valueAtAdd.quantity, quantity),
        valueAtAddEarliestCapturedAt: valueAtAdd?.earliestCapturedAt ?? null,
        acquiredAt: acquiredAtByKey.get(key) ?? null,
        lots: lotsByKey.get(key) ?? [],
        gradingCompany: parsed.company,
        grade: parsed.grade,
        valueBasis: basis,
        // Graded slabs carry their own trust: a fresh, well-sampled graded
        // summary is real graded sold data (PPT is the only graded source, so
        // it is the ground truth), distinct from the raw-floor estimate a
        // grade with no summary falls back to.
        gradedTrust: summary
          ? { saleCount: summary.sale_count, updatedAt: summary.updated_at }
          : null,
      });
    }
    out.sort((a, b) => b.lineTotalCents - a.lineTotalCents);
    return out;
  }, [quantities.data, gradedQuantities.data, cardsQuery.data, soldQuery.data, gradedSummariesQuery.data, costBasisUnitByKey, acquiredAtByKey, lotsByKey, valueAtAddByKey]);

  const totals = useMemo(() => {
    let totalValueCents = 0;
    let singlesValueCents = 0;
    let sealedValueCents = 0;
    let gradedValueCents = 0;
    let unrealizedPnlCents: number | null = null;
    for (const line of lines) {
      totalValueCents += line.lineTotalCents;
      if (line.gradingCompany != null) gradedValueCents += line.lineTotalCents;
      else if (line.isSealed) sealedValueCents += line.lineTotalCents;
      else singlesValueCents += line.lineTotalCents;
      if (line.unrealizedPnlCents != null) {
        unrealizedPnlCents = (unrealizedPnlCents ?? 0) + line.unrealizedPnlCents;
      }
    }
    return {
      totalValueCents,
      singlesValueCents,
      sealedValueCents,
      gradedValueCents,
      unrealizedPnlCents,
    };
  }, [lines]);

  // Errors must surface, not be swallowed. Without this the page could not
  // tell "you own nothing" from "the query failed", and rendered the first-run
  // empty state to someone with a full collection — which reads as data loss.
  // The two queries that CAN'T degrade are the ones that produce the lines at
  // all; a failed sold/lot/graded read only costs enrichment, so it is reported
  // separately and the page still paints.
  const fatalError =
    quantities.error ?? gradedQuantities.error ?? cardsQuery.error ?? null;
  const partialError =
    soldQuery.error ?? lotsQuery.error ?? gradedSummariesQuery.error ?? null;

  const refetch = useCallback(() => {
    for (const q of [quantities, gradedQuantities, cardsQuery, soldQuery, lotsQuery, gradedSummariesQuery]) {
      if (q.isError) void q.refetch();
    }
  }, [quantities, gradedQuantities, cardsQuery, soldQuery, lotsQuery, gradedSummariesQuery]);

  return {
    lines,
    totals,
    /** Tries the reads that failed again. */
    refetch,
    isLoading:
      quantities.isLoading || gradedQuantities.isLoading || cardsQuery.isLoading ||
      soldQuery.isLoading || lotsQuery.isLoading || gradedSummariesQuery.isLoading,
    /** Set when the collection itself could not be read — the page has no data. */
    error: (fatalError as Error | null) ?? null,
    /** Set when only the valuation inputs failed — lines render, values degrade. */
    partialError: (partialError as Error | null) ?? null,
  };
}
