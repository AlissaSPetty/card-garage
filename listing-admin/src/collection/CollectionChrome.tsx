import { NavLink } from "react-router-dom";
import { Button } from "../ui";
import { IconUpload, IconPlus } from "../ui/icons";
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

// Declared alongside OwnershipMode in collectionMetrics.ts (the two view modes
// live together, and the pure derivations key off both); re-exported here
// because this is where every consumer already imports it from.
export type { ScopeMode } from "./collectionMetrics";
import type { ScopeMode } from "./collectionMetrics";

/**
 * The valuation rule, stated per scope.
 *
 * Not optional copy: every figure on the page is an estimate, and the rule that
 * produces it has to stay discoverable. The sealed sentence is the handoff's,
 * verbatim — "factory-sealed only" is the part that matters, since a sold comp
 * for an opened box would value the holding as something it is not.
 */
function methodologyFor(scope: ScopeMode): string {
  if (scope === "sealed") {
    return "a sealed product's value blends the eBay sold average with the TCGplayer market price for the same product, factory-sealed only.";
  }
  return "values blend the eBay sold average with the TCGplayer market price — whichever is higher, for the same finish you own.";
}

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
  /** True when the user owns at least one sealed product. */
  hasSealed: boolean;
};

export function CollectionHeader({
  holdingCount,
  lastUpdatedIso,
  scope,
  onScopeChange,
  onImportClick,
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
          {methodologyFor(scope)}{" "}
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
            scope switch only earns its place once the user owns some — EXCEPT
            when a non-"all" scope is already active (persisted per-device),
            which can filter a singles-only collection down to nothing. Then the
            control is the only on-page way back to "All", so it must show even
            with no sealed holdings (issue #65). */}
        {(hasSealed || scope !== "all") && (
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
        <Button family="cd" variant="ghost" onClick={onImportClick} aria-label="Import CSV" title="Import CSV" className="cg-iconbtn cg-iconbtn--collapse">
          <IconUpload size={16} aria-hidden />
          <span className="cg-iconbtn-label">Import</span>
        </Button>
        <NavLink to="/" className="cg-cd-btn cg-cd-btn--primary cg-iconbtn">
          <IconPlus size={15} aria-hidden />
          Add cards
        </NavLink>
      </div>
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
