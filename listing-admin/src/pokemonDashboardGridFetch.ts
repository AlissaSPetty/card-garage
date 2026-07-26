import { supabase } from "./supabaseClient";
import { ID_CHUNK, chunkedIn } from "./idChunks";

export const POKEMON_CARDS_PAGE_SIZE = 30;

export const SUN_AND_MOON_DISPLAY = "Sun and Moon";

// Real series values stored in the DB for Sun & Moon era cards.
export const SUN_AND_MOON_SERIES_VALUES = [
  "SM - BURNING SHADOWS",
  "SM - CELESTIAL STORM",
  "SM - COSMIC ECLIPSE",
  "SM - CRIMSON INVASION",
  "SM - FORBIDDEN LIGHT",
  "SM - GUARDIANS RISING",
  "SM - LOST THUNDER",
  "SM - TEAM UP",
  "SM - ULTRA PRISM",
  "SM - UNBROKEN BONDS",
  "SM - UNIFIED MINDS",
  "SM BASE SET",
  "SM PROMOS",
  "SM TRAINER KIT",
] as const;

/** Strips the "SM - " / "SM " prefix from a set display name. */
export function stripSmPrefix(name: string): string {
  return name.replace(/^SM\s*-\s*/i, "").replace(/^SM\s+/i, "").trim();
}

export const XY_DISPLAY = "XY";

// Real series values stored in the DB for XY era cards.
export const XY_SERIES_VALUES = [
  "XY - ANCIENT ORIGINS",
  "XY - BREAKPOINT",
  "XY - BREAKTHROUGH",
  "XY - EVOLUTIONS",
  "XY - FATES COLLIDE",
  "XY - FLASHFIRE",
  "XY - FURIOUS FISTS",
  "XY - PHANTOM FORCES",
  "XY - PRIMAL CLASH",
  "XY - ROARING SKIES",
  "XY - STEAM SIEGE",
  "XY BASE SET",
  "XY PROMOS",
  "XY TRAINER KIT",
] as const;

/** Strips the "XY - " / "XY " prefix from a set display name. */
export function stripXyPrefix(name: string): string {
  return name.replace(/^XY\s*-\s*/i, "").replace(/^XY\s+/i, "").trim();
}

// Promo series that live under a parent series in the UI.
// Key = promo DB series value, value = parent DB series value.
export const PROMO_PARENT_SERIES: Record<string, string> = {
  "BLACK AND WHITE PROMOS": "BLACK AND WHITE",
  "DIAMOND AND PEARL PROMOS": "DIAMOND AND PEARL",
  "HGSS PROMOS": "HEARTGOLD SOULSILVER",
};

// Inverse: parent DB series value → promo DB series values to append as sets.
export const PARENT_PROMO_SERIES: Record<string, string[]> = {
  "BLACK AND WHITE": ["BLACK AND WHITE PROMOS"],
  "DIAMOND AND PEARL": ["DIAMOND AND PEARL PROMOS"],
  "HEARTGOLD SOULSILVER": ["HGSS PROMOS"],
};

// card_set values (exact) that belong to a subsumed promo series.
// When one of these is the active set filter, the parent series filter must be skipped —
// promo cards have a different `series` column value than their display parent.
export const SUBSUMED_PROMO_CARD_SETS = new Set([
  "Black and White Promos",
  "Diamond and Pearl Promos",
  "HGSS Promos",
]);

export type CardSortOption = "card_number" | "price_high" | "price_low" | "name_asc" | "name_desc";
export type OwnedFilterOption = "all" | "owned" | "not_owned";
export type TrendFilterOption = "all" | "up" | "down";

export type PokemonCardFilters = {
  name: string;
  series: string;
  card_set: string;
  card_number: string;
  sort: CardSortOption;
  owned: OwnedFilterOption;
};

export const EMPTY_POKEMON_CARD_FILTERS: PokemonCardFilters = {
  name: "",
  series: "",
  card_set: "",
  card_number: "",
  sort: "card_number",
  owned: "all",
};

/** True when no filter narrows the grid — the query then excludes hot movers (see below). */
export function isUnfilteredGridQuery(filters: PokemonCardFilters): boolean {
  return (
    !filters.name.trim() &&
    !filters.series.trim() &&
    !filters.card_set.trim() &&
    !filters.card_number.trim() &&
    filters.owned === "all"
  );
}

export type PokemonCardImageRow = {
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
  created_at: string;
  updated_at: string;
  last_market_comp_at: string | null;
  last_sold_comp_at: string | null;
  tcgplayer_card_max_abs_price_delta_cents: number | null;
  tcgplayer_card_price_delta_sign: number | null;
  tcgplayer_delta_normal_cents: number | null;
  tcgplayer_delta_holo_cents: number | null;
  tcgplayer_delta_reverse_holo_cents: number | null;
  card_number_sort_primary: number | null;
  card_number_sort_secondary: number | null;
  retail_price_cents?: number | null;
  set_release_date?: string | null;
};

export type DashboardGridQueryResult = {
  rows: PokemonCardImageRow[];
  total: number;
};

export const SEALED_PRODUCTS_PAGE_SIZE = 25;

const SEALED_PRODUCTS_BROWSE_SELECT =
  "id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, card_set, series, rarity, card_number, updated_at, retail_price_cents, set_release_date, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign";

// Sealed grid sorts: no set-number concept, but release date applies (the old
// tabbed sealed browser's "newest" sort, restored 2026-07-17).
export type SealedSortOption =
  | "name_asc"
  | "name_desc"
  | "price_high"
  | "price_low"
  | "release_new"
  | "release_old";

export type SealedGridFilters = {
  name: string;
  category: string;
  // Series/Set dropdowns: both applied as eq filters here. Option scoping is
  // one-way (2026-07-25) — list_distinct_sealed_card_sets(p_series) narrows
  // the set list to the selected series; list_distinct_sealed_series() is
  // never narrowed by the selected set.
  series: string;
  card_set: string;
  sort: SealedSortOption;
};

// Sort → primary order column. `name` gets a secondary name tiebreak skipped;
// every sort ends with a unique `id` tiebreak (see fetchSealedDashboardGrid).
// Index note: the sealed indexes (20260708000000) are (set_release_date DESC
// NULLS LAST, name, id); neither release sort walks them any more (both lead
// with `is_unreleased` since 20260924000000), so both sort in memory —
// acceptable at sealed-catalog size (~4.4k rows).
//
// `unreleasedLast` prepends `is_unreleased asc nullslast` (false → true →
// null), keeping preorder/announced products at the END of the grid instead
// of at the top of release_new. Do not drop it without also reverting the
// view column — the grid is server-paginated, so a client-side reorder would
// only reorder the current page.
const SEALED_SORT_ORDER: Record<
  SealedSortOption,
  { column: string; ascending: boolean; unreleasedLast?: boolean }
> = {
  name_asc: { column: "name", ascending: true },
  name_desc: { column: "name", ascending: false },
  price_low: { column: "tcgplayer_price_cents", ascending: true },
  price_high: { column: "tcgplayer_price_cents", ascending: false },
  release_new: { column: "set_release_date", ascending: false, unreleasedLast: true },
  release_old: { column: "set_release_date", ascending: true, unreleasedLast: true },
};

const SEALED_GRID_SELECT = `${SEALED_PRODUCTS_BROWSE_SELECT}, category`;

/**
 * Unified sealed-product grid, mirroring fetchPokemonDashboardGrid's shape
 * (Inventory Grid redesign, 2026-07) — sealed mode now shares the same
 * Cards/Compact/List rendering as singles instead of the old tabbed "hot
 * movers per category" carousel. Sorts by name, price, or set release date
 * (no set-number concept for sealed products); category is the `pokemon_sealed_products_browse`
 * view's own computed column (see `sealed_product_category()` in CLAUDE.md).
 */
export function fetchSealedDashboardGrid(args: {
  page: number;
  filters: SealedGridFilters;
  /** TanStack Query's signal — aborting cancels the PostgREST request (and its
   *  DB statement) when the key changes mid-flight, instead of letting every
   *  abandoned fetch run to completion server-side. */
  signal?: AbortSignal;
}): Promise<DashboardGridQueryResult> {
  const { page, filters, signal } = args;
  const from = (page - 1) * SEALED_PRODUCTS_PAGE_SIZE;
  const to = from + SEALED_PRODUCTS_PAGE_SIZE - 1;
  let q = supabase
    .from("pokemon_sealed_products_browse")
    // count: "estimated" (not "exact") — see the note in fetchPokemonDashboardGrid.
    .select(SEALED_GRID_SELECT, { count: "estimated" });
  const namePat = ilikeContainsPattern(filters.name);
  if (namePat) q = q.ilike("name", namePat);
  if (filters.category && filters.category !== "all") q = q.eq("category", filters.category);
  if (filters.series.trim()) q = q.eq("series", filters.series.trim());
  if (filters.card_set.trim()) q = q.eq("card_set", filters.card_set.trim());
  const ord = SEALED_SORT_ORDER[filters.sort] ?? SEALED_SORT_ORDER.name_asc;
  let ordered = ord.unreleasedLast
    ? q
        .order("is_unreleased", { ascending: true, nullsFirst: false })
        .order(ord.column, { ascending: ord.ascending, nullsFirst: false })
    : q.order(ord.column, { ascending: ord.ascending, nullsFirst: false });
  if (ord.column !== "name") ordered = ordered.order("name", { ascending: true });
  // Trailing unique tiebreak: rows with identical sort keys (same release date
  // + name) otherwise have no stable order across paginated range() fetches.
  // The sealed indexes already end in `id`, so this is free for indexed sorts.
  ordered = ordered.order("id", { ascending: true });
  // typeof guard: duck-typed test mocks of the builder don't implement abortSignal.
  if (signal && typeof ordered.abortSignal === "function") ordered = ordered.abortSignal(signal);
  return ordered.range(from, to).then(({ data, error: e, count }) => {
    if (e) throw e;
    return { rows: (data ?? []) as unknown as PokemonCardImageRow[], total: count ?? 0 };
  }) as Promise<DashboardGridQueryResult>;
}

export function ilikeContainsPattern(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const safe = t.replace(/[%_\\]/g, "");
  if (!safe) return null;
  return `%${safe}%`;
}

/**
 * Whether `series` should also filter a `card_set` query — false for the
 * virtual Sun & Moon / XY groupings and subsumed promo sets, where card_set
 * alone identifies the set (its real `series` DB value differs/doesn't apply).
 * Shared by fetchSetValueRankIds and fetchCardsForSet so the two "cards in
 * this set" queries can never disagree on set identity.
 */
function setIdentityUsesSeriesFilter(series: string, card_set: string): boolean {
  const seriesTrim = series.trim();
  return (
    Boolean(seriesTrim) &&
    seriesTrim !== SUN_AND_MOON_DISPLAY &&
    seriesTrim !== XY_DISPLAY &&
    !SUBSUMED_PROMO_CARD_SETS.has(card_set)
  );
}

/** Builds the path to the set-completion page for a card's series + card_set. */
export function buildSetCompletionPath(series: string | null | undefined, card_set: string): string {
  const params = new URLSearchParams();
  if (series && series.trim()) params.set("series", series.trim());
  params.set("set", card_set);
  return `/set?${params.toString()}`;
}

/**
 * Ordered card IDs for a set, ranked by TCGplayer price (high → low) with the
 * same tie-breaks the grid uses for its price_high sort. Powers the set value
 * rank badge so the rank stays stable regardless of the active sort.
 */
export function fetchSetValueRankIds(args: {
  series: string;
  card_set: string;
}): Promise<string[]> {
  return fetchSetValueRankRows(args).then((rows) => rows.map((r) => r.id));
}

export type SetValueRankRow = {
  id: string;
  rarity: string | null;
  name: string;
  image_url: string | null;
  card_number: string | null;
  tcgplayer_price_cents: number | null;
};

/**
 * Same price-ranked whole-set query as fetchSetValueRankIds, but returning
 * `rarity` alongside each id so CardDetailPage can derive BOTH the set value
 * rank and the sidebar set-completion stats from one cached fetch (it
 * previously ran a second whole-set query just for id+rarity). Also carries
 * name/image_url/card_number/tcgplayer_price_cents — the row set is already
 * ordered price-high-to-low, so the first 3 rows double as the "top 3 most
 * valuable cards in this set" teaser without a second query.
 */
export function fetchSetValueRankRows(args: {
  series: string;
  card_set: string;
}): Promise<SetValueRankRow[]> {
  const { series, card_set } = args;
  let q = supabase
    .from("pokemon_card_images_with_market_activity")
    .select("id, rarity, name, image_url, card_number, tcgplayer_price_cents")
    .not("card_number", "is", null)
    .neq("card_number", "")
    .eq("card_set", card_set);
  if (setIdentityUsesSeriesFilter(series, card_set)) q = q.eq("series", series.trim());
  return q
    .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
    .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
    .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
    .limit(2000)
    .then(({ data, error: e }) => {
      if (e) throw e;
      return (Array.isArray(data) ? data : []) as SetValueRankRow[];
    }) as Promise<SetValueRankRow[]>;
}

export type SetCompletionCardRow = {
  id: string;
  name: string;
  image_url: string | null;
  card_number: string | null;
  rarity: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
};

const SET_COMPLETION_CARD_SELECT =
  "id, name, image_url, card_number, rarity, tcgplayer_price_cents, tcgplayer_prices_by_finish";

/**
 * Every single card in a set (full rows, card-number order) — backs the
 * standalone set-completion page (SetCompletionPage.tsx). Distinct from
 * fetchSetValueRankIds, which returns only ids in price-rank order.
 */
export function fetchCardsForSet(args: {
  series: string;
  card_set: string;
}): Promise<SetCompletionCardRow[]> {
  const { series, card_set } = args;
  // Queries the view, not the base table — pokemon_card_images has no
  // card_number_sort_primary/_secondary columns (view-only, materialized by
  // refresh_tcgplayer_price_deltas()); ordering by them against the base
  // table 400s. Same table fetchSetValueRankIds already uses.
  let q = supabase
    .from("pokemon_card_images_with_market_activity")
    .select(SET_COMPLETION_CARD_SELECT)
    .not("card_number", "is", null)
    .neq("card_number", "")
    .eq("card_set", card_set);
  if (setIdentityUsesSeriesFilter(series, card_set)) q = q.eq("series", series.trim());
  return q
    .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
    .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
    .order("name", { ascending: true })
    .limit(2000)
    .then(({ data, error: e }) => {
      if (e) throw e;
      return (data ?? []) as SetCompletionCardRow[];
    }) as Promise<SetCompletionCardRow[]>;
}

/**
 * Postgres orders these columns NULLS LAST in every chain below — ascending and
 * descending alike, because each `.order()` passes `nullsFirst: false`.
 *
 * `dir` is applied to the value comparison ONLY. Negating the whole result
 * would flip nulls to the front on every descending sort, which is exactly the
 * kind of divergence this mirror exists to prevent.
 */
function cmpNullsLast<T>(
  a: T | null | undefined,
  b: T | null | undefined,
  compare: (x: T, y: T) => number,
  dir: 1 | -1 = 1,
): number {
  const aNull = a == null;
  const bNull = b == null;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  return dir * compare(a as T, b as T);
}

const cmpText = (x: string, y: string) => x.localeCompare(y);
const cmpNum = (x: number, y: number) => x - y;

/**
 * Client-side mirror of the `.order()` chains applied below. Only used by the
 * chunked "owned" path, which has to merge several server responses and can no
 * longer rely on a single server-side sort. Any change to the chains must be
 * mirrored here or the owned filter's page order silently diverges from every
 * other filter's.
 */
export function gridRowComparator(
  sort: string,
  setPick: string,
): (a: PokemonCardImageRow, b: PokemonCardImageRow) => number {
  const byCardNumber = (a: PokemonCardImageRow, b: PokemonCardImageRow) =>
    cmpNullsLast(a.card_number_sort_primary, b.card_number_sort_primary, cmpNum) ||
    cmpNullsLast(a.card_number_sort_secondary, b.card_number_sort_secondary, cmpNum);

  if (sort === "name_asc" || sort === "name_desc") {
    const dir = sort === "name_asc" ? 1 : -1;
    return (a, b) => cmpNullsLast(a.name, b.name, cmpText, dir) || byCardNumber(a, b);
  }
  if (sort === "price_high" || sort === "price_low") {
    const dir = sort === "price_low" ? 1 : -1;
    return (a, b) =>
      cmpNullsLast(a.tcgplayer_price_cents, b.tcgplayer_price_cents, cmpNum, dir) ||
      byCardNumber(a, b) ||
      cmpNullsLast(a.name, b.name, cmpText);
  }
  if (setPick) {
    return (a, b) => byCardNumber(a, b) || cmpNullsLast(a.name, b.name, cmpText);
  }
  return (a, b) =>
    cmpNullsLast(
      a.tcgplayer_card_max_abs_price_delta_cents,
      b.tcgplayer_card_max_abs_price_delta_cents,
      cmpNum,
      -1,
    ) || cmpNullsLast(a.name, b.name, cmpText);
}

export function fetchPokemonDashboardGrid(args: {
  page: number;
  filters: PokemonCardFilters;
  hotIds: string[];
  ownedCardIds?: string[];
  /** See fetchSealedDashboardGrid — cancels the server-side query on abort. */
  signal?: AbortSignal;
}): Promise<DashboardGridQueryResult> {
  const { page, filters, hotIds, ownedCardIds = [], signal } = args;

  // Short-circuit: "owned" filter with no owned cards → always empty.
  if (filters.owned === "owned" && ownedCardIds.length === 0) {
    return Promise.resolve({ rows: [], total: 0 });
  }
  // An owned-id list past this size can't ride in the URL — see idChunks.ts.
  // Both branches below fall back to a client-side path in that case.
  const ownedIdsFitInUrl = ownedCardIds.length <= ID_CHUNK;
  const from = (page - 1) * POKEMON_CARDS_PAGE_SIZE;
  const to = from + POKEMON_CARDS_PAGE_SIZE - 1;
  const seriesPick = filters.series.trim();
  const setPick = filters.card_set.trim();
  const sort = filters.sort ?? "card_number";
  const unfiltered = isUnfilteredGridQuery(filters);

  /**
   * Builds the fully filtered + ordered query. `ownedIn` is the owned-id
   * filter, passed per chunk by the chunked path below and as the whole list
   * when it fits in the URL.
   */
  const buildQuery = (ownedIn: string[] | null) => {
    let q = supabase
      .from("pokemon_card_images_with_market_activity")
      .select(
        "id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, holo_image_url, reverse_holo_image_url, series, card_set, details, rarity, artist, card_number, created_at, updated_at, last_market_comp_at, last_sold_comp_at, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign, tcgplayer_delta_normal_cents, tcgplayer_delta_holo_cents, tcgplayer_delta_reverse_holo_cents, card_number_sort_primary, card_number_sort_secondary",
        // count: "estimated", NOT "exact" — an exact count makes Postgres evaluate
        // the ENTIRE filtered row set (up to all ~250k rows on broad filters/name
        // search) just to produce `total`, which routinely blew the API roles'
        // statement_timeout (~3s anon / ~8s authenticated) and surfaced as
        // "canceling statement due to statement timeout" while the grid loaded.
        // Estimated = exact below PostgREST's max-rows cap (typical set-scoped
        // grids stay exact), planner estimate above it (only pagination/"N cards"
        // display precision is affected on broad queries).
        { count: "estimated" },
      );
    q = q.not("card_number", "is", null).neq("card_number", "");
    const addIlike = (
      column: keyof Pick<PokemonCardImageRow, "name" | "card_number">,
      value: string,
    ) => {
      const pat = ilikeContainsPattern(value);
      if (pat) q = q.ilike(column, pat);
    };
    addIlike("name", filters.name);
    if (seriesPick === SUN_AND_MOON_DISPLAY) {
      if (setPick) {
        q = q.eq("card_set", setPick);
      } else {
        q = q.in("series", SUN_AND_MOON_SERIES_VALUES as unknown as string[]);
      }
    } else if (seriesPick === XY_DISPLAY) {
      if (setPick) {
        q = q.eq("card_set", setPick);
      } else {
        q = q.in("series", XY_SERIES_VALUES as unknown as string[]);
      }
    } else if (setPick && SUBSUMED_PROMO_CARD_SETS.has(setPick)) {
      // Promo set displayed under a parent series — its real series differs from the parent,
      // so filter by card_set alone.
      q = q.eq("card_set", setPick);
    } else {
      if (seriesPick) q = q.eq("series", seriesPick);
      if (setPick) q = q.eq("card_set", setPick);
    }
    addIlike("card_number", filters.card_number);
    if (ownedIn) {
      q = q.in("id", ownedIn);
    } else if (filters.owned === "not_owned" && ownedCardIds.length > 0 && ownedIdsFitInUrl) {
      q = q.not("id", "in", `(${ownedCardIds.join(",")})`);
    }
    if (unfiltered && hotIds.length > 0) {
      q = q.not("id", "in", `(${hotIds.join(",")})`);
    }
    let ordered = q;
    if (sort === "name_asc" || sort === "name_desc") {
      ordered = q
        .order("name", { ascending: sort === "name_asc" })
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false });
    } else if (sort === "price_high" || sort === "price_low") {
      ordered = q
        .order("tcgplayer_price_cents", { ascending: sort === "price_low", nullsFirst: false })
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
        .order("name", { ascending: true });
    } else if (setPick) {
      ordered = q
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
        .order("name", { ascending: true });
    } else {
      ordered = q
        .order("tcgplayer_card_max_abs_price_delta_cents", {
          ascending: false,
          nullsFirst: false,
        })
        .order("name", { ascending: true });
    }
    // typeof guard: duck-typed test mocks of the builder don't implement abortSignal.
    if (signal && typeof ordered.abortSignal === "function") ordered = ordered.abortSignal(signal);
    return ordered;
  };

  // ── Owned filter, list too long for one URL ──────────────────────────────
  // Fetch every matching owned row a chunk at a time, then sort and paginate
  // in the client. Bounded by the collection's size, and `total` comes out
  // exact rather than estimated. A chunk holds at most ID_CHUNK rows, so the
  // per-chunk paging never needs a second request.
  if (filters.owned === "owned" && !ownedIdsFitInUrl) {
    return chunkedIn<PokemonCardImageRow>(ownedCardIds, async (chunk, cFrom, cTo) => {
      const { data, error: e } = await buildQuery(chunk).range(cFrom, cTo);
      if (e) throw e;
      return (data ?? []) as PokemonCardImageRow[];
    }).then((all) => {
      all.sort(gridRowComparator(sort, setPick));
      return { rows: all.slice(from, to + 1), total: all.length };
    });
  }

  // ── Not-owned filter, list too long for one URL ──────────────────────────
  // The exclusion is dropped from the query and applied to the page in the
  // client. Deliberately NOT re-filled from the next rows: taking a fixed
  // POKEMON_CARDS_PAGE_SIZE after filtering would shift every subsequent
  // page's offset and duplicate rows across pages.
  //
  // The cost is that a page renders short by however many of its rows the user
  // owns — and that is NOT always marginal. Measured 2026-07-26 against a
  // 431-holding fixture whose filtered view was mostly owned: 7 tiles on a
  // 30-row page. It degrades rather than fails (the unchunked query 400'd
  // outright past ~250 ids), but the proper fix is a grid RPC doing the
  // anti-join server-side, where the id list never enters the URL at all.
  if (filters.owned === "not_owned" && !ownedIdsFitInUrl) {
    const ownedSet = new Set(ownedCardIds);
    return buildQuery(null)
      .range(from, to)
      .then(({ data, error: e, count }) => {
        if (e) throw e;
        const rows = ((data ?? []) as PokemonCardImageRow[]).filter((r) => !ownedSet.has(r.id));
        return { rows, total: count ?? 0 };
      }) as Promise<DashboardGridQueryResult>;
  }

  const ownedIn =
    filters.owned === "owned" && ownedCardIds.length > 0 ? ownedCardIds : null;
  return buildQuery(ownedIn)
    .range(from, to)
    .then(({ data, error: e, count }) => {
      if (e) throw e;
      return { rows: (data ?? []) as PokemonCardImageRow[], total: count ?? 0 };
    }) as Promise<DashboardGridQueryResult>;
}
