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
 * The matching half of `card_search_alias` (migration 20261067000000) lives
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
  /**
   * The token stream as UNITS — one per alias match or untouched token, each
   * still carrying the source span it occupies. This is what rarity routing
   * (phase 5) consumes, so an expansion's words can be routed and deleted in
   * place as one thing rather than word by word.
   */
  units: NameTokenUnit[];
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
  const units: NameTokenUnit[] = [];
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
      const words = expansion.split(" ").filter(Boolean);
      rewrites.push({ start: spans[i].start, end: spans[i + len - 1].end, text: expansion });
      for (const word of words) tokens.push(word);
      units.push({
        tokens: words,
        start: spans[i].start,
        end: spans[i + len - 1].end,
        fromAlias: true,
      });
      i += len;
      matched = true;
      changed = true;
      break;
    }
    if (!matched) {
      tokens.push(spans[i].token);
      survivors.push(spans[i]);
      units.push({
        tokens: [spans[i].token],
        start: spans[i].start,
        end: spans[i].end,
        fromAlias: false,
      });
      i += 1;
    }
  }
  return { rewrites, tokens, survivors, changed, units };
}

/**
 * ── RARITY ROUTING (phase 5) ─────────────────────────────────────────────────
 *
 * `charizard illustration rare` returned ZERO rows at every rung, and no
 * earlier phase could ever have fixed it: rarity lives in
 * `pokemon_card_images.rarity` and NEVER in `name`. Tokenizing, relaxing,
 * correcting and aliasing all search the name column; a word that is not in
 * that column cannot be found by matching it harder.
 *
 * So the typed rarity words are ROUTED to the rarity column — moved out of the
 * name term and applied as `.in('rarity', …)`. They are deliberately NOT
 * DROPPED: silently deleting part of what someone typed turns "no results" into
 * "results for a query I did not ask for", and the notice would have nothing
 * honest to say.
 *
 * MATCHED AGAINST THE REAL VALUES, so there is NO curation table. Rarity is a
 * closed set the catalog already publishes (28 distinct values on the singles
 * side; `list_pokemon_card_rarities()`, migration 20261068000000), and matching
 * typed words against those values produces the intended semantics for free —
 * measured 2026-09-18:
 *
 *   illustration rare          -> Illustration Rare + Special Illustration Rare
 *   special illustration rare  -> Special Illustration Rare
 *   secret rare / double rare  -> exactly that one
 *   ultra rare                 -> Ultra Rare + Shiny Ultra Rare
 *   hyper rare                 -> Hyper Rare + Mega Hyper Rare
 *   ace spec                   -> ACE SPEC Rare
 *
 * The first line is an explicit operator requirement: "illustration rare" MUST
 * also match "Special Illustration Rare". All-words-present (rather than exact
 * value equality) is what delivers it, and it generalises — a narrower typed
 * phrase narrows the match set, which is the behaviour a user expects.
 *
 * ⚠️ THE SINGLE-TOKEN GUARD, AND WHY IT IS NOT OPTIONAL. A bare `rare`
 * all-words-matches 23 of the 28 values, which is very nearly "no filter at
 * all" dressed up as one. So a ONE-token span routes only when it equals a
 * COMPLETE rarity value (`rare` -> just `Rare`, `promo` -> just `Promo`);
 * spans of two or more match by all-words-present. Predictable beats clever.
 *
 * ⚠️ THE HAZARD: RARITY WORDS ARE REAL CARD NAMES. There are 58 "Rare Candy"
 * cards, and their rarity is `Uncommon`/`None` — so routing `rare` there would
 * return zero, which is exactly the bug this design is meant to avoid. Cards
 * are literally named `Garchomp (120 Secret Rare)` too. The LADDER is what
 * makes this safe, for free: `rare candy` matches 58 rows at TIER 0, so rescue
 * never runs and nothing is routed. **That is why routing lives at tier 3 and
 * must never be moved earlier or applied as a pre-pass.**
 *
 * SINGLES ONLY. Sealed rows carry blank / `Code Card` / `Promo` rarity, so
 * routing in sealed mode would guarantee zero results; callers pass an empty
 * vocabulary there (and the toolbar renders no Rarity control).
 */

/**
 * The rarity vocabulary, pre-tokenized once per fetch rather than per query.
 * `values` keeps the canonical catalog spelling — that is what goes into the
 * `.in('rarity', …)` filter and what the disclosure notice prints.
 */
export type RarityIndex = {
  entries: readonly { value: string; tokens: readonly string[] }[];
  /** Longest value in tokens. Caps how wide a candidate span can usefully be. */
  maxTokens: number;
};

export const EMPTY_RARITY_INDEX: RarityIndex = { entries: [], maxTokens: 0 };

export function buildRarityIndex(values: readonly string[]): RarityIndex {
  const entries: { value: string; tokens: readonly string[] }[] = [];
  const seen = new Set<string>();
  let maxTokens = 0;
  for (const raw of values) {
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value || seen.has(value)) continue;
    // Same split as the name tokenizer, so "ACE SPEC Rare" tokenizes the way a
    // typed "ace spec rare" does and the two can never disagree about words.
    const tokens = value
      .split(/[^A-Za-z0-9]+/)
      .filter((t) => t.length > 0)
      .map((t) => t.toLowerCase());
    if (tokens.length === 0) continue;
    seen.add(value);
    entries.push({ value, tokens });
    if (tokens.length > maxTokens) maxTokens = tokens.length;
  }
  return { entries, maxTokens };
}

/**
 * The rarity values a run of typed tokens designates, or an empty array.
 *
 * One token: a COMPLETE value only (see the single-token guard above).
 * Two or more: every value containing ALL of them, ignoring order — so
 * "illustration rare" reaches Special Illustration Rare, and "rare illustration"
 * does too. Word equality, never prefixes: `rar` must not become `Rare`, or the
 * routing would fire on half-typed words.
 *
 * Returned in the index's order (count-descending from the RPC), so the notice
 * lists the biggest rarity first.
 */
export function matchRarityValues(
  tokens: readonly string[],
  index: RarityIndex,
): string[] {
  if (tokens.length === 0 || index.entries.length === 0) return [];
  if (tokens.length > index.maxTokens) return [];
  const out: string[] = [];
  for (const entry of index.entries) {
    if (tokens.length === 1) {
      if (entry.tokens.length === 1 && entry.tokens[0] === tokens[0]) out.push(entry.value);
      continue;
    }
    if (tokens.every((t) => entry.tokens.includes(t))) out.push(entry.value);
  }
  return out;
}

/**
 * One contribution to the token stream, plus the source span it came from.
 *
 * Rarity routing runs AFTER alias expansion, so it cannot work on raw spans: a
 * single typed word may have become three ("sir" -> "special illustration
 * rare"). A unit pairs the tokens now in play with the characters they occupy
 * in the ORIGINAL string, which is what lets a routed run be deleted in place
 * without disturbing anything else the user typed.
 */
export type NameTokenUnit = {
  /** Tokens this unit contributes, in order. At least one. */
  tokens: readonly string[];
  /** Source span (indices into the original query string). */
  start: number;
  end: number;
  /** True when these tokens came from an alias expansion, not from typing. */
  fromAlias: boolean;
};

/** One unit per span — the no-alias case, and what a bare routing call uses. */
export function unitsFromSpans(spans: readonly NameTokenSpan[]): NameTokenUnit[] {
  return spans.map((s) => ({ tokens: [s.token], start: s.start, end: s.end, fromAlias: false }));
}

export type RarityRouting = {
  /** Canonical rarity values to filter on. Empty when nothing routed. */
  rarityValues: string[];
  /** In-place DELETIONS of the routed runs (text: ""). */
  rewrites: NameTokenRewrite[];
  /** Tokens left in the name term after routing. */
  remainingTokens: string[];
  /**
   * Spans still eligible for typo correction: the un-aliased, un-routed ones.
   * A routed word is not a misspelling and an alias expansion is authoritative,
   * so neither is offered to the dictionary.
   */
  survivors: NameTokenSpan[];
  changed: boolean;
};

/**
 * Routes rarity words out of a token stream, GREEDY LONGEST RUN FIRST — same
 * idiom as expandAliases(), so "special illustration rare" wins over the
 * "illustration rare" that starts one word later.
 *
 * Candidate runs are runs of whole UNITS, never a slice through one: an alias
 * expansion is a single act of vocabulary, so matching half of what it produced
 * would route a word the user never typed while leaving its siblings behind.
 *
 * A matched run yields ONE union of rarity values across the whole query. Two
 * separate rarity phrases in one query is not a case worth modelling — `.in()`
 * is a union, and an intersection is not what "secret rare illustration rare"
 * would mean to anyone.
 */
export function routeRarityTokens(
  units: readonly NameTokenUnit[],
  index: RarityIndex,
): RarityRouting {
  const rarityValues: string[] = [];
  const seenValues = new Set<string>();
  const rewrites: NameTokenRewrite[] = [];
  const remainingTokens: string[] = [];
  const survivors: NameTokenSpan[] = [];
  if (index.entries.length === 0 || units.length === 0) {
    for (const u of units) {
      for (const t of u.tokens) remainingTokens.push(t);
      if (!u.fromAlias) survivors.push({ token: u.tokens[0], start: u.start, end: u.end });
    }
    return { rarityValues, rewrites, remainingTokens, survivors, changed: false };
  }

  let i = 0;
  while (i < units.length) {
    let matchedLen = 0;
    let matched: string[] = [];
    // Longest run first. A run wider than the longest rarity value can never
    // be all-words-present in one, so the search is bounded by maxTokens.
    for (let len = units.length - i; len >= 1; len -= 1) {
      const run = units.slice(i, i + len);
      const tokens = run.flatMap((u) => [...u.tokens]);
      if (tokens.length > index.maxTokens) continue;
      const values = matchRarityValues(tokens, index);
      if (values.length === 0) continue;
      matchedLen = len;
      matched = values;
      break;
    }
    if (matchedLen > 0) {
      for (const v of matched) {
        if (seenValues.has(v)) continue;
        seenValues.add(v);
        rarityValues.push(v);
      }
      rewrites.push({
        start: units[i].start,
        end: units[i + matchedLen - 1].end,
        // Deleted, not replaced: the words move to the rarity filter, and the
        // notice is what tells the user so.
        text: "",
      });
      i += matchedLen;
      continue;
    }
    const unit = units[i];
    for (const t of unit.tokens) remainingTokens.push(t);
    if (!unit.fromAlias) survivors.push({ token: unit.tokens[0], start: unit.start, end: unit.end });
    i += 1;
  }
  return {
    rarityValues,
    rewrites,
    remainingTokens,
    survivors,
    changed: rarityValues.length > 0,
  };
}

/**
 * Combines an alias expansion's rewrites with a rarity routing's deletions.
 *
 * They can collide, and silently: `charizard sir` expands span [10,13] to
 * "special illustration rare" and routing then DELETES that same span (its
 * words became a filter). applyNameTokenRewrites() skips an overlap rather
 * than corrupting the string, so whichever it saw first would win — leaving
 * "charizard special illustration rare" as the name term, which matches
 * nothing. An alias rewrite covered by a deletion is therefore dropped: the
 * text it would have produced is not wanted at all.
 *
 * Exported so the rescue and its tests compose the two the same way.
 */
export function mergeRescueRewrites(
  aliasRewrites: readonly NameTokenRewrite[],
  routingRewrites: readonly NameTokenRewrite[],
): NameTokenRewrite[] {
  const covered = (r: NameTokenRewrite) =>
    routingRewrites.some((d) => d.start <= r.start && d.end >= r.end);
  return [...aliasRewrites.filter((r) => !covered(r)), ...routingRewrites];
}
