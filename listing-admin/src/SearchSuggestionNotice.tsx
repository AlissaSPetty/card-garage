/**
 * "Showing results for X · Search instead for Y" — the visible half of the
 * typo-correction fallback (searchSuggest.ts).
 *
 * ONE definition of this copy, rendered by both the dashboard grid and
 * /search. The correction is auto-applied, so saying so is not optional:
 * silently rewriting a query reads as a bug the first time it guesses wrong
 * (the same convention describeCardSearch()'s parse echo exists for), and the
 * control on the right is the way back to the term exactly as typed.
 */

import type { SearchSuggestion } from "./searchSuggest";

export default function SearchSuggestionNotice({
  suggestion,
  onKeepOriginal,
}: {
  suggestion: SearchSuggestion;
  /** Pins the typed term verbatim and stops correcting it. */
  onKeepOriginal: () => void;
}) {
  return (
    <div className="search-suggest" role="status">
      <span className="search-suggest-applied">
        Showing results for <strong>“{suggestion.corrected}”</strong>
      </span>
      <span className="search-suggest-sep" aria-hidden>
        ·
      </span>
      <button type="button" className="search-suggest-undo" onClick={onKeepOriginal}>
        Search instead for “{suggestion.original}”
      </button>
    </div>
  );
}
