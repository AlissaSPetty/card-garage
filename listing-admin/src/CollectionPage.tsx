import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import { usePortfolioValuation } from "./usePortfolioValuation";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { isPaidTier, tierAllowsCollectionExport } from "./tierConfig";
import {
  collectionCsvFilename,
  exportRowCapForTier,
  serializeCollectionCsv,
} from "./csvExport/collectionCsv";
// Lazy: keeps Recharts out of this route's eager chunk — the chart is paid-only.
const PortfolioHistoryChart = lazy(() => import("./PortfolioHistoryChart"));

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

function fmtPnl(cents: number | null): string {
  if (cents == null) return "—";
  const sign = cents > 0 ? "+" : cents < 0 ? "−" : "";
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

function pnlColor(cents: number | null): string | undefined {
  if (cents == null || cents === 0) return undefined;
  return cents > 0 ? "var(--pk-green-700, oklch(52% 0.14 160))" : "var(--pk-red-700, #fb7185)";
}

export default function CollectionPage({ session, theme, setTheme, onSignOut }: Props) {
  const userId = session.user.id;
  const { lines, totals, isLoading } = usePortfolioValuation(userId);
  // POST-10: history + P&L are Collector Pro+ only; Free sees POST-08's current
  // value and an upgrade CTA in place of the chart.
  const { tier } = useSubscriptionTier(userId);
  const hasHistoryAccess = isPaidTier(tier);
  const [exportNote, setExportNote] = useState<string | null>(null);

  function handleExport() {
    const { csv, rowCount, omittedCount } = serializeCollectionCsv(lines, {
      cap: exportRowCapForTier(tier),
    });
    // Object URL is revoked on the next tick — Safari cancels the download if
    // it is revoked synchronously after click().
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = collectionCsvFilename();
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    setExportNote(
      omittedCount > 0
        ? `Exported ${rowCount} rows — ${omittedCount} omitted (plan limit).`
        : `Exported ${rowCount} rows.`,
    );
  }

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
              {totals.gradedValueCents > 0 && (
                <div className="db-portfolio-stat">
                  <div className="db-portfolio-stat-val">{fmtCents(totals.gradedValueCents)}</div>
                  <div className="db-portfolio-stat-lbl">Graded Cards</div>
                </div>
              )}
              <div className="db-portfolio-stat">
                <div
                  className="db-portfolio-stat-val"
                  style={{ color: pnlColor(totals.unrealizedPnlCents) }}
                >
                  {fmtPnl(totals.unrealizedPnlCents)}
                  {totals.unrealizedPnlEstimated && (
                    <span
                      className="cd-lot-est-tag"
                      title="Some copies have no logged purchase price — those use the card's market value when it was added as an estimated cost basis."
                    >
                      est.
                    </span>
                  )}
                </div>
                <div className="db-portfolio-stat-lbl">Unrealized P&amp;L</div>
              </div>
            </div>

            {tierAllowsCollectionExport(tier) && (
              <div className="cd-export-row">
                <button className="header-nav-link" onClick={handleExport}>
                  Export CSV
                </button>
                {exportNote && (
                  <span className="text-muted text-sm" role="status">
                    {exportNote}
                  </span>
                )}
              </div>
            )}

            {hasHistoryAccess ? (
              <Suspense fallback={null}>
                <PortfolioHistoryChart userId={userId} />
              </Suspense>
            ) : (
              <div className="cd-section" style={{ padding: "1rem", textAlign: "center" }}>
                <p className="text-muted" style={{ marginBottom: "0.5rem" }}>
                  Value history and gain/loss tracking are a Collector Pro feature.
                </p>
                <Link to="/billing" className="header-nav-link">
                  Upgrade →
                </Link>
              </div>
            )}

            <ul className="cd-collection-list">
              {lines.map((line) => (
                <li key={`${line.cardId}::${line.cardType}`} className="cd-lot-row">
                  <Link to={`/card/${line.cardId}`}>{line.name}</Link>
                  {line.gradingCompany != null ? (
                    <span className={`cd-grader-badge cd-grader-badge--${line.gradingCompany.toLowerCase()}`}>
                      {line.cardType}
                    </span>
                  ) : !line.isSealed && (
                    <span className="cd-collection-finish">
                      {line.cardType === "Reverse Holo" ? "Rev. Holo" : line.cardType}
                    </span>
                  )}
                  <span className="text-muted text-sm">×{line.quantity}</span>
                  <span>{fmtCents(line.unitValueCents)} / ea</span>
                  {line.valueBasis === "raw_estimate" && (
                    <span
                      className="text-muted text-sm"
                      title="No graded sold data for this grade yet — valued at the raw-card estimate as a floor"
                    >
                      raw est.
                    </span>
                  )}
                  {line.gradingCompany == null && line.soldMissing && line.tcgUnitCents != null && (
                    <span className="text-muted text-sm" title="No eBay sold data yet — showing TCGplayer market price">
                      Sold N/A
                    </span>
                  )}
                  {hasHistoryAccess && (
                    <span
                      className="text-sm"
                      style={{ color: pnlColor(line.unrealizedPnlCents) }}
                      title={
                        line.costBasisUnitCents == null
                          ? "Log a purchase price on the card detail page to track gain/loss"
                          : line.costBasisEstimated
                            ? `Estimated cost basis: ${fmtCents(line.costBasisUnitCents)} / ea — from the card's market value when it was added, since no purchase price is logged for every copy`
                            : `Cost basis: ${fmtCents(line.costBasisUnitCents)} / ea`
                      }
                    >
                      {fmtPnl(line.unrealizedPnlCents)}
                      {line.costBasisEstimated && <span className="cd-lot-est-tag">est.</span>}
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
