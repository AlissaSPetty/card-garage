import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { applyThemeToDocument, type Theme } from "./theme";
import { tcgplayerActiveFinishes, type TcgFinish } from "./tcgFinishScope";
import { supabase, supabaseAnonKey, supabaseUrl } from "./supabaseClient";
import { buildSetCompletionPath, fetchSetValueRankRows } from "./pokemonDashboardGridFetch";
// Lazy: keeps Recharts out of this route's eager chunk — the chart only renders
// for paid/operator users, so anon/free detail visits never fetch it.
const PriceHistoryChart = lazy(() => import("./PriceHistoryChart"));
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useIsOperator } from "./useIsOperator";
import { signInPath } from "./authRedirect";
import { hasAppHistory } from "./navBack";
import { publicAppOrigin } from "./nativePlatform";
import { alertCapForTier, tierAllowsAlerts, tierAllowsGradedPrices, tierAllowsPriceHistory } from "./tierConfig";
import CardPricingPanel, {
  fmtCents,
  formatRelativeAgo,
  isSealedProduct,
  tcgcsvPricesForFinish,
  tcgPrimaryCents,
} from "./CardPricingPanel";
import {
  collectionKey,
  useCollectionAdjust,
  useCollectionQuantities,
} from "./useCollection";
import { useToggleWatchlist, useWatchlist } from "./useWatchlist";
import {
  useCollectionLots,
  useAddCollectionLot,
  useDeleteCollectionLot,
  useQuickAdjustLot,
  useReduceLotQuantity,
  useSetLotPrice,
  useSetLotDate,
} from "./useCollectionLots";
import { useUserAlerts, useCreateAlert, useDeleteAlert } from "./useAlerts";
import { useCardOwnerCount } from "./useCardOwnerCount";
import {
  GRADED_SUMMARY_SELECT,
  gradeSortValue,
  sortGradedSummaries,
  type GradedSummaryRow,
} from "./gradedSummaries";
import {
  parseGradedKey,
  useGradedCollectionQuantities,
  useGradedCollectionAdjust,
} from "./useGradedCollection";
import { collectionKeyPart, useActiveCollection } from "./activeCollection";
import { useCollectionCapabilities } from "./useCollectionCapabilities";
import { collectionWriteGate } from "./collectionWriteGate";
import CardImage from "./CardImage";
import { useSetImages } from "./useSetImages";
import { SetSymbol } from "./SetTitleWithIcon";
import { formatCardNumberDisplay } from "./cardNumberFormat";
import type { BinObservationRow, BinRow } from "./binListing";
import MyCollectionPanel from "./MyCollectionPanel";
import { IconStar } from "./ui/icons";
import CardCollectionFab from "./CardCollectionFab";
import PriceAlertsPanel from "./PriceAlertsPanel";
import OwnerCountPanel from "./OwnerCountPanel";
import GradedPricesTable from "./GradedPricesTable";
import GradingRoiPanel from "./GradingRoiPanel";
import { rawValueCents } from "./gradingRoi";
import { averageCostBasisUnitCentsByKey } from "./usePortfolioValuation";
import ActiveListingsPanel from "./ActiveListingsPanel";
import SetCompletionBox from "./SetCompletionBox";
import SalesVelocityStats from "./SalesVelocityStats";
import RecentSalesList, { type RecentSale } from "./RecentSalesList";
import PaidFeatureLock from "./PaidFeatureLock";
import ResearchTabs, { type ResearchTab } from "./ResearchTabs";
import { MSRP_CHANGE_TITLE, msrpComparison, msrpDisplay } from "./msrpComparison";
import { priceDiscoveryPhase, priceDiscoveryDay, inPriceDiscoveryWindow } from "./priceDiscovery";
import { useReleaseMovement } from "./useReleaseMovement";

type PokemonCardImageRow = {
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
  /** For the price-discovery phase/chip (CardPricingPanel.tsx) and the Sales
   *  tab's Recent sales list. Already in the fetch SELECT below; only the
   *  type declaration was missing (a pre-existing gap that structural typing
   *  papered over via `CardPricingPanel`'s optional field). */
  set_release_date: string | null;
};

type MarketSoldCompRow = {
  id: string;
  pokemon_card_image_id: string | null;
  card_type: string;
  average_price_cents: number | null;
  /** NULL = the source publishes no count (PriceCharting); 0 = verified empty. */
  sample_size: number | null;
  updated_at: string;
  source: string | null;
  source_confidence: number | null;
  last_checked_at: string | null;
  last_verified_empty_at: string | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  most_recent_sold_price_cents: number | null;
  most_recent_sold_end_at: string | null;
  /** 20261104000000 — shown as "Includes launch-week sales" on the eBay Sold card. */
  launch_week_included: boolean | null;
};

const SOLD_COMP_SELECT =
  "id, pokemon_card_image_id, card_type, average_price_cents, sample_size, updated_at, source, source_confidence, last_checked_at, last_verified_empty_at, min_price_cents, max_price_cents, most_recent_sold_price_cents, most_recent_sold_end_at, launch_week_included";


/** Mirrors PokemonDashboard.tsx's set-value-rank badge gate — sub-$1 bulk
 *  cards don't get a meaningful price rank. */
const SET_VALUE_RANK_MIN_CENTS = 100;

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  const suffix = { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th";
  return `${n}${suffix}`;
}

/** "ME04: Chaos Rising" -> "Chaos Rising" — the set position line reads the
 *  set code as noise; the tags row below still shows the full raw name. */
function stripSetCodePrefix(name: string): string {
  return name.replace(/^[A-Za-z0-9]{2,6}:\s+/, "");
}

/** "ME05: Pitch Black" -> 5 — the numeric suffix of a set's code prefix is
 *  its release order within its series (ME01, ME02, ... convention). Returns
 *  null when card_set carries no code prefix (legacy/promo sets). */
function parseSetReleaseOrdinal(card_set: string | null | undefined): number | null {
  if (!card_set) return null;
  const m = card_set.match(/^[A-Za-z]{1,4}0*(\d{1,3}):\s/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const ENERGY_TYPE_CLASS: Record<string, string> = {
  fire: "energy--fire",
  water: "energy--water",
  grass: "energy--grass",
  lightning: "energy--lightning",
  psychic: "energy--psychic",
  fighting: "energy--fighting",
  darkness: "energy--darkness",
  metal: "energy--metal",
  dragon: "energy--dragon",
  fairy: "energy--fairy",
  colorless: "energy--colorless",
};

function parseEnergyType(details: string | null): string | null {
  if (!details) return null;
  const m = details.match(/^Type:\s*(.+)$/m);
  if (!m) return null;
  return m[1].trim();
}

/** Short series-era codes expanded to their full name for display. Unknown
 *  codes (and already-full names) pass through unchanged. */
const SERIES_CODE_NAMES: Record<string, string> = {
  ME: "Mega Evolution",
};

function expandSeriesCode(series: string | null | undefined): string | null {
  if (!series) return null;
  const trimmed = series.trim();
  return SERIES_CODE_NAMES[trimmed] ?? trimmed;
}

type CardFetchResponse = {
  ok?: boolean;
  cached?: boolean;
  cooldownMinutes?: number;
  fetchedAt?: string | null;
  rows?: BinRow[];
  errors?: string[];
  error?: string;
};

const RARITY_TIERS: Array<{ label: string; set: ReadonlySet<string> }> = [
  {
    label: "SIR",
    set: new Set(["Special Illustration Rare", "Illustration Rare", "Hyper Rare"]),
  },
  {
    label: "UR",
    set: new Set(["Ultra Rare", "Double Rare", "Shiny Ultra Rare"]),
  },
  {
    label: "RARE",
    set: new Set([
      "Rare", "Holo Rare", "Secret Rare", "Shiny Holo Rare", "Shiny Rare",
      "ACE SPEC Rare", "Amazing Rare", "Rainbow Rare", "Rare BREAK", "Rare Ace",
      "Radiant Rare", "Prism Rare", "Classic Collection",
    ]),
  },
  { label: "CMN", set: new Set(["Common", "Uncommon"]) },
];

export type CardDetailPageProps = {
  /** null = logged-out visitor (public browsing, 2026-07-16). */
  session: Session | null;
  theme: Theme;
  setTheme: React.Dispatch<React.SetStateAction<Theme>>;
  onSignOut: () => void;
};

export default function CardDetailPage({
  session,
  theme,
}: CardDetailPageProps) {
  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  const navigate = useNavigate();
  const { cardId } = useParams<{ cardId: string }>();
  const queryClient = useQueryClient();
  const [card, setCard] = useState<PokemonCardImageRow | null>(null);
  const [cardLoading, setCardLoading] = useState(true);
  const [soldByFinish, setSoldByFinish] = useState<Record<string, MarketSoldCompRow>>({});
  const [soldLoading, setSoldLoading] = useState(true);
  const [gradedSummaries, setGradedSummaries] = useState<GradedSummaryRow[]>([]);
  const [binRows, setBinRows] = useState<BinRow[]>([]);
  const [binObservations, setBinObservations] = useState<BinObservationRow[]>([]);
  const [binLoading, setBinLoading] = useState(true);
  const [binError, setBinError] = useState<string | null>(null);
  // Card identity load failure — its own state (2026-07-15): it used to ride
  // in binError, but fetchBinComps clears binError at start, and the MVP-03
  // tierReady gate now delays that start past loadCard's error landing —
  // which silently wiped the message.
  const [cardLoadError, setCardLoadError] = useState<string | null>(null);
  const [cachedNotice, setCachedNotice] = useState<string | null>(null);
  const [fetchedMeta, setFetchedMeta] = useState<{ fetchedAt: string | null; cached: boolean } | null>(null);
  const [soldJustUpdated, setSoldJustUpdated] = useState<Set<string>>(new Set());
  const [enlargedImageUrl, setEnlargedImageUrl] = useState<string | null>(null);
  const [lastIngestAt, setLastIngestAt] = useState<string | null>(null);
  const [velocity, setVelocity] = useState<{ d7: number; d30: number; d90: number } | null>(null);
  const [recentSales, setRecentSales] = useState<RecentSale[]>([]);
  const binFreshRef = useRef(false);

  /** Current TCG price for a plain finish scope (null for graded scopes / no price). */
  const currentTcgCentsForAlertFinish = useCallback(
    (finish: string): number | null => {
      if (finish.startsWith("graded::")) return null;
      const tcgRaw = card?.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
      const tcgDetail = tcgcsvPricesForFinish(tcgRaw ?? null, finish as TcgFinish);
      return tcgPrimaryCents(tcgDetail) ?? card?.tcgplayer_price_cents ?? null;
    },
    [card],
  );

  useEffect(() => {
    if (!enlargedImageUrl) return;
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") setEnlargedImageUrl(null); };
    document.addEventListener("keydown", onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKeyDown); document.body.style.overflow = prevOverflow; };
  }, [enlargedImageUrl]);

  const loadCard = useCallback(async () => {
    if (!cardId) return;
    // Seed from the TanStack cache first — PokemonDashboard prefetches
    // ["card-detail-identity", id] on tile hover, and every visit below writes
    // back to it (IDB-persisted), so hovered clicks and revisits paint the
    // identity + pricing panel with zero network wait. A background refresh
    // still runs on every mount.
    const cached = queryClient.getQueryData<PokemonCardImageRow | null>([
      "card-detail-identity",
      cardId,
    ]);
    const hadCached = cached !== undefined;
    if (hadCached) {
      setCard(cached);
      setCardLoadError(null);
      setCardLoading(false);
    } else {
      setCardLoading(true);
    }
    const [{ data: row, error: e1 }, { data: catalogMeta }] = await Promise.all([
      supabase
        // retail_price_cents isn't exposed on the market-activity view — this
        // query only ever needed plain identity columns, all of which live on
        // the base table too, so query it directly instead of adding a
        // second round trip just for MSRP.
        .from("pokemon_card_images")
        .select("id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, holo_image_url, reverse_holo_image_url, series, card_set, details, rarity, artist, card_number, retail_price_cents, retail_price_source, created_at, updated_at, set_release_date")
        .eq("id", cardId)
        .maybeSingle(),
      supabase.from("listing_catalog_meta").select("updated_at").maybeSingle(),
    ]);
    if (e1) {
      // A failed background refresh keeps the already-rendered cached identity.
      if (!hadCached) { setCardLoadError(e1.message); setCard(null); }
      setCardLoading(false);
      return;
    }
    setCardLoadError(null);
    setCard((row ?? null) as PokemonCardImageRow | null);
    queryClient.setQueryData(["card-detail-identity", cardId], row ?? null);
    setLastIngestAt((catalogMeta as { updated_at: string } | null)?.updated_at ?? null);
    setCardLoading(false);
  }, [cardId, queryClient]);

  const loadSoldComps = useCallback(async () => {
    if (!cardId) return;
    // Same cache-seed pattern as loadCard — ["card-detail-sold-comps", id] is
    // hover-prefetched by the dashboard and refreshed here on every visit.
    const cachedRows = queryClient.getQueryData<MarketSoldCompRow[]>([
      "card-detail-sold-comps",
      cardId,
    ]);
    if (cachedRows !== undefined) {
      const seeded: Record<string, MarketSoldCompRow> = {};
      for (const r of cachedRows) { seeded[r.card_type] = r; }
      setSoldByFinish(seeded);
      setSoldLoading(false);
    } else {
      setSoldLoading(true);
    }
    const { data: soldRows, error: e2 } = await supabase
      .from("market_sold_comps")
      .select(SOLD_COMP_SELECT)
      .eq("pokemon_card_image_id", cardId);
    if (e2) { setSoldLoading(false); return; }
    const sm: Record<string, MarketSoldCompRow> = {};
    for (const r of (soldRows ?? []) as MarketSoldCompRow[]) { sm[r.card_type] = r; }
    setSoldByFinish(sm);
    queryClient.setQueryData(["card-detail-sold-comps", cardId], soldRows ?? []);
    setSoldLoading(false);
  }, [cardId, queryClient]);

  const loadGradedSummaries = useCallback(async () => {
    if (!cardId) return;
    const { data } = await supabase
      .from("graded_card_sold_summaries")
      .select(GRADED_SUMMARY_SELECT)
      .eq("pokemon_card_image_id", cardId);
    setGradedSummaries(sortGradedSummaries((data ?? []) as GradedSummaryRow[]));
  }, [cardId]);

  const loadVelocity = useCallback(async () => {
    if (!cardId) return;
    const now = Date.now();
    const MS = { d7: 7 * 86400_000, d30: 30 * 86400_000, d90: 90 * 86400_000 };
    // market_observed_sales is permanent-by-policy (never pruned) — scope the
    // read to the 90-day window this component actually uses instead of
    // fetching a hot mover's entire accumulated sale history on every page load.
    // Select widened (price-discovery plan A.1) for the Recent sales list:
    // quantity/observed_at feed the existing velocity counts; price_cents/
    // card_type/method feed RecentSalesList.
    const { data } = await supabase
      .from("market_observed_sales")
      .select("quantity, observed_at, price_cents, card_type, method")
      .eq("pokemon_card_image_id", cardId)
      .gte("observed_at", new Date(now - MS.d90).toISOString())
      // sold-listing-identity (20261110000000): a sale on a listing whose
      // title fails the identity check (lot, played, wrong variant ...) is kept
      // for analysis but is not a sale of THIS card — out of velocity + list.
      .is("listing_mismatch_reason", null)
      .order("observed_at", { ascending: false });
    if (!data || data.length === 0) {
      setVelocity({ d7: 0, d30: 0, d90: 0 });
      setRecentSales([]);
      return;
    }
    let d7 = 0, d30 = 0, d90 = 0;
    for (const r of data as { quantity: number; observed_at: string }[]) {
      const age = now - new Date(r.observed_at).getTime();
      const qty = r.quantity ?? 0;
      if (age <= MS.d90) { d90 += qty; if (age <= MS.d30) { d30 += qty; if (age <= MS.d7) d7 += qty; } }
    }
    setVelocity({ d7, d30, d90 });
    setRecentSales(
      (data as RecentSale[]).slice(0, 10),
    );
  }, [cardId]);

  const fetchBinObservations = useCallback(async () => {
    if (!cardId) return;
    const { data, error } = await supabase
      .from("market_rss_active_observations")
      .select("card_type, price_cents, ebay_item_id, observed_at, market_rss_cards ( rss_title )")
      .eq("pokemon_card_image_id", cardId)
      .order("observed_at", { ascending: false })
      .limit(250);
    if (error) { setBinObservations([]); return; }
    type RawObs = { card_type: string; price_cents: number; ebay_item_id: string | null; observed_at: string; market_rss_cards: { rss_title: string | null } | null; };
    const rows = ((data ?? []) as unknown as RawObs[]).map((r) => ({
      card_type: r.card_type, price_cents: r.price_cents,
      ebay_item_id: r.ebay_item_id, observed_at: r.observed_at,
      rss_title: r.market_rss_cards?.rss_title ?? null,
    }));
    setBinObservations(rows);
  }, [cardId]);

  // Fast path: stored BIN rows are directly readable — render them immediately
  // while the edge function refreshes in the background.
  const loadStoredBinRows = useCallback(async () => {
    if (!cardId) return;
    const { data, error } = await supabase
      .from("market_rss_cards")
      .select("id, card_type, average_price_cents, updated_at, listing_url, price_cents_history, ebay_item_id, rss_title")
      .eq("pokemon_card_image_id", cardId)
      .order("card_type", { ascending: true });
    if (error || binFreshRef.current) return;
    const rows = (data ?? []) as BinRow[];
    if (rows.length === 0) return;
    const newestMs = rows.reduce((acc, r) => Math.max(acc, r.updated_at ? new Date(r.updated_at).getTime() : 0), 0);
    setBinRows(rows);
    setFetchedMeta({ fetchedAt: newestMs ? new Date(newestMs).toISOString() : null, cached: true });
  }, [cardId]);

  const fetchBinComps = useCallback(async () => {
    if (!cardId) return;
    setBinLoading(true); setBinError(null); setCachedNotice(null);
    try {
      const { data, error } = await supabase.functions.invoke<CardFetchResponse>(
        "market-comps-card-fetch", { body: { pokemon_card_image_id: cardId, force: false } },
      );
      if (error) { setBinError(error.message); return; }
      const payload = data as CardFetchResponse | null;
      if (payload?.error) { setBinError(payload.error); return; }
      if (!payload?.ok) { setBinError("Unexpected response from server"); return; }
      binFreshRef.current = true;
      setBinRows((payload.rows ?? []) as BinRow[]);
      setFetchedMeta({ fetchedAt: payload.fetchedAt ?? null, cached: Boolean(payload.cached) });
      if (payload.cached) {
        const m = payload.cooldownMinutes ?? 15;
        setCachedNotice(`Using cached results (refresh allowed every ${m} minutes).`);
      }
      const errs = payload.errors?.filter(Boolean);
      if (errs && errs.length > 0 && !(payload.rows && payload.rows.length > 0)) setBinError(errs.join("; "));
    } finally {
      setBinLoading(false);
      void fetchBinObservations();
    }
  }, [cardId, fetchBinObservations]);

  useEffect(() => {
    void loadCard(); void loadSoldComps(); void loadVelocity();
  }, [loadCard, loadSoldComps, loadVelocity]);

  const sessionUserId = session?.user?.id;
  // (No stepper interception needed here — every stepper on this page lives
  // inside the signed-in-only My Collection panel.)
  // Where the locked-panel "Sign in →" links land back after auth.
  const signInHref = signInPath(cardId ? `/card/${cardId}` : "/");

  // Tier gating — the server enforces this (graded RLS in migration
  // 20260811000000 + the alert-cap trigger); these hooks only decide what
  // the UI renders. Operator bypass per MVP-03 business rule 5. BIN comps
  // are NOT gated since 20260811000000 — free product data, the "View on
  // eBay" links are the affiliate surface.
  const { tier, tierReady } = useSubscriptionTier(sessionUserId);
  const { isOperator } = useIsOperator(sessionUserId);
  const gradedAllowed = tierAllowsGradedPrices(tier) || isOperator;
  const alertsAllowed = tierAllowsAlerts(tier) || isOperator;
  const historyAllowed = tierAllowsPriceHistory(tier) || isOperator;

  useEffect(() => {
    // Free tier / logged out: never fetch — RLS would return zero rows
    // anyway; the section renders the locked panel instead.
    if (!tierReady) return;
    if (!gradedAllowed) { setGradedSummaries([]); return; }
    void loadGradedSummaries();
  }, [tierReady, gradedAllowed, loadGradedSummaries]);

  useEffect(() => {
    if (!cardId) return;
    binFreshRef.current = false;
    void fetchBinObservations();
    if (sessionUserId) {
      // Signed in (any tier): render stored rows immediately, refresh live
      // in the background (stale-while-revalidate).
      void loadStoredBinRows();
      void fetchBinComps();
    } else {
      // Logged out: stored rows only — the live-refresh edge function 401s
      // anon callers (its per-user rate limit needs a user id).
      void loadStoredBinRows().finally(() => setBinLoading(false));
    }
  }, [cardId, sessionUserId, loadStoredBinRows, fetchBinObservations, fetchBinComps]);

  useEffect(() => {
    if (!cardId) return;
    const ch = supabase
      .channel(`market_sold_comps:${cardId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "market_sold_comps", filter: `pokemon_card_image_id=eq.${cardId}` }, (payload) => {
        if (payload.eventType === "DELETE") {
          const old = payload.old as { card_type?: string } | undefined;
          if (old?.card_type) setSoldByFinish((prev) => { const next = { ...prev }; delete next[old.card_type!]; return next; });
          return;
        }
        const row = payload.new as MarketSoldCompRow | undefined;
        if (!row?.card_type) return;
        setSoldByFinish((prev) => ({ ...prev, [row.card_type]: row }));
        setSoldJustUpdated((prev) => { const next = new Set(prev); next.add(row.card_type); return next; });
        setTimeout(() => {
          setSoldJustUpdated((prev) => { const next = new Set(prev); next.delete(row.card_type); return next; });
        }, 3_000);
      })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [cardId]);

  const binByFinish = useMemo(() => {
    const m: Record<string, BinRow> = {};
    for (const r of binRows) { m[r.card_type] = r; }
    return m;
  }, [binRows]);

  const activeFinishes = useMemo((): TcgFinish[] => {
    if (!card) return [];
    return tcgplayerActiveFinishes({
      tcgplayer_prices_by_finish: card.tcgplayer_prices_by_finish,
      tcgplayer_price_cents: card.tcgplayer_price_cents,
    });
  }, [card]);

  /**
   * The collection every ownership read and write on this page is scoped to
   * (collaborative binders). Shares `useMyCollections`' single cached query
   * with the header's BinderSwitcher, so it costs no extra round trip.
   */
  const activeCollection = useActiveCollection(sessionUserId);
  const collectionQuantities = useCollectionQuantities(
    sessionUserId,
    activeCollection.collectionId,
  );
  const collectionAdjust = useCollectionAdjust(sessionUserId, activeCollection);
  /**
   * What the ACTIVE collection lets this user do. The server already refuses
   * an archived-binder write (the binder RPCs re-check it and answer ZB0xx);
   * these gates only stop the page offering a control that would fail. An
   * unresolved membership deliberately reads as "allowed" — see
   * `collectionWriteGate.ts`.
   */
  const collectionCaps = useCollectionCapabilities(activeCollection.collection, tier, isOperator);
  const activeCollectionName = activeCollection.collection?.name ?? null;
  const cardWriteGate = collectionWriteGate(
    collectionCaps,
    collectionCaps.canWriteCards,
    activeCollectionName,
  );
  const lotWriteGate = collectionWriteGate(
    collectionCaps,
    collectionCaps.canWriteLots,
    activeCollectionName,
  );
  const alertWriteGate = collectionWriteGate(
    collectionCaps,
    collectionCaps.canWriteAlerts,
    activeCollectionName,
  );
  const watchlist = useWatchlist(sessionUserId);
  const toggleWatchlist = useToggleWatchlist(sessionUserId);
  const isWatched = cardId ? watchlist.data?.has(cardId) ?? false : false;
  const ownerCount = useCardOwnerCount(cardId);
  const [shareCopied, setShareCopied] = useState(false);

  const handleShare = useCallback(async () => {
    if (!card) return;
    // publicAppOrigin(): in the iOS app window.location.href is a
    // capacitor://localhost URL nobody else can open — share the web URL.
    const url = `${publicAppOrigin()}${window.location.pathname}${window.location.search}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: card.name, url });
      } catch {
        // User cancelled the share sheet — not an error.
      }
      return;
    }
    if (navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(url);
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 2000);
      } catch {
        // Clipboard permission denied — silently no-op.
      }
    }
  }, [card]);

  const primaryFinish = activeFinishes[0];
  // Scoped to the active collection for both read and write: in a shared
  // binder the hook routes to binder_graded_adjust_quantity (20261117000000);
  // write errors are surfaced by MyCollectionPanel.
  const gradedQuantities = useGradedCollectionQuantities(
    sessionUserId,
    activeCollection.collectionId,
  );
  const gradedAdjust = useGradedCollectionAdjust(sessionUserId, activeCollection);
  const collectionLots = useCollectionLots(
    sessionUserId,
    cardId ?? "",
    activeCollection.collectionId,
  );
  const addLot = useAddCollectionLot(sessionUserId, cardId ?? "", activeCollection);
  const deleteLot = useDeleteCollectionLot(sessionUserId, cardId ?? "", activeCollection);
  const quickAdjustLot = useQuickAdjustLot(sessionUserId, cardId ?? "", activeCollection);
  const reduceLot = useReduceLotQuantity(sessionUserId, cardId ?? "", activeCollection);
  const setLotPrice = useSetLotPrice(sessionUserId, cardId ?? "", activeCollection);
  const setLotDate = useSetLotDate(sessionUserId, cardId ?? "", activeCollection);
  const userAlerts = useUserAlerts(sessionUserId);
  const createAlert = useCreateAlert(sessionUserId);
  const deleteAlert = useDeleteAlert(sessionUserId);
  const cardAlerts = useMemo(
    () => (userAlerts.data ?? []).filter((a) => a.pokemon_card_image_id === cardId),
    [userAlerts.data, cardId],
  );
  // Alert-cap usage (proactive UX only — the server trigger is authoritative).
  // Operators are cap-exempt server-side, so surface them as unlimited (null).
  const totalAlertCount = userAlerts.data?.length ?? 0;
  const alertCap = isOperator ? null : alertCapForTier(tier);

  // Same ranked-by-price id list that backs PokemonDashboard's grid "By price
  // #N of M" badge — reused here so the detail page shows the identical rank.
  // One whole-set query serves both the value-rank line and the sidebar
  // set-completion stats (they used to be two separate whole-set fetches).
  // Enabled for sealed products too — they carry a card_set and their page
  // shows the completion box; the rank line stays singles-only at render.
  const setValueRankQuery = useQuery({
    queryKey: ["card-detail-set-rank-rows", card?.series ?? "", card?.card_set ?? ""],
    queryFn: () =>
      fetchSetValueRankRows({ card_set: (card!.card_set ?? "").trim() }),
    enabled: !cardLoading && !!card && !!card.card_set?.trim(),
    staleTime: 1000 * 60 * 5,
  });
  const setValuePosition = useMemo(() => {
    if (!card || !setValueRankQuery.data) return null;
    if ((card.tcgplayer_price_cents ?? 0) < SET_VALUE_RANK_MIN_CENTS) return null;
    const idx = setValueRankQuery.data.findIndex((r) => r.id === card.id);
    if (idx === -1) return null;
    return { rank: idx + 1, total: setValueRankQuery.data.length };
  }, [card, setValueRankQuery.data]);

  // Set symbol for the set-completion tag below the card name. Scoped to this
  // one set; a set with no TCGdex image simply renders no <img> (the tag's text
  // is the label either way — the symbol is decorative).
  // The hook is called unconditionally (rules of hooks) — it no-ops on an empty
  // key list while the card is still loading.
  const setImageKeys = useMemo(() => (card?.card_set ? [card.card_set] : []), [card?.card_set]);
  const setImages = useSetImages(setImageKeys);
  const setSymbolUrl = card?.card_set ? setImages.get(card.card_set)?.symbolUrl : undefined;
  // Full set logo (the wide wordmark) for the name-block kicker above the card
  // name — distinct from setSymbolUrl above (the small icon inside the set
  // tag chip). Same absence rule: a set with no TCGdex logo renders nothing.
  const setLogoUrl = card?.card_set ? setImages.get(card.card_set)?.logoUrl : undefined;

  const collectionFinishes = useMemo((): string[] => {
    if (!cardId) return [];
    // Graded lots carry a placeholder card_type — they belong to the graded
    // rows below, never to a finish row.
    const lotFinishes = [
      ...new Set(
        (collectionLots.data ?? []).filter((l) => l.grading_company == null).map((l) => l.card_type),
      ),
    ];
    const merged = [
      ...activeFinishes,
      ...lotFinishes.filter((f) => !(activeFinishes as string[]).includes(f)),
    ];
    // Never empty: a card TCGplayer has no priced finish for (and no logged
    // lots) still gets a "Normal" collection row so the quick-add stepper
    // always offers a variant to add. Mirrors collectionStepperFinishes().
    return merged.length > 0 ? merged : ["Normal"];
  }, [cardId, activeFinishes, collectionLots.data]);

  /** Grading ROI inputs: what a raw copy is worth, and what this user paid for
   *  one if they own it. Both keyed to the primary finish — grading a Reverse
   *  Holo is a different submission from grading the Normal print. */
  const roiRawValueCents = useMemo(() => {
    if (!primaryFinish) return null;
    return rawValueCents(
      currentTcgCentsForAlertFinish(primaryFinish),
      soldByFinish[primaryFinish]?.average_price_cents ?? null,
      soldByFinish[primaryFinish]?.source ?? null,
    );
  }, [primaryFinish, currentTcgCentsForAlertFinish, soldByFinish]);

  const roiOwnedCostBasisCents = useMemo(() => {
    if (!cardId || !primaryFinish) return null;
    const byKey = averageCostBasisUnitCentsByKey(
      (collectionLots.data ?? []).map((lot) => ({
        pokemon_card_image_id: cardId,
        card_type: lot.card_type,
        quantity: lot.quantity,
        // Logged purchase prices only — an unpriced copy has no cost, and the
        // panel's own fallback (today's raw market value) is a better stand-in
        // than the market value when it was added, which is not a cost either.
        price_cents: lot.price_cents,
        grading_company: lot.grading_company,
        grade: lot.grade,
      })),
    );
    const basis = byKey.get(collectionKey(cardId, primaryFinish));
    return basis == null ? null : Math.round(basis);
  }, [cardId, primaryFinish, collectionLots.data]);

  /** Owned graded holdings for this card, `{company, grade, quantity}`, grade-sorted. */
  const ownedGraded = useMemo(() => {
    if (!cardId) return [];
    const out: { company: string; grade: string; quantity: number }[] = [];
    for (const [key, quantity] of Object.entries(gradedQuantities.data ?? {})) {
      const parsed = parseGradedKey(key);
      if (parsed?.cardId === cardId && quantity > 0) {
        out.push({ company: parsed.company, grade: parsed.grade, quantity });
      }
    }
    out.sort((a, b) => gradeSortValue(a.company, a.grade) - gradeSortValue(b.company, b.grade));
    return out;
  }, [cardId, gradedQuantities.data]);

  // Reconcile any owned quantity that isn't yet represented by lot rows into a
  // real unpriced lot, so every owned copy renders as an editable, dated
  // "N× no price logged" line (like a copy added here) instead of a bare
  // "N owned" header. Quantity-only add paths (dashboard grid stepper, mobile
  // "Save to collection", legacy adds) create the shortfall; the RPC is
  // idempotent + advisory-locked, so this is safe to fire once per card view.
  const hasUnlottedForCard = useMemo(() => {
    if (!cardId || collectionLots.data === undefined) return false;
    const lots = collectionLots.data;
    for (const [key, qty] of Object.entries(collectionQuantities.data ?? {})) {
      const [cid, finish] = key.split("::");
      if (cid !== cardId) continue;
      const lotSum = lots
        .filter((l) => l.grading_company == null && l.card_type === finish)
        .reduce((s, l) => s + l.quantity, 0);
      if (qty > lotSum) return true;
    }
    for (const [key, qty] of Object.entries(gradedQuantities.data ?? {})) {
      const parsed = parseGradedKey(key);
      if (parsed?.cardId !== cardId) continue;
      const lotSum = lots
        .filter((l) => l.grading_company === parsed.company && l.grade === parsed.grade)
        .reduce((s, l) => s + l.quantity, 0);
      if (qty > lotSum) return true;
    }
    return false;
  }, [cardId, collectionQuantities.data, gradedQuantities.data, collectionLots.data]);

  const backfillAttempted = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!sessionUserId || !cardId) return;
    // PERSONAL COLLECTION ONLY. `collection_backfill_unlotted_lots()` takes no
    // collection argument and resolves the caller's personal collection, so
    // firing it against a binder's shortfall would materialise lot rows in the
    // wrong place — the precise divergence it exists to repair, inverted. Lot
    // rows for a binder are out of scope until the binder lot RPC ships (see
    // LOT_BINDER_UNSUPPORTED in useCollectionLots.ts).
    if (!activeCollection.isPersonal) return;
    // Wait until every ownership source has settled so the shortfall check is
    // complete (the RPC reconciles raw + graded server-side regardless, but we
    // only want to fire when there's actually something to reconcile).
    if (
      collectionLots.data === undefined ||
      collectionQuantities.data === undefined ||
      gradedQuantities.data === undefined
    )
      return;
    if (!hasUnlottedForCard || backfillAttempted.current.has(cardId)) return;
    backfillAttempted.current.add(cardId);
    void (async () => {
      const { error } = await supabase.rpc("collection_backfill_unlotted_lots", {
        p_card_id: cardId,
      });
      if (error) {
        // Allow a retry on the next mount rather than silently giving up.
        backfillAttempted.current.delete(cardId);
        return;
      }
      // Must match `lotsKey()` in useCollectionLots.ts, which now carries the
      // collection scope — a stale 3-element key invalidates nothing.
      await queryClient.invalidateQueries({
        queryKey: [
          "collection-lots",
          sessionUserId,
          collectionKeyPart(activeCollection.collectionId),
          cardId,
        ],
      });
    })();
  }, [
    sessionUserId,
    cardId,
    activeCollection.isPersonal,
    activeCollection.collectionId,
    hasUnlottedForCard,
    collectionLots.data,
    collectionQuantities.data,
    gradedQuantities.data,
    queryClient,
  ]);

  const ownedCardIds = useMemo(
    () => new Set(Object.keys(collectionQuantities.data ?? {}).map((k) => k.split("::")[0])),
    [collectionQuantities.data],
  );

  // Prefer showing the user's own most valuable cards in this set; only fall
  // back to the set's overall top 3 when they don't own anything in it yet.
  // setValueRankQuery.data is already price-high-to-low, so filtering to
  // owned ids and taking the first 3 keeps that ordering.
  const ownedSetTop3 = useMemo(
    () => (setValueRankQuery.data ?? []).filter((r) => ownedCardIds.has(r.id)).slice(0, 3),
    [setValueRankQuery.data, ownedCardIds],
  );
  const hasOwnedSetTop3 = ownedSetTop3.length > 0;
  const setTop3Rows = hasOwnedSetTop3 ? ownedSetTop3 : (setValueRankQuery.data ?? []).slice(0, 3);
  const setTop3Label = hasOwnedSetTop3 ? "Top set cards in your collection" : "Top 3 in this set";

  // Checklist counts (the rank query returns the set's checklist — singles,
  // numbered-only unless the set has no numbered card; setChecklistRows),
  // which matches SetCompletionPage's checklist — the old dedicated query also
  // counted sealed products carrying the set name, inflating the total.
  const setCompletionStats = useMemo(() => {
    const setCards = setValueRankQuery.data;
    if (!setCards || setCards.length === 0 || collectionQuantities.data == null) return null;
    const total = setCards.length;
    const ownedInSet = setCards.filter((c) => ownedCardIds.has(c.id));
    const owned = ownedInSet.length;
    const chips = RARITY_TIERS.flatMap((tier) => {
      const count = ownedInSet.filter((c) => c.rarity != null && tier.set.has(c.rarity)).length;
      return count > 0 ? [{ label: tier.label, count }] : [];
    });
    return { total, owned, chips };
  }, [setValueRankQuery.data, ownedCardIds, collectionQuantities.data]);

  // A.3: release-week reference per finish, for CardPricingPanel's "since
  // release week" line. Only fetched in window and from day 1 (no line on
  // presale / release day). Above the early returns below (rules of hooks).
  const releaseMovementEnabled = (() => {
    if (!card) return false;
    const phase = priceDiscoveryPhase(card.set_release_date, isSealedProduct(card));
    const day = priceDiscoveryDay(card.set_release_date);
    return inPriceDiscoveryWindow(phase) && day != null && day >= 1;
  })();
  const releaseMovement = useReleaseMovement(cardId, card?.set_release_date, releaseMovementEnabled);

  const binShowSkeleton = binLoading && fetchedMeta === null;
  const binShowOverlay = binLoading && fetchedMeta !== null;

  if (!supabaseUrl || !supabaseAnonKey) {
    return <p className="error">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for this app.</p>;
  }
  if (!cardId) {
    return <p className="error">Missing card id.</p>;
  }

  // True owned count (not just priced lots) — quick-added units have no lot.
  const totalOwned =
    collectionFinishes.reduce(
      (s, finish) => s + (cardId ? collectionQuantities.data?.[collectionKey(cardId, finish)] ?? 0 : 0),
      0,
    ) + ownedGraded.reduce((s, g) => s + g.quantity, 0);

  const sealedProduct = isSealedProduct(card);
  const hasVelocity = velocity != null && velocity.d90 > 0;

  // Price-discovery window (A.1): drives the Recent sales list and which
  // research tab opens first. Same card-level phase CardPricingPanel computes.
  const discoveryPhase = card
    ? priceDiscoveryPhase(card.set_release_date, sealedProduct)
    : "null";
  const inDiscoveryWindow = inPriceDiscoveryWindow(discoveryPhase);

  // Sealed market price (Normal finish) for the change since retail — reuses the same
  // primary-price resolution the pricing panel uses. No pack-count field exists
  // in the catalog, so price-per-pack is deliberately omitted (D10: never
  // fabricate) — only the derivable market-vs-MSRP change is shown.
  const sealedMarketCents = (() => {
    if (!sealedProduct || !card) return null;
    const raw = card.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
    return tcgPrimaryCents(tcgcsvPricesForFinish(raw ?? null, "Normal")) ?? card.tcgplayer_price_cents ?? null;
  })();
  const msrpCmp =
    sealedProduct && card?.retail_price_cents != null
      ? msrpComparison(card.retail_price_cents, sealedMarketCents)
      : null;
  const msrpInfo = msrpDisplay(card?.retail_price_source);

  // ── Research tabs (D16): Price history · Sales · Grading. Grading is dropped
  // for sealed products (they can't be graded). Each panel keeps its own
  // paid/tier gating.
  const researchTabs: ResearchTab[] = [
    {
      id: "history",
      label: "Price history",
      panel: (
        <>
          {cardId && historyAllowed && (
            <Suspense fallback={null}>
              <PriceHistoryChart
                cardId={cardId}
                hasGradedData={gradedSummaries.length > 0}
                releaseDate={card?.set_release_date ?? null}
                isSealed={sealedProduct}
              />
            </Suspense>
          )}
          {cardId && tierReady && !historyAllowed && (
            <PaidFeatureLock
              message="Price history charts are a paid feature."
              sessionUserId={sessionUserId}
              signInHref={signInHref}
            />
          )}
        </>
      ),
    },
    {
      id: "sales",
      label: "Sales",
      // While velocity is still loading (null) show nothing — an empty note is
      // a claim, and we haven't read the data yet.
      panel: hasVelocity ? (
        <>
          {/* Recent sales list (A.1): only while the card is in its
              price-discovery window — settled cards get the existing
              counts-only view unchanged. */}
          {inDiscoveryWindow && (
            <RecentSalesList sales={recentSales} releaseDate={card?.set_release_date} />
          )}
          <SalesVelocityStats velocity={velocity} />
        </>
      ) : velocity !== null ? (
        <p className="text-muted text-sm cd-section-body-pad">
          No observed sales recorded for this {sealedProduct ? "product" : "card"} in the last 90 days.
        </p>
      ) : null,
    },
  ];
  if (!sealedProduct) {
    researchTabs.push({
      id: "grading",
      label: "Grading",
      panel: (
        <>
          <GradedPricesTable
            tierReady={tierReady}
            gradedAllowed={gradedAllowed}
            sessionUserId={sessionUserId}
            signInHref={signInHref}
            gradedSummaries={gradedSummaries}
          />
          <GradingRoiPanel
            tierReady={tierReady}
            gradedAllowed={gradedAllowed}
            sessionUserId={sessionUserId}
            signInHref={signInHref}
            gradedSummaries={gradedSummaries}
            rawValueCents={roiRawValueCents}
            ownedCostBasisCents={roiOwnedCostBasisCents}
          />
          {gradedAllowed && gradedSummaries.length === 0 && (
            <p className="text-muted text-sm cd-section-body-pad">
              No graded sold data for this card yet.
            </p>
          )}
        </>
      ),
    });
  }

  // In window, with at least one recent sale, the Sales tab opens first
  // (A.1) — otherwise a free/anon visitor lands on the price-history paywall
  // instead of the one thing that's actually new about this card right now.
  const researchInitialTabId =
    inDiscoveryWindow && recentSales.length > 0 ? "sales" : undefined;

  return (
    <div className="cd-shell">

      {/* ── Sticky header ──────────────────────────────────────────────────── */}
      <header className="cd-header">
        <div className="cd-header-inner">
          <button
            type="button"
            className="cd-back secondary"
            aria-label="Back to catalog"
            title="Back to catalog"
            onClick={() => {
              // Direct arrivals (shared link, SEO page) have no in-app history
              // to pop — land them on the catalog instead of going nowhere.
              if (hasAppHistory()) navigate(-1);
              else navigate("/");
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <polyline points="15 18 9 12 15 6" />
            </svg>
            <span className="cd-back-label">Catalog</span>
          </button>

          <div className="cd-header-title">
            {cardLoading ? (
              <div className="skeleton-block" style={{ width: 200, height: 16, borderRadius: 4 }} />
            ) : (
              <>
                <span className="cd-header-name">{card?.name ?? "—"}</span>
                <span className="cd-header-sub">
                  {[
                    card?.series,
                    card?.card_set,
                    isSealedProduct(card) ? "Sealed Product" : formatCardNumberDisplay(card?.card_number),
                  ]
                    .filter(Boolean).join(" · ")}
                </span>
              </>
            )}
          </div>

          {!cardLoading && totalOwned > 0 && (
            <div className="cd-owned-badge">
              <svg width="8" height="10" viewBox="0 0 7 9" fill="currentColor">
                <path d="M0 0H7V9L3.5 7L0 9Z" />
              </svg>
              {totalOwned} owned
            </div>
          )}

          <div className="cd-header-actions">
            {sessionUserId && cardId && (
              <button
                type="button"
                className={`cd-watchlist-star${isWatched ? " cd-watchlist-star--active" : ""}`}
                aria-label={isWatched ? "Remove from watchlist" : "Add to watchlist"}
                aria-pressed={isWatched}
                disabled={toggleWatchlist.isPending}
                onClick={() => toggleWatchlist.mutate({ cardId, watched: isWatched })}
              >
                <IconStar size={16} filled={isWatched} />
              </button>
            )}
            {card && (
              <button
                type="button"
                className="cd-share-btn"
                aria-label="Share this card"
                title={shareCopied ? "Link copied!" : "Share"}
                onClick={() => void handleShare()}
              >
                {shareCopied ? "Copied!" : "⬆"}
              </button>
            )}
          </div>
        </div>
      </header>

      {cardLoadError && (
        <p className="error cd-error-banner" role="alert">
          {cardLoadError}
        </p>
      )}

      {/* ── 2-column body ──────────────────────────────────────────────────── */}
      <div className="cd-body">

        {/* ── LEFT column ───────────────────────────────────────────────── */}
        <aside className="cd-left">

          {/* Card art */}
          <div className="cd-art-wrap">
            {!cardLoading && card && (
              <span className="cd-art-number">
                {isSealedProduct(card) ? "Sealed Product" : formatCardNumberDisplay(card.card_number)}
              </span>
            )}
            {!cardLoading && (() => {
              const type = parseEnergyType(card?.details ?? null);
              if (!type) return null;
              const cls = ENERGY_TYPE_CLASS[type.toLowerCase()] ?? "energy--colorless";
              return (
                <span className={`cd-art-type ${cls}`}>{type}</span>
              );
            })()}
            {cardLoading ? (
              <div className="skeleton-block cd-art-skeleton" />
            ) : card?.image_url ? (
              <button
                type="button"
                className="cd-art-btn"
                onClick={() => setEnlargedImageUrl(card.image_url)}
                aria-label={`View large image: ${card.name}`}
              >
                <CardImage imageUrl={card.image_url} name={card.name} seed={card.id} wrapperClassName="db-grad-art--detail" iniClassName="db-grad-art-ini--detail" />
              </button>
            ) : (
              <CardImage
                imageUrl={null}
                name={card?.name}
                seed={card?.id}
                wrapperClassName="db-grad-art--detail"
                iniClassName="db-grad-art-ini--detail"
              />
            )}
          </div>

          {/* Finish tabs — informational, highlight only */}
          {activeFinishes.length > 1 && (
            <div className="cd-finish-tabs">
              {activeFinishes.map((f) => (
                <button key={f} type="button" className="cd-finish-tab secondary">
                  {f === "Reverse Holo" ? "Rev. Holo" : f}
                </button>
              ))}
            </div>
          )}

          <MyCollectionPanel
            sessionUserId={sessionUserId}
            signInHref={signInHref}
            cardId={cardId}
            card={card}
            isSealed={sealedProduct}
            collectionFinishes={collectionFinishes}
            soldByFinish={soldByFinish}
            collectionQuantities={collectionQuantities.data}
            collectionAdjust={collectionAdjust}
            collectionLots={collectionLots.data}
            addLot={addLot}
            deleteLot={deleteLot}
            quickAdjustLot={quickAdjustLot}
            reduceLot={reduceLot}
            setLotPrice={setLotPrice}
            setLotDate={setLotDate}
            ownedGraded={ownedGraded}
            gradedAdjust={gradedAdjust}
            canWriteCards={!cardWriteGate.blocked}
            canWriteLots={!lotWriteGate.blocked}
            writeBlockedReason={cardWriteGate.reason ?? lotWriteGate.reason}
            writeBlockedNote={cardWriteGate.note ?? lotWriteGate.note}
          />


          {/* Set completion */}
          {setCompletionStats && card?.card_set && (
            <SetCompletionBox
              stats={setCompletionStats}
              series={card.series}
              card_set={card.card_set}
              historyAllowed={historyAllowed}
              top3Rows={setTop3Rows}
              top3Label={setTop3Label}
            />
          )}

          {/* Contextual research for sealed products: the completion box is a
              singles surface and often doesn't render for sealed, so surface a
              direct link into the set checklist whenever it's missing (D10). */}
          {sealedProduct && card?.card_set && !setCompletionStats && (
            <Link
              to={buildSetCompletionPath(card.series, card.card_set)}
              className="cd-set-explore"
            >
              Explore cards in this set →
            </Link>
          )}

          {/* Artist meta */}
          {!cardLoading && card && card.artist && (
            <p className="cd-card-meta">
              <span className="cd-meta-label">Artist</span>{" "}{card.artist}
            </p>
          )}
          {!cardLoading && lastIngestAt && (
            <p className="cd-card-meta cd-meta-line-spaced">
              <span className="cd-meta-label">Catalog</span>{" "}
              <time dateTime={lastIngestAt} title={lastIngestAt}>{formatRelativeAgo(lastIngestAt)}</time>
            </p>
          )}
        </aside>

        {/* ── RIGHT column ──────────────────────────────────────────────── */}
        <div className="cd-right">

          {/* Name + tags + rarity */}
          <div className="cd-name-block">
            {cardLoading ? (
              <>
                <div className="skeleton-block" style={{ width: "55%", height: 34, marginBottom: 8, borderRadius: 6 }} />
                <div className="skeleton-block" style={{ width: "70%", height: 14, marginBottom: 6, borderRadius: 4 }} />
                <div className="skeleton-block" style={{ width: "40%", height: 12, borderRadius: 4 }} />
              </>
            ) : card ? (
              <>
                {/* Set logo kicker — the set name is already the accessible
                    label via cd-brand-subtitle below, so this is decorative.
                    Falls back to the smaller set SYMBOL (same art the
                    set-completion tag below uses) when a set has no
                    wordmark logo, matching the logo-falling-back-to-symbol
                    convention already used on /sets — otherwise a set with
                    no logo showed nothing here at all while a sibling card's
                    set showed a full wordmark, reading as inconsistent
                    between cards rather than as "this set has no art". */}
                {setLogoUrl ? (
                  <img src={setLogoUrl} alt="" aria-hidden className="cd-set-logo-kicker" />
                ) : (
                  <SetSymbol
                    symbolUrl={setSymbolUrl}
                    className="cd-set-logo-kicker cd-set-logo-kicker--symbol"
                  />
                )}
                <h2 className="cd-card-name">{card.name}</h2>
                <p className="cd-brand-subtitle">
                  {[
                    card.card_set && stripSetCodePrefix(card.card_set),
                    isSealedProduct(card) ? "Sealed Product" : `No. ${formatCardNumberDisplay(card.card_number)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {!isSealedProduct(card) && setValuePosition && card.card_set && (
                  <p
                    className={`cd-set-position${setValuePosition.rank === 1 ? " cd-set-position--top" : ""}`}
                    title={`${ordinal(setValuePosition.rank)}-highest TCGplayer price in this set`}
                  >
                    {setValuePosition.rank === 1
                      ? `This card is currently the most valuable card in the ${stripSetCodePrefix(card.card_set)} set.`
                      : `${setValuePosition.rank}/${setValuePosition.total} most valuable card in ${stripSetCodePrefix(card.card_set)} set`}
                  </p>
                )}
                <div className="cd-tags">
                  {/* No raw series chip: it printed the bare era code ("ME"),
                      which reads as noise beside the set name. The series is
                      spelled out in the release-order tag below and again in
                      the SERIES meta box. */}
                  {card.card_set && (
                    <Link
                      to={buildSetCompletionPath(card.series, card.card_set)}
                      className="cd-tag"
                      title="View set completion"
                    >
                      <SetSymbol symbolUrl={setSymbolUrl} className="cd-tag-set-symbol" />
                      {stripSetCodePrefix(card.card_set)}
                    </Link>
                  )}
                  {isSealedProduct(card) ? (
                    <span className="cd-tag">Sealed Product</span>
                  ) : (
                    card.card_number && <span className="cd-tag">{formatCardNumberDisplay(card.card_number)}</span>
                  )}
                  {(() => {
                    // The ordinal comes off the set CODE's numeric suffix
                    // (ME05 -> 5), which counts sets within a series — so the
                    // tag names the series, not "in set".
                    const releaseOrdinal = parseSetReleaseOrdinal(card.card_set);
                    const seriesName = expandSeriesCode(card.series);
                    return releaseOrdinal != null && seriesName ? (
                      <span className="cd-tag">
                        {ordinal(releaseOrdinal)} release in {seriesName}
                      </span>
                    ) : null;
                  })()}
                </div>
                {card.rarity && <p className="cd-rarity">{card.rarity}</p>}
              </>
            ) : null}
          </div>

          {/* Metadata grid — Series / Card # / Set / Type */}
          {!cardLoading && card && (
            <div className="cd-meta-grid">
              <div className="cd-meta-grid-cell">
                <span className="cd-meta-grid-label">Series</span>
                <span className="cd-meta-grid-value">{expandSeriesCode(card.series) ?? "—"}</span>
              </div>
              <div className="cd-meta-grid-cell">
                <span className="cd-meta-grid-label">Card Number</span>
                <span className="cd-meta-grid-value">
                  {isSealedProduct(card) ? "—" : formatCardNumberDisplay(card.card_number)}
                </span>
              </div>
              <div className="cd-meta-grid-cell">
                <span className="cd-meta-grid-label">Set</span>
                <span className="cd-meta-grid-value">
                  {card.card_set ? stripSetCodePrefix(card.card_set) : "—"}
                </span>
              </div>
              <div className="cd-meta-grid-cell">
                <span className="cd-meta-grid-label">Type</span>
                <span className="cd-meta-grid-value">
                  {parseEnergyType(card.details) ?? (isSealedProduct(card) ? "Sealed" : "—")}
                </span>
              </div>
              {card.retail_price_cents != null && (
                <div className="cd-meta-grid-cell cd-meta-grid-cell--msrp" title={msrpInfo.title}>
                  <span className="cd-meta-grid-label">{msrpInfo.label}</span>
                  <span className="cd-meta-grid-value">
                    {msrpInfo.valuePrefix}{fmtCents(card.retail_price_cents)}
                    {msrpCmp?.changeLabel && (
                      <span className={`cd-msrp-change cd-msrp-change--${msrpCmp.stance}`} title={MSRP_CHANGE_TITLE}>
                        {msrpCmp.changeLabel}
                      </span>
                    )}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* ── Pricing (Market Overview) — shared with public pages ── */}
          <div className="cd-market-overview">
            <CardPricingPanel
              card={card}
              cardLoading={cardLoading}
              soldLoading={soldLoading}
              soldByFinish={soldByFinish}
              activeFinishes={activeFinishes}
              soldJustUpdated={soldJustUpdated}
              releaseReferenceByFinish={releaseMovement.data}
            />
          </div>

          {/* ── Research: Price history · Sales · Grading (tabs, D16) ────── */}
          <ResearchTabs tabs={researchTabs} initialTabId={researchInitialTabId} />

          {/* ── Active eBay Listings — moved below the research tabs (and so
              below the Grading tab's ROI card) by explicit operator decision,
              overriding the handoff §8 "surfaced high, directly under the
              price hero" placement. */}
          <div className="cd-listings">
            <ActiveListingsPanel
              binLoading={binLoading}
              binShowSkeleton={binShowSkeleton}
              binShowOverlay={binShowOverlay}
              binError={binError}
              fetchedMeta={fetchedMeta}
              cachedNotice={cachedNotice}
              sessionUserId={sessionUserId}
              session={session}
              signInHref={signInHref}
              cardId={cardId ?? ""}
              activeFinishes={activeFinishes}
              binObservations={binObservations}
              binByFinish={binByFinish}
              onRetry={() => void fetchBinComps()}
            />
          </div>

          {/* Price alerts (POST-04) paired with the owner-count stat — the
              "details" row below the research tabs. */}
          <div className="cd-section-row">
            <PriceAlertsPanel
              activeFinishes={activeFinishes}
              gradedSummaries={gradedSummaries}
              cardAlerts={cardAlerts}
              createAlert={createAlert}
              deleteAlert={deleteAlert}
              tierReady={tierReady}
              alertsAllowed={alertsAllowed}
              totalAlertCount={totalAlertCount}
              alertCap={alertCap}
              sessionUserId={sessionUserId}
              userEmail={session?.user?.email}
              signInHref={signInHref}
              cardId={cardId}
              currentTcgCentsForAlertFinish={currentTcgCentsForAlertFinish}
              canWriteAlerts={!alertWriteGate.blocked}
              alertsBlockedNote={alertWriteGate.note}
              releaseDate={card?.set_release_date ?? null}
              isSealed={sealedProduct}
            />

            {/* Owned by Collectors — aggregate count across all users' raw +
                graded holdings (card_owner_count RPC; user_collection_cards/
                user_graded_cards are owner-only RLS, so this has to be a
                SECURITY DEFINER aggregate rather than a client-side count). */}
            {!cardLoading && card && <OwnerCountPanel ownerCount={ownerCount} />}
          </div>

          <div className="cd-body-bottom-spacer" />
        </div>
      </div>

      {/* Floating, persistent quick add-to-collection control (issue #64) —
          always reachable while the full My Collection panel scrolls out of
          view in the left column. Raw finishes only; graded/lots stay in the
          panel. Renders for logged-out visitors too (opens a sign-in prompt).
          Pinned bottom-RIGHT (swapped with the Feedback FAB, which moved to
          bottom-left) so the primary action of this page sits in the corner
          users' eyes land on first. */}
      {!cardLoading && card && (
        <CardCollectionFab
          sessionUserId={sessionUserId}
          cardId={cardId}
          finishes={collectionFinishes}
          quantities={collectionQuantities.data}
          onAdjust={(finish, delta) =>
            quickAdjustLot.mutate({ cardId, cardType: finish, delta })
          }
          canWrite={!cardWriteGate.blocked}
          writeBlockedReason={cardWriteGate.reason}
        />
      )}

      {/* The mobile "Save to collection" sticky CTA was removed 2026-08-30: it
          pinned to bottom:0 and rendered behind the global SiteHeader mobile tab
          bar (also bottom:0, higher z-index), so it was barely visible — and it
          only duplicated the per-finish steppers in the My Collection panel
          above. Add-to-collection on mobile now goes through those steppers. */}

      {/* ── Image lightbox ─────────────────────────────────────────────────── */}
      {enlargedImageUrl && card && (
        <div
          className="card-image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`Large image: ${card.name}`}
          onClick={() => setEnlargedImageUrl(null)}
        >
          <div
            className="card-image-lightbox-content"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="card-image-lightbox-close secondary"
              onClick={() => setEnlargedImageUrl(null)}
            >
              Close
            </button>
            <img
              src={enlargedImageUrl}
              alt={card.name}
              className="card-image-lightbox-img"
              decoding="async"
            />
          </div>
        </div>
      )}
    </div>
  );
}
