export type SalesVelocityStatsProps = {
  velocity: { d7: number; d30: number; d90: number } | null;
};

/** Rendered inside CardPricingPanel's `children` slot on CardDetailPage. */
export default function SalesVelocityStats({ velocity }: SalesVelocityStatsProps) {
  if (!velocity || velocity.d90 <= 0) return null;
  return (
    <>
      <div className="cd-stats-row">
        <div className="cd-stat-box">
          <span className="cd-stat-value">{velocity.d7}</span>
          <span className="cd-stat-label">
            <span className="cd-stat-days-num">7</span>-Day Sales
          </span>
          <span className="cd-stat-sub">observed</span>
        </div>
        <div className="cd-stat-box">
          <span className="cd-stat-value">{velocity.d30}</span>
          <span className="cd-stat-label">
            <span className="cd-stat-days-num">30</span>-Day Sales
          </span>
          {velocity.d30 >= 5 && <span className="cd-stat-badge">● Liquid</span>}
        </div>
        <div className="cd-stat-box">
          <span className="cd-stat-value">{velocity.d90}</span>
          <span className="cd-stat-label">
            <span className="cd-stat-days-num">90</span>-Day Sales
          </span>
          <span className="cd-stat-sub">~{(velocity.d90 / 90).toFixed(1)} / day</span>
        </div>
      </div>
      {velocity.d30 >= 5 && (
        <p className="cd-stats-footnote">
          ● Liquid means 5 or more sales in the last 30 days — easy to buy or sell at the going price.
        </p>
      )}
    </>
  );
}
