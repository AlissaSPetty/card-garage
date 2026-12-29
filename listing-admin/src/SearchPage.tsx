import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { Theme } from "./theme";
import CatalogGrid from "./CatalogGrid";
import { useCatalogView } from "./useCatalogView";
import {
  EMPTY_POKEMON_CARD_FILTERS,
  SEALED_DEFAULT_SORT,
  fetchPokemonDashboardGrid,
  fetchSealedDashboardGrid,
  usesSearchRelevanceOrder,
  type CardSortOption,
  type SealedSortOption,
  type OwnedFilterOption,
  type TrendFilterOption,
} from "./pokemonDashboardGridFetch";
import { SORT_LABELS, SEALED_PRODUCT_CARD_TYPE } from "./catalogTile";
import {
  SINGLES_SORT_CHIPS,
  SEALED_SORT_CHIPS,
  SINGLES_DEFAULT_SORT,
  renderSortChip,
  SEALED_CATEGORY_TABS,
  type SealedHotTab,
  seriesFilterRowsFromRpc,
  sealedSetNamesFromRpc,
  filterOptionsByReleaseDate,
  RarityFilterField,
} from "./catalogFilters";
import {
  fetchSeriesGroups,
  seriesGroupsByTier,
  seriesValuesForGroup,
  setLabelForGroup,
  type SeriesGroup,
} from "./seriesGroups";
import { supabase } from "./supabaseClient";
import { collectionKey, useCollectionQuantities } from "./useCollection";
import { useQuickAdjustLot } from "./useCollectionLots";
import { useActiveCollection } from "./activeCollection";
import { useCollectionCapabilities } from "./useCollectionCapabilities";
import { collectionWriteGate } from "./collectionWriteGate";
import { useSignInPrompt } from "./SignInPrompt";
import { useIsOperator } from "./useIsOperator";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { tierAllowsGradedPrices } from "./tierConfig";
import { logZeroResultSearch } from "./searchTelemetry";
import { useSearchLadder } from "./useSearchLadder";
import { useCardRarities } from "./cardRarities";
import SearchSuggestionNotice from "./SearchSuggestionNotice";
import { isCoarsePointer, resultsScrollBehavior, wantsScrollToResults } from "./searchScroll";
import { Select } from "./ui";
import { SearchField } from "./SearchCombobox";

type Props = {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

// Search results show a compact 8 per page, per section, before paginating —
// smaller than the dashboard's full-page grid (both fetches take a pageSize).
const SEARCH_PAGE_SIZE = 8;

// How long after a header pick the scroll-to-results latch may still
// re-assert once the active section's data lands. Bounded so a very slow
// response can never scroll the page long after the user stopped expecting it.
const SCROLL_REASSERT_WINDOW_MS = 8000;

// Set-dropdown label: drop any leading prefix up to and including the first
// ":" (e.g. "ME05: Pitch Black" → "Pitch Black"). Display only — the option
// value stays the full set name the grid filters on. Falls back to the
// original if stripping would leave nothing.
function stripSetColonPrefix(name: string): string {
  const i = name.indexOf(":");
  if (i < 0) return name;
  return name.slice(i + 1).trim() || name;
}

const OWNED_CHIPS: OwnedFilterOption[] = ["all", "owned", "not_owned"];
const OWNED_LABELS: Record<OwnedFilterOption, string> = {
  all: "All",
  owned: "Owned",
  not_owned: "Not owned",
};
const TREND_CHIPS: TrendFilterOption[] = ["all", "up", "down"];
const TREND_LABELS: Record<TrendFilterOption, string> = {
  all: "All trends",
  up: "Up",
  down: "Down",
};

// ── URL-param coercers: an unknown/absent value falls back to today's default,
// so old links and hand-edited URLs stay backward-compatible (Phase 4).
const CARD_SORTS: ReadonlySet<string> = new Set<CardSortOption>([
  "name_asc", "name_desc", "price_low", "price_high", "card_number_asc", "card_number_desc", "relevance",
]);
function coerceCardSort(v: string | null): CardSortOption {
  return v && CARD_SORTS.has(v) ? (v as CardSortOption) : "relevance";
}
const SEALED_SORTS: ReadonlySet<string> = new Set<SealedSortOption>([
  "release_old", "release_new", "price_low", "price_high",
]);
function coerceSealedSort(v: string | null): SealedSortOption {
  return v && SEALED_SORTS.has(v) ? (v as SealedSortOption) : SEALED_DEFAULT_SORT;
}
function coerceOwned(v: string | null): OwnedFilterOption {
  return v === "owned" || v === "not_owned" ? v : "all";
}
function coerceTrend(v: string | null): TrendFilterOption {
  return v === "up" || v === "down" ? v : "all";
}
const SEALED_CATS: ReadonlySet<string> = new Set(SEALED_CATEGORY_TABS.map((t) => t.key));
function coerceSealedCat(v: string | null): SealedHotTab {
  return v && SEALED_CATS.has(v) ? (v as SealedHotTab) : "all";
}
function coercePage(v: string | null): number {
  const n = v ? parseInt(v, 10) : 1;
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/**
 * Dedicated search results page. The global site-header search routes here as
 * /search?q=<term> (it no longer seeds the dashboard's own browse filters).
 * Public/logged-out capable, matching the catalog's free posture. Shows singles
 * cards and sealed products in two independently-paginated sections, each
 * rendering the shared <CatalogGrid>, and each carries the SAME Series/Set/
 * Card#/Owned/Trend/Category filters and sort chips the dashboard toolbar does
 * (shared primitives in catalogFilters.tsx). The ?q= term is the base name
 * search; the omnibox parse + relevance sort apply inside fetchPokemonDashboard-
 * Grid, and the section filters AND on top of it.
 */
export default function SearchPage({ session }: Props) {
  // The global site header owns the `q` input; this page owns the active tab +
  // per-group filters + page as URL state (Phase 4), so reload / share / back
  // restore the full view. Absent params fall back to today's defaults.
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const trimmed = q.trim();
  const enabled = trimmed.length > 0;
  // Header autocomplete pick (SiteHeader.tsx / nameSuggestions.ts):
  // /search?q=<name>&exact=1&tab=cards|sealed means "search the picked
  // section for exactly this (case-folded) name", not a typed query — so THAT
  // section bypasses the whole relaxation ladder/typo-correction/zero-result-
  // logging machinery below rather than treating this as a fuzzy search that
  // happens to have one obvious answer. The OTHER section keeps its normal
  // search on q (its tab count stays a real "other matches" count).
  //
  // `exact=1` applies to the active tab; switching tabs pins it to the
  // section it was picked in (`exact=cards|sealed`, see setActiveTab) so the
  // other tab never inherits an exact filter it was not picked for. Old
  // `exact=1` links with no tab land on Cards, exactly as before.
  const exactParam = searchParams.get("exact");

  const { view, setView } = useCatalogView();

  const sessionUserId = session?.user?.id;
  const { isOperator } = useIsOperator(sessionUserId);
  const { tier: subscriptionTier } = useSubscriptionTier(sessionUserId);
  const gradedHintsAllowed = tierAllowsGradedPrices(subscriptionTier) || isOperator;

  const collectionSignInPrompt = useSignInPrompt("Sign in to track your collection.");
  const stepperRequireAuth = sessionUserId ? undefined : collectionSignInPrompt.open;
  // Scoped to the app's active collection (collaborative binders), same as the
  // dashboard grid — the two render the identical tiles and must add to the
  // same binder.
  const activeCollection = useActiveCollection(sessionUserId);
  const collectionQuantities = useCollectionQuantities(
    sessionUserId,
    activeCollection.collectionId,
  );
  const quickAdjustLot = useQuickAdjustLot(sessionUserId, "", activeCollection);
  // Same write posture the dashboard grid uses — the two render identical
  // tiles, so they must refuse identically. Only a resolved, archived binder
  // blocks; see `collectionWriteGate.ts`.
  const collectionCaps = useCollectionCapabilities(
    activeCollection.collection,
    subscriptionTier,
    isOperator,
  );
  const cardWriteGate = collectionWriteGate(
    collectionCaps,
    collectionCaps.canWriteCards,
    activeCollection.collection?.name ?? null,
  );
  const [error, setError] = useState<string | null>(null);

  const ownedCardIds = useMemo(() => {
    const qty = collectionQuantities.data;
    if (!qty) return [];
    const seen = new Set<string>();
    for (const key of Object.keys(qty)) {
      if (qty[key] > 0) seen.add(key.split("::")[0]);
    }
    return Array.from(seen);
  }, [collectionQuantities.data]);

  // ── URL-derived view state + setters ────────────────────────────────────────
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
  // Write a param, or drop it when it equals its default — keeps URLs clean and
  // preserves the "absent = default" backward-compat contract.
  const assign = (p: URLSearchParams, key: string, value: string, dflt: string) => {
    if (value === dflt || value === "") p.delete(key);
    else p.set(key, value);
  };
  const setPageParam = (p: URLSearchParams, key: string, n: number) => {
    if (n <= 1) p.delete(key);
    else p.set(key, String(n));
  };

  // Cards and sealed are shown one at a time behind a segmented toggle (both
  // queries still run so the tab counts are live). Defaults to Cards.
  //
  // Auto tab (2026-12-10): with NO tab param and no exact pick, a term whose
  // Cards section ends up empty after the whole singles ladder (relaxation +
  // typo correction) while Sealed has rows ("booster bundle") lands on the
  // Sealed tab — see the decision effect below. Held as page STATE keyed by
  // the term, never written to the URL: the header carries every /search
  // param into the next typed term, so a `tab=sealed` written here would pin
  // Sealed for every later term ("charizard" included). In state, a new term
  // simply re-evaluates, nothing is navigated (no history entry, nothing for
  // the scroll latch to react to), and a tab param or a tab click always wins.
  const tabParam = searchParams.get("tab");
  const [autoTab, setAutoTab] = useState<{ term: string; sealed: boolean } | null>(null);
  const autoSealed =
    tabParam === null && exactParam === null && autoTab !== null && autoTab.term === trimmed && autoTab.sealed;
  const activeTab: "cards" | "sealed" =
    tabParam === "sealed" ? "sealed" : tabParam === "cards" ? "cards" : autoSealed ? "sealed" : "cards";
  const exactSection: "cards" | "sealed" | null =
    exactParam === "cards" || exactParam === "sealed"
      ? exactParam
      : exactParam === "1"
        ? activeTab
        : null;
  const singlesExact = exactSection === "cards";
  const sealedExact = exactSection === "sealed";
  const setActiveTab = (tab: "cards" | "sealed") =>
    setParams((p) => {
      if (p.get("exact") === "1") p.set("exact", activeTab);
      // A click is explicit: while the auto tab shows Sealed, "Cards" must be
      // written out (absent would mean "auto" again, i.e. Sealed).
      if (autoSealed && tab === "cards") p.set("tab", "cards");
      else assign(p, "tab", tab, "cards");
    });

  // Singles section — search-driven, so the default sort is relevance.
  const singlesSeries = searchParams.get("cseries") ?? ""; // series GROUP key
  const singlesSet = searchParams.get("cset") ?? "";
  const singlesCardNumber = searchParams.get("cnum") ?? "";
  // One value in the URL, a list in the filter — the dropdown picks one, but
  // phase-5 search routing can produce several ("illustration rare" -> IR +
  // SIR). See PokemonCardFilters.rarityValues.
  const singlesRarity = searchParams.get("crar") ?? "";
  const singlesRarityValues = useMemo(
    () => (singlesRarity.trim() ? [singlesRarity.trim()] : []),
    [singlesRarity],
  );
  const singlesSort = coerceCardSort(searchParams.get("csort"));
  const singlesOwned = coerceOwned(searchParams.get("cowned"));
  const trendFilter = coerceTrend(searchParams.get("ctrend"));
  const singlesPage = coercePage(searchParams.get("cpage"));

  // Sealed section
  const sealedSeries = searchParams.get("sseries") ?? "";
  const sealedSet = searchParams.get("sset") ?? "";
  const sealedCategory = coerceSealedCat(searchParams.get("scat"));
  const sealedSort = coerceSealedSort(searchParams.get("ssort"));
  const sealedOwned = coerceOwned(searchParams.get("sowned"));
  const sealedPage = coercePage(searchParams.get("spage"));

  // Singles setters — picking a browse scope leaves relevance behind for the
  // price default (mirrors the dashboard); each filter change resets its page.
  const pickSinglesSeries = (value: string) =>
    setParams((p) => {
      assign(p, "cseries", value, "");
      p.delete("cset");
      if (singlesSort === "relevance") assign(p, "csort", SINGLES_DEFAULT_SORT, "relevance");
      p.delete("cpage");
    });
  const pickSinglesSet = (value: string) =>
    setParams((p) => {
      assign(p, "cset", value, "");
      if (singlesSort === "relevance") assign(p, "csort", SINGLES_DEFAULT_SORT, "relevance");
      p.delete("cpage");
    });
  const setSinglesCardNumber = (value: string) =>
    // replace: a text input must not push one history entry per keystroke.
    setParams(
      (p) => {
        assign(p, "cnum", value, "");
        p.delete("cpage");
      },
      { replace: true },
    );
  const setSinglesRarity = (next: string[]) =>
    setParams((p) => {
      assign(p, "crar", next[0] ?? "", "");
      p.delete("cpage");
    });
  const setSinglesSort = (value: CardSortOption) =>
    setParams((p) => {
      assign(p, "csort", value, "relevance");
      p.delete("cpage");
    });
  const setSinglesOwned = (value: OwnedFilterOption) =>
    setParams((p) => {
      assign(p, "cowned", value, "all");
      p.delete("cpage");
    });
  // Trend filters the current page client-side, so it doesn't reset the page.
  const setTrendFilter = (value: TrendFilterOption) =>
    setParams((p) => assign(p, "ctrend", value, "all"));
  const setSinglesPage = (n: number | ((p: number) => number)) =>
    setParams((p) => setPageParam(p, "cpage", typeof n === "function" ? n(singlesPage) : n));
  const resetSinglesFilters = () =>
    setParams((p) => {
      for (const k of ["cseries", "cset", "cnum", "crar", "csort", "cowned", "ctrend", "cpage"]) p.delete(k);
    });
  // "Show all matches" — drops exact-name mode and reruns the SAME typed term
  // through the normal ladder/typo-correction path.
  const clearExact = () =>
    setParams((p) => {
      p.delete("exact");
      p.delete(exactSection === "sealed" ? "spage" : "cpage");
    });

  // Sealed setters
  const setSealedSeries = (value: string) =>
    setParams((p) => {
      assign(p, "sseries", value, "");
      p.delete("sset");
      p.delete("spage");
    });
  const setSealedSet = (value: string) =>
    setParams((p) => {
      assign(p, "sset", value, "");
      p.delete("spage");
    });
  const setSealedCategory = (value: SealedHotTab) =>
    setParams((p) => {
      assign(p, "scat", value, "all");
      p.delete("spage");
    });
  const setSealedSort = (value: SealedSortOption) =>
    setParams((p) => {
      assign(p, "ssort", value, SEALED_DEFAULT_SORT);
      p.delete("spage");
    });
  const setSealedOwned = (value: OwnedFilterOption) =>
    setParams((p) => assign(p, "sowned", value, "all"));
  const setSealedPage = (n: number | ((p: number) => number)) =>
    setParams((p) => setPageParam(p, "spage", typeof n === "function" ? n(sealedPage) : n));
  const resetSealedFilters = () =>
    setParams((p) => {
      for (const k of ["sseries", "sset", "scat", "ssort", "sowned", "spage"]) p.delete(k);
    });

  // When the header changes the query, reset both sections to page 1 (guarded
  // by a ref so it fires only on a real q change, never on our own writes).
  //
  // Only when there IS a page param to drop: setSearchParams always
  // navigates, so an unconditional reset issued a REPLACE to the identical
  // URL on every q change — a wasted re-render and a fresh location.key that
  // also dropped router state (the header pick's scroll-to-results intent).
  // A pick / View more URL never carries cpage/spage, so with this guard no
  // page-made navigation follows a scroll-state navigation.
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

  // ── Filter option data ──────────────────────────────────────────────────────
  const seriesGroupsQuery = useQuery({
    queryKey: ["pokemon-dashboard-series-groups"],
    staleTime: 1000 * 60 * 30,
    queryFn: fetchSeriesGroups,
  });
  const seriesGroups = useMemo<SeriesGroup[]>(() => seriesGroupsQuery.data ?? [], [seriesGroupsQuery.data]);
  const mainSeriesGroups = useMemo(() => seriesGroupsByTier(seriesGroups, "main"), [seriesGroups]);
  const secondarySeriesGroups = useMemo(() => seriesGroupsByTier(seriesGroups, "secondary"), [seriesGroups]);
  const seriesBootstrapped = seriesGroupsQuery.isFetched;

  const selectedSeriesValues = useMemo(
    () => seriesValuesForGroup(seriesGroups, singlesSeries.trim()),
    [seriesGroups, singlesSeries],
  );
  const mainGroupSelectValue = mainSeriesGroups.some((g) => g.groupKey === singlesSeries.trim())
    ? singlesSeries.trim()
    : "";
  const secondaryGroupSelectValue = secondarySeriesGroups.some((g) => g.groupKey === singlesSeries.trim())
    ? singlesSeries.trim()
    : "";

  const singlesSetOptionsQuery = useQuery({
    queryKey: ["search-singles-set-options", singlesSeries.trim()],
    staleTime: 1000 * 60 * 30,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const t = singlesSeries.trim();
      const { data, error: e } = t
        ? await supabase.rpc("list_distinct_pokemon_card_sets_for_series_group", { p_group_key: t } as never)
        : await supabase.rpc("list_distinct_pokemon_card_sets");
      if (e) throw e;
      return filterOptionsByReleaseDate(data, "card_set");
    },
  });
  const singlesSetOptions = singlesSetOptionsQuery.data ?? [];

  const sealedSeriesOptionsQuery = useQuery({
    queryKey: ["pokemon-dashboard-sealed-series-options"],
    staleTime: 1000 * 60 * 30,
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("list_distinct_sealed_series");
      if (e) throw e;
      return seriesFilterRowsFromRpc(data);
    },
  });
  const sealedSetOptionsQuery = useQuery({
    queryKey: ["pokemon-dashboard-sealed-set-options", sealedSeries.trim()],
    staleTime: 1000 * 60 * 30,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error: e } = await supabase.rpc("list_distinct_sealed_card_sets", {
        p_series: sealedSeries.trim(),
      } as never);
      if (e) throw e;
      return sealedSetNamesFromRpc(data);
    },
  });
  const sealedSeriesOptions = sealedSeriesOptionsQuery.data ?? [];
  const sealedSetOptions = sealedSetOptionsQuery.data ?? [];

  const rarityVocabulary = useCardRarities();
  const rarityOptions = rarityVocabulary.data?.options ?? [];

  const singlesFilterCount =
    (singlesSeries.trim() !== "" ? 1 : 0) +
    (singlesSet.trim() !== "" ? 1 : 0) +
    (singlesCardNumber.trim() !== "" ? 1 : 0) +
    (singlesRarityValues.length > 0 ? 1 : 0) +
    (singlesSort !== "relevance" ? 1 : 0) +
    (singlesOwned !== "all" ? 1 : 0) +
    (trendFilter !== "all" ? 1 : 0);
  const sealedFilterCount =
    (sealedSeries.trim() !== "" ? 1 : 0) +
    (sealedSet.trim() !== "" ? 1 : 0) +
    (sealedCategory !== "all" ? 1 : 0) +
    (sealedSort !== SEALED_DEFAULT_SORT ? 1 : 0) +
    (sealedOwned !== "all" ? 1 : 0);

  // A group filter with no set can only be applied once the group's raw series
  // values are known — mirrors the dashboard's seriesValuesResolved gate.
  const singlesSeriesValuesResolved =
    !singlesSeries.trim() || singlesSet.trim() !== "" || selectedSeriesValues.length > 0;

  // ── Relaxation ladder + typo correction (phases 1-3, useSearchLadder.ts) ──
  // ONE ladder PER SECTION, because the two sections fail independently: a
  // term can be a real sealed product word and a misspelled card name at once.
  // Each resolves its own tier (0 phrase -> 1 whole-word -> 2 prefix) and its
  // own correction, and each is keyed by the term PLUS that section's filters,
  // so a tier resolved under one set filter never leaks into another and
  // paging cannot re-resolve anything.
  //
  // ONE opt-out list for the page, though: "Search instead for X" is a
  // statement about the WORD, not about the tab it was clicked on.
  const [suggestionOptOut, setSuggestionOptOut] = useState<readonly string[]>([]);
  const keepOriginalSearchTerm = useCallback(() => {
    if (!trimmed) return;
    setSuggestionOptOut((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
  }, [trimmed]);
  const suggestionOptedOut = suggestionOptOut.includes(trimmed);

  // `ownedCardIds.length` is in the scope key because the owned filter narrows
  // the result set and the collection arrives asynchronously — without it, a
  // tier climbed before the collection loaded would be pinned against a set
  // of rows that did not exist yet. Sort and page are deliberately absent:
  // neither changes WHICH rows match.
  const singlesLadder = useSearchLadder({
    term: trimmed,
    scopeKey: JSON.stringify([
      "singles",
      singlesSeries,
      singlesSet,
      singlesCardNumber,
      singlesRarityValues,
      singlesOwned,
      singlesOwned !== "all" ? ownedCardIds.length : 0,
    ]),
    // Exact-name mode bypasses the ladder entirely — disabling it here also
    // disables the suggestion notice, the typed-exhausted zero-result log and
    // rarity routing for free (useSearchLadder's inactive branch returns
    // `name: term` / `typedExhausted: false` / `suggestion: null` /
    // `routedRarityValues: []`), so there is nothing else to special-case.
    //
    // Disabled for an exact pick in EITHER section, not just this one: the
    // picked name is not something the user typed, so the other section
    // searches it as a plain phrase (tier 0) — no relaxation, no "did you
    // mean", and no zero-result log. A Sealed pick's full product name would
    // otherwise walk the whole Cards ladder, come up empty and be logged as a
    // failed search on nearly every sealed pick.
    enabled: enabled && exactSection === null,
    optedOut: suggestionOptedOut,
    // Singles only, and an explicit dropdown pick wins over an inferred one —
    // see the same gate on the dashboard.
    rarityRouting: singlesRarityValues.length === 0,
  });
  const sealedLadder = useSearchLadder({
    term: trimmed,
    scopeKey: JSON.stringify(["sealed", sealedSeries, sealedSet, sealedCategory]),
    // Same exact-mode bypass as singles (either section's pick disables it).
    enabled: enabled && exactSection === null,
    optedOut: suggestionOptedOut,
  });
  const singlesSuggestion = singlesLadder.suggestion;
  const sealedSuggestion = sealedLadder.suggestion;
  // What each section actually searches on. `trimmed` stays the source of
  // truth for the URL, the ladder keys and the zero-result log.
  const singlesName = singlesLadder.name;
  const sealedName = sealedLadder.name;
  // BOTH halves of a rescue get applied: the rewritten name AND the rarity it
  // routed. Falls back to the dropdown's pick when nothing routed.
  const effectiveRarityValues =
    singlesLadder.routedRarityValues.length > 0
      ? singlesLadder.routedRarityValues
      : singlesRarityValues;
  // "Any rarity" while a rescue routed one is not a no-op: `crar` is already
  // absent, so re-setting it to absent changes nothing the ladder can see and
  // the routed value would keep winning in effectiveRarityValues every
  // render. Picking "Any" here is the user rejecting the whole inferred
  // rescue for this term, so it opts the term out exactly like "Search
  // instead for X" does — mirrors PokemonDashboard.tsx's identical fix.
  const handleSinglesRarityChange = useCallback(
    (next: string[]) => {
      if (next.length === 0 && singlesLadder.routedRarityValues.length > 0) keepOriginalSearchTerm();
      setSinglesRarity(next);
    },
    [singlesLadder.routedRarityValues, keepOriginalSearchTerm, setSinglesRarity],
  );

  const singlesQuery = useQuery({
    queryKey: [
      "search-singles",
      singlesName,
      // The tier is part of the key: without it, climbing a rung would not
      // refetch and the ladder would sit on tier 0's empty answer forever.
      // Exact mode is its own key segment — the fetch shape (name_base `.eq`)
      // is unrelated to any tier, so it must never collide with a tiered
      // cache entry for the same name.
      singlesExact ? "exact" : singlesLadder.tier,
      singlesPage,
      singlesSeries,
      singlesSet,
      singlesCardNumber,
      effectiveRarityValues,
      singlesSort,
      singlesOwned,
      singlesOwned !== "all" ? ownedCardIds : [],
    ],
    enabled: enabled && singlesSeriesValuesResolved,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPokemonDashboardGrid({
        page: singlesPage,
        pageSize: SEARCH_PAGE_SIZE,
        nameTier: singlesLadder.tier,
        exactName: singlesExact ? trimmed : undefined,
        filters: {
          ...EMPTY_POKEMON_CARD_FILTERS,
          name: singlesName,
          card_number: singlesCardNumber,
          rarityValues: effectiveRarityValues,
          series: singlesSeries,
          card_set: singlesSet,
          sort: singlesSort,
          owned: singlesOwned,
        },
        seriesValues: selectedSeriesValues,
        hotIds: [],
        ownedCardIds,
        signal,
      }),
  });

  const sealedQuery = useQuery({
    queryKey: [
      "search-sealed",
      sealedName,
      // Exact mode is its own key segment, never colliding with a tier.
      sealedExact ? "exact" : sealedLadder.tier,
      sealedPage,
      sealedSeries,
      sealedSet,
      sealedCategory,
      sealedSort,
    ],
    enabled,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchSealedDashboardGrid({
        page: sealedPage,
        pageSize: SEARCH_PAGE_SIZE,
        nameTier: sealedLadder.tier,
        exactName: sealedExact ? trimmed : undefined,
        filters: {
          name: sealedName,
          category: sealedCategory,
          series: sealedSeries,
          card_set: sealedSet,
          sort: sealedSort,
        },
        signal,
      }),
  });

  useEffect(() => {
    if (singlesQuery.error) setError((singlesQuery.error as Error).message);
    else if (sealedQuery.error) setError((sealedQuery.error as Error).message);
  }, [singlesQuery.error, sealedQuery.error]);

  // ── Feed each section's outcome back into its ladder ─────────────────────
  // `settled` has to be strict — success, not a placeholder, not fetching —
  // or the ladder climbs on an in-flight or stale answer. `empty` checks the
  // ROWS as well as the count, because the grids use count: "estimated" and a
  // planner estimate of 0 next to real rows would climb a rung for nothing.
  const singlesSettled =
    !singlesQuery.isFetching && singlesQuery.isSuccess && !singlesQuery.isPlaceholderData;
  const singlesEmpty =
    (singlesQuery.data?.total ?? 0) === 0 && (singlesQuery.data?.rows.length ?? 0) === 0;
  const { reportResult: reportSingles } = singlesLadder;
  useEffect(() => {
    reportSingles(singlesSettled, singlesEmpty);
  }, [reportSingles, singlesSettled, singlesEmpty, singlesLadder.name, singlesLadder.tier]);

  const sealedSettled =
    !sealedQuery.isFetching && sealedQuery.isSuccess && !sealedQuery.isPlaceholderData;
  const sealedEmpty =
    (sealedQuery.data?.total ?? 0) === 0 && (sealedQuery.data?.rows.length ?? 0) === 0;
  const { reportResult: reportSealed } = sealedLadder;
  useEffect(() => {
    reportSealed(sealedSettled, sealedEmpty);
  }, [reportSealed, sealedSettled, sealedEmpty, sealedLadder.name, sealedLadder.tier]);

  // ── Auto tab decision (see `autoTab` above) ─────────────────────────────
  // Decided ONCE per term, as soon as the answer is final: Cards with rows ->
  // stay; Cards empty with its ladder FINISHED (every rung and the rescue
  // tried — never mid-ladder, while a relaxation or correction may still find
  // cards) and Sealed settled -> Sealed if it has rows. Once decided the term
  // never flips again (a later card filter emptying the grid does not bounce
  // the user to Sealed); a new term starts over.
  useEffect(() => {
    if (!enabled || tabParam !== null || exactParam !== null) return;
    if (autoTab?.term === trimmed) return;
    if (singlesSettled && !singlesEmpty) {
      setAutoTab({ term: trimmed, sealed: false });
      return;
    }
    if (!(singlesSettled && singlesEmpty && singlesLadder.finished)) return;
    if (!sealedSettled) return;
    setAutoTab({ term: trimmed, sealed: !sealedEmpty });
  }, [
    enabled,
    tabParam,
    exactParam,
    autoTab,
    trimmed,
    singlesSettled,
    singlesEmpty,
    singlesLadder.finished,
    sealedSettled,
    sealedEmpty,
  ]);

  // Per-section zero-result logging — the only signal an operator gets that
  // search failed.
  //
  // DRIVEN BY `typedExhausted`, i.e. the WHOLE LADDER came up empty for the
  // term as typed. That is a deliberate narrowing of what gets logged (phase
  // 3): a term rescued at tier 1 or 2 is no longer a failed search, and
  // logging it would fill the operator's list with queries that work. What
  // still logs is the genuine failure — nothing in the catalog matched the
  // words as typed, at any precision — including when typo correction then
  // rescues it, because the spelling the user chose really did find nothing
  // and a typo is exactly the thing this log was built to surface.
  //
  // logZeroResultSearch() de-dupes per session, so this fires once per term,
  // and the corrected spelling is never passed to it.
  //
  // Never in exact mode (either section): an autocomplete pick is not a typed
  // query. The ladders are already disabled then, so typedExhausted is false;
  // the explicit guard keeps that true if the ladder wiring ever changes.
  useEffect(() => {
    if (!enabled || exactSection !== null || !singlesLadder.typedExhausted) return;
    logZeroResultSearch({
      query: trimmed,
      hadSeriesFilter: singlesSeries.trim() !== "",
      hadSetFilter: singlesSet.trim() !== "",
      catalogMode: "singles",
    });
  }, [enabled, exactSection, trimmed, singlesLadder.typedExhausted, singlesSeries, singlesSet]);
  useEffect(() => {
    if (!enabled || exactSection !== null || !sealedLadder.typedExhausted) return;
    logZeroResultSearch({
      query: trimmed,
      hadSeriesFilter: sealedSeries.trim() !== "",
      hadSetFilter: sealedSet.trim() !== "",
      catalogMode: "sealed",
    });
  }, [enabled, exactSection, trimmed, sealedLadder.typedExhausted, sealedSeries, sealedSet]);

  // Owned/Trend chips filter the current page client-side (the queries are
  // server-paginated), matching the dashboard.
  const singlesRows = (singlesQuery.data?.rows ?? []).filter((c) => {
    if (trendFilter === "all") return true;
    const sign = c.tcgplayer_card_price_delta_sign ?? 0;
    if (trendFilter === "up") return sign > 0;
    if (trendFilter === "down") return sign < 0;
    return true;
  });
  const sealedRows = (sealedQuery.data?.rows ?? []).filter((c) => {
    if (sealedOwned === "all") return true;
    const owned = (collectionQuantities.data?.[collectionKey(c.id, SEALED_PRODUCT_CARD_TYPE)] ?? 0) > 0;
    return sealedOwned === "owned" ? owned : !owned;
  });

  const singlesTotal = singlesQuery.data?.total ?? 0;
  const singlesPages = Math.max(1, Math.ceil(singlesTotal / SEARCH_PAGE_SIZE));
  const sealedTotal = sealedQuery.data?.total ?? 0;
  const sealedPages = Math.max(1, Math.ceil(sealedTotal / SEARCH_PAGE_SIZE));

  const singlesSortLabel =
    singlesSort === "relevance" &&
    !usesSearchRelevanceOrder({ ...EMPTY_POKEMON_CARD_FILTERS, name: trimmed, card_set: singlesSet })
      ? "best match"
      : SORT_LABELS[singlesSort];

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

  const activeSectionQuery = activeTab === "cards" ? singlesQuery : sealedQuery;
  const activeSectionLanded =
    activeSectionQuery.isSuccess && !activeSectionQuery.isPlaceholderData && !activeSectionQuery.isFetching;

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

  function OwnedChips({ value, onChange }: { value: OwnedFilterOption; onChange: (v: OwnedFilterOption) => void }) {
    return (
      <div className="db-chip-row" role="group" aria-label="Owned filter">
        {OWNED_CHIPS.map((k) => (
          <button
            key={k}
            type="button"
            className={`db-chip${value === k ? " db-chip--active" : ""}`}
            onClick={() => onChange(k)}
          >
            {OWNED_LABELS[k]}
          </button>
        ))}
      </div>
    );
  }

  // Header autocomplete pick: an exact-name search, not a typed query — so
  // this is a statement of fact, not a correction, and reuses
  // SearchSuggestionNotice's classes rather than its component (the shape is
  // different: no "did you mean", no rarity clause, and the undo clears
  // `exact` rather than pinning a typed term). Rendered in whichever section
  // the pick was for.
  const exactNotice = (
    <div className="search-suggest" role="status">
      <span className="search-suggest-applied">
        Exact name: <strong>“{trimmed}”</strong>
      </span>
      <span className="search-suggest-sep" aria-hidden>·</span>
      <button type="button" className="search-suggest-undo" onClick={clearExact}>
        Show all matches
      </button>
    </div>
  );

  return (
    <div className="app-shell">
      <main className="search-page">
        {/* Phones have no field in the header (SiteHeader.tsx). */}
        <div className="cx-phone-only">
          <SearchField />
        </div>
        {!enabled ? (
          <p className="text-muted search-page-hint">
            Type a card name or number (e.g. “Charizard 199/165”) to search the catalog.
          </p>
        ) : (
          <>
            <h1 className="search-page-title">
              Results for <span className="search-page-q">“{trimmed}”</span>
            </h1>

            {/* Segmented toggle — keeps sealed above the fold as a labelled,
                counted tab instead of buried under the cards grid. */}
            <div className="db-catalog-mode-row db-catalog-mode-row--left">
              <div className="db-catalog-mode-toggle" role="tablist" aria-label="Result type">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "cards"}
                  className={activeTab === "cards" ? "active" : ""}
                  onClick={() => setActiveTab("cards")}
                >
                  Cards{singlesQuery.data !== undefined ? ` · ${singlesTotal}` : ""}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "sealed"}
                  className={activeTab === "sealed" ? "active" : ""}
                  onClick={() => setActiveTab("sealed")}
                >
                  {/* Short label so the two tabs match in line count at
                      mobile width — "Sealed products · N" wrapped to 2
                      lines while "Cards · N" stayed on 1, reading as
                      lopsided (mobile audit). The section heading below
                      keeps the fuller "Sealed products" wording. */}
                  Sealed{sealedQuery.data !== undefined ? ` · ${sealedTotal}` : ""}
                </button>
              </div>
            </div>

            {/* ── Cards ────────────────────────────────────────────────────── */}
            {activeTab === "cards" && (
            <section className="search-section" aria-label="Cards">
              <h2 className="search-section-title">Cards</h2>

              <div className="db-filter-bar sp-filter-bar">
                <div className="db-filter-row">
                  <div className="db-filter-field">
                    <div className="db-filter-label">Series</div>
                    <Select
                      value={mainGroupSelectValue}
                      disabled={!seriesBootstrapped}
                      onChange={(e) => pickSinglesSeries(e.target.value)}
                      aria-label="Series"
                    >
                      <option value="">
                        {mainSeriesGroups.length === 0 ? "Loading series…" : "All series"}
                      </option>
                      {mainSeriesGroups.map((g) => (
                        <option key={g.groupKey} value={g.groupKey}>{g.displayName}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="db-filter-field">
                    <div className="db-filter-label">Set</div>
                    <Select
                      value={singlesSet}
                      disabled={!seriesBootstrapped || singlesSetOptionsQuery.isPending}
                      onChange={(e) => pickSinglesSet(e.target.value)}
                      aria-label="Set"
                      aria-busy={singlesSetOptionsQuery.isPending}
                    >
                      <option value="">
                        {singlesSetOptionsQuery.isPending
                          ? "Loading sets…"
                          : singlesSeries.trim()
                            ? "All sets in series"
                            : "All sets"}
                      </option>
                      {singlesSetOptions.map((s) => (
                        <option key={s} value={s}>{stripSetColonPrefix(setLabelForGroup(singlesSeries.trim(), s))}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="db-filter-field">
                    <div className="db-filter-label">Card #</div>
                    <input
                      value={singlesCardNumber}
                      onChange={(e) => setSinglesCardNumber(e.target.value)}
                      placeholder="e.g. 4, 102/88"
                      autoComplete="off"
                    />
                  </div>
                  <div className="db-filter-field">
                    <div className="db-filter-label">Promos &amp; specials</div>
                    <RarityFilterField
                      options={rarityOptions}
                      // What the GRID is using — a routed rarity must show
                      // here rather than reading "Any rarity" beside a grid
                      // that is clearly filtered.
                      value={effectiveRarityValues}
                      onChange={handleSinglesRarityChange}
                      loading={rarityVocabulary.isLoading}
                    />
                    <Select
                      value={secondaryGroupSelectValue}
                      disabled={!seriesBootstrapped}
                      onChange={(e) => pickSinglesSeries(e.target.value)}
                      aria-label="Promos and specials"
                    >
                      <option value="">
                        {secondarySeriesGroups.length === 0 ? "Loading…" : "All collections"}
                      </option>
                      {secondarySeriesGroups.map((g) => (
                        <option key={g.groupKey} value={g.groupKey}>{g.displayName}</option>
                      ))}
                    </Select>
                  </div>
                </div>
              </div>

              <div className="db-chip-filter-row">
                <OwnedChips value={singlesOwned} onChange={setSinglesOwned} />
                <div className="db-chip-divider" />
                <div className="db-chip-row" role="group" aria-label="Trend filter">
                  {TREND_CHIPS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={`db-chip${trendFilter === k ? " db-chip--active" : ""}`}
                      onClick={() => setTrendFilter(k)}
                    >
                      {TREND_LABELS[k]}
                    </button>
                  ))}
                </div>
                <div className="db-chip-divider" />
                <span className="db-chip-row-label">Sort</span>
                <div className="db-chip-row" role="group" aria-label="Sort">
                  {SINGLES_SORT_CHIPS.map((chip) => renderSortChip(chip, singlesSort, setSinglesSort))}
                </div>
                <div className="db-chip-row-spacer" />
                <button
                  type="button"
                  className="db-reset-filters"
                  disabled={singlesFilterCount === 0}
                  onClick={resetSinglesFilters}
                  title="Reset every card filter and the sort"
                >
                  <span className="db-reset-filters-icon" aria-hidden>↺</span>
                  Reset filters &amp; sort
                  {singlesFilterCount > 0 && <span className="db-reset-filters-count">{singlesFilterCount}</span>}
                </button>
              </div>

              <div ref={resultsRef} className="search-results" role="region" tabIndex={-1} aria-label="Card results">
              {singlesExact && exactNotice}

              {/* Auto-applied typo correction says so, and offers the way
                  back — searchSuggest.ts. Only ever shown after the term as
                  typed already returned nothing in this section. Never
                  alongside the exact-name notice (the ladder is disabled in
                  exact mode, so singlesSuggestion is always null then). */}
              {singlesSuggestion && (
                <SearchSuggestionNotice
                  suggestion={singlesSuggestion}
                  onKeepOriginal={keepOriginalSearchTerm}
                />
              )}

              <CatalogGrid
                rows={singlesRows}
                isSealedMode={false}
                isLoading={singlesQuery.isPending}
                isFetching={singlesQuery.isFetching}
                dataDefined={singlesQuery.data !== undefined}
                // The term actually searched, which is the corrected spelling
                // when one is in force — the notice above already says so, and
                // naming the typed term here would contradict it.
                emptyTitle={`No cards found for “${singlesName}”`}
                emptyBody="Check the spelling, or try widening the series, set or filters."
                page={Math.min(singlesPage, singlesPages)}
                totalPages={singlesPages}
                totalRaw={singlesTotal}
                pageSize={SEARCH_PAGE_SIZE}
                onPageChange={setSinglesPage}
                view={view}
                onViewChange={setView}
                sortLabel={singlesSortLabel}
                showSortLabel
                cardSetFilter={singlesSet}
                gradedHintsAllowed={gradedHintsAllowed}
                collectionQuantities={collectionQuantities.data}
                quickAdjustLot={quickAdjustLot}
                stepperRequireAuth={stepperRequireAuth}
                stepperBlockedReason={cardWriteGate.reason}
                onError={setError}
              />
              </div>
            </section>
            )}

            {/* ── Sealed products ──────────────────────────────────────────── */}
            {activeTab === "sealed" && (
            <section className="search-section" aria-label="Sealed products">
              <h2 className="search-section-title">Sealed products</h2>

              <div className="db-filter-bar sp-filter-bar">
                <div className="db-filter-row">
                  <div className="db-filter-field">
                    <div className="db-filter-label">Series</div>
                    <Select
                      value={sealedSeries}
                      disabled={sealedSeriesOptionsQuery.isPending}
                      onChange={(e) => setSealedSeries(e.target.value)}
                      aria-label="Series"
                      aria-busy={sealedSeriesOptionsQuery.isPending}
                    >
                      <option value="">
                        {sealedSeriesOptionsQuery.isPending ? "Loading series…" : "All series"}
                      </option>
                      {sealedSeriesOptions.map((r) => (
                        <option key={r.series} value={r.series}>{r.label}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="db-filter-field">
                    <div className="db-filter-label">Set</div>
                    <Select
                      value={sealedSet}
                      disabled={sealedSetOptionsQuery.isPending}
                      onChange={(e) => setSealedSet(e.target.value)}
                      aria-label="Set"
                      aria-busy={sealedSetOptionsQuery.isPending}
                    >
                      <option value="">
                        {sealedSetOptionsQuery.isPending ? "Loading sets…" : "All sets"}
                      </option>
                      {sealedSetOptions.map((s) => (
                        <option key={s} value={s}>{stripSetColonPrefix(s)}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="db-filter-field db-filter-field--chips db-filter-field--category">
                    <div className="db-filter-label">Product category</div>
                    <div className="db-chip-row" role="group" aria-label="Sealed product category">
                      {SEALED_CATEGORY_TABS.map((tab) => (
                        <button
                          key={tab.key}
                          type="button"
                          aria-pressed={sealedCategory === tab.key}
                          className={`db-chip db-chip--category${sealedCategory === tab.key ? " db-chip--active" : ""}`}
                          onClick={() => setSealedCategory(tab.key)}
                        >
                          {tab.title}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="db-chip-filter-row">
                <OwnedChips value={sealedOwned} onChange={setSealedOwned} />
                <div className="db-chip-divider" />
                <span className="db-chip-row-label">Sort</span>
                <div className="db-chip-row" role="group" aria-label="Sort">
                  {SEALED_SORT_CHIPS.map((chip) => renderSortChip(chip, sealedSort, setSealedSort))}
                </div>
                <div className="db-chip-row-spacer" />
                <button
                  type="button"
                  className="db-reset-filters"
                  disabled={sealedFilterCount === 0}
                  onClick={resetSealedFilters}
                  title="Reset every sealed filter and the sort"
                >
                  <span className="db-reset-filters-icon" aria-hidden>↺</span>
                  Reset filters &amp; sort
                  {sealedFilterCount > 0 && <span className="db-reset-filters-count">{sealedFilterCount}</span>}
                </button>
              </div>

              <div ref={resultsRef} className="search-results" role="region" tabIndex={-1} aria-label="Sealed product results">
              {sealedExact && exactNotice}

              {sealedSuggestion && (
                <SearchSuggestionNotice
                  suggestion={sealedSuggestion}
                  onKeepOriginal={keepOriginalSearchTerm}
                />
              )}

              <CatalogGrid
                rows={sealedRows}
                isSealedMode
                isLoading={sealedQuery.isPending}
                isFetching={sealedQuery.isFetching}
                dataDefined={sealedQuery.data !== undefined}
                emptyTitle={`No sealed products found for “${sealedName}”`}
                emptyBody="Sealed product names lead with their set — try the set name or widen the filters."
                page={Math.min(sealedPage, sealedPages)}
                totalPages={sealedPages}
                totalRaw={sealedTotal}
                pageSize={SEARCH_PAGE_SIZE}
                onPageChange={setSealedPage}
                view={view}
                onViewChange={setView}
                sortLabel={SORT_LABELS[sealedSort]}
                showSortLabel
                cardSetFilter=""
                gradedHintsAllowed={false}
                collectionQuantities={collectionQuantities.data}
                quickAdjustLot={quickAdjustLot}
                stepperRequireAuth={stepperRequireAuth}
                stepperBlockedReason={cardWriteGate.reason}
                onError={setError}
              />
              </div>
            </section>
            )}
          </>
        )}

        {error && <p className="error">{error}</p>}
        {collectionSignInPrompt.element}
      </main>
    </div>
  );
}
