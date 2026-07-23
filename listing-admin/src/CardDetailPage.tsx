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
import { signInPath, useSignInRedirect } from "./authRedirect";
import { tierAllowsAlerts, tierAllowsGradedPrices, tierAllowsPriceHistory } from "./tierConfig";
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
  MAX_LOT_PRICE_CENTS,
} from "./useCollectionLots";

const MAX_LOT_PRICE_DOLLARS = MAX_LOT_PRICE_CENTS / 100;
import { useUserAlerts, useCreateAlert, useDeleteAlert, type AlertKind } from "./useAlerts";
import { useCardOwnerCount } from "./useCardOwnerCount";
import {
  GRADED_SUMMARY_SELECT,
  gradedDisplayPriceCents,
  gradeSortValue,
  sortGradedSummaries,
  type GradedSummaryRow,
} from "./gradedSummaries";
import {
  parseGradedKey,
  useGradedCollectionQuantities,
  useGradedCollectionAdjust,
} from "./useGradedCollection";
import CollectionQuantityStepper, { ReduceLotButton, EditLotPriceButton, EditLotDateButton } from "./CollectionQuantityStepper";
import CardImage from "./CardImage";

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
  created_at: string;
  updated_at: string;
};

type MarketSoldCompRow = {
  id: string;
  pokemon_card_image_id: string | null;
  card_type: string;
  average_price_cents: number | null;
  sample_size: number;
  updated_at: string;
  source: string | null;
  source_confidence: number | null;
  last_checked_at: string | null;
  last_verified_empty_at: string | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  most_recent_sold_price_cents: number | null;
  most_recent_sold_end_at: string | null;
};

const SOLD_COMP_SELECT =
  "id, pokemon_card_image_id, card_type, average_price_cents, sample_size, updated_at, source, source_confidence, last_checked_at, last_verified_empty_at, min_price_cents, max_price_cents, most_recent_sold_price_cents, most_recent_sold_end_at";


type BinRow = {
  id: string;
  card_type: string;
  average_price_cents: number | null;
  updated_at: string | null;
  listing_url: string | null;
  price_cents_history: unknown;
  ebay_item_id: string | null;
  rss_title: string | null;
};

/** Users own what they own — not limited to grades with price data. */
const GRADING_COMPANIES = ["PSA", "CGC", "BGS", "SGC"] as const;
const GRADE_OPTIONS = [
  "10", "9.5", "9", "8.5", "8", "7.5", "7", "6.5", "6",
  "5.5", "5", "4.5", "4", "3.5", "3", "2.5", "2", "1.5", "1",
] as const;

function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatCardNumberDisplay(n: string | null | undefined): string {
  if (n == null) return "—";
  const t = n.trim();
  if (!t) return "—";
  const m = t.match(/^(\d{1,4})\s*\/\s*(\d{1,4})$/);
  if (m) return `${m[1]}/${m[2]}`;
  return t;
}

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

function priceHistoryNums(h: unknown): number[] {
  if (!Array.isArray(h)) return [];
  return h.filter((x): x is number => typeof x === "number");
}

type BinObservationRow = {
  card_type: string;
  price_cents: number;
  ebay_item_id: string | null;
  observed_at: string;
  rss_title: string | null;
};

type LinkedBinSample = {
  price_cents: number;
  href: string;
  title: string;
};

function listingTitleForObservation(r: BinObservationRow): string {
  const t = r.rss_title?.trim();
  if (t) return t;
  const id = r.ebay_item_id?.trim();
  if (id) return `eBay item ${id}`;
  return "eBay listing";
}

function normalizeListingUrl(raw: string): string {
  const t = raw.trim();
  if (!t) return t;
  if (/^https?:\/\//i.test(t)) return t;
  if (t.startsWith("//")) return `https:${t}`;
  if (/^(?:www\.)?ebay\.com\b/i.test(t)) return `https://${t}`;
  return t;
}

/** Browse API item ids are composite ("v1|198456289321|0") — the middle
 *  segment is the legacy numeric id eBay item URLs are keyed on. Observations
 *  no longer store a listing_url (it was 60% of that table's heap and fully
 *  derivable from the item id), so links are reconstructed here. */
function ebayItemUrlFromItemId(id: string): string {
  const m = id.match(/^v\d+\|(\d+)\|\d+$/i);
  return `https://www.ebay.com/itm/${encodeURIComponent(m ? m[1] : id)}`;
}

function ebayListingHref(row: {
  listing_url?: string | null;
  ebay_item_id: string | null;
}): string | null {
  const u = row.listing_url?.trim();
  if (u) return normalizeListingUrl(u);
  const id = row.ebay_item_id?.trim();
  if (id) return ebayItemUrlFromItemId(id);
  return null;
}

function linkedSamplesFromObservations(
  rows: BinObservationRow[],
  finish: string,
  max = 5,
): LinkedBinSample[] {
  const filtered = rows.filter((r) => r.card_type === finish);
  const seenHrefs = new Set<string>();
  const newestDistinctFirst: LinkedBinSample[] = [];
  for (const r of filtered) {
    const href = ebayListingHref(r);
    if (!href) continue;
    if (seenHrefs.has(href)) continue;
    seenHrefs.add(href);
    newestDistinctFirst.push({
      price_cents: r.price_cents,
      href,
      title: listingTitleForObservation(r),
    });
    if (newestDistinctFirst.length >= max) break;
  }
  return newestDistinctFirst.slice().reverse();
}

function allLinkedBinSamples(
  finishes: TcgFinish[],
  observations: BinObservationRow[],
  binByFinish: Record<string, BinRow>,
): Array<LinkedBinSample & { finish: string }> {
  const all: Array<LinkedBinSample & { finish: string }> = [];
  for (const finish of finishes) {
    for (const s of linkedSamplesForFinish(finish, observations, binByFinish[finish])) {
      all.push({ ...s, finish });
    }
  }
  return all.sort((a, b) => a.price_cents - b.price_cents);
}

function linkedSamplesForFinish(
  finish: TcgFinish,
  observations: BinObservationRow[],
  binRow: BinRow | undefined,
): LinkedBinSample[] {
  const fromObs = linkedSamplesFromObservations(observations, finish, 5);
  if (fromObs.length > 0) return fromObs;
  const href = ebayListingHref(
    binRow ?? { listing_url: null, ebay_item_id: null },
  );
  const prices = priceHistoryNums(binRow?.price_cents_history);
  const latestPrice = prices.length > 0 ? prices[prices.length - 1] : null;
  if (!href || latestPrice == null) return [];
  const title =
    binRow?.rss_title?.trim() ||
    (binRow?.ebay_item_id ? `eBay item ${binRow.ebay_item_id}` : "eBay listing");
  return [{ price_cents: latestPrice, href, title }];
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
  setTheme,
  onSignOut,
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
  const [showAllGraded, setShowAllGraded] = useState(false);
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
  const binFreshRef = useRef(false);
  const [showAddSection, setShowAddSection] = useState(false);
  const [rawAddDetailsOpen, setRawAddDetailsOpen] = useState<Record<string, boolean>>({});
  const [rawAddPrice, setRawAddPrice] = useState<Record<string, string>>({});
  const [rawAddDate, setRawAddDate] = useState<Record<string, string>>({});
  const [rawAddError, setRawAddError] = useState<Record<string, string | null>>({});
  const [showAddGradedForm, setShowAddGradedForm] = useState(false);
  const [gradedAddCompany, setGradedAddCompany] = useState("PSA");
  const [gradedAddGrade, setGradedAddGrade] = useState("10");
  const [gradedAddPrice, setGradedAddPrice] = useState("");
  const [gradedAddDate, setGradedAddDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [gradedAddError, setGradedAddError] = useState<string | null>(null);
  const [alertFinish, setAlertFinish] = useState<string | null>(null);
  const [alertKind, setAlertKind] = useState<AlertKind>("sold_above");
  const [alertThreshold, setAlertThreshold] = useState("");
  /** "percent" is a client-only convenience — it's snapshotted to a plain
   *  threshold_cents (against today's TCG price) at submit time, same as
   *  typing a dollar amount directly. No schema/evaluator changes needed. */
  const [alertMode, setAlertMode] = useState<"dollar" | "percent">("dollar");
  const [alertError, setAlertError] = useState<string | null>(null);
  const alertThresholdRef = useRef<HTMLInputElement>(null);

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
        .select("id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, holo_image_url, reverse_holo_image_url, series, card_set, details, rarity, artist, card_number, retail_price_cents, created_at, updated_at")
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
    const { data } = await supabase
      .from("market_observed_sales")
      .select("quantity, observed_at")
      .eq("pokemon_card_image_id", cardId)
      .gte("observed_at", new Date(now - MS.d90).toISOString());
    if (!data || data.length === 0) { setVelocity({ d7: 0, d30: 0, d90: 0 }); return; }
    let d7 = 0, d30 = 0, d90 = 0;
    for (const r of data as { quantity: number; observed_at: string }[]) {
      const age = now - new Date(r.observed_at).getTime();
      const qty = r.quantity ?? 0;
      if (age <= MS.d90) { d90 += qty; if (age <= MS.d30) { d30 += qty; if (age <= MS.d7) d7 += qty; } }
    }
    setVelocity({ d7, d30, d90 });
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
  const redirectToSignIn = useSignInRedirect();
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

  const collectionQuantities = useCollectionQuantities(sessionUserId);
  const collectionAdjust = useCollectionAdjust(sessionUserId);
  const watchlist = useWatchlist(sessionUserId);
  const toggleWatchlist = useToggleWatchlist(sessionUserId);
  const isWatched = cardId ? watchlist.data?.has(cardId) ?? false : false;
  const ownerCount = useCardOwnerCount(cardId);
  const [shareCopied, setShareCopied] = useState(false);

  const handleShare = useCallback(async () => {
    if (!card) return;
    const url = window.location.href;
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
  const handleSaveToCollection = useCallback(() => {
    if (!sessionUserId) { redirectToSignIn(); return; }
    if (!cardId || !primaryFinish) return;
    collectionAdjust.mutate({ cardId, cardType: primaryFinish, delta: 1 });
  }, [sessionUserId, redirectToSignIn, cardId, primaryFinish, collectionAdjust]);
  const gradedQuantities = useGradedCollectionQuantities(sessionUserId);
  const gradedAdjust = useGradedCollectionAdjust(sessionUserId);
  const collectionLots = useCollectionLots(sessionUserId, cardId ?? "");
  const addLot = useAddCollectionLot(sessionUserId, cardId ?? "");
  const deleteLot = useDeleteCollectionLot(sessionUserId, cardId ?? "");
  const quickAdjustLot = useQuickAdjustLot(sessionUserId, cardId ?? "");
  const reduceLot = useReduceLotQuantity(sessionUserId, cardId ?? "");
  const setLotPrice = useSetLotPrice(sessionUserId, cardId ?? "");
  const setLotDate = useSetLotDate(sessionUserId, cardId ?? "");
  const userAlerts = useUserAlerts(sessionUserId);
  const createAlert = useCreateAlert(sessionUserId);
  const deleteAlert = useDeleteAlert(sessionUserId);
  const cardAlerts = useMemo(
    () => (userAlerts.data ?? []).filter((a) => a.pokemon_card_image_id === cardId),
    [userAlerts.data, cardId],
  );

  // Same ranked-by-price id list that backs PokemonDashboard's grid "By price
  // #N of M" badge — reused here so the detail page shows the identical rank.
  // One whole-set query serves both the value-rank line and the sidebar
  // set-completion stats (they used to be two separate whole-set fetches).
  // Enabled for sealed products too — they carry a card_set and their page
  // shows the completion box; the rank line stays singles-only at render.
  const setValueRankQuery = useQuery({
    queryKey: ["card-detail-set-rank-rows", card?.series ?? "", card?.card_set ?? ""],
    queryFn: () =>
      fetchSetValueRankRows({ series: card!.series ?? "", card_set: (card!.card_set ?? "").trim() }),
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
      await queryClient.invalidateQueries({
        queryKey: ["collection-lots", sessionUserId, cardId],
      });
    })();
  }, [
    sessionUserId,
    cardId,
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

  // Singles-only counts (the rank query filters card_number not-null), which
  // now matches SetCompletionPage's checklist — the old dedicated query also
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

  return (
    <div className="cd-shell">

      {/* ── Sticky header ──────────────────────────────────────────────────── */}
      <header className="cd-header">
        <div className="cd-header-inner">
          <button
            type="button"
            className="cd-back secondary"
            onClick={() => navigate(-1)}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            Catalog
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
                ★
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
            <button
              type="button"
              className="theme-toggle secondary"
              onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
              aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
            >
              {theme === "light" ? "Dark mode" : "Light mode"}
            </button>
            {session ? (
              <p className="app-header-meta" style={{ margin: 0 }}>
                <span className="cd-header-email">{session.user.email}</span>{" "}
                <button type="button" className="secondary" onClick={() => void onSignOut()}>
                  Sign out
                </button>
              </p>
            ) : (
              <button type="button" className="secondary" onClick={redirectToSignIn}>
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      {cardLoadError && (
        <p className="error" role="alert" style={{ padding: "0.75rem 1rem", margin: 0 }}>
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

          {/* Collection panel — logged out: sign-in CTA in the same shape as
              the paid locked panels; the full panel (lots, graded copies)
              renders only with a session. */}
          {collectionFinishes.length > 0 && !sessionUserId && (
            <div className="cd-collection-panel">
              <div className="cd-collection-heading">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--pk-blue-700)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
                </svg>
                My Collection
              </div>
              <p className="text-muted text-sm" style={{ margin: 0 }}>
                Track your collection — how many you own, what you paid, and
                your gain/loss.{" "}
                <Link to={signInHref} className="header-nav-link">Sign in →</Link>
              </p>
            </div>
          )}
          {collectionFinishes.length > 0 && sessionUserId != null && (
            <div className="cd-collection-panel">
              <div className="cd-collection-heading">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--pk-blue-700)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
                </svg>
                My Collection
              </div>

              {/* P&L block — 3-column grid, shown when ≥1 lot exists. Moved
                  to the top of the panel (2026-07-20) so cost basis/mkt
                  value/profit are the first thing visible, ahead of the
                  Add/Owned subsections. Raw lots only: graded cost basis
                  pairs with graded values on /collection, not with the
                  finish-level TCG prices here. */}
              {(() => {
                const lots = (collectionLots.data ?? []).filter((l) => l.grading_company == null);
                // Gate on a real priced lot — an unpriced quick-add row alone
                // has no cost basis to show a P&L block against.
                if (!lots.some((l) => l.price_cents != null)) return null;
                const costBasisCents = lots.reduce((s, l) => s + (l.price_cents ?? 0) * l.quantity, 0);
                const mktValueCents = collectionFinishes.reduce((s, finish) => {
                  const finishLots = lots.filter((l) => l.card_type === finish);
                  const qty = finishLots.reduce((s2, l) => s2 + l.quantity, 0);
                  if (qty === 0) return s;
                  const tcgRaw = card?.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
                  const tcgDetail = tcgcsvPricesForFinish(tcgRaw ?? null, finish as TcgFinish);
                  const cents = tcgPrimaryCents(tcgDetail) ?? card?.tcgplayer_price_cents ?? null;
                  return cents != null ? s + cents * qty : s;
                }, 0);
                const plCents = mktValueCents - costBasisCents;
                const plPct = costBasisCents > 0 ? (plCents / costBasisCents) * 100 : null;
                const plPositive = plCents >= 0;
                return (
                  <div className="cd-pl-block">
                    <div className="cd-pl-col">
                      <span className="cd-pl-col-label">Cost Basis</span>
                      <span className="cd-pl-col-value">{fmtCents(costBasisCents)}</span>
                    </div>
                    <div className="cd-pl-col">
                      <span className="cd-pl-col-label">Mkt Value</span>
                      <span className="cd-pl-col-value cd-pl-col-value--mkt">
                        {mktValueCents > 0 ? fmtCents(mktValueCents) : "—"}
                      </span>
                    </div>
                    <div className="cd-pl-col">
                      <span className="cd-pl-col-label">Profit/Loss</span>
                      {mktValueCents > 0 && plPct != null ? (
                        <span className={`cd-pl-col-value cd-pl-col-value--${plPositive ? "up" : "down"}`}>
                          {plPositive ? "+" : ""}{plPct.toFixed(1)}%
                        </span>
                      ) : (
                        <span className="cd-pl-col-value">—</span>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Add controls (raw finish rows + the graded add row) are
                  collapsed behind one toggle by default (2026-07-21) —
                  owned lines below stay visible either way, so viewing
                  what's already in the collection never requires opening
                  the add UI first. */}
              <button
                type="button"
                className="cd-lot-add-btn cd-add-section-toggle"
                aria-expanded={showAddSection}
                onClick={() => setShowAddSection((v) => !v)}
              >
                {showAddSection ? "− Hide add section" : "+ Add to collection"}
              </button>

              {/* Non-graded: add controls (Quick Add + an optional price/date
                  disclosure per finish, matching the graded add row's
                  pattern — 2026-07-21, replacing the old two-button Quick
                  Add / Add with details pair) immediately followed by every
                  owned non-graded line, then graded: its own add row
                  followed by every owned graded line — each group's
                  add-and-review now lives together instead of splitting all
                  adds from all owned lines across the whole panel
                  (2026-07-21). */}
              <div className="cd-collection-subsection">
                <div className="cd-collection-subheading cd-collection-subheading--first">Holo</div>
                {showAddSection && (
                  <ul className="cd-collection-add-list">
                    {collectionFinishes.map((finish) => (
                      <li key={finish} className="cd-collection-row cd-collection-row--raw-add">
                        <button
                          type="button"
                          className="cd-graded-details-toggle"
                          aria-expanded={!!rawAddDetailsOpen[finish]}
                          onClick={() =>
                            setRawAddDetailsOpen((prev) => ({ ...prev, [finish]: !prev[finish] }))
                          }
                        >
                          {rawAddDetailsOpen[finish] ? "− Hide price & date" : "+ Add price & date (optional)"}
                        </button>
                        {rawAddDetailsOpen[finish] && (
                          <div className="cd-graded-add-details">
                            <input
                              type="number"
                              className="cd-lot-input cd-lot-input--price"
                              value={rawAddPrice[finish] ?? ""}
                              min={0}
                              max={MAX_LOT_PRICE_DOLLARS}
                              step="0.01"
                              onChange={(e) =>
                                setRawAddPrice((prev) => ({ ...prev, [finish]: e.target.value }))
                              }
                              aria-label={`Price paid for ${finish} (optional)`}
                              placeholder="Price (opt.)"
                            />
                            <input
                              type="date"
                              className="cd-lot-input cd-lot-input--date"
                              value={rawAddDate[finish] ?? new Date().toISOString().slice(0, 10)}
                              onChange={(e) =>
                                setRawAddDate((prev) => ({ ...prev, [finish]: e.target.value }))
                              }
                              aria-label={`Date acquired for ${finish}`}
                            />
                          </div>
                        )}
                        <CollectionQuantityStepper
                          quantity={cardId ? collectionQuantities.data?.[collectionKey(cardId, finish)] ?? 0 : 0}
                          finishLabel={finish}
                          disabled={quickAdjustLot.isPending || addLot.isPending}
                          hideStepperDropdown
                          quickAddLabel="Add Card"
                          onAdjust={(delta) => {
                            if (!cardId) return;
                            const trimmedPrice = (rawAddPrice[finish] ?? "").trim();
                            const resetAfterSave = () => {
                              setRawAddDetailsOpen((prev) => ({ ...prev, [finish]: false }));
                              setRawAddPrice((prev) => ({ ...prev, [finish]: "" }));
                              setRawAddDate((prev) => ({ ...prev, [finish]: new Date().toISOString().slice(0, 10) }));
                              setRawAddError((prev) => ({ ...prev, [finish]: null }));
                            };
                            if (trimmedPrice === "") {
                              // No price logged — same unpriced-lot-today
                              // mechanism as before, so this add is still a
                              // visible, deletable line item.
                              setRawAddError((prev) => ({ ...prev, [finish]: null }));
                              quickAdjustLot.mutate({ cardId, cardType: finish, delta });
                              return;
                            }
                            const priceDollars = parseFloat(trimmedPrice);
                            if (isNaN(priceDollars) || priceDollars < 0) {
                              setRawAddError((prev) => ({ ...prev, [finish]: "Enter a valid price." }));
                              return;
                            }
                            if (priceDollars > MAX_LOT_PRICE_DOLLARS) {
                              setRawAddError((prev) => ({
                                ...prev,
                                [finish]: `Price must be $${MAX_LOT_PRICE_DOLLARS.toLocaleString()} or less.`,
                              }));
                              return;
                            }
                            setRawAddError((prev) => ({ ...prev, [finish]: null }));
                            addLot.mutate(
                              {
                                card_type: finish,
                                quantity: delta,
                                price_cents: Math.round(priceDollars * 100),
                                acquired_at: rawAddDate[finish] || new Date().toISOString().slice(0, 10),
                              },
                              {
                                onSuccess: resetAfterSave,
                                onError: (err) =>
                                  setRawAddError((prev) => ({
                                    ...prev,
                                    [finish]: err instanceof Error ? err.message : "Failed to save. Try again.",
                                  })),
                              },
                            );
                          }}
                        />
                        {rawAddError[finish] && <span className="cd-lot-error">{rawAddError[finish]}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {(() => {
                  const ownedFinishes = collectionFinishes.filter((finish) => {
                    const qty = cardId ? collectionQuantities.data?.[collectionKey(cardId, finish)] ?? 0 : 0;
                    const hasLots = (collectionLots.data ?? []).some(
                      (l) => l.card_type === finish && l.grading_company == null,
                    );
                    return qty > 0 || hasLots;
                  });
                  if (ownedFinishes.length === 0 && ownedGraded.length === 0) {
                    return (
                      <p className="text-muted text-sm" style={{ margin: "8px 0 0" }}>
                        Nothing owned yet — add above.
                      </p>
                    );
                  }
                  if (ownedFinishes.length === 0) return null;
                  return (
                    <ul className="cd-collection-list">
                      {ownedFinishes.map((finish) => {
                        const finishLots = (collectionLots.data ?? []).filter(
                          (l) => l.card_type === finish && l.grading_company == null,
                        );
                        // Only priced lots count toward avg paid — an unpriced
                        // quick-add row (see useQuickAdjustLot) isn't a cost-basis
                        // entry, just a visible count of the day's plain adds.
                        const pricedLots = finishLots.filter((l) => l.price_cents != null);
                        const totalSpentCents = pricedLots.reduce((s, l) => s + (l.price_cents ?? 0) * l.quantity, 0);
                        const totalLotQty = pricedLots.reduce((s, l) => s + l.quantity, 0);
                        const avgPaidCents = totalLotQty > 0 ? Math.round(totalSpentCents / totalLotQty) : null;
                        const qty = cardId ? collectionQuantities.data?.[collectionKey(cardId, finish)] ?? 0 : 0;
                        // Owned units not represented by any lot row — e.g. adds
                        // made via a quantity-only path (dashboard grid stepper,
                        // mobile "Save to collection", legacy adds) that bumped
                        // the count without writing a lot. Surface them as a
                        // synthetic, reducible line so every owned copy is
                        // visible and manageable, not just the header count.
                        const loggedQty = finishLots.reduce((s, l) => s + l.quantity, 0);
                        const unloggedQty = Math.max(0, qty - loggedQty);

                        return (
                          <li key={finish} className="cd-collection-row cd-collection-row--lots">
                            <div className="cd-lot-finish-header">
                              <span className="cd-owned-qty tabular-nums">{qty} owned</span>
                            </div>
                            {(finishLots.length > 0 || unloggedQty > 0) && (
                              <ul className="cd-lot-list">
                                {unloggedQty > 0 && (
                                  <li className="cd-lot-row">
                                    <span className="cd-lot-qty">{unloggedQty}×</span>
                                    <span className="cd-lot-price-wrap text-muted">added without details</span>
                                    <span className="cd-lot-date" />
                                    <ReduceLotButton
                                      quantity={unloggedQty}
                                      itemLabel={`${finish} (no purchase details)`}
                                      onReduce={(amount) =>
                                        cardId && collectionAdjust.mutate({ cardId, cardType: finish, delta: -amount })
                                      }
                                      onDeleteAll={() =>
                                        cardId && collectionAdjust.mutate({ cardId, cardType: finish, delta: -unloggedQty })
                                      }
                                    />
                                  </li>
                                )}
                                {finishLots.map((lot) => (
                                  <li key={lot.id} className="cd-lot-row">
                                    <span className="cd-lot-qty">{lot.quantity}×</span>
                                    <EditLotPriceButton
                                      priceCents={lot.price_cents}
                                      itemLabel={`${finish} added ${fmtShortDate(lot.acquired_at)}`}
                                      onSave={(priceCents) => setLotPrice.mutate({ id: lot.id, priceCents })}
                                    >
                                      {lot.price_cents == null ? (
                                        <span className="cd-lot-price-wrap text-muted">no price logged</span>
                                      ) : (
                                        <span className="cd-lot-price-wrap">
                                          <span className="cd-lot-price-sym">$</span>
                                          <span className="cd-lot-price">{(lot.price_cents / 100).toFixed(2)}</span>
                                        </span>
                                      )}
                                    </EditLotPriceButton>
                                    <EditLotDateButton
                                      acquiredAt={lot.acquired_at}
                                      itemLabel={`${finish} added ${fmtShortDate(lot.acquired_at)}`}
                                      onSave={(acquiredAt) => setLotDate.mutate({ id: lot.id, acquiredAt })}
                                    >
                                      <span className="cd-lot-date">{fmtShortDate(lot.acquired_at)}</span>
                                    </EditLotDateButton>
                                    {lot.price_cents == null ? (
                                      <ReduceLotButton
                                        quantity={lot.quantity}
                                        itemLabel={`${finish} added ${fmtShortDate(lot.acquired_at)}`}
                                        onReduce={(amount) => reduceLot.mutate({ id: lot.id, amount })}
                                        onDeleteAll={() => reduceLot.mutate({ id: lot.id, amount: lot.quantity })}
                                      />
                                    ) : (
                                      <button
                                        type="button"
                                        className="cd-lot-delete"
                                        aria-label="Delete lot"
                                        onClick={() => deleteLot.mutate({ id: lot.id })}
                                      >
                                        ×
                                      </button>
                                    )}
                                  </li>
                                ))}
                                {avgPaidCents != null && (
                                  <li className="cd-lot-summary">
                                    <span>{totalLotQty} logged · avg paid {fmtCents(avgPaidCents)}</span>
                                  </li>
                                )}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  );
                })()}
              </div>

              <div className="cd-collection-subsection">
                {/* "Graded" label sits above the company/grade selects
                    (2026-07-21 — was inline with the selects), which stay on
                    their own row (never wrap, flex-grow to fill the column).
                    The old two-button Quick Add / Add with details pair is
                    gone: one "Save Graded Card" button always saves (with
                    price/date if the optional disclosure below is open and
                    filled, quantity-only otherwise), and price/date live
                    behind a plain-text disclosure toggle instead of a second
                    button. */}
                <div className="cd-collection-subheading">Graded</div>
                {showAddSection && (
                <>
                <div className="cd-graded-add-selects">
                  <select
                    className="cd-lot-input"
                    value={gradedAddCompany}
                    onChange={(e) => setGradedAddCompany(e.target.value)}
                    aria-label="Grading company"
                  >
                    {GRADING_COMPANIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <select
                    className="cd-lot-input"
                    value={gradedAddGrade}
                    onChange={(e) => setGradedAddGrade(e.target.value)}
                    aria-label="Grade"
                  >
                    {GRADE_OPTIONS.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </div>
                <button
                  type="button"
                  className="cd-graded-details-toggle"
                  aria-expanded={showAddGradedForm}
                  onClick={() => setShowAddGradedForm((v) => !v)}
                >
                  {showAddGradedForm ? "− Hide price & date" : "+ Add price & date (optional)"}
                </button>
                {showAddGradedForm && (
                  <div className="cd-graded-add-details">
                    <input
                      type="number"
                      className="cd-lot-input cd-lot-input--price"
                      value={gradedAddPrice}
                      min={0}
                      max={MAX_LOT_PRICE_DOLLARS}
                      step="0.01"
                      onChange={(e) => setGradedAddPrice(e.target.value)}
                      aria-label="Price paid (optional)"
                      placeholder="Price (opt.)"
                    />
                    <input
                      type="date"
                      className="cd-lot-input cd-lot-input--date"
                      value={gradedAddDate}
                      onChange={(e) => setGradedAddDate(e.target.value)}
                      aria-label="Date acquired"
                    />
                  </div>
                )}
                <button
                  type="button"
                  className="collection-stepper-quickadd-btn cd-graded-save-btn"
                  disabled={quickAdjustLot.isPending || addLot.isPending}
                  onClick={() => {
                    if (!cardId) return;
                    const resetAfterSave = () => {
                      setShowAddGradedForm(false);
                      setGradedAddPrice("");
                      setGradedAddDate(new Date().toISOString().slice(0, 10));
                      setGradedAddError(null);
                    };
                    const onError = (err: unknown) =>
                      setGradedAddError(err instanceof Error ? err.message : "Failed to save. Try again.");
                    const trimmedPrice = gradedAddPrice.trim();
                    if (trimmedPrice === "") {
                      // No price logged — quantity-only, via the same
                      // unpriced-lot-today mechanism as the raw finish
                      // steppers, so this add is still a visible, deletable
                      // line item (no stepper exists here to adjust it later).
                      setGradedAddError(null);
                      quickAdjustLot.mutate(
                        {
                          cardId,
                          cardType: "Normal",
                          delta: 1,
                          gradingCompany: gradedAddCompany,
                          grade: gradedAddGrade,
                        },
                        { onSuccess: resetAfterSave, onError },
                      );
                      return;
                    }
                    const priceDollars = parseFloat(trimmedPrice);
                    if (isNaN(priceDollars) || priceDollars < 0) {
                      setGradedAddError("Enter a valid price.");
                      return;
                    }
                    if (priceDollars > MAX_LOT_PRICE_DOLLARS) {
                      setGradedAddError(`Price must be $${MAX_LOT_PRICE_DOLLARS.toLocaleString()} or less.`);
                      return;
                    }
                    setGradedAddError(null);
                    // A priced add is a lot (cost-basis row) — addLot's
                    // grading_company/grade path bumps the graded holding
                    // via graded_collection_adjust_quantity in the same
                    // transaction as the lot insert.
                    addLot.mutate(
                      {
                        card_type: "Normal",
                        quantity: 1,
                        price_cents: Math.round(priceDollars * 100),
                        acquired_at: gradedAddDate,
                        grading_company: gradedAddCompany,
                        grade: gradedAddGrade,
                      },
                      { onSuccess: resetAfterSave, onError },
                    );
                  }}
                >
                  Save Graded Card
                </button>
                {gradedAddError && <span className="cd-lot-error">{gradedAddError}</span>}
                </>
                )}
                {ownedGraded.length > 0 && (
                  <ul className="cd-collection-list">
                    {ownedGraded.map(({ company, grade, quantity }) => {
                        const holdingLots = (collectionLots.data ?? []).filter(
                          (l) => l.grading_company === company && l.grade === grade,
                        );
                        // Same un-lotted-quantity reconciliation as the raw
                        // finish rows above — a graded copy added quantity-only
                        // still gets a visible, reducible line.
                        const loggedQty = holdingLots.reduce((s, l) => s + l.quantity, 0);
                        const unloggedQty = Math.max(0, quantity - loggedQty);
                        return (
                          <li
                            key={`${company}-${grade}`}
                            className="cd-collection-row cd-collection-row--lots cd-graded-holding-row"
                          >
                            <div className="cd-lot-finish-header">
                              <span className={`cd-grader-badge cd-grader-badge--${company.toLowerCase()}`}>
                                {company}
                              </span>
                              <span className="tabular-nums">{grade}</span>
                              <span className="cd-owned-qty tabular-nums">{quantity} owned</span>
                            </div>
                            {(holdingLots.length > 0 || unloggedQty > 0) && (
                              <ul className="cd-lot-list">
                                {unloggedQty > 0 && (
                                  <li className="cd-lot-row">
                                    <span className="cd-lot-qty">{unloggedQty}×</span>
                                    <span className="cd-lot-price-wrap text-muted">added without details</span>
                                    <span className="cd-lot-date" />
                                    <ReduceLotButton
                                      quantity={unloggedQty}
                                      itemLabel={`${company} ${grade} (no purchase details)`}
                                      onReduce={(amount) =>
                                        cardId && gradedAdjust.mutate({ cardId, company, grade, delta: -amount })
                                      }
                                      onDeleteAll={() =>
                                        cardId && gradedAdjust.mutate({ cardId, company, grade, delta: -unloggedQty })
                                      }
                                    />
                                  </li>
                                )}
                                {holdingLots.map((lot) => (
                                  <li key={lot.id} className="cd-lot-row">
                                    <span className="cd-lot-qty">{lot.quantity}×</span>
                                    <EditLotPriceButton
                                      priceCents={lot.price_cents}
                                      itemLabel={`${company} ${grade} added ${fmtShortDate(lot.acquired_at)}`}
                                      onSave={(priceCents) => setLotPrice.mutate({ id: lot.id, priceCents })}
                                    >
                                      {lot.price_cents == null ? (
                                        <span className="cd-lot-price-wrap text-muted">no price logged</span>
                                      ) : (
                                        <span className="cd-lot-price-wrap">
                                          <span className="cd-lot-price-sym">$</span>
                                          <span className="cd-lot-price">{(lot.price_cents / 100).toFixed(2)}</span>
                                        </span>
                                      )}
                                    </EditLotPriceButton>
                                    <EditLotDateButton
                                      acquiredAt={lot.acquired_at}
                                      itemLabel={`${company} ${grade} added ${fmtShortDate(lot.acquired_at)}`}
                                      onSave={(acquiredAt) => setLotDate.mutate({ id: lot.id, acquiredAt })}
                                    >
                                      <span className="cd-lot-date">{fmtShortDate(lot.acquired_at)}</span>
                                    </EditLotDateButton>
                                    {lot.price_cents == null ? (
                                      <ReduceLotButton
                                        quantity={lot.quantity}
                                        itemLabel={`${company} ${grade} added ${fmtShortDate(lot.acquired_at)}`}
                                        onReduce={(amount) => reduceLot.mutate({ id: lot.id, amount })}
                                        onDeleteAll={() => reduceLot.mutate({ id: lot.id, amount: lot.quantity })}
                                      />
                                    ) : (
                                      <button
                                        type="button"
                                        className="cd-lot-delete"
                                        aria-label="Delete lot"
                                        onClick={() => deleteLot.mutate({ id: lot.id })}
                                      >
                                        ×
                                      </button>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                )}
              </div>
            </div>
          )}

          {/* Set completion */}
          {setCompletionStats && card?.card_set && (
            <div className="cd-set-completion">
              <div className="cd-set-completion-head">
                <span className="cd-collection-heading">Set Completion</span>
                <span className="cd-set-completion-fraction">
                  {setCompletionStats.owned}/{setCompletionStats.total}
                </span>
              </div>
              <div className="cd-set-completion-bar">
                <div
                  className="cd-set-completion-fill"
                  style={{
                    width: `${((setCompletionStats.owned / setCompletionStats.total) * 100).toFixed(1)}%`,
                  }}
                />
              </div>
              <p className="cd-set-completion-sub">
                {card.card_set} · {((setCompletionStats.owned / setCompletionStats.total) * 100).toFixed(1)}% complete
              </p>
              {setCompletionStats.chips.length > 0 && (
                <div className="cd-set-completion-chips">
                  {setCompletionStats.chips.map(({ label, count }) => (
                    <span key={label} className="cd-set-completion-chip">
                      <span className="cd-set-completion-chip-count">{count}</span>
                      <span className="cd-set-completion-chip-label">{label}</span>
                    </span>
                  ))}
                </div>
              )}
              {historyAllowed && setTop3Rows.length > 0 && (
                <div className="cd-set-top3">
                  <span className="cd-set-top3-label">{setTop3Label}</span>
                  <ul className="cd-set-top3-list">
                    {setTop3Rows.map((r) => (
                      <li key={r.id}>
                        <Link to={`/card/${r.id}`} className="cd-set-top3-link">
                          <CardImage
                            imageUrl={r.image_url}
                            name={r.name}
                            seed={r.id}
                            imgClassName="cd-set-top3-img"
                            wrapperClassName="db-grad-art--set-top3"
                            iniClassName="db-grad-art-ini--set-top3"
                          />
                          <span className="cd-set-top3-info">
                            <span className="cd-set-top3-name">{r.name}</span>
                            <span className="cd-set-top3-number">
                              {formatCardNumberDisplay(r.card_number)}
                            </span>
                          </span>
                          <span className="cd-set-top3-price">
                            {fmtCents(r.tcgplayer_price_cents)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <Link
                to={buildSetCompletionPath(card.series, card.card_set)}
                className="cd-set-completion-link"
              >
                View full set checklist →
              </Link>
            </div>
          )}

          {/* Artist meta */}
          {!cardLoading && card && card.artist && (
            <p className="cd-card-meta">
              <span className="cd-meta-label">Artist</span>{" "}{card.artist}
            </p>
          )}
          {!cardLoading && lastIngestAt && (
            <p className="cd-card-meta" style={{ marginTop: "0.2rem" }}>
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
                  {card.series && <span className="cd-tag">{card.series}</span>}
                  {card.card_set && (
                    <Link
                      to={buildSetCompletionPath(card.series, card.card_set)}
                      className="cd-tag"
                      title="View set completion"
                    >
                      {stripSetCodePrefix(card.card_set)}
                    </Link>
                  )}
                  {isSealedProduct(card) ? (
                    <span className="cd-tag">Sealed Product</span>
                  ) : (
                    card.card_number && <span className="cd-tag">{formatCardNumberDisplay(card.card_number)}</span>
                  )}
                  {(() => {
                    const releaseOrdinal = parseSetReleaseOrdinal(card.card_set);
                    return releaseOrdinal != null ? (
                      <span className="cd-tag">{ordinal(releaseOrdinal)} release in set</span>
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
                <div className="cd-meta-grid-cell cd-meta-grid-cell--msrp">
                  <span className="cd-meta-grid-label">MSRP</span>
                  <span className="cd-meta-grid-value">{fmtCents(card.retail_price_cents)}</span>
                </div>
              )}
            </div>
          )}

          {/* ── Pricing (Market Overview) — shared with public pages ── */}
          <CardPricingPanel
            card={card}
            cardLoading={cardLoading}
            soldLoading={soldLoading}
            soldByFinish={soldByFinish}
            activeFinishes={activeFinishes}
            soldJustUpdated={soldJustUpdated}
          >

          {/* ── Sales velocity stats ─────────────────────────────────────── */}
          {velocity && velocity.d90 > 0 && (
            <>
              <div className="cd-stats-row">
                <div className="cd-stat-box">
                  <span className="cd-stat-value">{velocity.d7}</span>
                  <span className="cd-stat-label"><span className="cd-stat-days-num">7</span>-Day Sales</span>
                  <span className="cd-stat-sub">observed</span>
                </div>
                <div className="cd-stat-box">
                  <span className="cd-stat-value">{velocity.d30}</span>
                  <span className="cd-stat-label"><span className="cd-stat-days-num">30</span>-Day Sales</span>
                  {velocity.d30 >= 5 && <span className="cd-stat-badge">● Liquid</span>}
                </div>
                <div className="cd-stat-box">
                  <span className="cd-stat-value">{velocity.d90}</span>
                  <span className="cd-stat-label"><span className="cd-stat-days-num">90</span>-Day Sales</span>
                  <span className="cd-stat-sub">~{(velocity.d90 / 90).toFixed(1)} / day</span>
                </div>
              </div>
              {velocity.d30 >= 5 && (
                <p className="cd-stats-footnote">
                  ● Liquid means 5 or more sales in the last 30 days — easy to buy or sell at the going price.
                </p>
              )}
            </>
          )}

          {cardId && historyAllowed && (
            <Suspense fallback={null}>
              <PriceHistoryChart cardId={cardId} hasGradedData={gradedSummaries.length > 0} />
            </Suspense>
          )}
          {cardId && tierReady && !historyAllowed && (
            <p className="text-muted text-sm" style={{ padding: "0.5rem 1rem", margin: 0 }}>
              Price history charts are a paid feature.{" "}
              {sessionUserId ? (
                <Link to="/billing" className="header-nav-link">Upgrade →</Link>
              ) : (
                <Link to={signInHref} className="header-nav-link">Sign in →</Link>
              )}
            </p>
          )}

          </CardPricingPanel>

          {/* Price alerts (POST-04) — moved into the right column (2026-07-21)
              so it sits beside the pricing data it acts on, instead of being
              buried below Collection/Set Completion in the narrow left rail.
              Paired with the owner-count stat (2026-07-21) so the row isn't
              just a lone alerts form spanning the full column width. */}
          <div className="cd-section-row">
          {activeFinishes.length > 0 && (
            <div className="cd-section cd-section-row-item">
              <div className="cd-section-head">
                <h3>Price Alerts</h3>
                <Link to="/alerts" className="header-nav-link text-sm">
                  View all alerts →
                </Link>
              </div>
              <div className="cd-alerts-body">

              {sessionUserId && (
                <div className="cd-alert-email-row">
                  <p className="text-muted text-sm" style={{ margin: 0 }}>
                    Alerts are sent to <strong>{session?.user?.email ?? "—"}</strong>.{" "}
                    {/* Changing this here would also change the user's login
                        email — that's an account-level change, not an
                        alert-panel one. Send them to the (not-yet-built)
                        settings panel instead of editing it inline. */}
                    <Link to="/settings" className="cd-alert-email-link">
                      Manage notification email
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12h14" /><path d="M13 6l6 6-6 6" />
                      </svg>
                    </Link>
                  </p>
                </div>
              )}

              {cardAlerts.length > 0 && (
                <ul className="cd-collection-list">
                  {cardAlerts.map((a) => (
                    <li key={a.id} className="cd-lot-row">
                      <span className="cd-collection-finish">
                        {a.grading_company != null
                          ? `${a.grading_company} ${a.grade}`
                          : a.card_type === "Reverse Holo"
                          ? "Rev. Holo"
                          : a.card_type}
                      </span>
                      <span>
                        {a.alert_kind === "hot_mover_enter"
                          ? "enters Hot 24"
                          : `${
                            a.alert_kind === "sold_above" || a.alert_kind === "graded_sold_above"
                              ? "sold ≥ "
                              : "sold ≤ "
                          }${fmtCents(a.threshold_cents)}`}
                      </span>
                      <span className="cd-alert-last-triggered text-muted">
                        {a.last_triggered_at
                          ? `Triggered ${formatRelativeAgo(a.last_triggered_at)}`
                          : "Not triggered yet"}
                      </span>
                      <button
                        type="button"
                        className="cd-lot-delete"
                        aria-label="Delete alert"
                        onClick={() => deleteAlert.mutate({ alertId: a.id })}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {tierReady && !alertsAllowed ? (
                <p className="text-muted text-sm" style={{ margin: 0 }}>
                  {sessionUserId ? (
                    <>
                      Price alerts are a paid feature.{" "}
                      <Link to="/billing" className="header-nav-link">Upgrade →</Link>
                    </>
                  ) : (
                    <>
                      Sign in to set price alerts.{" "}
                      <Link to={signInHref} className="header-nav-link">Sign in →</Link>
                    </>
                  )}
                </p>
              ) : alertFinish == null ? (
                <button
                  type="button"
                  className="cd-lot-add-btn"
                  onClick={() => {
                    const finish = activeFinishes[0];
                    setAlertFinish(finish);
                    setAlertMode("dollar");
                    const cents = finish ? currentTcgCentsForAlertFinish(finish) : null;
                    setAlertThreshold(cents != null ? (cents / 100).toFixed(2) : "");
                    setAlertError(null);
                    setTimeout(() => alertThresholdRef.current?.focus(), 50);
                  }}
                >
                  + Add alert
                </button>
              ) : (
                <form
                  className="cd-lot-form cd-alert-sentence"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!alertFinish) {
                      setAlertError("Select a finish.");
                      return;
                    }
                    // Graded scope options encode as "graded::PSA::10" — those
                    // submit the graded alert kind with a 'Normal' card_type
                    // placeholder (graded alerts are card-level, like
                    // hot_mover_enter; see migration 20260725000000).
                    const gradedParts = alertFinish.startsWith("graded::")
                      ? alertFinish.split("::")
                      : null;
                    let thresholdCents: number;
                    if (alertMode === "percent") {
                      const pct = parseFloat(alertThreshold);
                      const baseCents = currentTcgCentsForAlertFinish(alertFinish);
                      if (baseCents == null) {
                        setAlertError("No current TCG price available to compute a percent threshold.");
                        return;
                      }
                      if (isNaN(pct) || pct <= 0) {
                        setAlertError("Enter a valid percent.");
                        return;
                      }
                      const sign = alertKind === "sold_below" ? -1 : 1;
                      thresholdCents = Math.round(baseCents * (1 + (sign * pct) / 100));
                      if (thresholdCents <= 0) {
                        setAlertError("That percent drop would go to $0 or below — enter a smaller percent.");
                        return;
                      }
                    } else {
                      const priceDollars = parseFloat(alertThreshold);
                      if (isNaN(priceDollars) || priceDollars <= 0) {
                        setAlertError("Enter a valid threshold price.");
                        return;
                      }
                      thresholdCents = Math.round(priceDollars * 100);
                    }
                    setAlertError(null);
                    createAlert.mutate(
                      {
                        cardId: cardId!,
                        cardType: gradedParts ? "Normal" : alertFinish,
                        alertKind: gradedParts
                          ? (alertKind === "sold_above" ? "graded_sold_above" : "graded_sold_below")
                          : alertKind,
                        thresholdCents,
                        gradingCompany: gradedParts?.[1],
                        grade: gradedParts?.[2],
                      },
                      {
                        onSuccess: () => {
                          setAlertFinish(null);
                          setAlertThreshold("");
                          setAlertMode("dollar");
                          setAlertError(null);
                        },
                        onError: (err) => {
                          setAlertError(err instanceof Error ? err.message : "Failed to save. Try again.");
                        },
                      },
                    );
                  }}
                >
                  <span className="cd-alert-sentence-text">Alert me when</span>
                  <select
                    className="cd-lot-input"
                    value={alertFinish}
                    onChange={(e) => {
                      const finish = e.target.value;
                      setAlertFinish(finish);
                      if (alertMode === "dollar") {
                        const cents = currentTcgCentsForAlertFinish(finish);
                        setAlertThreshold(cents != null ? (cents / 100).toFixed(2) : "");
                      }
                    }}
                    aria-label="Finish or grade"
                  >
                    {activeFinishes.map((finish) => (
                      <option key={finish} value={finish}>
                        {finish === "Reverse Holo" ? "Rev. Holo" : finish}
                      </option>
                    ))}
                    {/* Grades with price data (graded-cards Phase 3) —
                        alertable only when a summary exists to evaluate. */}
                    {gradedSummaries.map((g) => (
                      <option
                        key={`graded::${g.grading_company}::${g.grade}`}
                        value={`graded::${g.grading_company}::${g.grade}`}
                      >
                        {g.grading_company} {g.grade}
                      </option>
                    ))}
                  </select>
                  <span className="cd-alert-sentence-text">sold price</span>
                  <select
                    className="cd-lot-input"
                    value={alertKind}
                    onChange={(e) => setAlertKind(e.target.value as AlertKind)}
                    aria-label="Direction"
                  >
                    <option value="sold_above">rises to</option>
                    <option value="sold_below">drops to</option>
                  </select>
                  {!alertFinish.startsWith("graded::") && (
                    <div className="cd-alert-mode-toggle" role="group" aria-label="Threshold unit">
                      <button
                        type="button"
                        className={`cd-alert-mode-btn${alertMode === "dollar" ? " cd-alert-mode-btn--active" : ""}`}
                        onClick={() => {
                          setAlertMode("dollar");
                          const cents = currentTcgCentsForAlertFinish(alertFinish);
                          setAlertThreshold(cents != null ? (cents / 100).toFixed(2) : "");
                        }}
                      >
                        $
                      </button>
                      <button
                        type="button"
                        className={`cd-alert-mode-btn${alertMode === "percent" ? " cd-alert-mode-btn--active" : ""}`}
                        onClick={() => {
                          setAlertMode("percent");
                          setAlertThreshold("");
                        }}
                      >
                        %
                      </button>
                    </div>
                  )}
                  <input
                    ref={alertThresholdRef}
                    type="number"
                    className="cd-lot-input cd-lot-input--price"
                    value={alertThreshold}
                    min={alertMode === "percent" ? 0.1 : 0.01}
                    step={alertMode === "percent" ? "0.1" : "0.01"}
                    onChange={(e) => setAlertThreshold(e.target.value)}
                    aria-label={alertMode === "percent" ? "Threshold percent" : "Threshold price"}
                    placeholder={alertMode === "percent" ? "%" : "Price"}
                  />
                  <button type="submit" className="cd-lot-save" disabled={createAlert.isPending}>
                    {createAlert.isPending ? "…" : "Save"}
                  </button>
                  <button
                    type="button"
                    className="cd-lot-cancel"
                    onClick={() => {
                      setAlertFinish(null);
                      setAlertMode("dollar");
                      setAlertError(null);
                    }}
                  >
                    Cancel
                  </button>
                  {alertError && <span className="cd-lot-error">{alertError}</span>}
                </form>
              )}
              </div>
            </div>
          )}

          {/* Owned by Collectors — aggregate count across all users' raw +
              graded holdings (card_owner_count RPC; user_collection_cards/
              user_graded_cards are owner-only RLS, so this has to be a
              SECURITY DEFINER aggregate rather than a client-side count). */}
          {!cardLoading && card && (
            <div className="cd-section cd-section-row-item cd-owner-count-section">
              <div className="cd-section-head">
                <h3>Owned by Collectors</h3>
              </div>
              <div className="cd-alerts-body cd-owner-count-body">
                {ownerCount.isLoading ? (
                  <div className="skeleton-block" style={{ width: "60%", height: 28, borderRadius: 4 }} />
                ) : (
                  <>
                    <span className="cd-owner-count-value">
                      {(ownerCount.data ?? 0).toLocaleString()}
                    </span>
                    <span className="cd-owner-count-label">
                      {ownerCount.data === 1 ? "collector owns" : "collectors own"} this card
                    </span>
                  </>
                )}
              </div>
            </div>
          )}
          </div>

          {/* ── Graded Prices (per-grade PPT aggregates) ─────────────────── */}
          {tierReady && !gradedAllowed && (
            <div className="cd-section">
              <div className="cd-section-head">
                <h3>Graded Prices (eBay sold)</h3>
              </div>
              <div style={{ padding: "1rem", textAlign: "center" }}>
                <p className="text-muted" style={{ marginBottom: "0.5rem" }}>
                  Per-grade eBay sold prices (PSA / CGC / BGS / SGC) are a paid feature.
                </p>
                {sessionUserId ? (
                  <Link to="/billing" className="header-nav-link">
                    Upgrade →
                  </Link>
                ) : (
                  <Link to={signInHref} className="header-nav-link">
                    Sign in →
                  </Link>
                )}
              </div>
            </div>
          )}
          {gradedAllowed && gradedSummaries.length > 0 && (() => {
            const newestUpdate = gradedSummaries.reduce<string | null>(
              (acc, r) => (acc == null || r.updated_at > acc ? r.updated_at : acc),
              null,
            );
            const GRADED_PREVIEW_COUNT = 5;
            const visibleGraded = showAllGraded
              ? gradedSummaries
              : gradedSummaries.slice(0, GRADED_PREVIEW_COUNT);
            const hiddenGradedCount = gradedSummaries.length - visibleGraded.length;
            return (
              <div className="cd-section">
                <div className="cd-section-head">
                  <h3>Graded Prices (eBay sold)</h3>
                  <span className="text-muted text-sm">
                    {newestUpdate ? `as of ${formatRelativeAgo(newestUpdate)}` : ""}
                  </span>
                </div>
                <table className="market-pricing-table cd-market-table graded-comps-table">
                  <thead>
                    <tr>
                      <th scope="col">Grader</th>
                      <th scope="col">Grade</th>
                      <th scope="col" style={{ textAlign: "right" }}>Market</th>
                      <th scope="col" style={{ textAlign: "right" }}>Median</th>
                      <th scope="col" style={{ textAlign: "right" }}>Avg</th>
                      <th scope="col" style={{ textAlign: "right" }}>Range</th>
                      <th scope="col" style={{ textAlign: "right" }}>Sales</th>
                      <th scope="col" style={{ textAlign: "right" }}>Trend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleGraded.map((r) => (
                      <tr key={`${r.grading_company}-${r.grade}`}>
                        <td>
                          <span className={`cd-grader-badge cd-grader-badge--${r.grading_company.toLowerCase()}`}>
                            {r.grading_company}
                          </span>
                        </td>
                        <td className="tabular-nums">{r.grade}</td>
                        <td className="tabular-nums" style={{ textAlign: "right" }}>
                          {fmtCents(gradedDisplayPriceCents(r))}
                          {r.smart_price_cents != null && r.smart_price_confidence === "low" && (
                            <span
                              className="text-muted"
                              title="Low-confidence market estimate (thin recent sales)"
                              style={{ cursor: "help" }}
                            >
                              {" "}◦
                            </span>
                          )}
                        </td>
                        <td className="tabular-nums text-muted" style={{ textAlign: "right" }}>
                          {fmtCents(r.median_price_cents)}
                        </td>
                        <td className="tabular-nums text-muted" style={{ textAlign: "right" }}>
                          {fmtCents(r.average_price_cents)}
                        </td>
                        <td className="tabular-nums text-muted text-sm" style={{ textAlign: "right" }}>
                          {r.min_price_cents != null && r.max_price_cents != null
                            ? `${fmtCents(r.min_price_cents)}–${fmtCents(r.max_price_cents)}`
                            : "—"}
                        </td>
                        <td className="tabular-nums" style={{ textAlign: "right" }}>{r.sale_count}</td>
                        <td style={{ textAlign: "right" }}>
                          {r.market_trend === "up" ? "↑" : r.market_trend === "down" ? "↓" : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {gradedSummaries.length > GRADED_PREVIEW_COUNT && (
                  <p style={{ padding: "0 1rem 0.5rem", margin: 0 }}>
                    <button type="button" className="secondary" onClick={() => setShowAllGraded((v) => !v)}>
                      {showAllGraded ? "Show less" : `View more (${hiddenGradedCount} more)`}
                    </button>
                  </p>
                )}
                <p className="text-muted text-sm" style={{ padding: "0 1rem 0.75rem", margin: 0 }}>
                  Per-grade eBay sold aggregates via PokemonPriceTracker. Market is a
                  filtered recent-sales estimate; ◦ marks low confidence.
                </p>
              </div>
            );
          })()}

          {/* ── Active eBay Listings — flat list ────────────────────────── */}
          <div className="cd-section" aria-busy={binLoading || undefined}>
            <div className="cd-section-head">
              <h3>Active eBay Listings</h3>
              {!binLoading && fetchedMeta && (() => {
                const count = allLinkedBinSamples(activeFinishes, binObservations, binByFinish).length;
                return <span className="text-muted text-sm">{count} listing{count !== 1 ? "s" : ""}</span>;
              })()}
            </div>

            {binShowSkeleton && (
              <p className="text-muted text-sm" aria-live="polite" style={{ padding: "0.75rem 1rem", margin: 0 }}>
                Fetching Buy It Now listings from eBay…
              </p>
            )}

            {!binShowSkeleton && binError && (
              <p className="error" style={{ padding: "0.75rem 1rem", margin: 0 }}>
                {binError}{" "}
                <button type="button" className="secondary" onClick={() => void fetchBinComps()}>
                  Retry
                </button>
              </p>
            )}

            {!sessionUserId && !binShowSkeleton && !fetchedMeta && !binError && (
              <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>
                No stored listings yet.{" "}
                <Link to={signInHref} className="header-nav-link">
                  Sign in →
                </Link>{" "}
                to fetch live listings from eBay.
              </p>
            )}

            {!binShowSkeleton && fetchedMeta && (
              <div className="card-detail-section-busy-wrap">
                {binShowOverlay && (
                  <div className="card-detail-section-busy-overlay" aria-live="polite" role="status">
                    <div className="card-detail-refresh-spinner" aria-hidden />
                    <span className="card-detail-section-busy-label">Updating listings…</span>
                  </div>
                )}
                {cachedNotice && (
                  <p className="text-muted text-sm" role="status" style={{ padding: "0.5rem 1rem 0", margin: 0 }}>
                    {cachedNotice}
                  </p>
                )}
                {activeFinishes.length === 0 ? (
                  <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>
                    No TCGplayer-priced finishes — Buy It Now listings are not fetched for this card.
                  </p>
                ) : (() => {
                  const samples = allLinkedBinSamples(activeFinishes, binObservations, binByFinish);
                  return samples.length === 0 ? (
                    <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>
                      No active listings found.
                    </p>
                  ) : (
                    <div className="cd-bin-list">
                      {samples.map((s, idx) => (
                        <div key={`${s.href}-${idx}`} className="cd-bin-row">
                          <div className="cd-bin-row-left">
                            <span className="cd-bin-row-title">{s.title}</span>
                            <span className="cd-bin-row-sub">{s.finish}</span>
                          </div>
                          <div className="cd-bin-row-right">
                            <span className="cd-bin-row-price">{fmtCents(s.price_cents)}</span>
                            <a
                              href={s.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="cd-bin-row-link"
                            >
                              View on eBay →
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
                <p className="text-muted text-sm" style={{ padding: "0.5rem 1rem 0.75rem", margin: 0 }}>
                  As of{" "}
                  {fetchedMeta.fetchedAt
                    ? formatRelativeAgo(fetchedMeta.fetchedAt)
                    : "—"}
                </p>
              </div>
            )}
          </div>

          <div style={{ height: "2rem" }} />
        </div>
      </div>

      {/* ── Sticky mobile "Save to collection" CTA — hidden on wider viewports
          via CSS (.cd-sticky-cta). A quick-add shortcut for the primary
          finish; the full per-finish steppers live in the collection panel
          above for anyone who wants more control. ─────────────────────── */}
      {!cardLoading && card && primaryFinish && (
        <div className="cd-sticky-cta">
          <button
            type="button"
            className="cd-sticky-cta-btn"
            onClick={handleSaveToCollection}
            disabled={collectionAdjust.isPending}
          >
            {collectionAdjust.isPending ? "Saving…" : "Save to collection"}
          </button>
        </div>
      )}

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
