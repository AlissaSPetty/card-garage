import { NavLink } from "react-router-dom";
import { formatRelativeAgo } from "../priceFormat";
import { PRICE_METHODOLOGY_URL } from "../SoldTrustMeter";

/**
 * CollectionChrome.tsx — modules 1 and 11 of the Ledger design: the page
 * header and the mobile bottom nav.
 *
 * The header carries the methodology sentence. That sentence is not optional
 * copy: every figure on the page is an estimate, and the rule that produces it
 * ("higher of sold vs TCGplayer, same finish") has to stay discoverable. It is
 * a disclosure rather than a paragraph above the data — the old page led with
 * it and buried the numbers behind it.
 *
 * There is deliberately no refresh control. Sold comps push to the page over
 * Realtime and the app is read-only for them by architectural invariant, so
 * "updated N ago" is the honest affordance and a refresh icon would be a lie.
 */

export type ScopeMode = "singles" | "sealed" | "all";

const SCOPE_OPTIONS: readonly { value: ScopeMode; label: string }[] = [
  { value: "all", label: "All" },
  { value: "singles", label: "Singles" },
  { value: "sealed", label: "Sealed" },
];

export type CollectionHeaderProps = {
  /** Null when the collection could not be read. The count is then unknown,
   *  and "0 holdings · Live" above a load error implies the data is gone. */
  holdingCount: number | null;
  lastUpdatedIso: string | null;
  scope: ScopeMode;
  onScopeChange: (next: ScopeMode) => void;
  onImportClick: () => void;
  /**
   * POST-13 export. Omitted (not disabled) on tiers without export — the
   * design has no room for a locked control here, and the upgrade path is
   * already surfaced by the modules that do lock.
   */
  onExportClick?: () => void;
  /** Result line from the last export; announced politely, not as an alert. */
  exportNote?: string | null;
  /** True when the user owns at least one sealed product. */
  hasSealed: boolean;
};

export function CollectionHeader({
  holdingCount,
  lastUpdatedIso,
  scope,
  onScopeChange,
  onImportClick,
  onExportClick,
  exportNote,
  hasSealed,
}: CollectionHeaderProps) {
  return (
    <header className="cg-cd-header">
      <div className="cg-cd-header-id">
        <div className="cg-cd-header-title-row">
          <h1 className="cg-cd-title">My Collection</h1>
          {holdingCount != null && (
            <span className="cg-cd-updated">
              <i className="cg-cd-dot" aria-hidden="true" />
              {lastUpdatedIso == null
                ? "Live"
                : `Updated ${formatRelativeAgo(lastUpdatedIso)}`}
            </span>
          )}
        </div>
        <p className="cg-cd-methodology">
          {holdingCount != null && (
            <>
              {holdingCount.toLocaleString("en-US")}{" "}
              {holdingCount === 1 ? "holding" : "holdings"} ·{" "}
            </>
          )}
          values blend the eBay sold average
          with the TCGplayer market price — whichever is higher, for the same finish you own.{" "}
          <a
            className="cg-cd-methodology-link"
            href={PRICE_METHODOLOGY_URL}
            target="_blank"
            rel="noreferrer"
          >
            Methodology
          </a>
        </p>
      </div>

      <div className="cg-cd-header-actions">
        {/* Sealed product has no finish, rarity or set completion, so the
            scope switch only earns its place once the user owns some. */}
        {hasSealed && (
          <div className="cg-cd-seg cg-cd-seg--sm" role="group" aria-label="Collection scope">
            {SCOPE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`cg-cd-seg-btn${option.value === scope ? " is-active" : ""}`}
                aria-pressed={option.value === scope}
                onClick={() => onScopeChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="cg-cd-btn cg-cd-btn--ghost" onClick={onImportClick}>
          Import
        </button>
        {/* The Ledger design omitted export, which left POST-13 with no UI on
            any route. Restored as a quiet ghost control beside Import rather
            than a primary action — it round-trips through the import modal's
            own headers, so the pair belongs together. */}
        {onExportClick && (
          <button type="button" className="cg-cd-btn cg-cd-btn--ghost" onClick={onExportClick}>
            Export
          </button>
        )}
        <NavLink to="/" className="cg-cd-btn cg-cd-btn--primary">
          + Add cards
        </NavLink>
      </div>
      {exportNote && (
        <p className="cg-cd-export-note" role="status">
          {exportNote}
        </p>
      )}
    </header>
  );
}

/**
 * Mobile bottom nav. Rendered always and hidden above the mobile breakpoint in
 * CSS rather than swapped in JS: it is four static links, so a second DOM tree
 * would buy nothing and cost a hydration mismatch risk.
 */
export function MobileBottomNav() {
  return (
    <nav className="cg-cd-bottomnav" aria-label="Primary">
      <BottomNavItem to="/" icon="▤" label="Catalog" end />
      <BottomNavItem to="/deals" icon="◈" label="Deals" />
      <BottomNavItem to="/collection" icon="◉" label="Collection" />
      <BottomNavItem to="/alerts" icon="◔" label="Alerts" />
    </nav>
  );
}

function BottomNavItem({
  to,
  icon,
  label,
  end,
}: {
  to: string;
  icon: string;
  label: string;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => `cg-cd-bottomnav-item${isActive ? " is-active" : ""}`}
    >
      <span className="cg-cd-bottomnav-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="cg-cd-bottomnav-label">{label}</span>
    </NavLink>
  );
}
