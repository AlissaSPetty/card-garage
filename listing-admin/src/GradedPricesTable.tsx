import { useState } from "react";
import { fmtCents, formatRelativeAgo } from "./priceFormat";
import { gradedDisplayPriceCents, type GradedSummaryRow } from "./gradedSummaries";
import PaidFeatureLock from "./PaidFeatureLock";

export type GradedPricesTableProps = {
  tierReady: boolean;
  gradedAllowed: boolean;
  sessionUserId: string | undefined;
  signInHref: string;
  gradedSummaries: GradedSummaryRow[];
};

const GRADED_PREVIEW_COUNT = 5;

/** Per-grade PPT graded sold aggregates — paid-only since 20260811000000.
 *  Owns its own "view more" toggle state (was lifted to CardDetailPage
 *  before this extraction). */
export default function GradedPricesTable({
  tierReady,
  gradedAllowed,
  sessionUserId,
  signInHref,
  gradedSummaries,
}: GradedPricesTableProps) {
  const [showAll, setShowAll] = useState(false);

  if (tierReady && !gradedAllowed) {
    return (
      <div className="cd-section">
        <div className="cd-section-head">
          <h3>Graded Prices (eBay sold)</h3>
        </div>
        <PaidFeatureLock
          message="Per-grade eBay sold prices (PSA / CGC / BGS / SGC) are a paid feature."
          sessionUserId={sessionUserId}
          signInHref={signInHref}
          variant="centered"
        />
      </div>
    );
  }

  if (!gradedAllowed || gradedSummaries.length === 0) return null;

  const newestUpdate = gradedSummaries.reduce<string | null>(
    (acc, r) => (acc == null || r.updated_at > acc ? r.updated_at : acc),
    null,
  );
  const visibleGraded = showAll ? gradedSummaries : gradedSummaries.slice(0, GRADED_PREVIEW_COUNT);
  const hiddenGradedCount = gradedSummaries.length - visibleGraded.length;

  return (
    <div className="cd-section">
      <div className="cd-section-head">
        <h3>Graded Prices (eBay sold)</h3>
        <span className="text-muted text-sm">
          {newestUpdate ? `as of ${formatRelativeAgo(newestUpdate)}` : ""}
        </span>
      </div>
      <div className="cd-market-table-wrap">
        <table className="market-pricing-table cd-market-table graded-comps-table">
          <thead>
            <tr>
              <th scope="col">Grader</th>
              <th scope="col">Grade</th>
              <th scope="col" className="ta-right">Market</th>
              <th scope="col" className="ta-right">Median</th>
              <th scope="col" className="ta-right">Avg</th>
              <th scope="col" className="ta-right">Range</th>
              <th scope="col" className="ta-right">Sales</th>
              <th scope="col" className="ta-right">Trend</th>
            </tr>
          </thead>
          <tbody>
            {visibleGraded.map((r) => (
              <tr key={`${r.grading_company}-${r.grade}`}>
                <td>
                  <span className={`cd-grader-badge cd-grader-badge--${r.grading_company.toLowerCase()}`}>
                    {r.grading_company}
                  </span>
                </td>
                <td className="tabular-nums">{r.grade}</td>
                <td className="tabular-nums ta-right">
                  {fmtCents(gradedDisplayPriceCents(r))}
                  {r.smart_price_cents != null && r.smart_price_confidence === "low" && (
                    <span
                      className="text-muted cd-help-marker"
                      title="Low-confidence market estimate (thin recent sales)"
                    >
                      {" "}◦
                    </span>
                  )}
                </td>
                <td className="tabular-nums text-muted ta-right">
                  {fmtCents(r.median_price_cents)}
                </td>
                <td className="tabular-nums text-muted ta-right">
                  {fmtCents(r.average_price_cents)}
                </td>
                <td className="tabular-nums text-muted text-sm ta-right">
                  {r.min_price_cents != null && r.max_price_cents != null
                    ? `${fmtCents(r.min_price_cents)}–${fmtCents(r.max_price_cents)}`
                    : "—"}
                </td>
                <td className="tabular-nums ta-right">{r.sale_count}</td>
                <td className="ta-right">
                  {r.market_trend === "up" ? "↑" : r.market_trend === "down" ? "↓" : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {gradedSummaries.length > GRADED_PREVIEW_COUNT && (
        <p className="cd-section-pad-sm">
          <button type="button" className="secondary" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Show less" : `View more (${hiddenGradedCount} more)`}
          </button>
        </p>
      )}
      <p className="text-muted text-sm cd-section-note">
        Per-grade eBay sold aggregates via PokemonPriceTracker. Market is a
        filtered recent-sales estimate; ◦ marks low confidence.
      </p>
    </div>
  );
}
