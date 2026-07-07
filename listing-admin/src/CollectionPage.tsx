import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import { usePortfolioValuation } from "./usePortfolioValuation";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

function fmtCents(cents: number | null): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toFixed(2)}`;
}

export default function CollectionPage({ session, theme, setTheme, onSignOut }: Props) {
  const userId = session.user.id;
  const { lines, totals, isLoading } = usePortfolioValuation(userId);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <Link to="/" className="app-title-link">
            Pokemon Cards
          </Link>
        </div>
        <nav className="app-header-right">
          <Link to="/collection" className="header-nav-link header-nav-link--active">
            Collection
          </Link>
          <Link to="/alerts" className="header-nav-link">
            Alerts
          </Link>
          <Link to="/billing" className="header-nav-link">
            Billing
          </Link>
          <button className="sign-out-button" onClick={onSignOut}>
            Sign out
          </button>
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </nav>
      </header>

      <main className="billing-page">
        <h1 className="billing-page-title">My Collection</h1>
        <p className="text-muted">
          Value blends the eBay sold average with the TCGplayer market price (whichever is
          higher) for the same finish you own, falling back to TCGplayer alone when a sold
          average isn&apos;t available yet. Estimates for informational purposes.
        </p>

        {isLoading ? (
          <p className="text-muted">Loading…</p>
        ) : lines.length === 0 ? (
          <p className="text-muted">
            Nothing in your collection yet — add cards from the catalog grid or a card&apos;s
            detail page.
          </p>
        ) : (
          <>
            <div className="db-portfolio-stats" style={{ marginBottom: "1rem" }}>
              <div className="db-portfolio-stat">
                <div className="db-portfolio-stat-val">{fmtCents(totals.totalValueCents)}</div>
                <div className="db-portfolio-stat-lbl">Total Portfolio Value</div>
              </div>
              <div className="db-portfolio-stat">
                <div className="db-portfolio-stat-val">{fmtCents(totals.singlesValueCents)}</div>
                <div className="db-portfolio-stat-lbl">Single Cards</div>
              </div>
              <div className="db-portfolio-stat">
                <div className="db-portfolio-stat-val">{fmtCents(totals.sealedValueCents)}</div>
                <div className="db-portfolio-stat-lbl">Sealed Products</div>
              </div>
            </div>

            <ul className="cd-collection-list">
              {lines.map((line) => (
                <li key={`${line.cardId}::${line.cardType}`} className="cd-lot-row">
                  <Link to={`/card/${line.cardId}`}>{line.name}</Link>
                  {!line.isSealed && (
                    <span className="cd-collection-finish">
                      {line.cardType === "Reverse Holo" ? "Rev. Holo" : line.cardType}
                    </span>
                  )}
                  <span className="text-muted text-sm">×{line.quantity}</span>
                  <span>{fmtCents(line.unitValueCents)} / ea</span>
                  {line.soldMissing && line.tcgUnitCents != null && (
                    <span className="text-muted text-sm" title="No eBay sold data yet — showing TCGplayer market price">
                      Sold N/A
                    </span>
                  )}
                  <span>
                    <strong>{fmtCents(line.lineTotalCents || null)}</strong>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}
