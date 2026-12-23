import { hasCardNumber, isSingleCard, setChecklistRowsBySet, type CatalogKindRow } from "./catalogKind";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { useCollectionQuantities } from "./useCollection";
import { useGradedCollectionQuantities } from "./useGradedCollection";
import { usePortfolioValuation } from "./usePortfolioValuation";
import { usePortfolioHistory } from "./usePortfolioHistory";
import { useUserAlerts } from "./useAlerts";
import { chunkedIn } from "./idChunks";
import { collectionKeyPart } from "./activeCollection";

/**
 * Dashboard "Collection Quick View" widget data (2026-07-21 design handoff:
 * "Collection Widget Concepts", widget 3a). Composes the existing
 * portfolio/collection hooks rather than duplicating their queries, plus a
 * small amount of widget-only derived data (sparkline slice, movers/drops,
 * category/set-completion stats, recently-added feed) that no existing hook
 * computes.
 *
 * Desktop/mobile split (2026-07-24): the widget's desktop build shows a
 * "Recently added" strip and its mobile build doesn't, so the two queries that
 * only feed it are opt-in via `options.includeRecentlyAdded` — phones skip two
 * round-trips, `recentlyAdded` just stays empty.
 *
 * Mode-aware (2026-07-21): `catalogMode` scopes every section to singles or
 * sealed products, mirroring PokemonDashboard's catalog toggle. Sections
 * with no sealed equivalent ("Most collected set", "By rarity" — sealed
 * products have no rarity, and "completion" isn't a meaningful concept for
 * sealed) are simply omitted in sealed mode rather than showing empty/wrong
 * data.
 */

export type QuickViewCatalogMode = "singles" | "sealed";

export type QuickViewCardRef = {
  id: string;
  /** Unique across a single list even when the same card appears more than
   * once (e.g. owned in two finishes, or both raw and graded) — use this for
   * React keys, `id` for card-detail routing. */
  listKey: string;
  name: string;
  imageUrl: string | null;
  setLabel: string;
  priceCents: number | null;
  isGraded: boolean;
};

export type QuickViewMover = QuickViewCardRef & {
  deltaCents: number;
  deltaPct: number | null;
};

export type QuickViewStats = {
  cardsTotal: number;
  /** Raw/graded split — singles only; null in sealed mode (grading doesn't apply to sealed product). */
  cardsRaw: number | null;
  cardsGraded: number | null;
  addedPerMonth: number;
  /** "Sets tracked" (singles) or "Categories tracked" (sealed — booster box / ETB / etc). */
  groupsTotal: number;
  /** Completion counts — singles only; null in sealed mode (no fixed "total per category" completion concept). */
  groupsComplete: number | null;
  groupsInProgress: number | null;
  /** Singles only; empty in sealed mode. Top sets ranked by owned unique-card count. */
  mostCollectedSets: Array<{ name: string; owned: number; total: number; pct: number }>;
  /** Singles only; empty in sealed mode (sealed products have no rarity). */
  rarity: Array<{ label: string; count: number }>;
};

export type CollectionQuickViewData = {
  hasCollection: boolean;
  totalOwned: number;
  uniqueSets: number;
  totalValueCents: number;
  changePct30d: number | null;
  changeCents30d: number | null;
  sparkline: number[];
  sparklineLabels: string[];
  /** Top holdings by unit value, up to 6 — the desktop column renders only the first 3. */
  mostValuable: QuickViewCardRef[];
  /** Desktop-only section — empty unless `options.includeRecentlyAdded` is set. */
  recentlyAdded: QuickViewCardRef[];
  biggestMovers: QuickViewMover[];
  biggestDrops: QuickViewMover[];
  alertCount: number;
  stats: QuickViewStats;
  lastUpdated: number | null;
  isLoading: boolean;
};

type OwnedCardRow = {
  id: string;
  name: string;
  image_url: string | null;
  card_number: string | null;
  card_set: string | null;
  series: string | null;
  rarity: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_card_max_abs_price_delta_cents: number | null;
  tcgplayer_card_price_delta_sign: number | null;
};

type RecentLotRow = {
  pokemon_card_image_id: string;
  quantity: number;
  acquired_at: string;
  grading_company: string | null;
  grade: string | null;
};

type LotCardRow = {
  id: string;
  name: string;
  image_url: string | null;
  card_number: string | null;
  card_set: string | null;
  /** isSealedRow() needs it — an unnumbered card is single, not sealed. */
  rarity: string | null;
};

type SetTotalRow = {
  id: string;
  card_set: string | null;
  card_number: string | null;
  rarity: string | null;
  name: string | null;
};

/** One set's checklist size (setChecklistRows) and whether it is the numbered-only rule. */
type SetChecklistTotal = { total: number; numberedOnly: boolean };

type SealedCategoryRow = {
  id: string;
  category: string | null;
};

const OWNED_CARDS_SELECT =
  "id, name, image_url, card_number, card_set, series, rarity, tcgplayer_price_cents, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign";

function isSealedRow(row: CatalogKindRow): boolean {
  return !isSingleCard(row);
}

/** Coarse 4-bucket rarity grouping for the widget's "By rarity" tile — mirrors SetCompletionPage.tsx's RARITY_TIERS but collapsed to the design's 4 labels. */
const HOLO_RARITY = new Set([
  "Special Illustration Rare", "Illustration Rare", "Hyper Rare",
  "Ultra Rare", "Double Rare", "Shiny Ultra Rare",
  "Holo Rare", "Shiny Holo Rare", "Rainbow Rare", "Prism Rare", "Radiant Rare",
]);
const PLAIN_RARE = new Set([
  "Rare", "Secret Rare", "Shiny Rare", "ACE SPEC Rare", "Amazing Rare",
  "Rare BREAK", "Rare Ace", "Classic Collection",
]);

function bucketRarity(rarity: string | null): "Holo Rare" | "Rare" | "Uncommon" | "Common" | null {
  if (!rarity) return null;
  if (HOLO_RARITY.has(rarity)) return "Holo Rare";
  if (PLAIN_RARE.has(rarity)) return "Rare";
  if (rarity === "Uncommon") return "Uncommon";
  if (rarity === "Common") return "Common";
  return "Rare";
}

const RECENT_LOTS_FETCH_LIMIT = 25;
/** Rows returned in `mostValuable` — consumers slice further (desktop shows 3). */
const MOST_VALUABLE_LIMIT = 6;
const STATS_LOTS_WINDOW_DAYS = 30;

export type CollectionQuickViewOptions = {
  /** Fetch + derive the desktop-only "Recently added" strip (two extra queries). */
  includeRecentlyAdded?: boolean;
  /**
   * Active collection to report on (collaborative binders). Null/omitted = the
   * caller's personal collection, which is also the pre-binder behaviour.
   */
  collectionId?: string | null;
};

export function useCollectionQuickView(
  userId: string | undefined,
  catalogMode: QuickViewCatalogMode,
  options: CollectionQuickViewOptions = {},
): CollectionQuickViewData {
  const { includeRecentlyAdded = false, collectionId = null } = options;
  const scope = collectionKeyPart(collectionId);
  const isSealedMode = catalogMode === "sealed";
  const quantities = useCollectionQuantities(userId, collectionId);
  const gradedQuantities = useGradedCollectionQuantities(userId, collectionId);
  const valuation = usePortfolioValuation(userId, collectionId);
  // Collection-scoped (20261040000000). Unlike the reads above there is no
  // user-scoped fallback for a null collectionId — portfolio_value_snapshots
  // has no user_id column any more — so the widget's sparkline stays empty
  // until useActiveCollection resolves the personal collection's id. The rest
  // of the widget (totals, movers, stats) is unaffected.
  const history = usePortfolioHistory(collectionId);
  const alerts = useUserAlerts(userId);

  const ownedCardIds = useMemo(() => {
    const seen = new Set<string>();
    for (const key of Object.keys(quantities.data ?? {})) seen.add(key.split("::")[0]!);
    for (const key of Object.keys(gradedQuantities.data ?? {})) seen.add(key.split("::")[0]!);
    return Array.from(seen);
  }, [quantities.data, gradedQuantities.data]);

  // Fetches every owned card/product's row (singles + sealed) — mode
  // filtering happens client-side below so switching modes never refetches.
  const ownedRowsQuery = useQuery({
    queryKey: ["quick-view-owned-cards", userId ?? "anonymous", ownedCardIds.join(",")],
    enabled: Boolean(userId) && ownedCardIds.length > 0,
    // Chunked: an unchunked `.in()` over a few hundred owned ids exceeds the
    // gateway's URI limit and fails outright, taking the whole widget down —
    // see idChunks.ts for the measured ceiling.
    queryFn: async () =>
      chunkedIn<OwnedCardRow>(ownedCardIds, async (chunk, from, to) => {
        const { data, error } = await supabase
          .from("pokemon_card_images_with_market_activity")
          .select(OWNED_CARDS_SELECT)
          .in("id", chunk)
          .order("id", { ascending: true })
          .range(from, to);
        if (error) throw new Error(error.message);
        return (data ?? []) as OwnedCardRow[];
      }),
  });

  const modeRows = useMemo(
    () => (ownedRowsQuery.data ?? []).filter((row) => isSealedRow(row) === isSealedMode),
    [ownedRowsQuery.data, isSealedMode],
  );

  const ownedSetNames = useMemo(() => {
    if (isSealedMode) return [];
    const seen = new Set<string>();
    for (const row of modeRows) {
      if (row.card_set) seen.add(row.card_set);
    }
    return Array.from(seen);
  }, [modeRows, isSealedMode]);

  const setTotalsQuery = useQuery({
    // "v2": the cached value changed shape (number → SetChecklistTotal) when
    // unnumbered singles joined the checklist rule; the query client persists
    // to IndexedDB, so the old key's rehydrated numbers must not be read here.
    queryKey: ["quick-view-set-totals", "v2", ownedSetNames.join(",")],
    enabled: !isSealedMode && ownedSetNames.length > 0,
    queryFn: async () => {
      // Chunked + paged for two reasons: a collector spanning a few hundred
      // sets overflows the URL, and one set's cards alone can exceed
      // PostgREST's 1000-row response cap — an unpaged read silently
      // undercounted every set total past the first thousand rows.
      //
      // Base table, no card_number filter: it has no `is_single` column, so
      // singles are classified client-side (isSingleCard) and each set is
      // narrowed to its checklist (setChecklistRows — numbered-only unless
      // the set has no numbered card). The few sealed/code rows per set this
      // now also pages over are cheap; the view would add its per-row
      // expressions to a read that only needs four narrow columns.
      const data = await chunkedIn<SetTotalRow>(
        ownedSetNames,
        async (chunk, from, to) => {
          const { data: page, error } = await supabase
            .from("pokemon_card_images")
            .select("id, card_set, card_number, rarity, name")
            .in("card_set", chunk)
            .order("id", { ascending: true })
            .range(from, to);
          if (error) throw new Error(error.message);
          return (page ?? []) as SetTotalRow[];
        },
      );
      // Plain object, not a Map — the query client persists this to IndexedDB
      // (queryClient.ts), and a Map rehydrates as a plain object with no
      // .get()/.set() methods, breaking on the next page load.
      const totals: Record<string, SetChecklistTotal> = {};
      for (const [setName, rows] of setChecklistRowsBySet(data)) {
        if (rows.length === 0) continue;
        totals[setName] = { total: rows.length, numberedOnly: rows.some(hasCardNumber) };
      }
      return totals;
    },
  });

  const sealedOwnedIds = useMemo(
    () => (isSealedMode ? modeRows.map((r) => r.id) : []),
    [modeRows, isSealedMode],
  );

  // Sealed products' "category" (booster box / ETB / etc.) only exists on
  // this browse view, not the base table — see pokemon_sealed_products_browse.
  const sealedCategoriesQuery = useQuery({
    queryKey: ["quick-view-sealed-categories", sealedOwnedIds.join(",")],
    enabled: isSealedMode && sealedOwnedIds.length > 0,
    queryFn: async () =>
      chunkedIn<SealedCategoryRow>(sealedOwnedIds, async (chunk, from, to) => {
        const { data, error } = await supabase
          .from("pokemon_sealed_products_browse")
          .select("id, category")
          .in("id", chunk)
          .order("id", { ascending: true })
          .range(from, to);
        if (error) throw new Error(error.message);
        return (data ?? []) as SealedCategoryRow[];
      }),
  });

  const recentLotsQuery = useQuery({
    queryKey: ["quick-view-recent-lots", userId ?? "anonymous", scope],
    enabled: includeRecentlyAdded && Boolean(userId),
    queryFn: async () => {
      let q = supabase
        .from("user_collection_card_lots")
        .select("pokemon_card_image_id, quantity, acquired_at, grading_company, grade");
      q = collectionId == null
        ? q.eq("user_id", userId as string)
        : q.eq("collection_id", collectionId);
      const { data, error } = await q
        .order("acquired_at", { ascending: false })
        .limit(RECENT_LOTS_FETCH_LIMIT);
      if (error) throw new Error(error.message);
      return (data ?? []) as RecentLotRow[];
    },
  });

  const recentCardIds = useMemo(() => {
    const seen = new Set<string>();
    for (const lot of recentLotsQuery.data ?? []) seen.add(lot.pokemon_card_image_id);
    return Array.from(seen);
  }, [recentLotsQuery.data]);

  const recentCardsQuery = useQuery({
    queryKey: ["quick-view-recent-cards", recentCardIds.join(",")],
    enabled: includeRecentlyAdded && recentCardIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select("id, name, image_url, card_number, card_set, rarity")
        .in("id", recentCardIds);
      if (error) throw new Error(error.message);
      return (data ?? []) as LotCardRow[];
    },
  });

  const addedPerMonthQuery = useQuery({
    // Renamed from "quick-view-added-per-month" (2026-07-21 mode split):
    // that key used to cache a plain number, and this shape (row array) is
    // now reduced client-side per catalog mode — a stale IDB-persisted
    // number under the old key broke `.reduce()` on load.
    queryKey: ["quick-view-added-per-month-rows", userId ?? "anonymous"],
    enabled: Boolean(userId),
    queryFn: async () => {
      const since = new Date();
      since.setDate(since.getDate() - STATS_LOTS_WINDOW_DAYS);
      const { data, error } = await supabase
        .from("user_collection_card_lots")
        .select("pokemon_card_image_id, quantity")
        .eq("user_id", userId as string)
        .gte("acquired_at", since.toISOString());
      if (error) throw new Error(error.message);
      return (data ?? []) as { pokemon_card_image_id: string; quantity: number }[];
    },
  });

  return useMemo<CollectionQuickViewData>(() => {
    const isLoading =
      quantities.isLoading ||
      gradedQuantities.isLoading ||
      valuation.isLoading ||
      (Boolean(userId) && ownedCardIds.length > 0 && ownedRowsQuery.isLoading);

    const totalRawUnits = Object.values(quantities.data ?? {}).reduce((s, q) => s + Math.max(0, q), 0);
    const totalGradedUnits = Object.values(gradedQuantities.data ?? {}).reduce((s, q) => s + Math.max(0, q), 0);
    const totalOwned = totalRawUnits + totalGradedUnits;
    const hasCollection = totalOwned > 0;

    // ── Portfolio value / sparkline, scoped to the active catalog mode ─────
    // portfolio_value_snapshots only splits singles vs. sealed (no graded
    // column exposed here) — singles-mode value is "everything that isn't
    // sealed" (raw singles + graded), which is exactly total - sealed.
    const totalValueCents = isSealedMode
      ? valuation.totals.sealedValueCents
      : valuation.totals.totalValueCents - valuation.totals.sealedValueCents;
    const histPoints = history.data ?? [];
    const trailing = histPoints.slice(-30);
    const sparkline = trailing.map((p) =>
      isSealedMode ? p.sealedValueCents : p.totalValueCents - p.sealedValueCents,
    );
    let changePct30d: number | null = null;
    let changeCents30d: number | null = null;
    if (sparkline.length >= 2) {
      const first = sparkline[0]!;
      const last = sparkline[sparkline.length - 1]!;
      changeCents30d = last - first;
      changePct30d = first > 0 ? (changeCents30d / first) * 100 : null;
    }
    const sparklineLabels = trailing.length >= 2
      ? [
          new Date(trailing[0]!.snapshotDate).toLocaleDateString(undefined, { month: "short" }),
          new Date(trailing[Math.floor(trailing.length / 2)]!.snapshotDate).toLocaleDateString(undefined, { month: "short" }),
          new Date(trailing[trailing.length - 1]!.snapshotDate).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        ]
      : [];

    // ── Most valuable (portfolio valuation lines are already sorted desc) ──
    // Up to 6: the mobile "Top" tab shows all of them so its height sits closer
    // to the Movers/Stats tabs, while the desktop column slices back to 3. The
    // extra rows are free — `valuation.lines` is already in memory.
    const mostValuable: QuickViewCardRef[] = valuation.lines
      .filter((line) => line.isSealed === isSealedMode)
      .slice(0, MOST_VALUABLE_LIMIT)
      .map((line) => ({
        id: line.cardId,
        listKey: `${line.cardId}::${line.cardType}::${line.gradingCompany ?? ""}::${line.grade ?? ""}`,
        name: line.name,
        imageUrl: line.imageUrl,
        setLabel: line.gradingCompany && line.grade
          ? `${line.gradingCompany} ${line.grade}`
          : [line.cardSet, line.cardNumber].filter(Boolean).join(" · "),
        priceCents: line.unitValueCents,
        isGraded: Boolean(line.gradingCompany),
      }));

    // ── Recently added (dedupe lots to distinct cards, newest first) ──────
    // Desktop-only; both source queries are disabled otherwise, so this loop
    // runs over empty arrays and yields [].
    const cardInfoById = new Map((recentCardsQuery.data ?? []).map((c) => [c.id, c]));
    const recentlyAdded: QuickViewCardRef[] = [];
    const seenRecent = new Set<string>();
    for (const lot of recentLotsQuery.data ?? []) {
      if (seenRecent.has(lot.pokemon_card_image_id)) continue;
      const card = cardInfoById.get(lot.pokemon_card_image_id);
      if (!card) continue;
      if (isSealedRow(card) !== isSealedMode) continue;
      seenRecent.add(lot.pokemon_card_image_id);
      recentlyAdded.push({
        id: card.id,
        listKey: `${card.id}::${lot.grading_company ?? ""}::${lot.grade ?? ""}`,
        name: card.name,
        imageUrl: card.image_url,
        setLabel: lot.grading_company && lot.grade
          ? `${lot.grading_company} ${lot.grade}`
          : [card.card_set, card.card_number].filter(Boolean).join(" · "),
        priceCents: null,
        isGraded: Boolean(lot.grading_company),
      });
      if (recentlyAdded.length >= 3) break;
    }

    // ── Biggest movers / drops (nightly TCG price delta, mode-scoped) ─────
    const moversRaw: QuickViewMover[] = [];
    for (const row of modeRows) {
      const sign = row.tcgplayer_card_price_delta_sign ?? 0;
      const magnitude = row.tcgplayer_card_max_abs_price_delta_cents ?? 0;
      if (sign === 0 || magnitude === 0) continue;
      const deltaCents = sign * magnitude;
      const currentCents = row.tcgplayer_price_cents;
      const priorCents = currentCents != null ? currentCents - deltaCents : null;
      const deltaPct = priorCents != null && priorCents > 0 ? (deltaCents / priorCents) * 100 : null;
      moversRaw.push({
        id: row.id,
        listKey: row.id,
        name: row.name,
        imageUrl: row.image_url,
        setLabel: [row.card_set, row.card_number].filter(Boolean).join(" · "),
        priceCents: currentCents,
        isGraded: false,
        deltaCents,
        deltaPct,
      });
    }
    const biggestMovers = moversRaw
      .filter((m) => m.deltaCents > 0)
      .sort((a, b) => b.deltaCents - a.deltaCents)
      .slice(0, 3);
    const biggestDrops = moversRaw
      .filter((m) => m.deltaCents < 0)
      .sort((a, b) => a.deltaCents - b.deltaCents)
      .slice(0, 3);

    // ── Stats panel ────────────────────────────────────────────────────
    let stats: QuickViewStats;
    if (isSealedMode) {
      const modeIds = new Set(modeRows.map((r) => r.id));
      let sealedRawUnits = 0;
      for (const [key, q] of Object.entries(quantities.data ?? {})) {
        if (q <= 0) continue;
        if (modeIds.has(key.split("::")[0]!)) sealedRawUnits += q;
      }
      const addedPerMonth = (addedPerMonthQuery.data ?? []).reduce(
        (sum, r) => (modeIds.has(r.pokemon_card_image_id) ? sum + r.quantity : sum),
        0,
      );
      const categories = new Set(
        (sealedCategoriesQuery.data ?? []).map((r) => r.category).filter((c): c is string => Boolean(c)),
      );
      stats = {
        cardsTotal: sealedRawUnits,
        cardsRaw: null,
        cardsGraded: null,
        addedPerMonth,
        groupsTotal: categories.size,
        groupsComplete: null,
        groupsInProgress: null,
        mostCollectedSets: [],
        rarity: [],
      };
    } else {
      const singlesIds = new Set(modeRows.map((r) => r.id));
      const addedPerMonth = (addedPerMonthQuery.data ?? []).reduce(
        (sum, r) => (singlesIds.has(r.pokemon_card_image_id) ? sum + r.quantity : sum),
        0,
      );

      const rarityCounts = new Map<string, number>();
      const ownedUniqueBySet = new Map<string, Set<string>>();
      const ownedNumberedIds = new Set(modeRows.filter(hasCardNumber).map((r) => r.id));
      for (const row of modeRows) {
        const key = row.card_set ?? "";
        if (key) {
          if (!ownedUniqueBySet.has(key)) ownedUniqueBySet.set(key, new Set());
          ownedUniqueBySet.get(key)!.add(row.id);
        }
        const bucket = bucketRarity(row.rarity);
        if (bucket) {
          const qtyForCard =
            (quantities.data ? Object.entries(quantities.data)
              .filter(([k]) => k.startsWith(`${row.id}::`))
              .reduce((s, [, q]) => s + Math.max(0, q), 0) : 0) +
            (gradedQuantities.data ? Object.entries(gradedQuantities.data)
              .filter(([k]) => k.startsWith(`${row.id}::`))
              .reduce((s, [, q]) => s + Math.max(0, q), 0) : 0);
          rarityCounts.set(bucket, (rarityCounts.get(bucket) ?? 0) + Math.max(1, qtyForCard));
        }
      }
      const rarity = (["Holo Rare", "Rare", "Uncommon", "Common"] as const)
        .map((label) => ({ label, count: rarityCounts.get(label) ?? 0 }))
        .filter((r) => r.count > 0);

      const setTotals = setTotalsQuery.data ?? {};
      let setsComplete = 0;
      const collectedSets: QuickViewStats["mostCollectedSets"] = [];
      for (const [setName, ownedSet] of ownedUniqueBySet.entries()) {
        const checklist = setTotals[setName];
        const total = checklist?.total ?? 0;
        if (total <= 0) continue;
        // Numerator on the same rule as the denominator: in a set with
        // numbered cards, an owned unnumbered energy is not on the checklist.
        const owned = checklist!.numberedOnly
          ? [...ownedSet].filter((id) => ownedNumberedIds.has(id)).length
          : ownedSet.size;
        if (owned >= total) setsComplete += 1;
        if (owned > 0) {
          collectedSets.push({
            name: setName,
            owned,
            total,
            pct: Math.round((owned / total) * 100),
          });
        }
      }
      // Rank by owned unique-card count (the "most collected"), keep the top 4.
      collectedSets.sort((a, b) => b.owned - a.owned);
      const mostCollectedSets = collectedSets.slice(0, 4);
      const setsTotal = ownedUniqueBySet.size;

      stats = {
        cardsTotal: totalOwned,
        cardsRaw: totalRawUnits,
        cardsGraded: totalGradedUnits,
        addedPerMonth,
        groupsTotal: setsTotal,
        groupsComplete: setsComplete,
        groupsInProgress: Math.max(0, setsTotal - setsComplete),
        mostCollectedSets,
        rarity,
      };
    }

    return {
      hasCollection,
      totalOwned,
      uniqueSets: stats.groupsTotal,
      totalValueCents,
      changePct30d,
      changeCents30d,
      sparkline,
      sparklineLabels,
      mostValuable,
      recentlyAdded,
      biggestMovers,
      biggestDrops,
      alertCount: (alerts.data ?? []).length,
      stats,
      lastUpdated: isLoading ? null : Date.now(),
      isLoading,
    };
  }, [
    userId,
    isSealedMode,
    ownedCardIds,
    quantities.data,
    quantities.isLoading,
    gradedQuantities.data,
    gradedQuantities.isLoading,
    valuation.lines,
    valuation.totals,
    valuation.isLoading,
    history.data,
    ownedRowsQuery.data,
    ownedRowsQuery.isLoading,
    modeRows,
    setTotalsQuery.data,
    sealedCategoriesQuery.data,
    recentLotsQuery.data,
    recentCardsQuery.data,
    addedPerMonthQuery.data,
    alerts.data,
  ]);
}
