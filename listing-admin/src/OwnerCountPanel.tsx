import type { UseQueryResult } from "@tanstack/react-query";

export type OwnerCountPanelProps = {
  ownerCount: UseQueryResult<number, Error>;
};

/** The "Owned by Collectors" stat card, paired beside PriceAlertsPanel in a
 *  `.cd-section-row`. Thin wrapper around useCardOwnerCount's query result. */
export default function OwnerCountPanel({ ownerCount }: OwnerCountPanelProps) {
  return (
    <div className="cd-section cd-section-row-item cd-owner-count-section">
      <div className="cd-section-head">
        <h3>Owned by Collectors</h3>
      </div>
      <div className="cd-alerts-body cd-owner-count-body">
        {ownerCount.isLoading ? (
          <div className="skeleton-block cd-owner-count-skeleton" />
        ) : (
          <>
            <span className="cd-owner-count-value">{(ownerCount.data ?? 0).toLocaleString()}</span>
            <span className="cd-owner-count-label">
              {ownerCount.data === 1 ? "collector owns" : "collectors own"} this card
            </span>
          </>
        )}
      </div>
    </div>
  );
}
