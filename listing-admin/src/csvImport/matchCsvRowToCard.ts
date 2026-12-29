import { supabase } from "../supabaseClient";
import { isSealedProduct } from "../CardPricingPanel";
import { ilikeContainsPattern } from "../pokemonDashboardGridFetch";
import { nameSearchFilterForTier } from "../cardNameSearch";

export type CardMatchCandidate = {
  id: string;
  name: string;
  card_set: string | null;
  card_number: string | null;
  /** Selected so isSealedProduct() can tell an unnumbered single from sealed. */
  rarity: string | null;
  image_url?: string | null;
  tcgplayer_price_cents?: number | null;
  tcgplayer_prices_by_finish?: Record<string, unknown> | null;
};

const SELECT =
  "id, name, card_set, card_number, rarity, image_url, tcgplayer_price_cents, tcgplayer_prices_by_finish";

export type CsvRowMatch =
  | { status: "matched"; card: CardMatchCandidate }
  | { status: "ambiguous"; candidates: CardMatchCandidate[] }
  | { status: "not_found" };

const MATCH_QUERY_LIMIT = 50;

/** card_number storage isn't guaranteed to match a CSV's literal format
 *  ("5" vs "5/102") — compare only the leading numeric token. */
function normalizeCardNumberToken(n: string | null | undefined): string | null {
  if (!n) return null;
  const m = n.trim().match(/^(\d{1,4})/);
  return m ? m[1] : n.trim() || null;
}

function resolveCandidates(candidates: CardMatchCandidate[]): CsvRowMatch {
  if (candidates.length === 1) return { status: "matched", card: candidates[0] };
  if (candidates.length > 1) return { status: "ambiguous", candidates };
  return { status: "not_found" };
}

/**
 * The import matcher is deliberately STRICT-FIRST: the exact phrase
 * `ilike '%name%'` runs unchanged, and the tokenized word-boundary match
 * (cardNameSearch.ts) is only attempted when that resolves to `not_found`.
 *
 * Order matters and is not an optimization. The tokenized match returns a
 * SUPERSET of the phrase match, so running it first could turn a row that
 * imports cleanly today into `ambiguous` — a silent regression inside an
 * import, where the user is not watching each row. As a fallback it can only
 * ADD recall where there was none ("Mr Mime", "Ho Oh", a CSV that writes the
 * set before the product name), and never takes a match away.
 *
 * The fallback deliberately uses TIER 1 (every token word-bounded), not the
 * ladder's tier 2 prefix form: a prefix match on the last token exists to
 * rescue a user still mid-keystroke, which has no meaning for a CSV row —
 * the name is already complete. For a sealed row, which carries no
 * card_set/card_number to narrow against, a prefix match can silently
 * resolve a near-miss name to one unrelated product (a single confident
 * `matched`, not `ambiguous` or `not_found`) instead of admitting the row
 * didn't match. Bounding every token trades away that one piece of recall
 * (a half-typed last word) for never matching the wrong product.
 */
type NameFilterMode = "phrase" | "tokens";

/**
 * The name filter for `mode`, or null when there is nothing to search on.
 * Resolved BEFORE any query is built, so a name that reduces to nothing costs
 * no round trip at all (asserted in matchCsvRowToCard.test.ts).
 */
type NameFilter = { kind: "phrase"; pattern: string } | { kind: "tokens"; patterns: string[] };

function nameFilterFor(name: string, mode: NameFilterMode): NameFilter | null {
  if (mode === "phrase") {
    const pattern = ilikeContainsPattern(name);
    return pattern ? { kind: "phrase", pattern } : null;
  }
  const filter = nameSearchFilterForTier(name, 1);
  return filter && filter.kind === "patterns" ? { kind: "tokens", patterns: filter.patterns } : null;
}

/** Best-effort match: exact set + name match + normalized card_number. */
async function querySinglesByName(
  row: { name: string; set: string; cardNumber: string },
  mode: NameFilterMode,
): Promise<CsvRowMatch> {
  const nameFilter = nameFilterFor(row.name, mode);
  if (!nameFilter) return { status: "not_found" };
  let q = supabase
    .from("pokemon_card_images")
    .select(SELECT)
    .eq("card_set", row.set);
  if (nameFilter.kind === "phrase") {
    q = q.ilike("name", nameFilter.pattern);
  } else {
    // One filter per token on the same column — PostgREST ANDs them.
    for (const pat of nameFilter.patterns) q = q.filter("name", "imatch", pat);
  }
  const { data, error } = await q.limit(MATCH_QUERY_LIMIT);
  if (error) throw error;
  const wantNumber = normalizeCardNumberToken(row.cardNumber);
  const rows = (data ?? []) as CardMatchCandidate[];
  const filtered = wantNumber == null
    ? rows
    : rows.filter((r) => normalizeCardNumberToken(r.card_number) === wantNumber);
  return resolveCandidates(filtered);
}

/** Best-effort match: exact set + name + normalized card_number. */
export async function matchSinglesCsvRow(row: {
  name: string;
  set: string;
  cardNumber: string;
}): Promise<CsvRowMatch> {
  const strict = await querySinglesByName(row, "phrase");
  if (strict.status !== "not_found") return strict;
  return querySinglesByName(row, "tokens");
}

/** Best-effort match: name substring, scoped server-side to sealed products (no
 *  card_number) so a common name can't fill the query limit with unrelated singles
 *  and report a false "not found" (isSealedProduct's whitespace-only case is not
 *  expressible in the .or() filter — an acceptable gap, mirrors fetchSetValueRankIds'
 *  inverse null/empty-string filter). */
async function querySealedByName(name: string, mode: NameFilterMode): Promise<CsvRowMatch> {
  const nameFilter = nameFilterFor(name, mode);
  if (!nameFilter) return { status: "not_found" };
  let q = supabase.from("pokemon_card_images").select(SELECT);
  if (nameFilter.kind === "phrase") {
    q = q.ilike("name", nameFilter.pattern);
  } else {
    for (const pat of nameFilter.patterns) q = q.filter("name", "imatch", pat);
  }
  const { data, error } = await q
    .or("card_number.is.null,card_number.eq.")
    .limit(MATCH_QUERY_LIMIT);
  if (error) throw error;
  const filtered = ((data ?? []) as CardMatchCandidate[]).filter((r) => isSealedProduct(r));
  return resolveCandidates(filtered);
}

export async function matchSealedCsvRow(row: { name: string }): Promise<CsvRowMatch> {
  // Strict phrase first, tokenized only on not_found — see querySinglesByName.
  const strict = await querySealedByName(row.name, "phrase");
  if (strict.status !== "not_found") return strict;
  return querySealedByName(row.name, "tokens");
}
