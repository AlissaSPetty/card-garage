import type { ReactNode } from "react";
import { fmtDollars } from "./collectionMetrics";
import { CardRowLink, HoldingArt } from "./CollectionPrimitives";
import { IconPlus } from "../ui/icons";
import type { QuickAddCandidate } from "./useQuickAddSearch";
import type { TcgFinish } from "../tcgFinishScope";

/**
 * HoldingsToolbar.tsx — the sticky bar above a holdings list, and the quick-add
 * panel the search opens.
 *
 * Shared by the singles and sealed lists because the search-that-doubles-as-
 * quick-add is the same affordance in both, and it is the only way into an
 * unowned product from this page. The *controls* differ (singles has group /
 * sort / hide-bulk, sealed has the OWNED / ALL SEALED toggle), so those come in
 * as children rather than being enumerated here.
 */

export function HoldingsToolbar({
  query,
  onQueryChange,
  placeholder,
  searchLabel,
  children,
}: {
  query: string;
  onQueryChange: (next: string) => void;
  placeholder: string;
  searchLabel: string;
  /** The list's own controls — selects and chips, in render order. */
  children: ReactNode;
}) {
  return (
    <div className="cg-cd-holdings-bar">
      <div className="cg-cd-search">
        <span className="cg-cd-search-glyph" aria-hidden="true">
          ⌕
        </span>
        <input
          type="search"
          className="cg-cd-search-input"
          placeholder={placeholder}
          value={query}
          aria-label={searchLabel}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </div>
      {children}
    </div>
  );
}

/**
 * Quick-add results under the search box.
 *
 * Only rendered when the query is long enough AND matches something unowned,
 * so a collector filtering their own holdings never sees it. Each row adds ONE
 * copy — a quick-add is for "I just pulled this", and anything more deliberate
 * (quantity, purchase price, grade) belongs on the card's own detail page,
 * which the name still links to.
 *
 * A card printing in more than one finish gets a button per finish rather than
 * a default: guessing the finish silently mis-values the holding, since the
 * whole valuation blend is per-finish. Sealed has no finish, so its label is
 * just "Add".
 */
export function QuickAddPanel({
  candidates,
  isSearching,
  justAdded,
  isAdding,
  error,
  onAdd,
  canAdd = true,
  blockedReason = null,
}: {
  candidates: readonly QuickAddCandidate[];
  isSearching: boolean;
  justAdded: string | null;
  isAdding: boolean;
  error: string | null;
  onAdd: (candidate: QuickAddCandidate, finish: TcgFinish) => void;
  /**
   * `caps.canWriteCards` for the active collection (collaborative binders).
   * False = an archived binder: the results still render (searching and
   * following a card link are reads) but every Add is inert and says why.
   * Defaults true — the pre-binder behaviour.
   */
  canAdd?: boolean;
  /** One phrase for the disabled buttons' tooltip. */
  blockedReason?: string | null;
}) {
  return (
    <div className="cg-cd-quickadd">
      <div className="cg-cd-quickadd-head">
        <span className="cg-cd-eyebrow cg-cd-eyebrow--sm">Not in your collection</span>
        {isSearching && <span className="cg-cd-quickadd-status">Searching…</span>}
      </div>

      {error && (
        <p className="cg-cd-quickadd-error" role="alert">
          Could not add that card: {error}
        </p>
      )}
      {justAdded && !error && (
        <p className="cg-cd-quickadd-status" role="status">
          Added {justAdded}. Set the quantity or what you paid on its card page.
        </p>
      )}

      {candidates.length > 0 && (
        <ul className="cg-cd-quickadd-list">
          {candidates.map((candidate) => (
            <li key={candidate.id} className="cg-cd-quickadd-row">
              <HoldingArt
                cardId={candidate.id}
                name={candidate.name}
                imageUrl={candidate.imageUrl}
              />
              <div className="cg-cd-quickadd-id">
                <CardRowLink cardId={candidate.id}>{candidate.name}</CardRowLink>
                <span className="cg-cd-row-sub">
                  {[candidate.cardNumber, candidate.cardSet, candidate.series]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <span className="cg-cd-quickadd-price">
                {candidate.priceCents == null ? "—" : fmtDollars(candidate.priceCents)}
              </span>
              <div className="cg-cd-quickadd-actions">
                {candidate.finishes.map((finish) => (
                  <button
                    key={finish}
                    type="button"
                    className="cg-cd-chip-btn cg-iconbtn cg-iconbtn--tight"
                    disabled={isAdding || !canAdd}
                    title={!canAdd ? (blockedReason ?? undefined) : undefined}
                    onClick={() => onAdd(candidate, finish)}
                    aria-label={candidate.isSealed ? "Add" : `Add ${finish}`}
                  >
                    <IconPlus size={12} aria-hidden />
                    {candidate.isSealed ? "Add" : finish}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
