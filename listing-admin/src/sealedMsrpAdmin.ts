/**
 * Pure model for the /admin Sealed MSRPs panel (migration 20261122000000).
 *
 * Counts describing the whole catalog are sums over `admin_sealed_msrp_counts`
 * (server counts per era x category x status), never the length of a fetched
 * list. Counts over rows describe only the operator's selection, which is
 * capped at SEALED_MSRP_BULK_CAP and so is always fully in hand.
 */

import { SEALED_CATEGORY_LABELS, SEALED_OTHER_LABEL } from "./collection/sealedMetrics";
import { fmtCents } from "./priceFormat";

/** Mirrors c_cap in public.admin_sealed_msrp_bulk(). Also the panel's row limit. */
export const SEALED_MSRP_BULK_CAP = 200;
/** Mirrors the RPC's upper bound ($10,000). */
export const MAX_MSRP_CENTS = 1_000_000;

export type SealedMsrpEra = "sv_me" | "swsh" | "older" | "undated";
export type SealedMsrpStatus = "missing" | "estimate" | "manual" | "override" | "blanked" | "feed";
export type SealedMsrpAction = "set" | "clear" | "blank";

export const ERA_LABEL: Readonly<Record<SealedMsrpEra, string>> = {
  sv_me: "Scarlet & Violet onward",
  swsh: "Sword & Shield",
  older: "Before Sword & Shield",
  undated: "No release date",
};
export const ERAS = Object.keys(ERA_LABEL) as SealedMsrpEra[];

/** Era filter covering the eras worth pricing by hand; the default. */
export const SWSH_ON = "swsh_on";
export const SWSH_ON_LABEL = "Sword & Shield onward";
const SWSH_ON_ERAS: readonly SealedMsrpEra[] = ["swsh", "sv_me"];
export type SealedMsrpEraFilter = SealedMsrpEra | typeof SWSH_ON;

/** The eras a filter covers, for both the list and its counts. */
function erasOf(filter: SealedMsrpEraFilter): readonly SealedMsrpEra[] {
  return filter === SWSH_ON ? SWSH_ON_ERAS : [filter];
}

export const STATUS_LABEL: Readonly<Record<SealedMsrpStatus, string>> = {
  missing: "Missing",
  estimate: "Estimate",
  manual: "Hand-entered",
  override: "Override",
  blanked: "No MSRP",
  feed: "Feed",
};
export const STATUSES = Object.keys(STATUS_LABEL) as SealedMsrpStatus[];

export type SealedMsrpRow = {
  id: string;
  name: string;
  card_set: string | null;
  category: string | null;
  set_release_date: string | null;
  era: SealedMsrpEra;
  tcgplayer_price_cents: number | null;
  retail_price_cents: number | null;
  status: SealedMsrpStatus;
};

export const SEALED_MSRP_SELECT =
  "id, name, card_set, category, set_release_date, era, tcgplayer_price_cents, retail_price_cents, status";

export type SealedMsrpCount = {
  era: SealedMsrpEra;
  category: string | null;
  status: SealedMsrpStatus;
  n: number;
};

/** Category filter value for products with no category. */
export const NO_CATEGORY = "none";

export type SealedMsrpFilters = {
  status: SealedMsrpStatus | null;
  era: SealedMsrpEraFilter | null;
  /** A category id, NO_CATEGORY, or null for all. */
  category: string | null;
  search: string;
  sort: "price" | "release";
};

export const DEFAULT_SEALED_MSRP_FILTERS: SealedMsrpFilters = {
  status: "missing",
  era: SWSH_ON,
  category: null,
  search: "",
  sort: "price",
};

export function categoryLabel(category: string | null): string {
  return category == null ? SEALED_OTHER_LABEL : (SEALED_CATEGORY_LABELS[category] ?? category);
}

/**
 * Splits a search into words that must all appear in the name and "-word"s
 * that must not ("elite trainer -center" leaves out the Pokemon Center ETBs,
 * which have their own MSRP).
 */
export function parseNameSearch(search: string): { include: string[]; exclude: string[] } {
  const include: string[] = [];
  const exclude: string[] = [];
  for (const word of search.trim().split(/\s+/)) {
    if (word.startsWith("-")) {
      if (word.length > 1) exclude.push(word.slice(1));
    } else if (word) include.push(word);
  }
  return { include, exclude };
}

const likePattern = (word: string) => `%${word.replace(/[\\%_]/g, "\\$&")}%`;

/** The subset of the PostgREST builder the filters use. */
type FilterBuilder<T> = {
  eq(column: string, value: string): T;
  in(column: string, values: readonly string[]): T;
  is(column: string, value: null): T;
  ilike(column: string, pattern: string): T;
  not(column: string, operator: string, value: string): T;
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): T;
};

export function applySealedMsrpFilters<T extends FilterBuilder<T>>(base: T, f: SealedMsrpFilters): T {
  let q = base;
  if (f.status) q = q.eq("status", f.status);
  if (f.era === SWSH_ON) q = q.in("era", erasOf(f.era));
  else if (f.era) q = q.eq("era", f.era);
  if (f.category === NO_CATEGORY) q = q.is("category", null);
  else if (f.category) q = q.eq("category", f.category);
  const { include, exclude } = parseNameSearch(f.search);
  for (const word of include) q = q.ilike("name", likePattern(word));
  for (const word of exclude) q = q.not("name", "ilike", likePattern(word));
  // `id` breaks ties so the capped page is stable.
  return q
    .order(f.sort === "price" ? "tcgplayer_price_cents" : "set_release_date", { ascending: false, nullsFirst: false })
    .order("id");
}

/** Products matching the status/era/category filters (the name search is not counted here). */
export function countMatching(
  counts: readonly SealedMsrpCount[],
  f: Pick<SealedMsrpFilters, "status" | "era" | "category">,
): number {
  return counts.reduce(
    (sum, c) =>
      (f.status == null || c.status === f.status) &&
      (f.era == null || erasOf(f.era).includes(c.era)) &&
      (f.category == null || (c.category ?? NO_CATEGORY) === f.category)
        ? sum + c.n
        : sum,
    0,
  );
}

export type SealedMsrpCoverage = {
  total: number;
  /** Has a price: every status except missing and blanked. */
  priced: number;
  handEntered: number;
  estimate: number;
  missing: number;
  blanked: number;
  percent: string;
};

export function sealedMsrpCoverage(
  counts: readonly SealedMsrpCount[],
  era: SealedMsrpEra | null = null,
): SealedMsrpCoverage {
  const of = (status: SealedMsrpStatus | null) => countMatching(counts, { status, era, category: null });
  const total = of(null);
  const missing = of("missing");
  const blanked = of("blanked");
  const priced = total - missing - blanked;
  return {
    total,
    priced,
    handEntered: of("manual") + of("override"),
    estimate: of("estimate"),
    missing,
    blanked,
    percent: total === 0 ? "—" : `${((100 * priced) / total).toFixed(1)}%`,
  };
}

export type ParsedDollars = { cents: number; error: null } | { cents: null; error: string };

/**
 * "49.99" / "$49.99" / "1,299.99" to cents. Works on the digits as text, so no
 * float ever holds the amount. Commas must sit at thousands.
 */
export function parseDollars(input: string): ParsedDollars {
  const fail = (error: string): ParsedDollars => ({ cents: null, error });
  const text = input.trim();
  if (text === "") return fail("Enter a price.");
  const m = /^\$?\s*(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/.exec(text);
  if (!m) return fail("Enter a dollar amount like 49.99.");
  const decimals = m[2] ?? "";
  if (decimals.length > 2) return fail("Use at most 2 decimal places.");
  const cents = Number(m[1].replace(/,/g, "") + decimals.padEnd(2, "0"));
  if (cents === 0) return fail("The price must be more than $0.");
  if (cents > MAX_MSRP_CENTS) return fail(`The price can't be more than ${fmtCents(MAX_MSRP_CENTS)}.`);
  return { cents, error: null };
}

/** True when the price is over 10x or under a tenth of the product's TCGplayer price. */
export function isFarFromMarket(cents: number, tcgCents: number | null): boolean {
  return tcgCents != null && tcgCents > 0 && (cents > tcgCents * 10 || cents * 10 < tcgCents);
}

/** A price someone entered for this product: the RPC skips these unless told to overwrite. */
export function isHandEntered(row: Pick<SealedMsrpRow, "status">): boolean {
  return row.status === "manual" || row.status === "override";
}

const products = (n: number) => `${n} product${n === 1 ? "" : "s"}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export type SealedMsrpPreview = {
  /** Products whose price or source will change. */
  change: number;
  /** Hand-entered prices in the selection that differ from the new one. */
  handEntered: number;
  headline: string;
  notes: string[];
};

/** What setting `cents` on the selection will do. Mirrors the RPC's skip rules. */
export function sealedMsrpPreview(
  rows: readonly SealedMsrpRow[],
  cents: number,
  overwrite: boolean,
): SealedMsrpPreview {
  const same = rows.filter((r) => r.status === "manual" && r.retail_price_cents === cents);
  const rest = rows.filter((r) => !same.includes(r));
  const hand = rest.filter(isHandEntered);
  const changing = overwrite ? rest : rest.filter((r) => !isHandEntered(r));
  const far = changing.filter((r) => isFarFromMarket(cents, r.tcgplayer_price_cents));
  const blanked = changing.filter((r) => r.status === "blanked").length;

  const notes: string[] = [];
  if (hand.length > 0) {
    notes.push(`${plural(hand.length, "hand-entered price")} will be ${overwrite ? "replaced" : "skipped"}.`);
  }
  if (same.length > 0) notes.push(`${products(same.length)} already at this price.`);
  if (blanked > 0) notes.push(`${products(blanked)} marked "No MSRP" will get this price.`);
  if (far.length > 0) {
    const names = far.slice(0, 3).map((r) => r.name).join(", ");
    notes.push(
      `Check the price: it is more than 10x, or less than a tenth of, the TCGplayer price for ${products(far.length)} (${names}${far.length > 3 ? ", ..." : ""}).`,
    );
  }
  return {
    change: changing.length,
    handEntered: hand.length,
    headline:
      changing.length === 0
        ? "Nothing to change in this selection."
        : `Set ${fmtCents(cents)} on ${products(changing.length)}.`,
    notes,
  };
}

export type SealedMsrpResult = {
  processed?: number;
  skipped?: { hand_entered?: number; not_sealed?: number; unchanged?: number };
};

/** One line for what the RPC reported it did. */
export function sealedMsrpResultSummary(
  action: SealedMsrpAction,
  result: SealedMsrpResult,
  cents: number | null = null,
): string {
  const n = result.processed ?? 0;
  const done = {
    set: `Set ${fmtCents(cents)} on ${products(n)}.`,
    clear: `Cleared the MSRP on ${products(n)}.`,
    blank: `Marked ${products(n)} as having no MSRP.`,
  }[action];
  const s = result.skipped ?? {};
  const skipped = [
    s.hand_entered ? plural(s.hand_entered, "hand-entered price") : null,
    s.unchanged ? `${s.unchanged} already up to date` : null,
    s.not_sealed ? `${s.not_sealed} not in the sealed catalog` : null,
  ].filter(Boolean);
  return skipped.length > 0 ? `${done} Skipped: ${skipped.join(", ")}.` : done;
}

/** Query keys of the panel's own reads. */
export const SEALED_MSRP_ROWS_KEY = "admin-sealed-msrp";
export const SEALED_MSRP_COUNTS_KEY = "admin-sealed-msrp-counts";

/** Every cached read that carries an MSRP; all are stale after a write. */
export const MSRP_QUERY_KEYS: readonly string[] = [
  SEALED_MSRP_ROWS_KEY,
  SEALED_MSRP_COUNTS_KEY,
  "pokemon-dashboard-sealed-grid",
  "search-sealed",
  "card-detail-identity",
  "collection-sealed-meta",
  "collection-sealed-ghosts",
];
