import { fetchRetailPriceSources } from "./retailPriceSource";
import { setPath } from "./setPath";
import { supabase } from "./supabaseClient";
import { ID_CHUNK, chunkedIn } from "./idChunks";
import { IS_SINGLE_COLUMN, setChecklistRows } from "./catalogKind";
import { hasNumberTerm, parseCardSearchQuery } from "./cardSearchQuery";
import {
  ilikeContainsPattern,
  nameSearchFilterForTier,
  type NameSearchTier,
} from "./cardNameSearch";

// Re-exported, not redefined: the contains-pattern builder moved next to the
// tokenizer when the relaxation ladder landed (it is tier 0), and
// csvImport/matchCsvRowToCard.ts imports it from here.
export { ilikeContainsPattern };
export { MAX_NAME_SEARCH_TIER, NAME_SEARCH_TIERS, type NameSearchTier } from "./cardNameSearch";

export const POKEMON_CARDS_PAGE_SIZE = 30;

/**
 * `relevance` is the search-results default (2026-07-30): newest set first,
 * because someone looking up a card they just pulled is holding a recent
 * printing. It has no sort chip — like `card_number` it is an implicit default,
 * selected by typing in the search box and left behind as soon as the user
 * picks a real sort.
 */
export type CardSortOption =
  | "card_number"
  | "card_number_asc"
  | "card_number_desc"
  | "relevance"
  | "price_high"
  | "price_low"
  | "name_asc"
  | "name_desc"
  | "release_new"
  | "release_old"
  /** Size of the last TCGplayer price change, either way. */
  | "move_high"
  | "move_low";
export type OwnedFilterOption = "all" | "owned" | "not_owned";
export type TrendFilterOption = "all" | "up" | "down";

export type PokemonCardFilters = {
  name: string;
  /**
   * Series GROUP key (pokemon_series_group.group_key — "sv", "sm",
   * "burger-king-promos"), NOT a raw pokemon_card_images.series value, since
   * 2026-07-29. The raw values a group covers come from seriesGroups.ts and
   * are passed to the grid fetch as `seriesValues`.
   */
  series: string;
  card_set: string;
  card_number: string;
  /**
   * Rarity values to restrict to, applied as ONE `.in('rarity', …)`.
   *
   * An ARRAY, not a single string, because it has two sources that must not be
   * allowed to diverge: the toolbar's Rarity dropdown sets `[value]`, and
   * search rarity ROUTING (fuzzy search phase 5) sets the whole matched list —
   * "illustration rare" legitimately means BOTH `Illustration Rare` and
   * `Special Illustration Rare`, which no single-string shape can express.
   * Empty = no rarity filter.
   */
  rarityValues: string[];
  sort: CardSortOption;
  owned: OwnedFilterOption;
};

export const EMPTY_POKEMON_CARD_FILTERS: PokemonCardFilters = {
  name: "",
  series: "",
  card_set: "",
  card_number: "",
  rarityValues: [],
  sort: "card_number",
  owned: "all",
};

/**
 * Below this length a name term is not worth reordering for — and, more to the
 * point, `pg_trgm` needs three characters to serve an `ilike '%…%'` at all
 * (20260824000000), so a one- or two-character query is the pathological broad
 * scan. Those keep the existing price-movement ordering, which has a btree
 * index the planner can walk instead of sorting the whole match set.
 */
const MIN_RELEVANCE_NAME_LENGTH = 3;

/**
 * True when the grid should rank by set recency rather than by price movement:
 * the user is looking up a specific card, and the newest printing is the one
 * they just pulled. Only ever applies to the DEFAULT sort — an explicit
 * price/name sort is the user overriding this, and wins.
 */
export function usesSearchRelevanceOrder(filters: PokemonCardFilters): boolean {
  // Must be the relevance sort specifically. Checking "is this the default"
  // instead was the bug the 2026-07-30 browser pass caught: the dashboard lands
  // on price_high and keeps it while the user types, so a check against
  // EMPTY_POKEMON_CARD_FILTERS.sort ("card_number") passed every unit test and
  // never once fired in the running app.
  if (filters.sort !== "relevance") return false;
  // A picked set has exactly one release date, so recency cannot order it;
  // card-number order is what someone browsing a set wants.
  if (filters.card_set.trim()) return false;
  const parsed = parseCardSearchQuery(filters.name);
  if (hasNumberTerm(parsed) || filters.card_number.trim()) return true;
  return parsed.name.length >= MIN_RELEVANCE_NAME_LENGTH;
}

/** True when no filter narrows the grid — the query then excludes hot movers (see below). */

/** True when no filter narrows the grid — the query then excludes hot movers (see below). */
function isUnfilteredGridQuery(filters: PokemonCardFilters): boolean {
  return (
    !filters.name.trim() &&
    !filters.series.trim() &&
    !filters.card_set.trim() &&
    !filters.card_number.trim() &&
    filters.rarityValues.length === 0 &&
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
  /** Sealed grid only: attached from the base table, see retailPriceSource.ts. */
  retail_price_source?: string | null;
  set_release_date?: string | null;
};

export type DashboardGridQueryResult = {
  rows: PokemonCardImageRow[];
  total: number;
  /** Rows the server sent for this page. More than `rows` when owned ones were taken out here. */
  fetched?: number;
};

export const SEALED_PRODUCTS_PAGE_SIZE = 25;

const SEALED_PRODUCTS_BROWSE_SELECT =
  "id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, card_set, series, rarity, card_number, updated_at, retail_price_cents, set_release_date, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign";

// Sealed grid sorts: no set-number concept, but release date applies (the old
// tabbed sealed browser's "newest" sort, restored 2026-07-17).
// No name sort: sealed names are long strings that lead with their set, so
// alphabetical is a fake grouping.
export type SealedSortOption =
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
// As of 20261023000000 the view's `is_unreleased` uses `set_release_date >=
// current_date`, so it now also flags rolling-placeholder dates equal to
// current_date (the tcgcsv catch-all "Miscellaneous Cards & Products" group);
// those undated/placeholder products therefore also land at the end here.
/**
 * Sealed products are shopped newest-first — a just-released set is the thing
 * buyers and sellers care about. Also the cheapest sealed sort. This is the
 * value "Reset all filters & sort" returns to, and the fallback for an
 * unrecognized sort.
 */
export const SEALED_DEFAULT_SORT: SealedSortOption = "release_new";

/**
 * The key a header-suggestion pick filters on: trimmed, whitespace collapsed,
 * lowercased — the client half of `name_base_lc` / `name_lc`
 * (20261113000000), which fold the same way server-side. Case folding is what
 * makes "Charizard ex" also return the "Charizard EX" printings.
 */
export function exactNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

const SEALED_SORT_ORDER: Record<
  SealedSortOption,
  { column: string; ascending: boolean; unreleasedLast?: boolean }
> = {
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
 * movers per category" carousel. Sorts by set release date (the default) or
 * price — no set-number concept for sealed products, and no name sort; category is the `pokemon_sealed_products_browse`
 * view's own computed column (see `sealed_product_category()` in CLAUDE.md).
 */
export function fetchSealedDashboardGrid(args: {
  page: number;
  filters: SealedGridFilters;
  /**
   * Which rung of the relaxation ladder to search at (cardNameSearch.ts).
   * Defaults to the widest, 2, which is exactly what this function did before
   * the ladder existed — so the callers with no name term at all (HomePage's
   * latest-set strip, SetsDirectoryPage) are unaffected and need no argument.
   * The grids that resolve a tier pass it explicitly.
   */
  nameTier?: NameSearchTier;
  /** Rows per page. Defaults to SEALED_PRODUCTS_PAGE_SIZE (the dashboard's);
   *  the /search page passes a smaller value. */
  pageSize?: number;
  /**
   * Exact-name search (header autocomplete Sealed pick): when set, the name
   * match is `.eq("name_lc", exactNameKey(exactName))` — the view's
   * case-folded, whitespace-collapsed FULL name, the key
   * `suggest_search_names()` counted (20261113000000) — instead of the
   * ladder filter; `nameTier`/`filters.name` are ignored. Category/series/set
   * filters and sort still AND on top.
   */
  exactName?: string;
  /** Raw series values of a series GROUP. Replaces `filters.series`, which is one raw value. */
  seriesValues?: string[];
  /** Have / missing, by id. */
  owned?: OwnedFilterOption;
  ownedCardIds?: string[];
  /** TanStack Query's signal — aborting cancels the PostgREST request (and its
   *  DB statement) when the key changes mid-flight, instead of letting every
   *  abandoned fetch run to completion server-side. */
  signal?: AbortSignal;
}): Promise<DashboardGridQueryResult> {
  const { page, filters, nameTier = 2, pageSize = SEALED_PRODUCTS_PAGE_SIZE, exactName, seriesValues, owned = "all", ownedCardIds = [], signal } = args;
  if (owned === "owned" && ownedCardIds.length === 0) return Promise.resolve({ rows: [], total: 0 });
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const fits = ownedCardIds.length <= ID_CHUNK;
  const ord = SEALED_SORT_ORDER[filters.sort] ?? SEALED_SORT_ORDER[SEALED_DEFAULT_SORT];
  const buildQuery = (ownedIn: string[] | null) => {
    let q = supabase
      .from("pokemon_sealed_products_browse")
      // count: "estimated" (not "exact") — see the note in fetchPokemonDashboardGrid.
      .select(SEALED_GRID_SELECT, { count: "estimated" });
    // Name match walks the relaxation ladder (cardNameSearch.ts): tier 0 is the
    // old phrase `ilike`, tiers 1–2 are word-boundary patterns, each its own
    // filter on the same column, which PostgREST ANDs. A sealed product's name
    // leads with its set, so "elite trainer box surging" is a normal thing to
    // type and returns nothing as a phrase — but "surging sparks booster box"
    // IS a phrase, and tier 0 keeps its exact old result set.
    const sealedNameFilter = exactName ? null : nameSearchFilterForTier(filters.name, nameTier);
    if (exactName) {
      q = q.eq("name_lc", exactNameKey(exactName));
    } else if (sealedNameFilter?.kind === "phrase") {
      q = q.ilike("name", sealedNameFilter.pattern);
    } else if (sealedNameFilter?.kind === "patterns") {
      for (const pat of sealedNameFilter.patterns) q = q.filter("name", "imatch", pat);
    }
    if (filters.category && filters.category !== "all") q = q.eq("category", filters.category);
    // A set beats its series: see the note in fetchPokemonDashboardGrid.
    if (seriesValues && !filters.card_set.trim()) q = q.in("series", seriesValues);
    else if (filters.series.trim()) q = q.eq("series", filters.series.trim());
    if (filters.card_set.trim()) q = q.eq("card_set", filters.card_set.trim());
    if (ownedIn) q = q.in("id", ownedIn);
    else if (owned === "not_owned" && ownedCardIds.length > 0 && fits) {
      q = q.not("id", "in", `(${ownedCardIds.join(",")})`);
    }
    let ordered = ord.unreleasedLast
      ? q
          .order("is_unreleased", { ascending: true, nullsFirst: false })
          .order(ord.column, { ascending: ord.ascending, nullsFirst: false })
      : q.order(ord.column, { ascending: ord.ascending, nullsFirst: false });
    // Secondary name order under every sealed sort — no sealed sort leads with
    // name (there is no name sort), so this never doubles up on the primary key.
    ordered = ordered.order("name", { ascending: true });
    // Trailing unique tiebreak: rows with identical sort keys (same release date
    // + name) otherwise have no stable order across paginated range() fetches.
    // The sealed indexes already end in `id`, so this is free for indexed sorts.
    ordered = ordered.order("id", { ascending: true });
    // typeof guard: duck-typed test mocks of the builder don't implement abortSignal.
    if (signal && typeof ordered.abortSignal === "function") ordered = ordered.abortSignal(signal);
    return ordered;
  };
  const withSources = async (rows: PokemonCardImageRow[]) => {
    const sources = await fetchRetailPriceSources(rows, signal);
    return rows.map((r) => ({ ...r, retail_price_source: sources.get(r.id) ?? null }));
  };
  const run = async (): Promise<DashboardGridQueryResult> => {
    // Too many owned ids for one URL: read them in chunks, then sort and page here
    // (the same approach as the singles grid below).
    if (owned === "owned" && !fits) {
      const all = await chunkedIn<PokemonCardImageRow>(ownedCardIds, async (chunk, cFrom, cTo) => {
        const { data, error } = await buildQuery(chunk).range(cFrom, cTo);
        if (error) throw error;
        return (data ?? []) as unknown as PokemonCardImageRow[];
      });
      all.sort(sealedRowComparator(filters.sort));
      return { rows: await withSources(all.slice(from, to + 1)), total: all.length };
    }
    const { data, error, count } = await buildQuery(owned === "owned" ? ownedCardIds : null).range(from, to);
    if (error) throw error;
    let rows = (data ?? []) as unknown as PokemonCardImageRow[];
    const fetched = rows.length;
    if (owned === "not_owned" && !fits) {
      const mine = new Set(ownedCardIds);
      rows = rows.filter((r) => !mine.has(r.id));
    }
    return { rows: await withSources(rows), total: count ?? 0, fetched };
  };
  return run();
}

/** Client mirror of SEALED_SORT_ORDER, for the chunked "owned" path only. */
function sealedRowComparator(sort: SealedSortOption) {
  const { ascending } = SEALED_SORT_ORDER[sort] ?? SEALED_SORT_ORDER[SEALED_DEFAULT_SORT];
  const dir = ascending ? 1 : -1;
  const byPrice = sort === "price_high" || sort === "price_low";
  return (a: PokemonCardImageRow, b: PokemonCardImageRow) =>
    (byPrice
      ? cmpNullsLast(a.tcgplayer_price_cents, b.tcgplayer_price_cents, cmpNum, dir)
      : cmpNullsLast(a.set_release_date, b.set_release_date, cmpText, dir)) ||
    a.name.localeCompare(b.name);
}

/** Boxes and packs of one set, the everyday ones first. */
export type SetBoxRow = PokemonCardImageRow & { category: string | null };

const BOX_ORDER = ["booster_box", "elite_trainer_box", "booster_bundle", "single_pack", "collection_tin"];

const oneStoreOnly = (r: SetBoxRow) => /pok[eé]mon center|\bexclusive\b|\bcostco\b|sam['’]?s club/i.test(r.name);

/** Boxes people can buy anywhere first, then the ones only one store sells. */
export async function fetchBoxesForSets(cardSets: readonly string[]): Promise<SetBoxRow[]> {
  const { data, error } = await supabase
    .from("pokemon_sealed_products_browse")
    .select(SEALED_GRID_SELECT)
    .in("card_set", [...cardSets])
    .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
    .order("id", { ascending: true })
    .limit(400);
  if (error) throw error;
  const rank = (r: SetBoxRow) => {
    const i = BOX_ORDER.indexOf(r.category ?? "");
    return i < 0 ? BOX_ORDER.length : i;
  };
  return ((data ?? []) as unknown as SetBoxRow[]).sort(
    (a, b) =>
      cardSets.indexOf(a.card_set ?? "") - cardSets.indexOf(b.card_set ?? "") ||
      Number(a.tcgplayer_price_cents == null) - Number(b.tcgplayer_price_cents == null) ||
      Number(oneStoreOnly(a)) - Number(oneStoreOnly(b)) ||
      rank(a) - rank(b),
  );
}

/**
 * `card_set` alone identifies a set, so the "cards in this set" queries below
 * take no series argument (2026-07-29). That is structural, not luck:
 * card_set is written verbatim from the tcgcsv GROUP NAME
 * (tcgcsv_product.ts), and group names are unique per category — verified
 * against production, where all 211 card_set values are distinct.
 *
 * Before series groups shipped, these queries also filtered by series and
 * needed a two-branch exception for the virtual Sun & Moon / XY groupings and
 * the subsumed promo sets, whose display parent differs from their DB series.
 * Dropping the redundant filter removes that class of disagreement entirely.
 */

/** Builds the path to the set-completion page for a card's series + card_set. */
export function buildSetCompletionPath(series: string | null | undefined, card_set: string): string {
  return setPath(card_set, series?.trim());
}

/**
 * Ordered card IDs for a set, ranked by TCGplayer price (high → low) with the
 * same tie-breaks the grid uses for its price_high sort. Powers the set value
 * rank badge so the rank stays stable regardless of the active sort.
 */
export function fetchSetValueRankIds(args: { card_set: string }): Promise<string[]> {
  return fetchSetValueRankRows(args).then((rows) => rows.map((r) => r.id));
}

export type SetValueRankRow = {
  id: string;
  rarity: string | null;
  name: string;
  image_url: string | null;
  card_number: string | null;
  tcgplayer_price_cents: number | null;
  /** For the "asking" label on the set's top cards. */
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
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
export function fetchSetValueRankRows(args: { card_set: string }): Promise<SetValueRankRow[]> {
  const { card_set } = args;
  return supabase
    .from("pokemon_card_images_with_market_activity")
    .select("id, rarity, name, image_url, card_number, tcgplayer_price_cents, tcgplayer_prices_by_finish")
    // Singles (incl. unnumbered, 20261116000000), then narrowed to the set's
    // checklist client-side — numbered-only unless the set has no numbered
    // card (setChecklistRows, catalogKind.ts).
    .eq(IS_SINGLE_COLUMN, true)
    .eq("card_set", card_set)
    .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
    .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
    .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
    // Total tie-break: an all-unnumbered set has null sort keys, and equal
    // prices would otherwise rank differently across the grid badge and the
    // detail page (two separate fetches).
    .order("name", { ascending: true })
    .order("id", { ascending: true })
    .limit(2000)
    .then(({ data, error: e }) => {
      if (e) throw e;
      return setChecklistRows((Array.isArray(data) ? data : []) as SetValueRankRow[]);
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
  card_set: string | null;
  set_release_date: string | null;
  tcgplayer_card_max_abs_price_delta_cents: number | null;
  tcgplayer_card_price_delta_sign: number | null;
};

const SET_COMPLETION_CARD_SELECT =
  "id, name, image_url, card_number, rarity, tcgplayer_price_cents, tcgplayer_prices_by_finish, card_set, set_release_date, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign";

/**
 * Every single card in a set (full rows, card-number order) — backs the
 * standalone set-completion page (SetCompletionPage.tsx). Distinct from
 * fetchSetValueRankIds, which returns only ids in price-rank order.
 */
export function fetchCardsForSet(args: { card_set: string }): Promise<SetCompletionCardRow[]> {
  const { card_set } = args;
  // Queries the view, not the base table — pokemon_card_images has no
  // card_number_sort_primary/_secondary columns (view-only, materialized by
  // refresh_tcgplayer_price_deltas()); ordering by them against the base
  // table 400s. Same table fetchSetValueRankIds already uses.
  return supabase
    .from("pokemon_card_images_with_market_activity")
    .select(SET_COMPLETION_CARD_SELECT)
    // Same membership as fetchSetValueRankRows: singles, narrowed to the
    // set's checklist (setChecklistRows). An all-unnumbered set has null
    // card_number_sort_* keys, so it falls through to name order.
    .eq(IS_SINGLE_COLUMN, true)
    .eq("card_set", card_set)
    .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
    .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
    .order("name", { ascending: true })
    .limit(2000)
    .then(({ data, error: e }) => {
      if (e) throw e;
      return setChecklistRows((data ?? []) as SetCompletionCardRow[]);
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
  relevanceOrder = false,
): (a: PokemonCardImageRow, b: PokemonCardImageRow) => number {
  const byCardNumber = (a: PokemonCardImageRow, b: PokemonCardImageRow) =>
    cmpNullsLast(a.card_number_sort_primary, b.card_number_sort_primary, cmpNum) ||
    cmpNullsLast(a.card_number_sort_secondary, b.card_number_sort_secondary, cmpNum);

  if (sort === "name_asc" || sort === "name_desc") {
    const dir = sort === "name_asc" ? 1 : -1;
    return (a, b) => cmpNullsLast(a.name, b.name, cmpText, dir) || byCardNumber(a, b);
  }
  // Explicit card-number sort (the Card # chip). Distinct from the implicit
  // `card_number` default below, which only orders by number when a set is
  // picked and otherwise falls through to price movement — an explicit pick
  // has to hold catalog-wide, and has to carry a direction.
  if (sort === "card_number_asc" || sort === "card_number_desc") {
    const dir = sort === "card_number_asc" ? 1 : -1;
    return (a, b) =>
      cmpNullsLast(a.card_number_sort_primary, b.card_number_sort_primary, cmpNum, dir) ||
      cmpNullsLast(a.card_number_sort_secondary, b.card_number_sort_secondary, cmpNum, dir) ||
      cmpNullsLast(a.name, b.name, cmpText);
  }
  if (sort === "price_high" || sort === "price_low") {
    const dir = sort === "price_low" ? 1 : -1;
    return (a, b) =>
      cmpNullsLast(a.tcgplayer_price_cents, b.tcgplayer_price_cents, cmpNum, dir) ||
      byCardNumber(a, b) ||
      cmpNullsLast(a.name, b.name, cmpText);
  }
  if (sort === "release_new" || sort === "release_old") {
    const dir = sort === "release_old" ? 1 : -1;
    return (a, b) =>
      cmpNullsLast(a.set_release_date, b.set_release_date, cmpText, dir) ||
      byCardNumber(a, b) ||
      cmpNullsLast(a.name, b.name, cmpText) ||
      cmpNullsLast(a.id, b.id, cmpText);
  }
  if (sort === "move_high" || sort === "move_low") {
    const dir = sort === "move_low" ? 1 : -1;
    return (a, b) =>
      cmpNullsLast(
        a.tcgplayer_card_max_abs_price_delta_cents,
        b.tcgplayer_card_max_abs_price_delta_cents,
        cmpNum,
        dir,
      ) ||
      cmpNullsLast(a.name, b.name, cmpText) ||
      cmpNullsLast(a.id, b.id, cmpText);
  }
  if (setPick) {
    return (a, b) => byCardNumber(a, b) || cmpNullsLast(a.name, b.name, cmpText);
  }
  if (relevanceOrder) {
    return (a, b) =>
      cmpNullsLast(a.set_release_date, b.set_release_date, cmpText, -1) ||
      byCardNumber(a, b) ||
      cmpNullsLast(a.name, b.name, cmpText);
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
  /**
   * Raw `series` values covered by `filters.series` (a GROUP key since
   * 2026-07-29) — from seriesValuesForGroup() in seriesGroups.ts.
   */
  seriesValues?: string[];
  hotIds: string[];
  ownedCardIds?: string[];
  /**
   * Which rung of the relaxation ladder to search at (cardNameSearch.ts).
   * Defaults to the widest, 2 — phase 1's behaviour — so callers that predate
   * the ladder (and every test fixture) are unchanged. The grids that resolve
   * a tier pass it explicitly, and their tier 0 restores the pre-phase-1
   * result set exactly.
   */
  nameTier?: NameSearchTier;
  /** Rows per page. Defaults to POKEMON_CARDS_PAGE_SIZE (the dashboard's); the
   *  /search page passes a smaller value. */
  pageSize?: number;
  /**
   * Exact-name search (header autocomplete pick, SiteHeader.tsx /
   * nameSuggestions.ts): when set, the name match is `.eq("name_base_lc",
   * exactNameKey(exactName))` instead of the tokenized/ladder filter —
   * `name_base_lc` is the case-folded base name (print-run qualifiers
   * stripped server-side), the same key `suggest_search_names()` counted, so
   * "Charizard ex" returns the ex AND EX printings (20261113000000).
   * `nameTier`/`filters.name`'s omnibox parse are skipped entirely in this
   * mode; every OTHER filter (series/set/card #/rarity/owned) and sort still
   * ANDs on top exactly as normal. Never set on the dashboard path; sealed
   * has its own `exactName` on fetchSealedDashboardGrid.
   */
  exactName?: string;
  /** Only cards whose last TCGplayer change went this way. */
  trend?: TrendFilterOption;
  /** See fetchSealedDashboardGrid — cancels the server-side query on abort. */
  signal?: AbortSignal;
}): Promise<DashboardGridQueryResult> {
  const { page, filters, seriesValues = [], hotIds, ownedCardIds = [], nameTier = 2, pageSize = POKEMON_CARDS_PAGE_SIZE, exactName, trend = "all", signal } = args;

  // Short-circuit: "owned" filter with no owned cards → always empty.
  if (filters.owned === "owned" && ownedCardIds.length === 0) {
    return Promise.resolve({ rows: [], total: 0 });
  }
  // An owned-id list past this size can't ride in the URL — see idChunks.ts.
  // Both branches below fall back to a client-side path in that case.
  const ownedIdsFitInUrl = ownedCardIds.length <= ID_CHUNK;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const seriesPick = filters.series.trim();
  const setPick = filters.card_set.trim();
  const sort = filters.sort ?? "card_number";
  const unfiltered = isUnfilteredGridQuery(filters);
  const relevanceOrder = usesSearchRelevanceOrder(filters);

  /**
   * Builds the fully filtered + ordered query. `ownedIn` is the owned-id
   * filter, passed per chunk by the chunked path below and as the whole list
   * when it fits in the URL.
   */
  const buildQuery = (ownedIn: string[] | null) => {
    let q = supabase
      .from("pokemon_card_images_with_market_activity")
      .select(
        "id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, holo_image_url, reverse_holo_image_url, series, card_set, details, rarity, artist, card_number, created_at, updated_at, last_market_comp_at, last_sold_comp_at, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign, tcgplayer_delta_normal_cents, tcgplayer_delta_holo_cents, tcgplayer_delta_reverse_holo_cents, card_number_sort_primary, card_number_sort_secondary, set_release_date",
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
    // Singles membership (SQL catalog_is_single(), 20261116000000): a printed
    // number OR an unnumbered card that carries a rarity (Victory Medals, Jumbo
    // promos, World Championship deck cards). Was the card_number pair, which
    // left 595 real cards in no grid and no search. Unnumbered cards have NULL
    // card_number_sort_* keys, so every `nullsFirst: false` order below puts
    // them after the numbered cards.
    q = q.eq(IS_SINGLE_COLUMN, true);
    // card_number only: a printed collector number IS a contiguous string, so
    // a contains match is the right tool there. The NAME column goes through
    // the tokenized word-boundary matcher below instead.
    const addIlike = (
      column: keyof Pick<PokemonCardImageRow, "card_number">,
      value: string,
    ) => {
      const pat = ilikeContainsPattern(value);
      if (pat) q = q.ilike(column, pat);
    };
    /**
     * The name filter for the CURRENT LADDER TIER (cardNameSearch.ts).
     *
     * Tier 0 is the single `ilike '%name%'` this grid used before phase 1 —
     * so a query that finds anything as a phrase gets exactly its old result
     * set, with none of phase 1's widening (`mew ex` stays 24, not 91). Tiers
     * 1–2 are one `imatch` filter per token, ANDed by PostgREST, and are only
     * ever reached because tier 0 came back empty: "mr mime", "ho oh" and
     * "pika vmax" all returned zero rows as a phrase.
     */
    const addNameSearch = (value: string) => {
      const f = nameSearchFilterForTier(value, nameTier);
      if (f?.kind === "phrase") {
        // Tier 0 is byte-identical to the pre-ladder (pre-phase-1) filter.
        q = q.ilike("name", f.pattern);
      } else if (f?.kind === "patterns") {
        for (const pat of f.patterns) q = q.filter("name", "imatch", pat);
      }
    };
    if (exactName) {
      // Header autocomplete pick: match the exact (qualifier-stripped,
      // case-folded) name the suggestion counted, not a word/prefix search
      // over the typed term.
      // The omnibox parse below is skipped entirely — an exact pick carries no
      // collector number to extract, and the dedicated Card # field still ANDs
      // on top via addIlike() further down.
      q = q.eq("name_base_lc", exactNameKey(exactName));
    } else {
      // The search box is an omnibox: "Charizard 199/165" carries a name AND a
      // collector number, because that is what is printed on the card in the
      // user's hand. parseCardSearchQuery() splits them; the dedicated Card #
      // field below still ANDs on top, so an explicit entry there always narrows.
      const parsed = parseCardSearchQuery(filters.name);
      addNameSearch(parsed.name);
      // Exact match on the numeric sort columns, not a substring on the printed
      // string: "4" means card 4, never 4 / 14 / 142. The columns are derived
      // from card_number either side of the "/" (see the view definition), so
      // this matches whether the set prints "4" or "004/102".
      if (parsed.number != null) q = q.eq("card_number_sort_primary", parsed.number);
      if (parsed.setTotal != null) q = q.eq("card_number_sort_secondary", parsed.setTotal);
      if (parsed.numberText != null) addIlike("card_number", parsed.numberText);
    }
    // Set beats group: card_set identifies a set on its own (see the note
    // above fetchSetValueRankRows), and a set always lives in exactly one
    // group, so adding the group's `series in (…)` alongside it only costs
    // planner work. With no set picked, the group expands to the raw series
    // values it covers — the shape the hardcoded Sun & Moon / XY groupings
    // used, which the (series, …) indexes serve.
    if (setPick) {
      q = q.eq("card_set", setPick);
    } else if (seriesPick) {
      if (seriesValues.length > 0) {
        q = q.in("series", seriesValues);
      } else {
        // Group list not loaded / unknown key. Callers gate on this (see
        // gridQueryEnabled in PokemonDashboard), so it should be unreachable;
        // matching the key against the raw column is the narrow fallback —
        // it is correct for an unmapped series, whose group key IS its raw
        // value, and never silently widens to the whole catalog.
        q = q.eq("series", seriesPick);
      }
    }
    addIlike("card_number", filters.card_number);
    // Rarity — one `.in()` for both sources (dropdown pick and phase-5 search
    // routing). A closed set of 28 catalog values, so this never approaches
    // the URL-length limits that force chunking on id lists.
    if (filters.rarityValues.length > 0) q = q.in("rarity", filters.rarityValues);
    if (trend !== "all") q = q.eq("tcgplayer_card_price_delta_sign", trend === "up" ? 1 : -1);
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
    } else if (sort === "card_number_asc" || sort === "card_number_desc") {
      // Explicit Card # chip — see gridRowComparator for why this is separate
      // from the implicit `card_number` default handled by the setPick branch.
      const asc = sort === "card_number_asc";
      ordered = q
        .order("card_number_sort_primary", { ascending: asc, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: asc, nullsFirst: false })
        .order("name", { ascending: true });
    } else if (sort === "price_high" || sort === "price_low") {
      ordered = q
        .order("tcgplayer_price_cents", { ascending: sort === "price_low", nullsFirst: false })
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
        .order("name", { ascending: true });
    } else if (sort === "release_new" || sort === "release_old") {
      ordered = q
        .order("set_release_date", { ascending: sort === "release_old", nullsFirst: false })
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
        .order("name", { ascending: true })
        .order("id", { ascending: true });
    } else if (sort === "move_high" || sort === "move_low") {
      ordered = q
        .order("tcgplayer_card_max_abs_price_delta_cents", {
          ascending: sort === "move_low",
          nullsFirst: false,
        })
        .order("name", { ascending: true })
        .order("id", { ascending: true });
    } else if (setPick) {
      ordered = q
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
        .order("name", { ascending: true });
    } else if (relevanceOrder) {
      // Search results, newest set first. Someone looking up a card they just
      // pulled is almost always holding a recent printing, and a popular
      // Pokémon has dozens of printings spread over 25 years — card-number or
      // price-movement order buries the likely answer pages deep.
      ordered = q
        .order("set_release_date", { ascending: false, nullsFirst: false })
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
      all.sort(gridRowComparator(sort, setPick, relevanceOrder));
      return { rows: all.slice(from, to + 1), total: all.length };
    });
  }

  // ── Not-owned filter, list too long for one URL ──────────────────────────
  // The exclusion is dropped from the query and applied to the page in the
  // client. Deliberately NOT re-filled from the next rows: taking a fixed
  // POKEMON_CARDS_PAGE_SIZE after filtering would shift every subsequent
  // page's offset and duplicate rows across pages.
  //
  // `fetched` tells the pages how many rows were really read, so an all-owned
  // page keeps loading instead of looking like the end (fillEmptyPages.ts).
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
        const all = (data ?? []) as PokemonCardImageRow[];
        return { rows: all.filter((r) => !ownedSet.has(r.id)), total: count ?? 0, fetched: all.length };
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
