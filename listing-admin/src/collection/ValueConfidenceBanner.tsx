import { useState } from "react";
import { PRICE_METHODOLOGY_URL } from "../SoldTrustMeter";
import { CONFIDENCE_STALE_DAYS, fmtDollars, type ValueConfidence } from "./collectionMetrics";

/**
 * ValueConfidenceBanner.tsx — module 3 of the Ledger design.
 *
 * The portfolio-level answer to "how much of this number should I believe",
 * which is the platform's actual differentiator and was entirely absent from
 * the old page. Deliberately a full-width band rather than a per-row column:
 * confidence is a property of the total, and a column would ask the reader to
 * integrate 400 rows in their head to get the same answer.
 *
 * The per-row counterpart is the compact 3-bar trust glyph in the holdings
 * list. Together they are the only two places confidence is expressed.
 */

export type ValueConfidenceBannerProps = {
  confidence: ValueConfidence;
  /** Holdings with no sold data at all — the receipts panel names the gap. */
  unbackedCount: number;
  /**
   * Overrides the receipts note's matching clause. Sealed product has no
   * finish, so "for the same finish you own" is meaningless there and the rule
   * is stated per product instead.
   */
  matchClause?: string;
};

export default function ValueConfidenceBanner({
  confidence,
  unbackedCount,
  matchClause = "always for the same finish you own",
}: ValueConfidenceBannerProps) {
  const [showReceipts, setShowReceipts] = useState(false);

  if (confidence.totalCents <= 0) return null;

  return (
    <section className="cg-cd-confidence" aria-label="Value confidence">
      <div className="cg-cd-confidence-main">
        <span className="cg-cd-confidence-glyph" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <h2 className="cg-cd-eyebrow">Value confidence</h2>

        <p className="cg-cd-confidence-headline">
          <strong>{Math.round(confidence.realPct)}%</strong>
          <span>of your value is backed by real sold data</span>
        </p>

        <div
          className="cg-cd-confidence-bar"
          role="img"
          aria-label={`${Math.round(confidence.realPct)} percent real sold data, ${Math.round(
            confidence.estimatedPct,
          )} percent estimated, ${Math.round(confidence.stalePct)} percent stale`}
        >
          <i
            className="cg-cd-confidence-seg cg-cd-confidence-seg--real"
            style={{ width: `${confidence.realPct.toFixed(2)}%` }}
          />
          <i
            className="cg-cd-confidence-seg cg-cd-confidence-seg--est"
            style={{ width: `${confidence.estimatedPct.toFixed(2)}%` }}
          />
          <i
            className="cg-cd-confidence-seg cg-cd-confidence-seg--stale"
            style={{ width: `${confidence.stalePct.toFixed(2)}%` }}
          />
        </div>

        {/* Every segment prints its own value: the palette sits close enough in
            contrast on dark surfaces that colour alone must never carry the
            reading. */}
        <div className="cg-cd-confidence-legend">
          <LegendItem tone="real" label="Real solds" cents={confidence.realCents} />
          <LegendItem tone="est" label="Estimated" cents={confidence.estimatedCents} />
          <LegendItem
            tone="stale"
            label={`Stale >${CONFIDENCE_STALE_DAYS}d`}
            cents={confidence.staleCents}
          />
        </div>

        <button
          type="button"
          className="cg-cd-receipts-btn"
          aria-expanded={showReceipts}
          onClick={() => setShowReceipts((open) => !open)}
        >
          {showReceipts ? "Hide receipts ↑" : "See receipts →"}
        </button>
      </div>

      {showReceipts && (
        <div className="cg-cd-receipts">
          <dl className="cg-cd-receipts-list">
            <div>
              <dt>Real solds</dt>
              <dd>
                {fmtDollars(confidence.realCents)} — priced off confirmed eBay sales, our own
                observed-sale tracking, or recent graded-sale records, checked within the last{" "}
                {CONFIDENCE_STALE_DAYS} days.
              </dd>
            </div>
            <div>
              <dt>Estimated</dt>
              <dd>
                {fmtDollars(confidence.estimatedCents)} — no sold comp yet, a third-party
                aggregate, or asking prices rather than sales. Graded slabs with no sold data
                at their grade sit here too, valued at the raw card as a floor.
              </dd>
            </div>
            <div>
              <dt>Stale</dt>
              <dd>
                {fmtDollars(confidence.staleCents)} — real data, but we have not been able to
                confirm it in over {CONFIDENCE_STALE_DAYS} days.
              </dd>
            </div>
            {unbackedCount > 0 && (
              <div>
                <dt>No sold data</dt>
                <dd>
                  {unbackedCount} {unbackedCount === 1 ? "holding is" : "holdings are"} priced
                  from TCGplayer alone. That is a market price, not a record of sales.
                </dd>
              </div>
            )}
          </dl>
          <p className="cg-cd-receipts-note">
            Values blend the eBay sold average with the TCGplayer market price — whichever is
            higher, {matchClause}. Asking-price listings are capped at the TCGplayer price, so
            they can't push a value above the market. Estimates, for information only.{" "}
            <a href={PRICE_METHODOLOGY_URL} target="_blank" rel="noreferrer">
              How we calculate prices →
            </a>
          </p>
          <p className="cg-cd-receipts-note">
            Prices update on their own as new sales come in — there is no refresh to press.
          </p>
        </div>
      )}
    </section>
  );
}

function LegendItem({
  tone,
  label,
  cents,
}: {
  tone: "real" | "est" | "stale";
  label: string;
  cents: number;
}) {
  return (
    <span className="cg-cd-legend-item">
      <i className={`cg-cd-swatch cg-cd-swatch--${tone}`} />
      {label} <strong>{fmtDollars(cents)}</strong>
    </span>
  );
}
