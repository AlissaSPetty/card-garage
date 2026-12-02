import { useState } from "react";
import { PRICE_METHODOLOGY_URL } from "../SoldTrustMeter";
import { PRICE_DISCOVERY_SINGLES_DAYS, PRICE_DISCOVERY_SEALED_DAYS } from "../priceDiscovery";
import {
  CONFIDENCE_STALE_DAYS,
  fmtDollars,
  type ValueConfidence,
} from "./collectionMetrics";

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

        {/* "Backed" = a real sold comp OR a real TCGplayer market price. The
            two are kept visibly separate below, because a TCGplayer market
            price is an average of TCGplayer sales — real, but not an eBay
            sale, and the headline must not blur them into one claim. */}
        <p className="cg-cd-confidence-headline">
          <strong>{Math.round(confidence.backedPct)}%</strong>
          <span>
            of your value is backed by real market prices — eBay sold comps or the
            TCGplayer market price
          </span>
        </p>

        <div
          className="cg-cd-confidence-bar"
          role="img"
          aria-label={`${Math.round(confidence.realPct)} percent eBay sold comps, ${Math.round(
            confidence.marketPct,
          )} percent TCGplayer market price, ${Math.round(
            confidence.priceDiscoveryPct,
          )} percent price discovery, ${Math.round(
            confidence.estimatedPct,
          )} percent estimated, ${Math.round(confidence.stalePct)} percent stale`}
        >
          <i
            className="cg-cd-confidence-seg cg-cd-confidence-seg--real"
            style={{ width: `${confidence.realPct.toFixed(2)}%` }}
          />
          <i
            className="cg-cd-confidence-seg cg-cd-confidence-seg--market"
            style={{ width: `${confidence.marketPct.toFixed(2)}%` }}
          />
          <i
            className="cg-cd-confidence-seg cg-cd-confidence-seg--new"
            style={{ width: `${confidence.priceDiscoveryPct.toFixed(2)}%` }}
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
          <LegendItem tone="real" label="Sold comps" cents={confidence.realCents} />
          <LegendItem tone="market" label="Market" cents={confidence.marketCents} />
          <LegendItem
            tone="new"
            label="Price discovery"
            cents={confidence.priceDiscoveryCents}
          />
          <LegendItem tone="est" label="Estimated" cents={confidence.estimatedCents} />
          <LegendItem
            tone="stale"
            label={`Stale >${CONFIDENCE_STALE_DAYS}d`}
            cents={confidence.staleCents}
          />
        </div>

        {/* The price-discovery caveat — calm, descriptive, no forecast
            language (A.4: never "will settle" / "typically drops to"). These
            lines stay IN the total on purpose: a collector who just opened a
            case and sees $0 against their new pulls is a worse lie than a
            high number that says it is high — and excluding them here would
            silently desync this page from the daily portfolio-snapshot Edge
            Function, which values every line. */}
        {confidence.priceDiscoveryCents > 0 && (
          <p className="cg-cd-confidence-caveat">
            {fmtDollars(confidence.priceDiscoveryCents)} is in price discovery — from sets
            released in the last {PRICE_DISCOVERY_SINGLES_DAYS} days (sealed:{" "}
            {PRICE_DISCOVERY_SEALED_DAYS}). New-release prices move quickly; these update
            nightly, and are counted in your total as-is.
          </p>
        )}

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
              <dt>Sold comps</dt>
              <dd>
                {fmtDollars(confidence.realCents)} — backed by a recent, high-trust eBay sold
                comp for this exact finish (confirmed sales, our own observed-sale tracking, or
                recent graded-sale records), checked within the last {CONFIDENCE_STALE_DAYS}{" "}
                days.
              </dd>
            </div>
            <div>
              <dt>Market</dt>
              <dd>
                {fmtDollars(confidence.marketCents)} — priced from a real TCGplayer market
                price, which is TCGplayer&apos;s own average of recent sales there. A real
                sale-derived price, not an eBay sold comp.
              </dd>
            </div>
            <div>
              <dt>Price discovery</dt>
              <dd>
                {fmtDollars(confidence.priceDiscoveryCents)} — priced from a TCGplayer price
                for a card or sealed product released in the last{" "}
                {PRICE_DISCOVERY_SINGLES_DAYS} days ({PRICE_DISCOVERY_SEALED_DAYS} for
                sealed). That price is real, but new-release prices move quickly while the
                market finds its level — we show the latest prices and recent sales as they
                come in. Read it as a live, still-settling price, not a settled value.
              </dd>
            </div>
            <div>
              <dt>Estimated</dt>
              <dd>
                {fmtDollars(confidence.estimatedCents)} — no real market price behind it: a
                TCGplayer asking price (the lowest current listing) or no TCGplayer price at
                all, or a thin third-party aggregate carrying the value on its own. Graded slabs
                with no sold data at their grade sit here too, valued at the raw card as a
                floor.
              </dd>
            </div>
            <div>
              <dt>Stale</dt>
              <dd>
                {fmtDollars(confidence.staleCents)} — real data that the value rests on, but we
                have not been able to confirm it in over {CONFIDENCE_STALE_DAYS} days.
              </dd>
            </div>
            {unbackedCount > 0 && (
              <div>
                <dt>No eBay sold comp</dt>
                <dd>
                  {unbackedCount} {unbackedCount === 1 ? "holding has" : "holdings have"} no eBay
                  sold comp yet, so {unbackedCount === 1 ? "it is" : "they are"} priced from the
                  TCGplayer market price — a real TCGplayer sales average, not a record of eBay
                  sales.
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
  tone: "real" | "market" | "new" | "est" | "stale";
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
