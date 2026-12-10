/**
 * The catalog search relaxation ladder, as one hook.
 *
 * Owns tier resolution (cardNameSearch.ts tiers 0-2) AND typo correction
 * (tier 3, searchSuggest.ts) for ONE search surface, so the four surfaces that
 * need it — the dashboard's singles and sealed grids, and /search's two
 * sections — cannot drift from each other.
 *
 * ── WHAT IT IS FOR ───────────────────────────────────────────────────────────
 * Probe from most precise to least and take the FIRST tier that returns
 * anything; the tier IS the ranking (PostgREST cannot express a ranked
 * `.order()`, and a client-side re-sort would only reorder one server-paginated
 * page — see the long note in cardNameSearch.ts). The payoff: **a query that
 * returns rows today resolves at tier 0, whose filter is byte-identical to the
 * pre-phase-1 one**, so no working search is widened, while a query that finds
 * nothing keeps climbing and ends at typo correction.
 *
 * ── THE HAZARD IS OSCILLATION, AT TWO LEVELS ─────────────────────────────────
 * Both levels are the same mistake — deciding from the CURRENT result what to
 * search for — and both loop forever:
 *
 *   tier:       tier 2 finds rows -> "we have rows, drop back to tier 0" ->
 *               0 rows -> climb -> rows -> drop back -> ...
 *   correction: 0 rows -> correct -> non-zero -> withdraw the correction ->
 *               the typed term is empty again -> correct -> ...
 *
 * So BOTH are latched, keyed, and monotone:
 *
 *   - the tier NEVER decreases while the key is unchanged. A key is the search
 *     name plus `scopeKey` (every filter that changes the result set but NOT
 *     the page) — so a tier resolved under one set filter cannot leak into
 *     another, and paging to page 2 cannot re-resolve anything.
 *   - `typedExhausted` records "tiers 0-2 all came up empty for the term AS
 *     TYPED", is set once, and is NEVER cleared while the typed key is
 *     unchanged — including after a correction makes the grid non-empty, which
 *     is precisely the state that would otherwise oscillate. Note the ladder
 *     itself then re-enters at tier 0 on the CORRECTED term (a different key),
 *     which is why these are two separate pieces of state and not one.
 *
 * Callers must call `reportResult` from a query whose key contains BOTH the
 * returned `name` and `tier`, and must report `settled` only for a successful,
 * non-placeholder, not-currently-fetching result — otherwise the ladder climbs
 * on a stale or in-flight answer.
 *
 * ── WHAT TIER 3 NOW DOES (phase 5) ───────────────────────────────────────────
 * The rescue is no longer only a spelling fix. It expands curated aliases,
 * ROUTES typed rarity words out of the name term and into a rarity filter, and
 * then corrects what is left — see fetchSearchRescue(). So a caller must apply
 * BOTH halves of the answer: `name` AND `routedRarityValues`. Applying only
 * the name would search `charizard` with no rarity filter and quietly return
 * the wrong 297 rows instead of the right 4.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_NAME_SEARCH_TIER,
  nameSearchTierCanEscalate,
  type NameSearchTier,
} from "./cardNameSearch";
import { useSearchSuggestion, type SearchSuggestion } from "./searchSuggest";

/**
 * Keys are JSON, not a delimiter-joined string: a set name can contain any
 * character a term can, so any separator I could pick would make some
 * (term, scope) pair collide with another.
 */
const ladderKey = (name: string, scopeKey: string, rarityValues: readonly string[] = []) =>
  JSON.stringify([name, scopeKey, rarityValues]);

type LadderState = {
  key: string;
  tier: NameSearchTier;
  /** Every tier for THIS key came back empty. */
  exhausted: boolean;
};

export type SearchLadder = {
  /** The name to actually search on — corrected when a correction is in force. */
  name: string;
  /** The rung to search at. Pass it to the grid fetch AND into its query key. */
  tier: NameSearchTier;
  /** Tiers 0-2 all came up empty for the term as typed. Drives zero-result telemetry. */
  typedExhausted: boolean;
  /**
   * Nothing left to try: the current search exhausted every tier AND the
   * rescue has answered — no correction found (or the user opted out), or the
   * corrected term's own ladder exhausted too. False while any rung or the
   * rescue lookup may still change the answer. Lets a caller act on a FINAL
   * empty result (SearchPage's auto tab) instead of a mid-ladder one.
   */
  finished: boolean;
  /** The applied correction, or null. Render the disclosure whenever non-null. */
  suggestion: SearchSuggestion | null;
  /**
   * Rarity values routed out of the typed term (phase 5), for the caller to
   * apply as `filters.rarityValues`. Empty unless a rescue routed something —
   * an explicit dropdown choice is the caller's own state and is NOT echoed
   * here.
   */
  routedRarityValues: string[];
  /**
   * Feed the grid's outcome back in, from an effect:
   *
   *   useEffect(() => { reportResult(settled, empty); },
   *             [reportResult, settled, empty, ladder.name, ladder.tier]);
   *
   * It exists because the dependency runs BOTH ways in one render — the query
   * key needs `name`/`tier`, and the ladder needs that query's outcome — and a
   * callback is the only way to close that loop without the caller holding a
   * second copy of the state. Stable identity (it reads render-current context
   * from a ref), so it never re-triggers the effect on its own. Ignored unless
   * `settled && empty`; reporting a non-empty result is a no-op, because a tier
   * that found something is pinned and there is nothing to decide.
   */
  reportResult: (settled: boolean, empty: boolean) => void;
};

export function useSearchLadder(args: {
  /** The term as the user typed it. Blank disables the whole ladder. */
  term: string;
  /**
   * Everything else that changes the result set but not the page — series,
   * set, category, catalog mode. Build it the same way every render.
   */
  scopeKey: string;
  /** False parks the ladder entirely (e.g. this catalog mode isn't showing). */
  enabled?: boolean;
  /** The user pinned this term with "Search instead for X" — suppress correction. */
  optedOut?: boolean;
  /**
   * Allow the rescue to route typed rarity words to the rarity column (phase
   * 5). SINGLES ONLY, and the caller must ALSO pass false when it already has
   * an explicit rarity filter applied: an explicit control beats an inferred
   * one, exactly as an explicit sort beats the relevance default. Leaving it
   * on there would let the grid search a rarity the dropdown does not show.
   *
   * ⚠️ The gate must read the caller's OWN filter state, never the routed
   * values this hook returns. Feeding `routedRarityValues` back in would make
   * routing switch itself off the moment it succeeded — the tier/correction
   * oscillation in a third costume.
   */
  rarityRouting?: boolean;
}): SearchLadder {
  const { scopeKey, enabled = true, optedOut = false, rarityRouting = false } = args;
  const term = args.term.trim();
  const active = enabled && term !== "";
  const typedKey = ladderKey(term, scopeKey);

  // Tier 3. Gated on the LATCH, never on the live row count.
  const [exhaustedTypedKey, setExhaustedTypedKey] = useState<string | null>(null);
  const typedExhausted = active && exhaustedTypedKey === typedKey;
  const suggestionAllowed = typedExhausted && !optedOut;
  const suggestionQuery = useSearchSuggestion(term, suggestionAllowed, rarityRouting);
  // Re-check on the READ: TanStack keeps a disabled query's cached data (and
  // on /search both sections share one suggestion key), so without this an
  // opted-out or inactive surface would keep rendering a stale suggestion.
  const suggestion = suggestionAllowed ? (suggestionQuery.data ?? null) : null;

  const name = suggestion?.corrected ?? term;
  // The routed rarity is part of the ladder key, not just of the query.
  // Without it, `charizard illustration rare` and `charizard secret rare` both
  // rewrite to the name "charizard" and would SHARE one tier latch — so a
  // climb forced by one would be applied to the other, whose tier 0 was fine.
  const routedRarityValues = suggestion?.rarityValues ?? [];
  const activeKey = ladderKey(name, scopeKey, routedRarityValues);

  const [state, setState] = useState<LadderState>({ key: "", tier: 0, exhausted: false });

  // A new key resets DURING RENDER, not in an effect: an effect-only reset
  // leaves one render where the previous key's tier is applied to the new key,
  // and that render fires a query at the wrong rung.
  //
  // The one shortcut: going BACK to a typed key already known to be exhausted
  // (which is exactly what "Search instead for X" does) restarts at the last
  // rung instead of re-climbing all three. Same answer, two fewer round trips.
  const freshFor = (key: string): LadderState =>
    key === typedKey && exhaustedTypedKey === typedKey
      ? { key, tier: MAX_NAME_SEARCH_TIER, exhausted: true }
      : { key, tier: 0, exhausted: false };
  const ladder = state.key === activeKey ? state : freshFor(activeKey);

  const canEscalate = nameSearchTierCanEscalate(name);

  // Render-current context for reportResult, which must stay identity-stable.
  const ctxRef = useRef({ active, activeKey, typedKey, exhaustedTypedKey, canEscalate });
  ctxRef.current = { active, activeKey, typedKey, exhaustedTypedKey, canEscalate };

  const reportResult = useCallback((wasSettled: boolean, wasEmpty: boolean) => {
    const ctx = ctxRef.current;
    if (!ctx.active || !wasSettled || !wasEmpty) return;
    setState((prev) => {
      const cur =
        prev.key === ctx.activeKey
          ? prev
          : ctx.activeKey === ctx.typedKey && ctx.exhaustedTypedKey === ctx.typedKey
            ? { key: ctx.activeKey, tier: MAX_NAME_SEARCH_TIER, exhausted: true }
            : { key: ctx.activeKey, tier: 0 as NameSearchTier, exhausted: false };
      // A term with no tokens produces the same (absent) name filter at every
      // tier, so climbing would be three round trips for one guaranteed
      // answer. Its emptiness comes from the other filters, not the spelling.
      if (!ctx.canEscalate) return cur.exhausted ? prev : { ...cur, exhausted: true };
      if (cur.tier < MAX_NAME_SEARCH_TIER) {
        return { key: ctx.activeKey, tier: (cur.tier + 1) as NameSearchTier, exhausted: false };
      }
      if (cur.exhausted) return prev.key === ctx.activeKey ? prev : cur;
      return { ...cur, exhausted: true };
    });
  }, []);

  // Latch "the term AS TYPED exhausted". Only from a run of the ladder that was
  // actually searching the typed term — with a correction in force the ladder
  // is answering a different question, and its exhaustion says nothing about
  // the spelling the user chose.
  useEffect(() => {
    if (!active || !ladder.exhausted) return;
    if (activeKey !== typedKey) return;
    setExhaustedTypedKey((prev) => (prev === typedKey ? prev : typedKey));
  }, [active, ladder.exhausted, activeKey, typedKey]);

  // The rescue lookup has answered (data is null for "no correction"; an
  // error counts as answered — no correction will arrive).
  const suggestionSettled = suggestionQuery.data !== undefined || suggestionQuery.isError === true;
  const finished =
    active &&
    ladder.exhausted &&
    (activeKey !== typedKey || (typedExhausted && (optedOut || (suggestionSettled && suggestion === null))));

  if (!active) {
    return {
      name: args.term,
      tier: 0,
      finished: false,
      typedExhausted: false,
      suggestion: null,
      routedRarityValues: [],
      reportResult,
    };
  }
  return { name, tier: ladder.tier, finished, typedExhausted, suggestion, routedRarityValues, reportResult };
}
