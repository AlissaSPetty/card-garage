import { supabase } from "../supabaseClient";
import { isSealedProduct } from "../CardPricingPanel";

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
  const { data, error } = await supabase
    .from("pokemon_card_images")
    .select("id, name, card_set, card_number")
    .eq("card_set", row.set)
    .ilike("name", `%${row.name}%`)
    .limit(MATCH_QUERY_LIMIT);
  if (error) throw error;
  const wantNumber = normalizeCardNumberToken(row.cardNumber);
  const rows = (data ?? []) as CardMatchCandidate[];
  const filtered = wantNumber == null
    ? rows
    : rows.filter((r) => normalizeCardNumberToken(r.card_number) === wantNumber);
  return resolveCandidates(filtered);
}

/** Best-effort match: name substring, scoped to sealed products (no card_number). */
export async function matchSealedCsvRow(row: { name: string }): Promise<CsvRowMatch> {
  const { data, error } = await supabase
    .from("pokemon_card_images")
    .select("id, name, card_set, card_number")
    .ilike("name", `%${row.name}%`)
    .limit(MATCH_QUERY_LIMIT);
  if (error) throw error;
  const filtered = ((data ?? []) as CardMatchCandidate[]).filter((r) => isSealedProduct(r));
  return resolveCandidates(filtered);
}
