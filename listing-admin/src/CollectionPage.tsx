import { lazy, Suspense } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import { supabase } from "./supabaseClient";
import { BILLING_QUERY_PREFIX } from "./BillingPage";
import { usePortfolioValuation } from "./usePortfolioValuation";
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

/** POST-10: history + P&L are Collector Pro+ only; Free sees POST-08's current value and an upgrade CTA in place of the chart. */
function usePortfolioHistoryTier(userId: string) {
  const { data } = useQuery<{ tier: string } | null>({
    queryKey: [BILLING_QUERY_PREFIX, userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_subscriptions")
        .select("tier")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });
  return (data?.tier ?? "free") !== "free";
}

export default function CollectionPage({ session, theme, setTheme, onSignOut }: Props) {
  const userId = session.user.id;
  const { lines, totals, isLoading } = usePortfolioValuation(userId);
  const hasHistoryAccess = usePortfolioHistoryTier(userId);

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
                </div>
                <div className="db-portfolio-stat-lbl">Unrealized P&amp;L</div>
              </div>
            </div>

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
                        line.costBasisUnitCents != null
                          ? `Cost basis: ${fmtCents(line.costBasisUnitCents)} / ea`
                          : "Log a purchase price on the card detail page to track gain/loss"
                      }
                    >
                      {fmtPnl(line.unrealizedPnlCents)}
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
