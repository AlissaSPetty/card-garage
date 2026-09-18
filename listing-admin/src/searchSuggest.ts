/**
 * Typo correction for a catalog name search (fuzzy search, phase 2).
 *
 * Phase 1 (cardNameSearch.ts) made a typed name match token-by-token with word
 * boundaries, which fixed punctuation and word order. It did NOT fix typos:
 * measured against the real 32,828-row catalog, `charizrd`, `blastoice`,
 * `rayquayza` and `gardevior` all still returned zero rows.
 *
 * The correction is a DICTIONARY lookup, not a fuzzy match over the catalog:
 * 32,828 rows carry only ~4,755 distinct name tokens, so correcting a
 * misspelled WORD against that dictionary is a sub-millisecond trigram lookup
 * (`suggest_search_tokens()`, migration 20261064000000) and got 20 of 21
 * realistic misspellings right. The corrected WORDS then go back through the
 * existing, unchanged grid query — which is the whole point: whole-row trigram
 * matching would have meant an RPC rewrite of the grid (filters, sorts,
 * estimated counts, owned-id chunking) and ranked worse.
 *
 * ── THE ONE RULE THAT MAKES THIS SAFE ─────────────────────────────────────
 * Correction runs ONLY as a fallback, after the strict query for that exact
 * typed term has ALREADY come back with zero rows. Every search that works
 * today keeps its exact current precision; the widening happens only where the
 * user currently gets nothing. Callers own that gate (they hold the "this term
 * came back empty" latch) — see the anti-loop note on useSearchSuggestion().
 *
 * ── AND THE ONE RULE ABOUT SAYING SO ──────────────────────────────────────
 * The caller AUTO-APPLIES the correction and must SAY that it did, with a
 * one-click way back to the term as typed. Silently rewriting a query reads as
 * a bug the first time it guesses wrong — the same convention
 * describeCardSearch() exists for.
 */

import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import {
  EMPTY_ALIAS_INDEX,
  applyNameTokenRewrites,
  expandAliases,
  nameSearchTokenSpans,
  nameSearchTokens,
  type NameTokenRewrite,
  type NameTokenSpan,
  type SearchAliasIndex,
} from "./cardNameSearch";
import { useSearchAliases } from "./searchAliases";

/**
 * Mirrors the SQL floor in suggest_search_tokens(). Below four characters a
 * "correction" is a guess, not a correction — "mew", "ex" and "v" have far too
 * many neighbours to pick between. Mirrored client-side only to avoid a
 * pointless round trip; the SQL is the authority.
 */
export const MIN_CORRECTABLE_TOKEN_LENGTH = 4;

export type SearchSuggestion = {
  /** The term exactly as the user typed it (trimmed). */
  original: string;
  /** The same string with corrected words substituted in place. */
  corrected: string;
};

type SuggestTokenRow = { original: string | null; suggestion: string | null };

/**
 * The words worth asking the dictionary about, from a raw query string.
 *
 * Tokenizing is nameSearchTokens() — the SAME split the search itself uses, so
 * a word can never be corrected in a form the query would not have searched
 * for. Two extra filters on top:
 *
 *   - under MIN_CORRECTABLE_TOKEN_LENGTH characters (see above);
 *   - anything containing a DIGIT. Those are collector numbers and set codes
 *     ("199", "165", "SWSH284"), which the omnibox pulls out of the name
 *     anyway (cardSearchQuery.ts). "Correcting" a printed number to a word is
 *     not a typo fix, it is fabrication.
 *
 * De-duplicated, so a repeated word costs one dictionary probe.
 */
export function correctableTokens(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of nameSearchTokens(raw)) {
    if (token.length < MIN_CORRECTABLE_TOKEN_LENGTH) continue;
    if (/[0-9]/.test(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

/**
 * Rebuilds `raw` with each corrected word substituted IN PLACE, preserving the
 * original separators — so "mr. mime" keeps its period, "ho-oh" its hyphen and
 * "iono's bellibolt" its apostrophe. That matters because the rewritten string
 * goes back through the same omnibox parse and tokenizer: dropping the
 * punctuation would silently change how the query is READ, not just spelled.
 *
 * Only the first MAX_NAME_SEARCH_TOKENS words are eligible, mirroring
 * nameSearchTokens()' own cap — a word past the cap is not searched on, so
 * "correcting" it would edit the user's text to no effect.
 *
 * Case is not restored: the substituted word is the dictionary's lowercase
 * form. Name matching is case-insensitive, so this is cosmetic, and inventing
 * a capitalisation would be one more thing guessed on the user's behalf.
 */
export function applyTokenCorrections(raw: string, corrections: Map<string, string>): string {
  if (corrections.size === 0) return raw;
  return applyNameTokenRewrites(raw, correctionRewrites(nameSearchTokenSpans(raw), corrections));
}

/** One in-place rewrite per corrected token span. */
function correctionRewrites(
  spans: readonly NameTokenSpan[],
  corrections: ReadonlyMap<string, string>,
): NameTokenRewrite[] {
  const out: NameTokenRewrite[] = [];
  for (const span of spans) {
    const fix = corrections.get(span.token);
    if (fix && fix !== span.token) out.push({ start: span.start, end: span.end, text: fix });
  }
  return out;
}

/** Asks the dictionary about `tokens`. Returns an empty map on any failure. */
async function fetchTokenCorrections(tokens: string[]): Promise<Map<string, string>> {
  const corrections = new Map<string, string>();
  if (tokens.length === 0) return corrections;
  let rows: SuggestTokenRow[];
  try {
    const { data, error } = await supabase.rpc("suggest_search_tokens", {
      p_tokens: tokens,
    } as never);
    if (error) return corrections;
    rows = (data ?? []) as SuggestTokenRow[];
  } catch {
    return corrections;
  }
  for (const row of rows) {
    const from = row?.original?.trim().toLowerCase();
    const to = row?.suggestion?.trim();
    if (!from || !to) continue;
    // The SQL already refuses to "correct" a word to itself; belt and braces,
    // because a no-op correction would render a notice that says nothing.
    if (from === to.toLowerCase()) continue;
    corrections.set(from, to);
  }
  return corrections;
}

/**
 * THE RESCUE STAGE — tier 3 of the search ladder, and the one place a typed
 * query is ever rewritten.
 *
 * Two mechanisms, in this order, producing ONE rewritten term:
 *
 *   1. ALIAS EXPANSION (searchAliases.ts) — curated vocabulary, `etb` ->
 *      `elite trainer box`. It runs FIRST because it is a high-confidence
 *      human-authored rewrite, and because correction would never touch these
 *      words anyway: an alias like `etb` is itself a real catalog token, so
 *      the dictionary refuses to "correct" it. Longest alias wins.
 *   2. TYPO CORRECTION (suggest_search_tokens) over the tokens NO alias
 *      consumed. An expansion is authoritative; re-correcting words we just
 *      supplied would be the app arguing with itself.
 *
 * Both are applied as in-place span rewrites, so everything outside a
 * rewritten word — punctuation, spacing, the capitalisation of untouched words
 * — survives exactly as typed. A multi-word expansion necessarily replaces the
 * whole run it matched, which is the only case where original spacing inside
 * the run is lost.
 *
 * NEVER THROWS, deliberately: the rescue is a courtesy on a search that has
 * already failed at every precision. Surfacing its failure would replace "no
 * results" with "no results AND an error", which is strictly worse for the
 * user and tells the operator nothing the zero-result log does not carry.
 */
export async function fetchSearchRescue(
  query: string,
  aliases: SearchAliasIndex = EMPTY_ALIAS_INDEX,
): Promise<SearchSuggestion | null> {
  const original = query.trim();
  const spans = nameSearchTokenSpans(original);
  if (spans.length === 0) return null;

  const expansion = expandAliases(spans, aliases);

  // Only the un-aliased tokens are candidates, and only those worth asking
  // about (see correctableTokens' rules, mirrored here on spans).
  const seen = new Set<string>();
  const askable: string[] = [];
  for (const span of expansion.survivors) {
    if (span.token.length < MIN_CORRECTABLE_TOKEN_LENGTH) continue;
    if (/[0-9]/.test(span.token)) continue;
    if (seen.has(span.token)) continue;
    seen.add(span.token);
    askable.push(span.token);
  }

  const corrections = await fetchTokenCorrections(askable);
  const rewrites = [
    ...expansion.rewrites,
    ...correctionRewrites(expansion.survivors, corrections),
  ];
  if (rewrites.length === 0) return null;

  const corrected = applyNameTokenRewrites(original, rewrites);
  if (corrected === original || corrected.trim() === "") return null;
  return { original, corrected };
}

/**
 * Typo correction alone, with no alias vocabulary. Kept as the narrow entry
 * point its unit tests drive; the app always goes through fetchSearchRescue().
 */
export async function fetchSearchSuggestion(query: string): Promise<SearchSuggestion | null> {
  const original = query.trim();
  if (correctableTokens(original).length === 0) return null;
  return fetchSearchRescue(original, EMPTY_ALIAS_INDEX);
}

/** Query key prefix — exported so a caller can invalidate or seed it in tests. */
export const SEARCH_SUGGESTION_QUERY_PREFIX = "search-suggestion";

/**
 * The suggestion for `query`, fetched only while `enabled`.
 *
 * ⚠️ ANTI-LOOP CONTRACT — THE CALLER'S HALF, AND IT IS THE WHOLE HAZARD.
 * `enabled` must NOT be "the current grid result has zero rows". That gating
 * is an infinite loop:
 *
 *   strict query → 0 rows → suggestion appears → grid re-runs corrected →
 *   non-zero → `enabled` flips false → suggestion disappears → grid reverts to
 *   the typed term → 0 rows → …
 *
 * `enabled` must instead read a LATCH: "the strict query for THIS EXACT typed
 * term came back empty", set once when that query settles empty and never
 * cleared while the typed term is unchanged. A non-zero corrected result must
 * not disturb it. For the same reason a caller must never withdraw an applied
 * correction because the corrected search also came back empty — withdrawing
 * it re-runs the strict term, which is empty, which re-latches, which
 * re-corrects.
 *
 * The other half is the opt-out: the "Search instead for X" control has to
 * suppress correction for that exact term, or clicking it re-corrects
 * immediately.
 */
export function useSearchSuggestion(query: string, enabled: boolean) {
  const trimmed = query.trim();
  const active = enabled && trimmed.length > 0;
  // The alias table rides alongside rather than ahead: it is one small, hard-
  // cached read, and gating the rescue on it keeps the answer deterministic —
  // a rescue computed without the vocabulary and then recomputed with it would
  // rewrite the user's term twice in a row, in front of them.
  const aliasQuery = useSearchAliases(active);
  const aliases = aliasQuery.data ?? EMPTY_ALIAS_INDEX;
  return useQuery({
    // The vocabulary size is part of the key: a rescue computed with an empty
    // alias index is a DIFFERENT answer from one computed with it, and caching
    // both under one key would serve whichever landed first.
    queryKey: [SEARCH_SUGGESTION_QUERY_PREFIX, trimmed, aliases.byAlias.size],
    // `isFetched`, not `isSuccess`: an alias read that FAILED must not park
    // the rescue forever — typo correction alone is still worth running.
    // (fetchSearchAliases() resolves to an empty index rather than rejecting,
    // so this is belt and braces.)
    enabled: active && aliasQuery.isFetched,
    // The dictionary is rebuilt once a day (pg_cron 07:45 UTC) and the alias
    // table changes only when an operator inserts a row, so a rescue is good
    // for a long time; and the answer for a given term never changes within a
    // session.
    staleTime: 1000 * 60 * 60,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => fetchSearchRescue(trimmed, aliases),
  });
}
