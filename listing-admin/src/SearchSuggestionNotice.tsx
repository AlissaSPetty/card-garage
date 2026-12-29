/**
 * "Showing results for X / Search instead for Y", the visible half of the
 * search ladder's rescue stage (searchSuggest.ts).
 *
 * ONE definition of this copy, rendered by both the dashboard grid and
 * /search. The rescue is auto-applied, so saying so is not optional: silently
 * rewriting a query reads as a bug the first time it guesses wrong (the same
 * convention describeCardSearch()'s parse echo exists for), and the control on
 * the right is the way back to the term exactly as typed.
 *
 * Phase 5 added a third thing the rescue can do — ROUTE rarity words to the
 * rarity column — and it is disclosed under the same rule. Three shapes:
 *
 *   corrected only   Showing results for “charizard”
 *   corrected+rarity Showing results for “charizard” in Illustration Rare,
 *                    Special Illustration Rare
 *   rarity only      Showing all Illustration Rare, Special Illustration Rare
 *                    cards
 *
 * The last one is a real query ("illustration rare" with no Pokémon in it), so
 * it gets sentence of its own rather than an empty pair of quotes.
 */

import type { SearchSuggestion } from "./searchSuggest";
import { Note } from "./ui";
import "./search.css";

export default function SearchSuggestionNotice({
  suggestion,
  onKeepOriginal,
}: {
  suggestion: SearchSuggestion;
  /** Pins the typed term verbatim and stops rewriting it. */
  onKeepOriginal: () => void;
}) {
  const rarity = suggestion.rarityValues.join(", ");
  const hasName = suggestion.corrected.trim() !== "";
  return (
    <Note role="status">
      {hasName ? (
        <>
          Showing results for <strong>{suggestion.corrected}</strong>
          {rarity ? (
            <>
              {" "}
              in <strong>{rarity}</strong>
            </>
          ) : null}
        </>
      ) : (
        <>
          Showing all <strong>{rarity}</strong> cards
        </>
      )}
      <br />
      <button type="button" className="cx-link sd-tap" onClick={onKeepOriginal}>
        Search instead for “{suggestion.original}”
      </button>
    </Note>
  );
}
