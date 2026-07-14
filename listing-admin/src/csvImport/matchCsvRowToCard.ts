import { supabase } from "../supabaseClient";
import { isSealedProduct } from "../CardPricingPanel";
import { ilikeContainsPattern } from "../pokemonDashboardGridFetch";

export type CardMatchCandidate = {
  id: string;
  name: string;
  card_set: string | null;
  card_number: string | null;
};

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

/** Best-effort match: exact set + name substring + normalized card_number. */
export async function matchSinglesCsvRow(row: {
  name: string;
  set: string;
  cardNumber: string;
}): Promise<CsvRowMatch> {
  const pattern = ilikeContainsPattern(row.name);
  if (!pattern) return { status: "not_found" };
  const { data, error } = await supabase
    .from("pokemon_card_images")
    .select("id, name, card_set, card_number")
    .eq("card_set", row.set)
    .ilike("name", pattern)
    .limit(MATCH_QUERY_LIMIT);
  if (error) throw error;
  const wantNumber = normalizeCardNumberToken(row.cardNumber);
  const rows = (data ?? []) as CardMatchCandidate[];
  const filtered = wantNumber == null
    ? rows
    : rows.filter((r) => normalizeCardNumberToken(r.card_number) === wantNumber);
  return resolveCandidates(filtered);
}

/** Best-effort match: name substring, scoped server-side to sealed products (no
 *  card_number) so a common name can't fill the query limit with unrelated singles
 *  and report a false "not found" (isSealedProduct's whitespace-only case is not
 *  expressible in the .or() filter — an acceptable gap, mirrors fetchSetValueRankIds'
 *  inverse null/empty-string filter). */
export async function matchSealedCsvRow(row: { name: string }): Promise<CsvRowMatch> {
  const pattern = ilikeContainsPattern(row.name);
  if (!pattern) return { status: "not_found" };
  const { data, error } = await supabase
    .from("pokemon_card_images")
    .select("id, name, card_set, card_number")
    .ilike("name", pattern)
    .or("card_number.is.null,card_number.eq.")
    .limit(MATCH_QUERY_LIMIT);
  if (error) throw error;
  const filtered = ((data ?? []) as CardMatchCandidate[]).filter((r) => isSealedProduct(r));
  return resolveCandidates(filtered);
}
