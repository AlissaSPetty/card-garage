/**
 * Tokenized, word-boundary name matching for every catalog name search.
 *
 * The name filter used to be ONE `ilike '%<the whole query as typed>%'`, which
 * makes the catalog's own punctuation and word order a precondition for finding
 * anything. Measured against the real 32,828-row catalog (2026-09-18), these
 * all returned ZERO rows: `mr mime` (catalog: "Mr. Mime"), `ho oh` ("Ho-Oh"),
 * `type null` ("Type: Null"), `porygon z`, `jangmo o`, and — because a contains
 * match is one contiguous phrase — `elite trainer box surging` and `pika vmax`.
 * Nobody types the period in "Mr. Mime", and a collector searching sealed
 * product does not know the catalog's word order.
 *
 * So: split the query on punctuation and whitespace, and match each token
 * INDEPENDENTLY with a word-boundary regex (`\y`), ANDed. PostgREST's `imatch`
 * operator (`~*`) applies repeated same-column filters as AND, and these
 * patterns are served by the EXISTING `idx_pokemon_card_images_name_trgm`
 * pg_trgm GIN index (1.4 ms, verified by EXPLAIN) — no index work, no
 * migration, no RPC.
 *
 * Token → pattern ("variant B"), chosen because it never returns FEWER rows
 * than the old contains match for any query measured:
 *   - the LAST token gets the prefix form `\ytoken` — the user may still be
 *     mid-word, and a live-search that drops results on the next keystroke
 *     reads as broken;
 *   - an EARLIER token of 1–2 characters gets the bounded form `\ytoken\y`,
 *     because a two-letter prefix matches half the catalog ("ho" → Honchkrow,
 *     Hoppip, Hoothoot) and the user has already moved past it;
 *   - every other earlier token gets the prefix form `\ytoken`.
 *
 * Measured rows, old → new: `mewtwo v` 23→27, `mew ex` 24→91, `charizard ex`
 * 61→78, `pikachu vmax` 18→18, `chari` 302→302, `mr mime` 0→40, `ho oh` 0→62,
 * `elite trainer box surging` 0→7.
 *
 * Pure — no Supabase, no React. Callers apply the patterns; see
 * pokemonDashboardGridFetch.ts, collection/useQuickAddSearch.ts and
 * csvImport/matchCsvRowToCard.ts.
 */

/**
 * Tokens past this are dropped (the FIRST 8 are kept). A PostgREST filter rides
 * in the URL, so an unbounded token count is an unbounded query string; eight
 * is far past any real card or sealed-product name.
 */
export const MAX_NAME_SEARCH_TOKENS = 8;

/**
 * Splits on every run of non-alphanumeric characters, which is what makes
 * "mr. mime", "ho-oh", "type: null" and "iono's bellibolt" tokenize the same
 * way whether or not the user typed the punctuation.
 */
export function nameSearchTokens(raw: string): string[] {
  return raw
    .split(/[^A-Za-z0-9]+/)
    .filter((t) => t.length > 0)
    .map((t) => t.toLowerCase())
    .slice(0, MAX_NAME_SEARCH_TOKENS);
}

/**
 * Word-boundary `imatch` patterns for `raw`, one per token, to be ANDed.
 * Returns null when the query carries nothing to search on (empty, whitespace,
 * or punctuation only) — callers must treat that as "apply no name filter",
 * never as "match nothing".
 *
 * LOAD-BEARING SAFETY NOTE: a token is `[A-Za-z0-9]+` BY CONSTRUCTION (that is
 * the complement of the split above), so no regex metacharacter can survive
 * into a pattern and NO ESCAPING IS NEEDED — nor may any be added. If the
 * tokenizer is ever widened to keep a non-alphanumeric character, this becomes
 * a regex-injection surface (a stray `(` is a malformed-pattern 500, and worse
 * shapes are catastrophic-backtracking fuel) and the escaping has to arrive in
 * the SAME change.
 */
export function nameSearchPatterns(raw: string): string[] | null {
  const tokens = nameSearchTokens(raw);
  if (tokens.length === 0) return null;
  const lastIndex = tokens.length - 1;
  return tokens.map((token, i) =>
    i === lastIndex || token.length > 2 ? `\\y${token}` : `\\y${token}\\y`,
  );
}

/**
 * `ilike '%…%'` contains-pattern — the TIER 0 name filter, and still the right
 * tool for `card_number` (a printed collector number IS one contiguous
 * string). Lives here, beside the tokenizer, so the ladder's three rungs have
 * one home; `pokemonDashboardGridFetch.ts` re-exports it under this same name
 * for its existing importers (csvImport/matchCsvRowToCard.ts).
 *
 * The `%_\` strip is not escaping — it DELETES the LIKE metacharacters rather
 * than escaping them, which is why the result can never be a pattern-injection
 * surface and why a query of nothing but metacharacters returns null ("apply
 * no name filter"), never "match nothing".
 */
export function ilikeContainsPattern(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const safe = t.replace(/[%_\\]/g, "");
  if (!safe) return null;
  return `%${safe}%`;
}

/**
 * ── THE RELAXATION LADDER (phase 3, 2026-09-18) ──────────────────────────────
 *
 * Phase 1 replaced one `ilike '%whole query%'` with the tokenized word-boundary
 * match below, which rescued `mr mime` / `ho oh` / `elite trainer box surging`
 * from zero rows. It also WIDENED queries that already worked — `mew ex` 24→91,
 * `charizard ex` 61→78 — because a prefix token match admits every `mewtwo`
 * for a typed `mew`. That widening was the price of the recall.
 *
 * It doesn't have to be. The natural fix is ranking (exact phrase above exact
 * word above prefix), and ranking IS NOT IMPLEMENTABLE HERE: PostgREST's
 * `.order()` takes COLUMNS, not expressions, so `order by (name ~* '\ymew\y')
 * ::int desc` cannot be expressed, and the grids are SERVER-PAGINATED, so a
 * client-side re-sort would only reorder the page in hand (the same trap the
 * `unreleasedLast` note in pokemonDashboardGridFetch.ts warns about). Do not
 * try to add ranking; this is the replacement for it.
 *
 * Instead: probe from most precise to least and take the FIRST tier that
 * returns anything. The tier IS the ranking.
 *
 *   tier 0  phrase    `ilike '%<term>%'`            — exactly the pre-phase-1 filter
 *   tier 1  word      `\ytoken\y` for EVERY token   — word order stops mattering
 *   tier 2  prefix    phase 1's "variant B"         — the last token may be half-typed
 *   tier 3  (not here) typo correction, then re-enter at tier 0 on the
 *           corrected term — see searchSuggest.ts / useSearchLadder.ts
 *
 * THE PROPERTY THAT JUSTIFIES THE WHOLE THING: **any query that returns rows
 * today takes tier 0, so its result set is byte-identical to what it was
 * before phase 1.** The widening is fully retracted for queries that work, and
 * every zero-result query keeps the new recall. Measured against the real
 * 32,828-row catalog (t0 / t1 / t2 → ladder):
 *
 *   mew ex                    24 / 24 / 91  → 24      mr mime        0 / 40 / 40 → 40
 *   charizard ex              61 / 75 / 78  → 61      ho oh          0 / 62 / 62 → 62
 *   mewtwo v                  23 / 18 / 27  → 23      type null      0 /  8 /  8 →  8
 *   chari                    302 /  0 / 302 → 302     porygon z      0 / 26 / 26 → 26
 *   pikachu vmax              18 / 18 / 18  → 18      pika vmax      0 /  0 / 18 → 18
 *   elite trainer box surging  0 /  7 /  7  → 7       surging sparks etb 0/0/0 → tier 3
 *
 * Note `chari` (tier 1 = 0 rows, tier 2 = 302): the ladder must keep climbing
 * past an empty middle rung, never stop at it.
 *
 * COST: one extra round trip per empty tier, and ONLY on a query that returns
 * nothing at all today. Each probe measured 1.4–6.6 ms server-side.
 */
export type NameSearchTier = 0 | 1 | 2;

/** Every tier, in probe order. */
export const NAME_SEARCH_TIERS: readonly NameSearchTier[] = [0, 1, 2] as const;

/** The last rung. Past it, only typo correction (tier 3) is left. */
export const MAX_NAME_SEARCH_TIER: NameSearchTier = 2;

/**
 * A tier's filter, as a discriminated union so a caller applies `ilike` or
 * `imatch` by KIND and never branches on a tier number. `null` means "this
 * query carries nothing to search on" — apply NO name filter, never "match
 * nothing".
 */
export type NameSearchFilter =
  | { kind: "phrase"; pattern: string }
  | { kind: "patterns"; patterns: string[] };

/**
 * Word-boundary patterns with EVERY token bounded (tier 1). Distinct from
 * `nameSearchPatterns()` (tier 2) only in the last token, which tier 2 leaves
 * as a prefix — so the two never produce the same filter and no probe is ever
 * wasted repeating its predecessor.
 */
function boundedNameSearchPatterns(raw: string): string[] | null {
  const tokens = nameSearchTokens(raw);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `\\y${token}\\y`);
}

/** The filter for one rung of the ladder. */
export function nameSearchFilterForTier(raw: string, tier: NameSearchTier): NameSearchFilter | null {
  if (tier === 0) {
    const pattern = ilikeContainsPattern(raw);
    return pattern ? { kind: "phrase", pattern } : null;
  }
  const patterns = tier === 1 ? boundedNameSearchPatterns(raw) : nameSearchPatterns(raw);
  return patterns ? { kind: "patterns", patterns } : null;
}

/**
 * True when climbing past `tier` could possibly change the result set.
 *
 * A term with no tokens (empty, or punctuation only) produces the same filter
 * — none — at every tier, so escalating is pure round trips for a guaranteed
 * identical answer. The ladder uses this to refuse to climb at all.
 */
export function nameSearchTierCanEscalate(raw: string): boolean {
  return nameSearchTokens(raw).length > 0;
}

/**
 * A token plus where it sits in the original string.
 *
 * Rewriting a query (typo correction, alias expansion) has to put the new text
 * back where the old text was, or the user's punctuation is silently discarded
 * — and the rewritten term goes through the omnibox parse and this tokenizer
 * again, so dropping a "." or a "-" changes how the query is READ, not just
 * how it is spelled. Spans are what make an in-place rebuild possible.
 *
 * Same `[A-Za-z0-9]+` split and the same MAX_NAME_SEARCH_TOKENS cap as
 * nameSearchTokens(), so the two can never disagree about what a token is.
 */
export type NameTokenSpan = {
  /** Lowercased token text. */
  token: string;
  /** Index of the first character in the source string. */
  start: number;
  /** Index one past the last character. */
  end: number;
};

export function nameSearchTokenSpans(raw: string): NameTokenSpan[] {
  const spans: NameTokenSpan[] = [];
  const re = /[A-Za-z0-9]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (spans.length >= MAX_NAME_SEARCH_TOKENS) break;
    spans.push({ token: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length });
  }
  return spans;
}

/** A replacement of the source text from `start` to `end`. */
export type NameTokenRewrite = { start: number; end: number; text: string };

/**
 * Rebuilds `raw` with each rewrite applied in place, leaving every character
 * outside a rewritten span — punctuation, spacing, capitalisation of untouched
 * words — exactly as typed.
 *
 * Rewrites must not overlap; the callers build them from token spans, which by
 * construction do not. Sorted here rather than assumed, because a caller that
 * emits them out of order would otherwise corrupt the string silently.
 */
export function applyNameTokenRewrites(raw: string, rewrites: NameTokenRewrite[]): string {
  if (rewrites.length === 0) return raw;
  const ordered = [...rewrites].sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const r of ordered) {
    if (r.start < cursor) continue; // overlapping — skip rather than corrupt
    out += raw.slice(cursor, r.start) + r.text;
    cursor = r.end;
  }
  return out + raw.slice(cursor);
}

/**
 * ── SEALED NOMENCLATURE ALIASES (phase 4) ───────────────────────────────────
 * The matching half of `card_search_alias` (migration 20261065000000) lives
 * here, with the tokenizer it has to agree with, and stays DEPENDENCY-FREE so
 * a DB-backed test — and anything outside the React app — can drive it. The
 * table read and its hook are in searchAliases.ts.
 *
 * Applied at the ladder's RESCUE stage only, never as a pre-pass; see
 * searchAliases.ts for why that is load-bearing.
 */
export type SearchAlias = { alias: string; expansion: string };

/**
 * Aliases keyed by word count, longest first — the shape the greedy matcher
 * needs, precomputed once per fetch instead of per query.
 */
export type SearchAliasIndex = {
  /** alias text -> expansion, for every alias. */
  byAlias: ReadonlyMap<string, string>;
  /** Distinct alias word-counts, DESCENDING. Longest-match-wins order. */
  lengths: readonly number[];
};

export const EMPTY_ALIAS_INDEX: SearchAliasIndex = { byAlias: new Map(), lengths: [] };

export function buildAliasIndex(rows: readonly SearchAlias[]): SearchAliasIndex {
  const byAlias = new Map<string, string>();
  const lengths = new Set<number>();
  for (const row of rows) {
    const alias = row?.alias?.trim().toLowerCase();
    const expansion = row?.expansion?.trim().toLowerCase();
    if (!alias || !expansion || alias === expansion) continue;
    const words = alias.split(" ").filter(Boolean).length;
    // Past the token cap an alias could never be matched anyway.
    if (words === 0 || words > MAX_NAME_SEARCH_TOKENS) continue;
    byAlias.set(alias, expansion);
    lengths.add(words);
  }
  return { byAlias, lengths: [...lengths].sort((a, b) => b - a) };
}

export type AliasExpansion = {
  /** In-place replacements for the source string. */
  rewrites: NameTokenRewrite[];
  /** The token sequence AFTER expansion — what typo correction then sees. */
  tokens: string[];
  /**
   * Spans of the tokens NO alias consumed. Only these are eligible for typo
   * correction: an expansion is curated vocabulary and is authoritative, so
   * "correcting" a word we just supplied would be the app arguing with itself.
   */
  survivors: NameTokenSpan[];
  /** True when at least one alias fired. */
  changed: boolean;
};

/**
 * Greedily expands aliases over a token sequence, LONGEST ALIAS FIRST, so a
 * multi-word entry ("build and battle") wins over any single-token one that
 * happens to start at the same place. Scans left to right and never re-examines
 * tokens it has consumed, so an expansion can never feed itself.
 *
 * Expansions are NOT re-expanded and NOT typo-corrected: they are curated
 * vocabulary and are authoritative by construction.
 */
export function expandAliases(
  spans: readonly NameTokenSpan[],
  index: SearchAliasIndex,
): AliasExpansion {
  const rewrites: NameTokenRewrite[] = [];
  const tokens: string[] = [];
  const survivors: NameTokenSpan[] = [];
  let changed = false;
  let i = 0;
  while (i < spans.length) {
    let matched = false;
    for (const len of index.lengths) {
      if (i + len > spans.length) continue;
      const phrase = spans
        .slice(i, i + len)
        .map((s) => s.token)
        .join(" ");
      const expansion = index.byAlias.get(phrase);
      if (!expansion) continue;
      rewrites.push({ start: spans[i].start, end: spans[i + len - 1].end, text: expansion });
      for (const word of expansion.split(" ")) tokens.push(word);
      i += len;
      matched = true;
      changed = true;
      break;
    }
    if (!matched) {
      tokens.push(spans[i].token);
      survivors.push(spans[i]);
      i += 1;
    }
  }
  return { rewrites, tokens, survivors, changed };
}
