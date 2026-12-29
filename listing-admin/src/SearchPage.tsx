import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { Theme } from "./theme";
import {
  EMPTY_POKEMON_CARD_FILTERS,
  SEALED_DEFAULT_SORT,
  fetchPokemonDashboardGrid,
  fetchSealedDashboardGrid,
  type CardSortOption,
  type DashboardGridQueryResult,
  type SealedSortOption,
  type PokemonCardImageRow,
} from "./pokemonDashboardGridFetch";
import { SEALED_CATEGORY_TABS, type SealedHotTab } from "./catalogFilters";
import { seriesValuesForGroup } from "./seriesGroups";
import { parseCardSearchQuery, hasNumberTerm } from "./cardSearchQuery";
import { formatCardNumberDisplay } from "./catalogTile";
import { setDisplayName } from "./setKinds";
import { setPath } from "./setPath";
import { openFeedback } from "./feedback";
import { useCardRarities } from "./cardRarities";
import { logZeroResultSearch } from "./searchTelemetry";
import { useSearchLadder } from "./useSearchLadder";
import SearchSuggestionNotice from "./SearchSuggestionNotice";
import { isCoarsePointer, resultsScrollBehavior, wantsScrollToResults } from "./searchScroll";
import { SearchField } from "./SearchCombobox";
import {
  FilterSheet,
  countFilters,
  filterChips,
  countLabel,
  type CatalogFilters,
  type FilterSection,
} from "./FilterSheet";
import { ownedTakenOut } from "./fillEmptyPages";
import { OwnedLoadError } from "./OwnedLoadError";
import { ProductTile } from "./ProductTile";
import { useOwnedStepper } from "./useOwnedStepper";
import { useSetsDirectory } from "./useSetsDirectory";
import { useNewestSetName, useOwnedIds, useSetBoxes, useSetCards } from "./useSetData";
import {
  Btn,
  Chip,
  ChipRow,
  ErrorState,
  EmptyState,
  FilterButton,
  Hero,
  Note,
  Page,
  SectionHead,
  Shelf,
  SkeletonTiles,
  SortBar,
  TileGrid,
  type SortDir,
  type SortOption,
} from "./ui";
import "./search.css";

type Props = {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

/** One "Show more" step. */
const STEP = 24;
/** PostgREST returns at most 1,000 rows. */
const MAX_STEPS = 40;
/** "Missing" can come back empty because everything read is owned: read this many more steps at once… */
const EMPTY_STEPS = 5;
/** …without being asked, up to this step. Then there is a Show more button. */
const AUTO_STEPS = 11;

/** What a section read: `more` = there is more to read, `allOwned` = every row read is owned. */
function reading(data: DashboardGridQueryResult | undefined, page: number) {
  const fetched = data?.fetched ?? data?.rows.length ?? 0;
  return {
    more: fetched < (data?.total ?? 0) && fetched >= page * STEP,
    allOwned: data?.rows.length === 0 && ownedTakenOut(data),
  };
}
const nextStep = (page: number, allOwned: boolean) => Math.min(MAX_STEPS, page + (allOwned ? EMPTY_STEPS : 1));

// How long after a header pick the scroll-to-results latch may still
// re-assert once the data lands. Bounded so a very slow response can never
// scroll the page long after the user stopped expecting it.
const SCROLL_REASSERT_WINDOW_MS = 8000;

// ── URL-param coercers: an unknown value falls back to the default, so old
// links and hand-edited URLs keep working.
const CARD_SORTS: ReadonlySet<string> = new Set<CardSortOption>([
  "name_asc", "name_desc", "price_low", "price_high", "card_number_asc", "card_number_desc", "relevance",
]);
const coerceCardSort = (v: string | null): CardSortOption =>
  v && CARD_SORTS.has(v) ? (v as CardSortOption) : "relevance";
const SEALED_SORTS: ReadonlySet<string> = new Set<SealedSortOption>([
  "release_old", "release_new", "price_low", "price_high",
]);
const coerceSealedSort = (v: string | null): SealedSortOption =>
  v && SEALED_SORTS.has(v) ? (v as SealedSortOption) : SEALED_DEFAULT_SORT;
const SEALED_CATS: ReadonlySet<string> = new Set(SEALED_CATEGORY_TABS.map((t) => t.key));
const coerceSealedCat = (v: string | null): SealedHotTab =>
  v && SEALED_CATS.has(v) ? (v as SealedHotTab) : "all";
const coercePage = (v: string | null): number => {
  const n = v ? parseInt(v, 10) : 1;
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_STEPS) : 1;
};

type CardKey = "number" | "price" | "name" | "relevance";
const CARD_SORT_OPTIONS: SortOption<CardKey>[] = [
  { value: "number", label: "Card #" },
  { value: "price", label: "Price", defaultDir: "desc" },
  { value: "name", label: "Name" },
];
const cardSortParts = (sort: CardSortOption): { key: CardKey; dir: SortDir } => {
  if (sort === "price_high") return { key: "price", dir: "desc" };
  if (sort === "price_low") return { key: "price", dir: "asc" };
  if (sort === "name_asc") return { key: "name", dir: "asc" };
  if (sort === "name_desc") return { key: "name", dir: "desc" };
  if (sort === "card_number_asc") return { key: "number", dir: "asc" };
  if (sort === "card_number_desc") return { key: "number", dir: "desc" };
  return { key: "relevance", dir: "asc" };
};
const toCardSort = (key: CardKey, dir: SortDir): CardSortOption =>
  key === "price"
    ? dir === "asc" ? "price_low" : "price_high"
    : key === "name"
      ? dir === "asc" ? "name_asc" : "name_desc"
      : dir === "asc" ? "card_number_asc" : "card_number_desc";

type BoxKey = "release" | "price";
const BOX_SORT_OPTIONS: SortOption<BoxKey>[] = [
  { value: "release", label: "Release", defaultDir: "desc" },
  { value: "price", label: "Price" },
];

const FILTER_SECTIONS: readonly FilterSection[] = [
  "show", "boxType", "series", "cardSet", "rarity", "cardNumber", "owned", "trend",
];

/**
 * Search results: boxes and packs, then cards. Public. The search field (header,
 * or this page's own on phones) owns `q`; every filter and sort is URL state, so
 * reload, share and Back restore the view. `tab` is which of the two is shown
 * (absent = both), the name the header's picks already use.
 */
export default function SearchPage({ session }: Props) {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const trimmed = q.trim();
  const enabled = trimmed.length > 0;

  // A header pick is /search?q=<name>&exact=1&tab=cards|sealed: that section is
  // searched for exactly this name, skipping the ladder, typo correction and
  // zero-result logging. `exact=cards|sealed` pins it once the view changes.
  const exactParam = searchParams.get("exact");
  const tab = searchParams.get("tab");
  const show: CatalogFilters["show"] = tab === "cards" ? "cards" : tab === "sealed" ? "boxes" : "all";
  const exactSection: "cards" | "sealed" | null =
    exactParam === "cards" || exactParam === "sealed"
      ? exactParam
      : exactParam === "1"
        ? tab === "sealed" ? "sealed" : "cards"
        : null;
  const singlesExact = exactSection === "cards";
  const sealedExact = exactSection === "sealed";

  const userId = session?.user?.id;
  const owned = useOwnedIds(userId);
  const ownedCardIds = owned.ids;
  const stepper = useOwnedStepper(userId);
  const directory = useSetsDirectory();
  const rarities = useCardRarities();

  // ── URL state ─────────────────────────────────────────────────────────────
  const setParams = useCallback(
    (mut: (p: URLSearchParams) => void, opts?: { replace?: boolean }) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          mut(next);
          return next;
        },
        { replace: opts?.replace ?? false },
      );
    },
    [setSearchParams],
  );
  const assign = (p: URLSearchParams, key: string, value: string, dflt = "") => {
    if (value === dflt || value === "") p.delete(key);
    else p.set(key, value);
  };
  /** `s…` names are read as a fallback for links made before the two views merged. */
  const either = (name: string) => searchParams.get(`c${name}`) ?? searchParams.get(`s${name}`) ?? "";

  const series = either("series");
  const cardSet = either("set");
  const ownedParam = either("owned");
  const rarityKey = searchParams.getAll("crar").join("|");
  const rarityPick = useMemo(() => (rarityKey ? rarityKey.split("|") : []), [rarityKey]);
  const cardNumber = searchParams.get("cnum") ?? "";
  const trendParam = searchParams.get("ctrend");
  const trend = trendParam === "up" || trendParam === "down" ? trendParam : "all";
  const boxType = coerceSealedCat(searchParams.get("scat"));
  const cardSort = coerceCardSort(searchParams.get("csort"));
  const boxSort = coerceSealedSort(searchParams.get("ssort"));
  const singlesPage = coercePage(searchParams.get("cpage"));
  const sealedPage = coercePage(searchParams.get("spage"));
  const ownedFilter = ownedParam === "owned" || ownedParam === "not_owned" ? ownedParam : "all";

  /** "Show" keeps an exact pick on the section it was picked in. */
  const setShow = (p: URLSearchParams, next: CatalogFilters["show"]) => {
    if (p.get("exact") === "1") p.set("exact", exactSection ?? "cards");
    assign(p, "tab", next === "all" ? "" : next === "boxes" ? "sealed" : "cards");
  };
  const searchWith = (mut: (p: URLSearchParams) => void) => {
    const next = new URLSearchParams(searchParams);
    mut(next);
    return { search: `?${next.toString()}` };
  };

  // A new term starts both sections at the first step. Only writes when there
  // is a step to drop: an identical replace would lose a header pick's router
  // state (the scroll-to-results intent).
  const prevTrimmedRef = useRef(trimmed);
  useEffect(() => {
    if (prevTrimmedRef.current === trimmed) return;
    prevTrimmedRef.current = trimmed;
    if (!searchParams.has("cpage") && !searchParams.has("spage")) return;
    setParams(
      (p) => {
        p.delete("cpage");
        p.delete("spage");
      },
      { replace: true },
    );
  }, [trimmed, searchParams, setParams]);

  const seriesValues = useMemo(
    () => seriesValuesForGroup(directory.groups, series.trim()),
    [directory.groups, series],
  );
  // A series with no set can only be applied once its raw values are known.
  const seriesResolved = !series.trim() || cardSet.trim() !== "" || seriesValues.length > 0;

  // ── Relaxation ladder + typo correction (useSearchLadder.ts) ──────────────
  // One ladder per section: a term can be a real box word and a misspelled card
  // name at once. One opt-out list, though: "Search for X instead" is about the
  // word, not the section.
  const [suggestionOptOut, setSuggestionOptOut] = useState<readonly string[]>([]);
  const keepOriginalSearchTerm = useCallback(() => {
    if (!trimmed) return;
    setSuggestionOptOut((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
  }, [trimmed]);
  const suggestionOptedOut = suggestionOptOut.includes(trimmed);
  const ownedFailed = Boolean(userId) && owned.isError;
  /** "Have" and "Missing" mean nothing until we know what is owned. */
  const cantFilter = ownedFailed && ownedFilter !== "all";
  const ownedReady = ownedFilter === "all" || !(owned.isPending || owned.isError);
  const ownedScope = ownedFilter !== "all" ? ownedCardIds.length : 0;

  const singlesLadder = useSearchLadder({
    term: trimmed,
    scopeKey: JSON.stringify(["singles", series, cardSet, cardNumber, rarityPick, ownedFilter, ownedScope, trend]),
    // Off for a pick in either section: the name was not typed, so the other
    // section searches it as a plain phrase with no climbing and no logging.
    enabled: enabled && exactSection === null,
    optedOut: suggestionOptedOut,
    // An explicit rarity pick wins over one read out of the words.
    rarityRouting: rarityPick.length === 0,
  });
  const sealedLadder = useSearchLadder({
    term: trimmed,
    scopeKey: JSON.stringify(["sealed", series, cardSet, show === "boxes" ? boxType : "all", ownedFilter, ownedScope]),
    enabled: enabled && exactSection === null,
    optedOut: suggestionOptedOut,
  });
  const routed = singlesLadder.routedRarityValues;
  const rarityValues = routed.length > 0 ? routed : rarityPick;

  // ── Which sections show ───────────────────────────────────────────────────
  // Boxes have no rarity, number or daily move, so filtering on one of those
  // shows cards only rather than a row of unfiltered boxes.
  const cardOnly = rarityPick.length > 0 || cardNumber.trim() !== "" || trend !== "all";
  const showCards = show !== "boxes";
  const showBoxes = show === "boxes" || (show === "all" && !cardOnly);

  const singlesQuery = useQuery({
    queryKey: [
      "search-singles",
      singlesLadder.name,
      // Climbing a rung must refetch; exact mode never shares a tier's entry.
      singlesExact ? "exact" : singlesLadder.tier,
      singlesPage,
      series,
      cardSet,
      cardNumber,
      rarityValues,
      cardSort,
      trend,
      ownedFilter,
      ownedFilter !== "all" ? ownedCardIds : [],
    ],
    enabled: enabled && seriesResolved && ownedReady,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPokemonDashboardGrid({
        page: 1,
        pageSize: singlesPage * STEP,
        nameTier: singlesLadder.tier,
        exactName: singlesExact ? trimmed : undefined,
        filters: {
          ...EMPTY_POKEMON_CARD_FILTERS,
          name: singlesLadder.name,
          card_number: cardNumber,
          rarityValues,
          series,
          card_set: cardSet,
          sort: cardSort,
          owned: ownedFilter,
        },
        seriesValues,
        hotIds: [],
        ownedCardIds,
        trend,
        signal,
      }),
  });

  const sealedCategory = show === "boxes" ? boxType : "all";
  const sealedQuery = useQuery({
    queryKey: [
      "search-sealed",
      sealedLadder.name,
      sealedExact ? "exact" : sealedLadder.tier,
      sealedPage,
      series,
      cardSet,
      sealedCategory,
      boxSort,
      ownedFilter,
      ownedFilter !== "all" ? ownedCardIds : [],
    ],
    enabled: enabled && seriesResolved && ownedReady,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchSealedDashboardGrid({
        page: 1,
        pageSize: sealedPage * STEP,
        nameTier: sealedLadder.tier,
        exactName: sealedExact ? trimmed : undefined,
        filters: {
          name: sealedLadder.name,
          category: sealedCategory,
          series: "",
          card_set: cardSet,
          sort: boxSort,
        },
        seriesValues: cardSet ? undefined : series ? seriesValues : undefined,
        owned: ownedFilter,
        ownedCardIds,
        signal,
      }),
  });

  // ── Feed each section's outcome back into its ladder ─────────────────────
  // `settled` is strict, or the ladder climbs on an in-flight answer or another
  // search's. An answer we already had still counts when a later refresh fails.
  // `empty` checks rows too: an estimated count can read 0 next to real rows.
  const singlesSettled =
    !singlesQuery.isFetching && singlesQuery.data !== undefined && !singlesQuery.isPlaceholderData;
  const singlesEmpty =
    (singlesQuery.data?.total ?? 0) === 0 && (singlesQuery.data?.rows.length ?? 0) === 0;
  const { reportResult: reportSingles } = singlesLadder;
  useEffect(() => {
    reportSingles(singlesSettled, singlesEmpty);
  }, [reportSingles, singlesSettled, singlesEmpty, singlesLadder.name, singlesLadder.tier]);

  const sealedSettled =
    !sealedQuery.isFetching && sealedQuery.data !== undefined && !sealedQuery.isPlaceholderData;
  const sealedEmpty =
    (sealedQuery.data?.total ?? 0) === 0 && (sealedQuery.data?.rows.length ?? 0) === 0;
  const { reportResult: reportSealed } = sealedLadder;
  useEffect(() => {
    reportSealed(sealedSettled, sealedEmpty);
  }, [reportSealed, sealedSettled, sealedEmpty, sealedLadder.name, sealedLadder.tier]);

  // ── "Missing" when everything read so far is owned: read on, within limits ─
  const singlesRead = reading(singlesQuery.data, singlesPage);
  const sealedRead = reading(sealedQuery.data, sealedPage);
  const fillSingles =
    showCards && !cantFilter && singlesRead.allOwned && singlesSettled && singlesRead.more && singlesPage < AUTO_STEPS;
  const fillSealed =
    showBoxes && !cantFilter && sealedRead.allOwned && sealedSettled && sealedRead.more && sealedPage < AUTO_STEPS;
  useEffect(() => {
    if (!fillSingles && !fillSealed) return;
    setParams(
      (p) => {
        if (fillSingles) p.set("cpage", String(nextStep(singlesPage, true)));
        if (fillSealed) p.set("spage", String(nextStep(sealedPage, true)));
      },
      { replace: true },
    );
  }, [fillSingles, fillSealed, singlesPage, sealedPage, setParams]);

  // Zero-result logging, the operator's only sign that search failed: only when
  // the whole ladder came up empty for the words as typed (even if a typo fix
  // then rescued them), and never for a header pick.
  useEffect(() => {
    if (!enabled || exactSection !== null || !singlesLadder.typedExhausted) return;
    logZeroResultSearch({
      query: trimmed,
      hadSeriesFilter: series.trim() !== "",
      hadSetFilter: cardSet.trim() !== "",
      catalogMode: "singles",
    });
  }, [enabled, exactSection, trimmed, singlesLadder.typedExhausted, series, cardSet]);
  useEffect(() => {
    if (!enabled || exactSection !== null || !sealedLadder.typedExhausted) return;
    logZeroResultSearch({
      query: trimmed,
      hadSeriesFilter: series.trim() !== "",
      hadSetFilter: cardSet.trim() !== "",
      catalogMode: "sealed",
    });
  }, [enabled, exactSection, trimmed, sealedLadder.typedExhausted, series, cardSet]);

  // ── Scroll to results on a header-dropdown pick / "View more" ────────────
  // SiteHeader navigates with router state { scrollToResults: true }
  // (searchScroll.ts). Keyed on `location.key`, NOT on mount: when already on
  // /search the page does not remount, and each pick is a new history entry
  // (or a replaced one, for an identical URL — still a new key). The results
  // anchor (notices + grid) renders as soon as q is non-empty — CatalogGrid
  // shows its loading state inside it — so:
  //
  //   1. On the pick's navigation: scroll immediately, and move focus to the
  //      results region (tabIndex -1, preventScroll) — that drops the mobile
  //      keyboard AND leaves a keyboard user's focus next to the results
  //      instead of on <body>. Never on a POP (Back/Forward): the state lives
  //      on the history entry, and returning to it must not yank the page.
  //   2. ARM a one-shot latch for up to two follow-up re-asserts, each at
  //      most once: (a) when the active section's data lands, if it had not
  //      landed yet (the filter bar / grid filling in shifts layout under a
  //      smooth scroll) — if it HAS already landed nothing waits for it, so a
  //      later unrelated refetch can never fire a leftover scroll; (b) on
  //      touch devices, the first visualViewport HEIGHT INCREASE — the
  //      on-screen keyboard closing after the pick shifts layout after the
  //      immediate scroll (a rotation to landscape or any other shrink does
  //      not count). Nothing to wait for -> nothing armed.
  //   3. The latch owns its own lifetime: disarmed when its last trigger has
  //      fired, when the user interacts in any way (wheel, touch, pointer,
  //      key — covering keyboard scrolling and scrollbar drags), after a
  //      bounded window, on unmount, and on any OTHER navigation (a
  //      filter/sort/tab change is the user moving on). No page-made
  //      navigation follows a pick (the page-reset replace above only runs
  //      when a cpage/spage is present, which a pick URL never carries).
  const location = useLocation();
  const navigationType = useNavigationType();
  const resultsRef = useRef<HTMLDivElement>(null);
  type ScrollLatch = { awaitLanding: boolean; awaitViewport: boolean; dispose: () => void };
  const latchRef = useRef<ScrollLatch | null>(null);
  const scrollToResults = useCallback(() => {
    const el = resultsRef.current;
    if (!el || typeof el.scrollIntoView !== "function") return;
    el.scrollIntoView({ block: "start", behavior: resultsScrollBehavior() });
  }, []);
  const disarmScrollLatch = useCallback(() => {
    const latch = latchRef.current;
    latchRef.current = null;
    latch?.dispose();
  }, []);
  /** Fires one of the latch's triggers; disarms once none is left. */
  const fireScrollLatch = useCallback(
    (trigger: "awaitLanding" | "awaitViewport") => {
      const latch = latchRef.current;
      if (!latch || !latch[trigger]) return;
      latch[trigger] = false;
      scrollToResults();
      if (!latch.awaitLanding && !latch.awaitViewport) disarmScrollLatch();
    },
    [disarmScrollLatch, scrollToResults],
  );
  const armScrollLatch = useCallback(
    (awaitLanding: boolean, awaitViewport: boolean) => {
      disarmScrollLatch();
      const viewport = awaitViewport && typeof window !== "undefined" ? (window.visualViewport ?? null) : null;
      if (!awaitLanding && !viewport) return;
      const events = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
      const cancel = () => disarmScrollLatch();
      // Keyboard CLOSING grows the visual viewport; only that counts.
      const armedHeight = viewport?.height ?? 0;
      const onViewportResize = () => {
        if (viewport && viewport.height > armedHeight) fireScrollLatch("awaitViewport");
      };
      for (const ev of events) window.addEventListener(ev, cancel, { capture: true, passive: true });
      viewport?.addEventListener("resize", onViewportResize);
      const timer = window.setTimeout(cancel, SCROLL_REASSERT_WINDOW_MS);
      latchRef.current = {
        awaitLanding,
        awaitViewport: !!viewport,
        dispose: () => {
          for (const ev of events) window.removeEventListener(ev, cancel, { capture: true });
          viewport?.removeEventListener("resize", onViewportResize);
          window.clearTimeout(timer);
        },
      };
    },
    [disarmScrollLatch, fireScrollLatch],
  );
  useEffect(() => disarmScrollLatch, [disarmScrollLatch]);

  const activeSectionLanded =
    (!showCards || singlesSettled) && (!showBoxes || sealedSettled);

  useEffect(() => {
    if (navigationType !== "POP" && wantsScrollToResults(location.state)) {
      scrollToResults();
      resultsRef.current?.focus({ preventScroll: true });
      armScrollLatch(!activeSectionLanded, isCoarsePointer());
      return;
    }
    disarmScrollLatch();
    // Runs per navigation only; location.state / navigationType /
    // activeSectionLanded are read for the navigation that just happened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
  useEffect(() => {
    if (activeSectionLanded) fireScrollLatch("awaitLanding");
  }, [activeSectionLanded, fireScrollLatch]);

  // ── Filters ───────────────────────────────────────────────────────────────
  const [filtersOpen, setFiltersOpen] = useState(false);
  const sections = userId ? FILTER_SECTIONS : FILTER_SECTIONS.filter((s) => s !== "owned");
  const filters: CatalogFilters = {
    show,
    series,
    cardSet,
    boxType,
    rarity: [...rarityValues],
    cardNumber,
    owned: ownedFilter === "owned" ? "have" : ownedFilter === "not_owned" ? "missing" : "all",
    trend: trend === "all" ? "any" : trend,
  };
  const options = { series: directory.groups, sets: directory.sets, rarities: rarities.data?.options };

  const changeFilters = (next: CatalogFilters) => {
    // Turning off a rarity that was read out of the words is a "no" to the
    // whole rescue, the same as "Search for X instead".
    if (routed.length > 0 && next.rarity.length < filters.rarity.length) keepOriginalSearchTerm();
    setParams(
      (p) => {
        if (next.show !== filters.show) setShow(p, next.show);
        for (const k of ["sseries", "sset", "sowned"]) p.delete(k);
        assign(p, "cseries", next.series);
        assign(p, "cset", next.cardSet);
        assign(p, "scat", next.boxType, "all");
        if (next.rarity.join("|") !== filters.rarity.join("|")) {
          p.delete("crar");
          for (const r of next.rarity) p.append("crar", r);
        }
        assign(p, "cnum", next.cardNumber);
        assign(p, "cowned", next.owned === "have" ? "owned" : next.owned === "missing" ? "not_owned" : "");
        assign(p, "ctrend", next.trend, "any");
        // Picking a series or set is browsing: "best match" gives way to price.
        if ((next.series !== series || next.cardSet !== cardSet) && cardSort === "relevance") {
          p.set("csort", "price_high");
        }
        p.delete("cpage");
        p.delete("spage");
      },
      // A text box must not add one history entry per letter.
      { replace: next.cardNumber !== filters.cardNumber },
    );
  };
  const clearFilters = () => {
    if (routed.length > 0) keepOriginalSearchTerm();
    setParams((p) => {
      setShow(p, "all");
      for (const k of ["cseries", "sseries", "cset", "sset", "scat", "crar", "cnum", "cowned", "sowned", "ctrend", "cpage", "spage"]) {
        p.delete(k);
      }
    });
  };
  const onCount = countFilters(filters, sections);
  const chips = [
    ...(show === "all"
      ? []
      : [{ key: "show", label: show === "cards" ? "Cards only" : "Boxes only", next: { ...filters, show: "all" as const } }]),
    ...filterChips(filters, sections, options),
  ];

  // ── What to render ────────────────────────────────────────────────────────
  const singlesRows = singlesQuery.data?.rows ?? [];
  const sealedRows = sealedQuery.data?.rows ?? [];
  const singlesTotal = singlesQuery.data?.total ?? 0;
  const sealedTotal = sealedQuery.data?.total ?? 0;
  const shownQueries = [...(showBoxes ? [sealedQuery] : []), ...(showCards ? [singlesQuery] : [])];
  // Trying one section again leaves the other one on screen.
  const loading =
    shownQueries.some((x) => x.isPending && x.errorUpdateCount === 0) || shownQueries.every((x) => x.isPending);
  // A failed refresh keeps its last answer, so only a section with nothing to show has failed.
  const singlesFailed = showCards && singlesQuery.isError && !singlesQuery.data;
  const sealedFailed = showBoxes && sealedQuery.isError && !sealedQuery.data;
  const failed = (!showCards || singlesFailed) && (!showBoxes || sealedFailed);
  // Empty only once nothing further could still turn something up.
  const sectionDone = (settled: boolean, empty: boolean, finished: boolean) =>
    settled && empty && (exactSection !== null || finished);
  const nothing =
    (!showCards || sectionDone(singlesSettled, singlesEmpty, singlesLadder.finished)) &&
    (!showBoxes || sectionDone(sealedSettled, sealedEmpty, sealedLadder.finished));
  const resultCount = (showCards ? singlesTotal : 0) + (showBoxes ? sealedTotal : 0);
  // The server’s total still counts owned cards that were taken out here.
  const noCount =
    loading || cantFilter || singlesFailed || sealedFailed ||
    (showCards && ownedTakenOut(singlesQuery.data)) || (showBoxes && ownedTakenOut(sealedQuery.data));
  const sheetCount = noCount ? null : resultCount;
  const summary =
    onCount === 0 || noCount
      ? "Cards and boxes"
      : showCards && showBoxes
        ? countLabel(resultCount, "result")
        : showCards
          ? countLabel(singlesTotal, "card")
          : countLabel(sealedTotal, "box", "boxes");

  const suggestion =
    (showCards ? singlesLadder.suggestion : null) ?? (showBoxes ? sealedLadder.suggestion : null);
  const exactShown = (singlesExact && showCards) || (sealedExact && showBoxes);
  const parsed = parseCardSearchQuery(trimmed);
  const nameOnly = hasNumberTerm(parsed) && parsed.name ? parsed.name : null;

  const cardTile = (c: PokemonCardImageRow) => (
    <ProductTile
      key={c.id}
      row={c}
      action={stepper(c)}
      extra={
        cardSet || !c.card_set ? undefined : (
          <span className="hs-quiet">
            {setDisplayName(c.card_set)} {c.card_number ? formatCardNumberDisplay(c.card_number).split("/")[0] : ""}
          </span>
        )
      }
    />
  );
  const boxTile = (c: PokemonCardImageRow, square: boolean) => (
    <ProductTile
      key={c.id}
      row={c}
      box
      square={square}
      action={stepper(c)}
      extra={cardSet || !c.card_set ? undefined : <span className="hs-quiet">{setDisplayName(c.card_set)}</span>}
    />
  );
  const more = (read: ReturnType<typeof reading>, page: number, key: string) =>
    read.more && page < MAX_STEPS ? (
      <div className="sd-more">
        <Btn variant="outline" onClick={() => setParams((p) => p.set(key, String(nextStep(page, read.allOwned))), { replace: true })}>
          Show more
        </Btn>
      </div>
    ) : null;

  /** In place of the tiles when every row read is owned. */
  const allOwned = (what: string, read: ReturnType<typeof reading>, settled: boolean, filling: boolean) =>
    !settled || filling ? (
      <SkeletonTiles count={6} phoneCols={2} label={`Looking for ${what} you’re missing`} />
    ) : (
      <p className="cx-sub">
        {read.more ? `You have all the ${what} we’ve checked so far.` : `You have all the ${what} that match.`}
      </p>
    );

  const boxSortParts: { key: BoxKey; dir: SortDir } = {
    key: boxSort.startsWith("price") ? "price" : "release",
    dir: boxSort === "price_low" || boxSort === "release_old" ? "asc" : "desc",
  };
  const cardParts = cardSortParts(cardSort);

  return (
    <Page
      hero={
        <Hero title="Search">
          {/* Phones have no field in the header (SiteHeader.tsx). */}
          <div className="cx-phone-only">
            <SearchField />
          </div>
        </Hero>
      }
    >
      {!enabled ? (
        <NewestSet />
      ) : (
        <>
          <div className="sd-toolbar">
            <p className="sd-summary" role="status">
              {summary}
            </p>
            <FilterButton count={onCount} onClick={() => setFiltersOpen(true)} />
          </div>
          {chips.length > 0 && (
            <ChipRow label="Filters that are on">
              {chips.map((c) => (
                <Chip key={c.key} onRemove={() => changeFilters(c.next)} removeLabel={`Remove ${c.label}`}>
                  {c.label}
                </Chip>
              ))}
            </ChipRow>
          )}

          <div ref={resultsRef} className="search-results" role="region" tabIndex={-1} aria-label="Search results">
            {exactShown && (
              <Note role="status">
                Exact name: <strong>“{trimmed}”</strong>
                <br />
                <button
                  type="button"
                  className="cx-link sd-tap"
                  onClick={() =>
                    setParams((p) => {
                      p.delete("exact");
                      p.delete("cpage");
                      p.delete("spage");
                    })
                  }
                >
                  Show all matches
                </button>
              </Note>
            )}
            {suggestion && <SearchSuggestionNotice suggestion={suggestion} onKeepOriginal={keepOriginalSearchTerm} />}

            {ownedFailed && <OwnedLoadError onRetry={owned.refetch} />}

            {cantFilter ? null : failed ? (
              <ErrorState
                title="Search didn’t load"
                onRetry={() => {
                  for (const x of shownQueries) void x.refetch();
                }}
              />
            ) : nothing ? (
              <>
                <EmptyState title="No match for that one">
                  {hasNumberTerm(parsed)
                    ? "Check the number in the bottom corner of the card, or try just the name."
                    : "Check the spelling, or try another name."}
                </EmptyState>
                <div className="sd-actions">
                  {nameOnly && (
                    <Btn onClick={() => setParams((p) => p.set("q", nameOnly))}>Search for “{nameOnly}”</Btn>
                  )}
                  {onCount > 0 && (
                    <Btn variant="outline" onClick={clearFilters}>
                      Clear my filters
                    </Btn>
                  )}
                  <Btn variant="quiet" onClick={openFeedback}>
                    Tell us a card is missing
                  </Btn>
                </div>
                <NewestSet />
              </>
            ) : loading ||
              (!singlesFailed && !sealedFailed && shownQueries.every((x) => !x.isPending) &&
                resultCount + singlesRows.length + sealedRows.length === 0) ? (
              <SkeletonTiles count={6} phoneCols={2} label="Searching" />
            ) : (
              <>
                {sealedFailed && (
                  <ErrorState title="We can’t load the boxes" onRetry={() => void sealedQuery.refetch()} />
                )}
                {showBoxes && sealedQuery.isPending && <SkeletonTiles count={2} phoneCols={2} label="Loading boxes" />}
                {showBoxes && (sealedRows.length > 0 || sealedRead.allOwned) && (
                  <section aria-label="Boxes and packs">
                    {show === "all" ? (
                      <>
                        <SectionHead
                          title="Boxes and packs"
                          link={{
                            to: searchWith((p) => setShow(p, "boxes")),
                            label: "See all",
                            srLabel: `See all ${sealedTotal} boxes and packs`,
                          }}
                        />
                        {sealedRead.allOwned ? (
                          <>
                            {allOwned("boxes", sealedRead, sealedSettled, fillSealed)}
                            {sealedSettled && !fillSealed && more(sealedRead, sealedPage, "spage")}
                          </>
                        ) : (
                          <Shelf>{sealedRows.map((c) => boxTile(c, false))}</Shelf>
                        )}
                      </>
                    ) : (
                      <>
                        <SortBar
                          options={BOX_SORT_OPTIONS}
                          value={boxSortParts.key}
                          dir={boxSortParts.dir}
                          onChange={(key, dir) =>
                            setParams((p) => {
                              const next: SealedSortOption =
                                key === "price"
                                  ? dir === "asc" ? "price_low" : "price_high"
                                  : dir === "asc" ? "release_old" : "release_new";
                              assign(p, "ssort", next, SEALED_DEFAULT_SORT);
                              p.delete("spage");
                            })
                          }
                        />
                        {sealedRead.allOwned ? (
                          allOwned("boxes", sealedRead, sealedSettled, fillSealed)
                        ) : (
                          <TileGrid phoneCols={2}>{sealedRows.map((c) => boxTile(c, true))}</TileGrid>
                        )}
                        {!fillSealed && more(sealedRead, sealedPage, "spage")}
                      </>
                    )}
                  </section>
                )}
                {singlesFailed && (
                  <ErrorState title="We can’t load the cards" onRetry={() => void singlesQuery.refetch()} />
                )}
                {showCards && singlesQuery.isPending && <SkeletonTiles count={6} phoneCols={2} label="Loading cards" />}
                {showCards && (singlesRows.length > 0 || singlesRead.allOwned) && (
                  <section aria-label="Cards">
                    {show === "all" && (
                      <SectionHead
                        title="Cards"
                        link={{
                          to: searchWith((p) => setShow(p, "cards")),
                          label: "See all",
                          srLabel: `See all ${singlesTotal} cards`,
                        }}
                      />
                    )}
                    <SortBar
                      sticky
                      options={CARD_SORT_OPTIONS}
                      value={cardParts.key}
                      dir={cardParts.dir}
                      onChange={(key, dir) =>
                        setParams((p) => {
                          assign(p, "csort", toCardSort(key, dir), "relevance");
                          p.delete("cpage");
                        })
                      }
                    />
                    {singlesRead.allOwned ? (
                      allOwned("cards", singlesRead, singlesSettled, fillSingles)
                    ) : (
                      <TileGrid phoneCols={2}>{singlesRows.map(cardTile)}</TileGrid>
                    )}
                    {!fillSingles && more(singlesRead, singlesPage, "cpage")}
                  </section>
                )}
              </>
            )}
          </div>

          <FilterSheet
            open={filtersOpen}
            onClose={() => setFiltersOpen(false)}
            value={filters}
            onChange={changeFilters}
            onClear={clearFilters}
            sections={sections}
            options={options}
            count={sheetCount}
          />
        </>
      )}
    </Page>
  );
}

/** Something to look at before typing, and when nothing matched. */
function NewestSet() {
  const name = useNewestSetName().data ?? null;
  const cards = useSetCards(name);
  const boxes = useSetBoxes(name ? [name] : []);
  const top = useMemo(
    () =>
      [...((cards.data ?? []) as PokemonCardImageRow[])]
        .sort((a, b) => (b.tcgplayer_price_cents ?? 0) - (a.tcgplayer_price_cents ?? 0))
        .slice(0, 12),
    [cards.data],
  );
  if (!name) return null;
  const title = setDisplayName(name);
  return (
    <>
      {top.length > 0 && (
        <Shelf title={`Newest set: ${title}`} seeAll={{ to: setPath(name), label: "See the set" }}>
          {top.map((c) => (
            <ProductTile key={c.id} row={c} />
          ))}
        </Shelf>
      )}
      {(boxes.data ?? []).length > 0 && (
        <Shelf title={`${title} boxes and packs`}>
          {(boxes.data as PokemonCardImageRow[]).map((c) => (
            <ProductTile key={c.id} row={c} box />
          ))}
        </Shelf>
      )}
    </>
  );
}
