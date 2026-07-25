import { useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { collectionKey, useCollectionQuantities } from "./useCollection";
import {
  gradedKey,
  parseGradedKey,
  useGradedCollectionQuantities,
} from "./useGradedCollection";
import { gradedDisplayPriceCents, type GradedSummaryRow } from "./gradedSummaries";
import { primaryPriceCentsForFinish, type TcgFinish } from "./tcgFinishScope";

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
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
};

type SoldCompRow = {
  pokemon_card_image_id: string | null;
  card_type: string;
  average_price_cents: number | null;
};

type LotRow = {
  pokemon_card_image_id: string;
  card_type: string;
  quantity: number;
  price_cents: number | null;
  market_value_at_add_cents: number | null;
  grading_company: string | null;
  grade: string | null;
};

const LOTS_PAGE_SIZE = 1000;

export type PortfolioLine = {
  cardId: string;
  cardType: string;
  quantity: number;
  name: string;
  imageUrl: string | null;
  cardNumber: string | null;
  cardSet: string | null;
  series: string | null;
  isSealed: boolean;
  tcgUnitCents: number | null;
  soldUnitCents: number | null;
  unitValueCents: number | null;
  lineTotalCents: number;
  soldMissing: boolean;
  /** Average cost basis per unit from user_collection_card_lots; null when the card+finish has no logged lots (POST-10 AC #1). */
  costBasisUnitCents: number | null;
  /** costBasisUnitCents * quantity; null when costBasisUnitCents is null. */
  costBasisTotalCents: number | null;
  /** lineTotalCents - costBasisTotalCents; null when costBasisTotalCents is null. */
  unrealizedPnlCents: number | null;
  /** True when the basis draws on a market value captured at add rather than a logged purchase price — must be surfaced as estimated. */
  costBasisEstimated: boolean;
  /** Set on graded lines (graded-cards Phase 4): the holding's grade identity. */
  gradingCompany?: string;
  grade?: string;
  /** For graded lines: 'graded' when priced off a summary, 'raw_estimate' when falling back. */
  valueBasis?: "graded" | "raw_estimate";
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

export type CostBasis = {
  unitCents: number;
  /** True when any contributing unit's basis came from market_value_at_add_cents rather than a logged purchase price. */
  estimated: boolean;
};

/**
 * Average cost basis per unit (cents), keyed by collectionKey(cardId, cardType).
 * Lots are supplementary (a stepper decrement doesn't delete lots — see
 * useCollectionLots.ts), so averaging over logged lots is the simplest basis
 * that doesn't assume FIFO/LIFO disposal.
 *
 * Per-unit basis is the logged purchase price when there is one, else the
 * market value captured at add (migration 20260923000000) — so a quick-added
 * copy still gets a P&L number instead of "—". A key whose average draws on
 * any captured value is flagged `estimated` and must be labelled as such
 * wherever it is shown. A card+finish with neither is absent from the map
 * (POST-10 AC #1: value only, P&L "—").
 */
export function averageCostBasisUnitCentsByKey(
  lots: readonly {
    pokemon_card_image_id: string;
    card_type: string;
    quantity: number;
    price_cents: number | null;
    market_value_at_add_cents?: number | null;
    grading_company?: string | null;
    grade?: string | null;
  }[],
): Map<string, CostBasis> {
  const totals = new Map<string, { qty: number; costCents: number; estimated: boolean }>();
  for (const lot of lots) {
    const paid = lot.price_cents;
    const basis = paid ?? lot.market_value_at_add_cents ?? null;
    // Pre-20260923000000 unpriced rows (and cards with no price data anywhere)
    // still carry no basis — skip them rather than diluting the average
    // toward zero for units that were never priced or valued.
    if (basis == null) continue;
    // Graded lots (grading_company set — Phase 4) key to the graded holding,
    // never to the raw card_type line.
    const key = lot.grading_company != null && lot.grade != null
      ? gradedKey(lot.pokemon_card_image_id, lot.grading_company, lot.grade)
      : collectionKey(lot.pokemon_card_image_id, lot.card_type);
    const t = totals.get(key) ?? { qty: 0, costCents: 0, estimated: false };
    t.qty += lot.quantity;
    t.costCents += lot.quantity * basis;
    if (paid == null) t.estimated = true;
    totals.set(key, t);
  }
  const out = new Map<string, CostBasis>();
  for (const [key, t] of totals) {
    if (t.qty > 0) out.set(key, { unitCents: t.costCents / t.qty, estimated: t.estimated });
  }
  return out;
}

const OWNED_CARDS_SELECT =
  "id, name, image_url, card_number, card_set, series, tcgplayer_price_cents, tcgplayer_prices_by_finish";

export function usePortfolioValuation(userId: string | undefined) {
  const queryClient = useQueryClient();
  const quantities = useCollectionQuantities(userId);
  const gradedQuantities = useGradedCollectionQuantities(userId);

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
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select(OWNED_CARDS_SELECT)
        .in("id", ownedCardIds);
      if (error) throw new Error(error.message);
      return (data ?? []) as OwnedCardRow[];
    },
  });

  const soldQueryKey = ["portfolio-valuation-sold", userId ?? "anonymous", ownedCardIds.join(",")] as const;
  const soldQuery = useQuery({
    queryKey: soldQueryKey,
    enabled: Boolean(userId) && ownedCardIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("market_sold_comps")
        .select("pokemon_card_image_id, card_type, average_price_cents")
        .in("pokemon_card_image_id", ownedCardIds);
      if (error) throw new Error(error.message);
      return (data ?? []) as SoldCompRow[];
    },
  });

  const lotsQueryKey = ["portfolio-valuation-lots", userId ?? "anonymous"] as const;
  const lotsQuery = useQuery({
    queryKey: lotsQueryKey,
    enabled: Boolean(userId),
    queryFn: async () => {
      const rows: LotRow[] = [];
      // PostgREST caps responses (default 1000 rows); page until a short page.
      for (let from = 0; ; from += LOTS_PAGE_SIZE) {
        const { data, error } = await supabase
          .from("user_collection_card_lots")
          .select(
            "pokemon_card_image_id, card_type, quantity, price_cents, market_value_at_add_cents, grading_company, grade",
          )
          .eq("user_id", userId as string)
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
    queryFn: async () => {
      const { data, error } = await supabase
        .from("graded_card_sold_summaries")
        .select(
          "pokemon_card_image_id, grading_company, grade, sale_count, average_price_cents, median_price_cents, min_price_cents, max_price_cents, smart_price_cents, smart_price_confidence, market_trend, updated_at",
        )
        .in("pokemon_card_image_id", gradedOwnedCardIds);
      if (error) throw new Error(error.message);
      return (data ?? []) as (GradedSummaryRow & { pokemon_card_image_id: string })[];
    },
  });

  // Realtime: a sold-comp change for an owned card should update the
  // portfolio total within ~1s without a full page refetch (POST-08 AC #3).
  const ownedIdsRef = useRef<string[]>([]);
  ownedIdsRef.current = ownedCardIds;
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
      .channel("portfolio_valuation_sold_comps")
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
  }, [userId, queryClient]);

  const costBasisUnitByKey = useMemo(
    () => averageCostBasisUnitCentsByKey(lotsQuery.data ?? []),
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
      const isSealed = !card.card_number || card.card_number.trim() === "";
      const tcgUnitCents = isSealed
        ? card.tcgplayer_price_cents
        : primaryPriceCentsForFinish(card, cardType as TcgFinish);
      const soldRow = soldByKey.get(key);
      const soldUnitCents = soldRow?.average_price_cents ?? null;
      const unitValueCents = combineUnitValueCents(tcgUnitCents, soldUnitCents);
      const lineTotalCents = (unitValueCents ?? 0) * quantity;
      const basis = costBasisUnitByKey.get(key) ?? null;
      const costBasisUnitCents = basis?.unitCents ?? null;
      const costBasisTotalCents =
        costBasisUnitCents == null ? null : Math.round(costBasisUnitCents * quantity);
      out.push({
        cardId,
        cardType,
        quantity,
        name: card.name,
        imageUrl: card.image_url,
        cardNumber: card.card_number,
        cardSet: card.card_set,
        series: card.series,
        isSealed,
        tcgUnitCents,
        soldUnitCents,
        unitValueCents,
        lineTotalCents,
        soldMissing: soldUnitCents == null,
        costBasisUnitCents: costBasisUnitCents == null ? null : Math.round(costBasisUnitCents),
        costBasisTotalCents,
        unrealizedPnlCents: costBasisTotalCents == null ? null : lineTotalCents - costBasisTotalCents,
        costBasisEstimated: basis?.estimated ?? false,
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
      const costBasis = costBasisUnitByKey.get(key) ?? null;
      const costBasisUnitCents = costBasis?.unitCents ?? null;
      const costBasisTotalCents =
        costBasisUnitCents == null ? null : Math.round(costBasisUnitCents * quantity);
      out.push({
        cardId: parsed.cardId,
        cardType: `${parsed.company} ${parsed.grade}`,
        quantity,
        name: card.name,
        imageUrl: card.image_url,
        cardNumber: card.card_number,
        cardSet: card.card_set,
        series: card.series,
        isSealed: false,
        tcgUnitCents: card.tcgplayer_price_cents,
        soldUnitCents: summary ? gradedDisplayPriceCents(summary) : null,
        unitValueCents,
        lineTotalCents,
        soldMissing: summary == null,
        costBasisUnitCents: costBasisUnitCents == null ? null : Math.round(costBasisUnitCents),
        costBasisTotalCents,
        unrealizedPnlCents: costBasisTotalCents == null ? null : lineTotalCents - costBasisTotalCents,
        costBasisEstimated: costBasis?.estimated ?? false,
        gradingCompany: parsed.company,
        grade: parsed.grade,
        valueBasis: basis,
      });
    }
    out.sort((a, b) => b.lineTotalCents - a.lineTotalCents);
    return out;
  }, [quantities.data, gradedQuantities.data, cardsQuery.data, soldQuery.data, gradedSummariesQuery.data, costBasisUnitByKey]);

  const totals = useMemo(() => {
    let totalValueCents = 0;
    let singlesValueCents = 0;
    let sealedValueCents = 0;
    let gradedValueCents = 0;
    let unrealizedPnlCents: number | null = null;
    // True when ANY contributing line's basis is a captured market value — the
    // portfolio P&L figure then has to be labelled estimated too.
    let unrealizedPnlEstimated = false;
    for (const line of lines) {
      totalValueCents += line.lineTotalCents;
      if (line.gradingCompany != null) gradedValueCents += line.lineTotalCents;
      else if (line.isSealed) sealedValueCents += line.lineTotalCents;
      else singlesValueCents += line.lineTotalCents;
      if (line.unrealizedPnlCents != null) {
        unrealizedPnlCents = (unrealizedPnlCents ?? 0) + line.unrealizedPnlCents;
        if (line.costBasisEstimated) unrealizedPnlEstimated = true;
      }
    }
    return {
      totalValueCents,
      singlesValueCents,
      sealedValueCents,
      gradedValueCents,
      unrealizedPnlCents,
      unrealizedPnlEstimated,
    };
  }, [lines]);

  return {
    lines,
    totals,
    isLoading:
      quantities.isLoading || gradedQuantities.isLoading || cardsQuery.isLoading ||
      soldQuery.isLoading || lotsQuery.isLoading || gradedSummariesQuery.isLoading,
  };
}
