// Reusable "search + sort" bar for a grid of products.
//
// The dashboard (PokemonDashboard.tsx) and the /search page (SearchPage.tsx)
// both render a search omnibox with a parse hint and a shared Sort chip row —
// the same controls a collector expects over any grid of cards. This packages
// exactly those two controls (the omnibox + the Sort chips) as ONE component so
// any other grid of products can drop them in and look/behave identically,
// instead of re-implementing the markup. It is presentational: the caller owns
// the search/sort state and applies the result (client-side on an already-
// loaded grid via setCardFilter.ts, or by re-querying).
//
// It deliberately does NOT include the Series/Set dropdowns — those are the
// browse path and only make sense where the set is not already fixed; on a
// set-scoped grid they would be no-ops. The Sort chips come from the shared
// SINGLES_SORT_CHIPS, so this stays in lockstep with the dashboard/search sort.

import { describeCardSearch, parseCardSearchQuery } from "./cardSearchQuery";
import { SINGLES_SORT_CHIPS, renderSortChip } from "./catalogFilters";
import type { CardSortOption } from "./pokemonDashboardGridFetch";

type Props = {
  /** The omnibox value (name and/or collector number). */
  search: string;
  onSearchChange: (value: string) => void;
  /** The active sort — one of the SINGLES_SORT_CHIPS values. */
  sort: CardSortOption;
  onSortChange: (value: CardSortOption) => void;
  /** Optional placeholder override for the search input. */
  searchPlaceholder?: string;
  /** Stable id so multiple bars on one page don't share the hint's aria id. */
  idPrefix?: string;
};

export default function CatalogSearchSortBar({
  search,
  onSearchChange,
  sort,
  onSortChange,
  searchPlaceholder = "Name or number — Charizard 199/165",
  idPrefix = "catalog-search",
}: Props) {
  // Same omnibox parse the dashboard/search boxes echo under the input: the box
  // silently splits "Charizard 199/165" into a name and a number, so it has to
  // say so — a hidden rewrite reads as a bug the first time it guesses wrong.
  const hint = describeCardSearch(parseCardSearchQuery(search));
  const hintId = `${idPrefix}-hint`;
  return (
    <div className="db-filter-bar">
      <div className={`db-filter-row db-filter-row--search${hint ? " db-filter-row--hinted" : ""}`}>
        <div className="db-filter-field db-filter-field--name">
          <div className="db-filter-label">Search</div>
          <input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            autoComplete="off"
            aria-describedby={hint ? hintId : undefined}
          />
          {hint && (
            <div className="db-filter-hint" id={hintId} role="status">
              {hint}
            </div>
          )}
        </div>
      </div>
      <div className="db-chip-filter-row">
        <span className="db-chip-row-label">Sort</span>
        <div className="db-chip-row" role="group" aria-label="Sort">
          {SINGLES_SORT_CHIPS.map((chip) => renderSortChip(chip, sort, onSortChange))}
        </div>
      </div>
    </div>
  );
}
