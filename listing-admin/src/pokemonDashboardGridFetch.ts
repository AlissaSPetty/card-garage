import { supabase } from "./supabaseClient";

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

export type CardSortOption = "card_number" | "price_high" | "price_low";
export type OwnedFilterOption = "all" | "owned" | "not_owned";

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

export type SealedBrowseSortOption = "hot" | "newest";

const SEALED_PRODUCTS_BROWSE_SELECT =
  "id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, card_set, series, rarity, card_number, updated_at, retail_price_cents, set_release_date, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign";

const SEALED_PRODUCTS_SEARCH_SELECT = `${SEALED_PRODUCTS_BROWSE_SELECT}, category`;

// Search spans every category at once (results are grouped by category client-side),
// so it's capped generously rather than paginated like the tabbed browse view.
export const SEALED_PRODUCTS_SEARCH_LIMIT = 200;

export type SealedProductSearchRow = PokemonCardImageRow & { category: string | null };

/**
 * Name search across the full sealed catalog, all categories at once — unlike
 * fetchSealedProductsPage(), which is scoped to one tab/category and paginated.
 * The frontend groups the flat result list by row.category (ETB, booster box, etc.).
 */
export function fetchSealedProductsSearch(query: string): Promise<SealedProductSearchRow[]> {
  const pat = ilikeContainsPattern(query);
  if (!pat) return Promise.resolve([]);
  return supabase
    .from("pokemon_sealed_products_browse")
    .select(SEALED_PRODUCTS_SEARCH_SELECT)
    .ilike("name", pat)
    .order("name", { ascending: true })
    .order("id", { ascending: true })
    .limit(SEALED_PRODUCTS_SEARCH_LIMIT)
    .then(({ data, error: e }) => {
      if (e) throw e;
      return (data ?? []) as SealedProductSearchRow[];
    }) as Promise<SealedProductSearchRow[]>;
}

/**
 * Paginated sealed-product browse — 25/page, sorted by price delta ("hot")
 * or set_release_date ("newest"). Reads pokemon_sealed_products_browse, not
 * the top-25-capped dashboard_hot_sealed_movers(_by_category) tables, so it
 * can page through the full sealed catalog per category.
 */
export function fetchSealedProductsPage(args: {
  category: string | null;
  sort: SealedBrowseSortOption;
  page: number;
}): Promise<DashboardGridQueryResult> {
  const { category, sort, page } = args;
  const from = (page - 1) * SEALED_PRODUCTS_PAGE_SIZE;
  const to = from + SEALED_PRODUCTS_PAGE_SIZE - 1;
  let q = supabase
    .from("pokemon_sealed_products_browse")
    .select(SEALED_PRODUCTS_BROWSE_SELECT, { count: "exact" });
  if (category) q = q.eq("category", category);
  q =
    sort === "newest"
      ? q.order("set_release_date", { ascending: false, nullsFirst: false })
      : q.order("tcgplayer_card_max_abs_price_delta_cents", { ascending: false, nullsFirst: false });
  q = q.order("name", { ascending: true }).order("id", { ascending: true });
  return q.range(from, to).then(({ data, error: e, count }) => {
    if (e) throw e;
    return { rows: (data ?? []) as PokemonCardImageRow[], total: count ?? 0 };
  }) as Promise<DashboardGridQueryResult>;
}

function ilikeContainsPattern(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const safe = t.replace(/[%_\\]/g, "");
  if (!safe) return null;
  return `%${safe}%`;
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
  const { series, card_set } = args;
  let q = supabase
    .from("pokemon_card_images_with_market_activity")
    .select("id")
    .not("card_number", "is", null)
    .neq("card_number", "")
    .eq("card_set", card_set);
  // Virtual groupings and subsumed promos — card_set alone identifies the set.
  const seriesTrim = series.trim();
  if (
    seriesTrim &&
    seriesTrim !== SUN_AND_MOON_DISPLAY &&
    seriesTrim !== XY_DISPLAY &&
    !SUBSUMED_PROMO_CARD_SETS.has(card_set)
  ) {
    q = q.eq("series", seriesTrim);
  }
  return q
    .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
    .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
    .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
    .limit(2000)
    .then(({ data, error: e }) => {
      if (e) throw e;
      return ((data ?? []) as { id: string }[]).map((r) => r.id);
    }) as Promise<string[]>;
}

export function fetchPokemonDashboardGrid(args: {
  page: number;
  filters: PokemonCardFilters;
  hotIds: string[];
  ownedCardIds?: string[];
}): Promise<DashboardGridQueryResult> {
  const { page, filters, hotIds, ownedCardIds = [] } = args;

  // Short-circuit: "owned" filter with no owned cards → always empty.
  if (filters.owned === "owned" && ownedCardIds.length === 0) {
    return Promise.resolve({ rows: [], total: 0 });
  }
  const from = (page - 1) * POKEMON_CARDS_PAGE_SIZE;
  const to = from + POKEMON_CARDS_PAGE_SIZE - 1;
  let q = supabase
    .from("pokemon_card_images_with_market_activity")
    .select(
      "id, tcgplayer_product_id, tcgplayer_price_cents, tcgplayer_prices_by_finish, name, image_url, holo_image_url, reverse_holo_image_url, series, card_set, details, rarity, artist, card_number, created_at, updated_at, last_market_comp_at, last_sold_comp_at, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign, tcgplayer_delta_normal_cents, tcgplayer_delta_holo_cents, tcgplayer_delta_reverse_holo_cents, card_number_sort_primary, card_number_sort_secondary",
      { count: "exact" },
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
  const seriesPick = filters.series.trim();
  const setPick = filters.card_set.trim();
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
  if (filters.owned === "owned" && ownedCardIds.length > 0) {
    q = q.in("id", ownedCardIds);
  } else if (filters.owned === "not_owned" && ownedCardIds.length > 0) {
    q = q.not("id", "in", `(${ownedCardIds.join(",")})`);
  }
  const unfiltered = isUnfilteredGridQuery(filters);
  if (unfiltered && hotIds.length > 0) {
    q = q.not("id", "in", `(${hotIds.join(",")})`);
  }
  const seriesAndSet = Boolean(seriesPick && setPick);
  const seriesOnly = Boolean(seriesPick && !setPick);
  const sort = filters.sort ?? "card_number";
  let ordered = q;
  if (seriesAndSet) {
    if (sort === "price_high") {
      ordered = q
        .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false });
    } else if (sort === "price_low") {
      ordered = q
        .order("tcgplayer_price_cents", { ascending: true, nullsFirst: false })
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false });
    } else {
      ordered = q
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
        .order("name", { ascending: true });
    }
  } else if (seriesOnly && (sort === "price_high" || sort === "price_low")) {
    ordered = q
      .order("tcgplayer_price_cents", { ascending: sort === "price_low", nullsFirst: false })
      .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
      .order("card_number_sort_secondary", { ascending: true, nullsFirst: false })
      .order("name", { ascending: true });
  } else {
    ordered = q.order("tcgplayer_card_max_abs_price_delta_cents", {
      ascending: false,
      nullsFirst: false,
    });
    if (setPick) {
      ordered = ordered
        .order("card_number_sort_primary", { ascending: true, nullsFirst: false })
        .order("card_number_sort_secondary", { ascending: true, nullsFirst: false });
    } else {
      ordered = ordered.order("name", { ascending: true });
    }
  }
  return ordered.range(from, to).then(({ data, error: e, count }) => {
    if (e) throw e;
    return { rows: (data ?? []) as PokemonCardImageRow[], total: count ?? 0 };
  }) as Promise<DashboardGridQueryResult>;
}

export type SetBrowserRow = {
  card_set: string;
  set_release_date: string | null;
  pack_image_url: string | null;
};

export async function fetchSeriesSetBrowser(series: string): Promise<SetBrowserRow[]> {
  const seriesTrim = series.trim();
  const isSunAndMoon = seriesTrim === SUN_AND_MOON_DISPLAY;
  const isXy = seriesTrim === XY_DISPLAY;
  const isVirtual = isSunAndMoon || isXy;
  const virtualValues = (isSunAndMoon
    ? SUN_AND_MOON_SERIES_VALUES
    : isXy
      ? XY_SERIES_VALUES
      : []) as unknown as string[];

  const packsBaseQuery = supabase
    .from("pokemon_card_images")
    .select("card_set, image_url, name")
    .ilike("name", "%booster pack%")
    .not("name", "ilike", "%mini booster%")
    .not("name", "ilike", "%booster bundle%");

  const [setsResult, packsResult] = await Promise.all([
    isVirtual
      ? supabase
          .from("pokemon_card_images")
          .select("card_set, set_release_date")
          .in("series", virtualValues)
          .not("card_set", "is", null)
      : supabase.rpc("list_distinct_pokemon_card_sets_for_series", { p_series: seriesTrim }),
    isVirtual
      ? packsBaseQuery.in("series", virtualValues)
      : packsBaseQuery.eq("series", seriesTrim),
  ]);

  if (setsResult.error) throw setsResult.error;

  // Prefer standalone pack art over code-card images
  const packImageBySet = new Map<string, { url: string; isCodeCard: boolean }>();
  type PackRow = { card_set: string | null; image_url: string | null; name: string | null };
  for (const row of (packsResult.data ?? []) as PackRow[]) {
    if (!row.card_set || !row.image_url) continue;
    const isCodeCard = row.name?.toLowerCase().includes("code card") ?? false;
    const existing = packImageBySet.get(row.card_set);
    if (!existing || (existing.isCodeCard && !isCodeCard)) {
      packImageBySet.set(row.card_set, { url: row.image_url, isCodeCard });
    }
  }

  const rows: SetBrowserRow[] = [];
  if (isVirtual) {
    // Direct table query returns { card_set, set_release_date }. Deduplicate by card_set,
    // keeping the newest date seen per set.
    type TableRow = { card_set: string | null; set_release_date: string | null };
    const setDateMap = new Map<string, string | null>();
    for (const item of (setsResult.data as TableRow[] | null) ?? []) {
      if (!item.card_set) continue;
      const prev = setDateMap.get(item.card_set);
      if (prev === undefined || (item.set_release_date && (!prev || item.set_release_date > prev))) {
        setDateMap.set(item.card_set, item.set_release_date ?? null);
      }
    }
    for (const [card_set, set_release_date] of setDateMap) {
      rows.push({ card_set, set_release_date, pack_image_url: packImageBySet.get(card_set)?.url ?? null });
    }
  } else {
    type RpcRow = { card_set: string | null; sort_newest: string | null };
    for (const item of (setsResult.data as RpcRow[] | null) ?? []) {
      if (!item.card_set) continue;
      rows.push({
        card_set: item.card_set,
        set_release_date: item.sort_newest ?? null,
        pack_image_url: packImageBySet.get(item.card_set)?.url ?? null,
      });
    }
  }

  // Append any promo sets that belong under this parent series.
  const promoSeriesValues = !isVirtual ? (PARENT_PROMO_SERIES[seriesTrim.toUpperCase()] ?? []) : [];
  if (promoSeriesValues.length > 0) {
    const { data: promoData } = await supabase
      .from("pokemon_card_images")
      .select("card_set, set_release_date")
      .in("series", promoSeriesValues)
      .not("card_set", "is", null);
    type TableRow = { card_set: string | null; set_release_date: string | null };
    const promoSetMap = new Map<string, string | null>();
    for (const item of (promoData ?? []) as TableRow[]) {
      if (!item.card_set) continue;
      const prev = promoSetMap.get(item.card_set);
      if (prev === undefined || (item.set_release_date && (!prev || item.set_release_date > prev))) {
        promoSetMap.set(item.card_set, item.set_release_date ?? null);
      }
    }
    for (const [card_set, set_release_date] of promoSetMap) {
      rows.push({ card_set, set_release_date, pack_image_url: null });
    }
  }

  rows.sort((a, b) => {
    if (!a.set_release_date && !b.set_release_date) return a.card_set.localeCompare(b.card_set);
    if (!a.set_release_date) return 1;
    if (!b.set_release_date) return -1;
    return new Date(b.set_release_date).getTime() - new Date(a.set_release_date).getTime();
  });

  // Promo sets (e.g. "SV: Scarlet & Violet Promo Cards", "SWSH: Sword & Shield Promo Cards")
  // get the base series set's pack art — the oldest non-promo set with an image.
  const baseImage =
    [...rows]
      .reverse()
      .find((r) => r.pack_image_url !== null && !/\bPromos?\b/i.test(r.card_set))
      ?.pack_image_url ?? null;

  if (baseImage) {
    for (const row of rows) {
      if (/\bPromos?\b/i.test(row.card_set)) {
        row.pack_image_url = baseImage;
      }
    }
  }

  return rows;
}
