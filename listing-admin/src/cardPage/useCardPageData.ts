import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { collectionKeyPart, useActiveCollection } from "../activeCollection";
import type { BinObservationRow, BinRow } from "../binListing";
import { isSealedProduct } from "../CardPricingPanel";
import { collectionWriteGate } from "../collectionWriteGate";
import { GRADED_SUMMARY_SELECT, gradeSortValue, sortGradedSummaries, type GradedSummaryRow } from "../gradedSummaries";
import { fetchSetValueRankRows } from "../pokemonDashboardGridFetch";
import { inPriceDiscoveryWindow, priceDiscoveryDay, priceDiscoveryPhase } from "../priceDiscovery";
import { supabase } from "../supabaseClient";
import { tcgplayerActiveFinishes } from "../tcgFinishScope";
import { tierAllowsGradedPrices, tierAllowsPriceHistory } from "../tierConfig";
import { CARD_IDENTITY_SELECT } from "../useCardDetailPrefetch";
import { collectionKey, useCollectionQuantities } from "../useCollection";
import { useCollectionCapabilities } from "../useCollectionCapabilities";
import { useCollectionLots, type CollectionLot } from "../useCollectionLots";
import { parseGradedKey, useGradedCollectionQuantities } from "../useGradedCollection";
import { useIsOperator } from "../useIsOperator";
import { useReleaseMovement } from "../useReleaseMovement";
import { useSubscriptionTier } from "../useSubscriptionTier";
import type { SoldCompRow } from "./model";

export type CardRow = {
  id: string;
  tcgplayer_product_id: number;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
  name: string;
  image_url: string | null;
  holo_image_url: string | null;
  reverse_holo_image_url: string | null;
  series: string | null;
  card_set: string | null;
  details: string | null;
  rarity: string | null;
  artist: string | null;
  card_number: string | null;
  retail_price_cents: number | null;
  retail_price_source: string | null;
  created_at: string;
  updated_at: string;
  set_release_date: string | null;
};

const SOLD_COMP_SELECT =
  "id, pokemon_card_image_id, card_type, average_price_cents, sample_size, updated_at, source, source_confidence, last_checked_at, last_verified_empty_at, min_price_cents, max_price_cents, most_recent_sold_price_cents, most_recent_sold_end_at, launch_week_included";

type CardFetchResponse = {
  ok?: boolean;
  cached?: boolean;
  fetchedAt?: string | null;
  rows?: BinRow[];
  errors?: string[];
  error?: string;
};

export type RecentSale = {
  observed_at: string;
  price_cents: number | null;
  card_type: string;
  quantity: number | null;
};
export type Velocity = { d7: number; d30: number; d90: number };

const byFinish = (rows: readonly SoldCompRow[]) =>
  Object.fromEntries(rows.map((r) => [r.card_type, r])) as Record<string, SoldCompRow>;

const DAY = 86_400_000;

/** Everything the page reads for one card. Mount it with `key={cardId}`: it holds one card's state. */
export function useCardPageData(cardId: string, userId: string | undefined) {
  const queryClient = useQueryClient();

  // ── The card itself, painted from the hover-prefetch cache when it's there ──
  const [card, setCard] = useState<CardRow | null>(null);
  const [cardLoading, setCardLoading] = useState(true);
  const [cardError, setCardError] = useState(false);
  const loadCard = useCallback(async () => {
    const key = ["card-detail-identity", cardId];
    const cached = queryClient.getQueryData<CardRow | null>(key);
    if (cached) {
      setCard(cached);
      setCardLoading(false);
    } else {
      setCardLoading(true);
    }
    setCardError(false);
    const { data, error } = await supabase
      .from("pokemon_card_images")
      .select(CARD_IDENTITY_SELECT)
      .eq("id", cardId)
      .maybeSingle();
    if (error) {
      // A failed background refresh keeps the card already on screen.
      if (!cached) setCardError(true);
    } else {
      setCard((data ?? null) as CardRow | null);
      queryClient.setQueryData(key, data ?? null);
    }
    setCardLoading(false);
  }, [cardId, queryClient]);

  // ── eBay sales: read-only, kept live ──
  const [soldByFinish, setSoldByFinish] = useState<Record<string, SoldCompRow>>({});
  const [soldLoading, setSoldLoading] = useState(true);
  const loadSold = useCallback(async () => {
    const key = ["card-detail-sold-comps", cardId];
    const cached = queryClient.getQueryData<SoldCompRow[]>(key);
    if (cached) {
      setSoldByFinish(byFinish(cached));
      setSoldLoading(false);
    }
    const { data, error } = await supabase
      .from("market_sold_comps")
      .select(SOLD_COMP_SELECT)
      .eq("pokemon_card_image_id", cardId);
    if (!error) {
      const rows = (data ?? []) as unknown as SoldCompRow[];
      setSoldByFinish(byFinish(rows));
      queryClient.setQueryData(key, rows);
    }
    setSoldLoading(false);
  }, [cardId, queryClient]);

  // Unique per mount: reopening the card must not get the channel that is still closing.
  const channelId = useId();
  useEffect(() => {
    const channel = supabase
      .channel(`market_sold_comps:${cardId}:${channelId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "market_sold_comps", filter: `pokemon_card_image_id=eq.${cardId}` },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const gone = (payload.old as { card_type?: string } | undefined)?.card_type;
            if (gone) {
              setSoldByFinish((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== gone)));
            }
            return;
          }
          const row = payload.new as SoldCompRow | undefined;
          if (row?.card_type) setSoldByFinish((prev) => ({ ...prev, [row.card_type]: row }));
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [cardId, channelId]);

  // ── Sales we saw happen in the last 90 days. Null = not known (loading or failed) ──
  const [velocity, setVelocity] = useState<Velocity | null>(null);
  const [recentSales, setRecentSales] = useState<RecentSale[]>([]);
  const loadVelocity = useCallback(async () => {
    const now = Date.now();
    const { data, error } = await supabase
      .from("market_observed_sales")
      .select("quantity, observed_at, price_cents, card_type, method")
      .eq("pokemon_card_image_id", cardId)
      .gte("observed_at", new Date(now - 90 * DAY).toISOString())
      // A listing whose title fails the identity check (lot, played, wrong
      // version) is kept for analysis but is not a sale of THIS card.
      .is("listing_mismatch_reason", null)
      .order("observed_at", { ascending: false });
    if (error) return;
    const sales = (data ?? []) as RecentSale[];
    const within = (days: number) =>
      sales
        .filter((s) => now - Date.parse(s.observed_at) <= days * DAY)
        .reduce((n, s) => n + (s.quantity ?? 0), 0);
    setVelocity({ d7: within(7), d30: within(30), d90: within(90) });
    setRecentSales(sales.filter((s) => s.price_cents != null).slice(0, 5));
  }, [cardId]);

  useEffect(() => {
    void loadCard();
    void loadSold();
    void loadVelocity();
  }, [loadCard, loadSold, loadVelocity]);

  // ── What the plan includes. RLS enforces it; this only decides what to show ──
  const { tier, tierReady } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const gradedAllowed = tierAllowsGradedPrices(tier) || isOperator;
  const historyAllowed = tierAllowsPriceHistory(tier) || isOperator;

  const [graded, setGraded] = useState<GradedSummaryRow[] | null>(null);
  const [gradedError, setGradedError] = useState(false);
  const loadGraded = useCallback(async () => {
    setGradedError(false);
    const { data, error } = await supabase
      .from("graded_card_sold_summaries")
      .select(GRADED_SUMMARY_SELECT)
      .eq("pokemon_card_image_id", cardId);
    if (error) setGradedError(true);
    else setGraded(sortGradedSummaries((data ?? []) as GradedSummaryRow[]));
  }, [cardId]);
  useEffect(() => {
    // Never asked for without a paid plan: RLS would return nothing anyway.
    if (tierReady && gradedAllowed) void loadGraded();
  }, [tierReady, gradedAllowed, loadGraded]);

  // ── eBay listings: stored rows at once, then a live refresh when signed in ──
  const [binRows, setBinRows] = useState<BinRow[]>([]);
  const [observations, setObservations] = useState<BinObservationRow[]>([]);
  const [listingsCheckedAt, setListingsCheckedAt] = useState<string | null>(null);
  const [listingsKnown, setListingsKnown] = useState(false);
  const [listingsBusy, setListingsBusy] = useState(true);
  const [listingsError, setListingsError] = useState(false);
  const fresh = useRef(false);

  const loadObservations = useCallback(async () => {
    const { data, error } = await supabase
      .from("market_rss_active_observations")
      .select("card_type, price_cents, ebay_item_id, observed_at, market_rss_cards ( rss_title )")
      .eq("pokemon_card_image_id", cardId)
      .order("observed_at", { ascending: false })
      .limit(250);
    if (error) return;
    type Raw = Omit<BinObservationRow, "rss_title"> & { market_rss_cards: { rss_title: string | null } | null };
    setObservations(
      ((data ?? []) as unknown as Raw[]).map(({ market_rss_cards, ...r }) => ({
        ...r,
        rss_title: market_rss_cards?.rss_title ?? null,
      })),
    );
  }, [cardId]);

  const loadStoredListings = useCallback(async () => {
    const { data, error } = await supabase
      .from("market_rss_cards")
      .select("id, card_type, average_price_cents, updated_at, listing_url, price_cents_history, ebay_item_id, rss_title")
      .eq("pokemon_card_image_id", cardId)
      .order("card_type", { ascending: true });
    const rows = (data ?? []) as BinRow[];
    if (error || fresh.current || rows.length === 0) return;
    const newest = Math.max(0, ...rows.map((r) => (r.updated_at ? Date.parse(r.updated_at) : 0)));
    setBinRows(rows);
    setListingsKnown(true);
    setListingsCheckedAt(newest ? new Date(newest).toISOString() : null);
  }, [cardId]);

  const refreshListings = useCallback(async () => {
    setListingsBusy(true);
    setListingsError(false);
    try {
      const { data, error } = await supabase.functions.invoke<CardFetchResponse>("market-comps-card-fetch", {
        body: { pokemon_card_image_id: cardId, force: false },
      });
      if (error || !data?.ok || data.error) {
        setListingsError(true);
        return;
      }
      fresh.current = true;
      setBinRows(data.rows ?? []);
      setListingsKnown(true);
      setListingsCheckedAt(data.fetchedAt ?? null);
      if (data.errors?.some(Boolean) && !data.rows?.length) setListingsError(true);
    } catch {
      setListingsError(true);
    } finally {
      setListingsBusy(false);
      void loadObservations();
    }
  }, [cardId, loadObservations]);

  useEffect(() => {
    fresh.current = false;
    void loadObservations();
    if (userId) {
      void loadStoredListings();
      void refreshListings();
    } else {
      // The live refresh refuses signed-out callers, so they get stored rows only.
      void loadStoredListings().finally(() => setListingsBusy(false));
    }
  }, [userId, loadObservations, loadStoredListings, refreshListings]);

  // ── What this person owns, in the active binder ──
  const active = useActiveCollection(userId);
  const quantities = useCollectionQuantities(userId, active.collectionId).data;
  const gradedQuantities = useGradedCollectionQuantities(userId, active.collectionId).data;
  const lots = useCollectionLots(userId, cardId, active.collectionId).data;
  const caps = useCollectionCapabilities(active.collection, tier, isOperator);
  const cardGate = collectionWriteGate(caps, caps.canWriteCards, active.collection?.name ?? null);
  const lotGate = collectionWriteGate(caps, caps.canWriteLots, active.collection?.name ?? null);

  const sealed = card != null && isSealedProduct(card);
  /** Versions TCGplayer prices, plus any the person already owns. Never empty. */
  const finishes = useMemo((): string[] => {
    if (!card) return [];
    const out: string[] = tcgplayerActiveFinishes(card);
    for (const l of lots ?? []) if (l.grading_company == null && !out.includes(l.card_type)) out.push(l.card_type);
    for (const [key, n] of Object.entries(quantities ?? {})) {
      const [id, finish] = key.split("::");
      if (id === cardId && n > 0 && !out.includes(finish)) out.push(finish);
    }
    return out.length > 0 ? out : ["Normal"];
  }, [card, cardId, lots, quantities]);

  const ownedRaw = useCallback(
    (finish: string) => quantities?.[collectionKey(cardId, finish)] ?? 0,
    [quantities, cardId],
  );
  const ownedGraded = useMemo(
    () =>
      Object.entries(gradedQuantities ?? {})
        .flatMap(([key, quantity]) => {
          const k = parseGradedKey(key);
          return k?.cardId === cardId && quantity > 0 ? [{ company: k.company, grade: k.grade, quantity }] : [];
        })
        .sort((a, b) => gradeSortValue(a.company, a.grade) - gradeSortValue(b.company, b.grade)),
    [gradedQuantities, cardId],
  );
  const owned =
    finishes.reduce((n, f) => n + ownedRaw(f), 0) + ownedGraded.reduce((n, g) => n + g.quantity, 0);

  useBackfillUnsaved({ userId, cardId, active, lots, quantities, gradedQuantities });

  // One read of the whole set, dearest first: the price rank, the progress and the top cards.
  const setRows = useQuery({
    queryKey: ["card-detail-set-rank-rows", card?.series ?? "", card?.card_set ?? ""],
    queryFn: () => fetchSetValueRankRows({ card_set: card!.card_set!.trim() }),
    enabled: Boolean(card?.card_set?.trim()),
    staleTime: 1000 * 60 * 5,
  }).data;

  const day = priceDiscoveryDay(card?.set_release_date);
  const movement = useReleaseMovement(
    cardId,
    card?.set_release_date,
    inPriceDiscoveryWindow(priceDiscoveryPhase(card?.set_release_date, sealed)) && day != null && day >= 1,
  ).data;

  return {
    card,
    cardLoading,
    cardError,
    retryCard: () => void loadCard(),
    sealed,
    finishes,
    soldByFinish,
    soldLoading,
    velocity,
    recentSales,
    tierReady,
    gradedAllowed,
    historyAllowed,
    graded: graded ?? [],
    gradedReady: graded != null,
    gradedError,
    retryGraded: () => void loadGraded(),
    listings: {
      rows: binRows,
      observations,
      checkedAt: listingsCheckedAt,
      known: listingsKnown,
      busy: listingsBusy,
      error: listingsError,
      retry: () => void refreshListings(),
    },
    active,
    lots: lots ?? [],
    ownedRaw,
    ownedGraded,
    owned,
    cardGate,
    lotGate,
    setRows: setRows ?? null,
    releaseReference: movement,
  };
}

export type CardPageData = ReturnType<typeof useCardPageData>;

/**
 * Copies added without a saved row (older quick adds) get one, so each can be
 * edited. The RPC is idempotent, takes no binder and always means the personal
 * collection, so it must never run for another binder's shortfall.
 */
function useBackfillUnsaved({
  userId,
  cardId,
  active,
  lots,
  quantities,
  gradedQuantities,
}: {
  userId: string | undefined;
  cardId: string;
  active: ReturnType<typeof useActiveCollection>;
  lots: ReturnType<typeof useCollectionLots>["data"];
  quantities: ReturnType<typeof useCollectionQuantities>["data"];
  gradedQuantities: ReturnType<typeof useGradedCollectionQuantities>["data"];
}) {
  const queryClient = useQueryClient();
  const missing = useMemo(() => {
    if (!lots || !quantities || !gradedQuantities) return false;
    const saved = (match: (l: CollectionLot) => boolean) =>
      lots.filter(match).reduce((n, l) => n + l.quantity, 0);
    return (
      Object.entries(quantities).some(([key, n]) => {
        const [id, finish] = key.split("::");
        return id === cardId && n > saved((l) => l.grading_company == null && l.card_type === finish);
      }) ||
      Object.entries(gradedQuantities).some(([key, n]) => {
        const k = parseGradedKey(key);
        return k?.cardId === cardId && n > saved((l) => l.grading_company === k.company && l.grade === k.grade);
      })
    );
  }, [cardId, lots, quantities, gradedQuantities]);

  const tried = useRef(false);
  const { isPersonal, collectionId } = active;
  useEffect(() => {
    if (!userId || !isPersonal || !missing || tried.current) return;
    tried.current = true;
    void (async () => {
      const { error } = await supabase.rpc("collection_backfill_unlotted_lots", { p_card_id: cardId });
      if (error) {
        tried.current = false;
        return;
      }
      await queryClient.invalidateQueries({
        queryKey: ["collection-lots", userId, collectionKeyPart(collectionId), cardId],
      });
    })();
  }, [userId, cardId, isPersonal, collectionId, missing, queryClient]);
}
