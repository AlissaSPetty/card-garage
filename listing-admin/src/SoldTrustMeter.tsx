/**
 * Signal-strength meter for a sold comp's composite trust tier — the visual
 * counterpart to soldTrustAssessment() in soldCompSource.ts. Sits next to the
 * source badge everywhere a sold value renders: badge = where the number came
 * from, meter = how much to trust it.
 *
 * With a `receipt` prop the meter becomes a button that opens an itemized
 * "receipt" popover on click (source, confidence, sample, freshness, and the
 * TCG plausibility / corroboration check) — click, not hover, so it works on touch and inside
 * the grid tiles' <Link>s (navigation is suppressed). Without `receipt` it
 * renders the plain glyph (legend usage).
 *
 * Pure presentational (no Supabase/session/Realtime imports) — safe for
 * CardPricingPanel and the public SEO pages that share it.
 */
import { AnchoredPopover, useAnchoredPopover } from "./ui/AnchoredPopover";
import {
  ANY_CONDITION_TITLE,
  soldSampleCountLabel,
  soldSourceMeta,
  soldStaleness,
  soldTrustTooltip,
  SOLD_COMP_FLAGGED_TITLE,
  SOLD_COMP_RATIO_MAX,
  SOLD_COMP_RATIO_MIN,
  THIN_SAMPLE_MIN,
  type SoldTrustAssessment,
  type SoldTrustReceipt,
} from "./soldCompSource";
import { fmtCents, formatRelativeAgo } from "./priceFormat";

const BARS_FOR_TIER: Record<SoldTrustAssessment["tier"], number> = {
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * Absolute in listing-admin (VITE_PUBLIC_SITE_URL points at the public-pages
 * satellite, which is where the explainer page lives), relative when this
 * component is rendered by public-pages itself (no env var set, same origin).
 */
export const PRICE_METHODOLOGY_URL = `${import.meta.env.VITE_PUBLIC_SITE_URL ?? ""}/how-we-calculate-prices`;

function MeterGlyph({
  assessment,
  decorative = false,
}: {
  assessment: SoldTrustAssessment;
  /** True when a labelled parent (the receipt button) owns the semantics. */
  decorative?: boolean;
}) {
  const aria = decorative
    ? { "aria-hidden": true as const }
    : {
      role: "img",
      "aria-label": assessment.flagged
        ? "Flagged — outside plausible range"
        : `${assessment.label} confidence`,
      title: assessment.flagged ? SOLD_COMP_FLAGGED_TITLE : soldTrustTooltip(assessment),
    };
  if (assessment.flagged) {
    return (
      <span className="sold-trust-meter sold-trust-meter--flagged" {...aria}>
        ⚠
      </span>
    );
  }
  const filled = BARS_FOR_TIER[assessment.tier];
  return (
    <span className={`sold-trust-meter sold-trust-meter--${assessment.tier}`} {...aria}>
      {[1, 2, 3].map((bar) => (
        <span
          key={bar}
          className={`sold-trust-bar${bar <= filled ? " sold-trust-bar--on" : ""}`}
        />
      ))}
    </span>
  );
}

const RECEIPT_WIDTH = 300;
const RECEIPT_EST_HEIGHT = 240;

function ReceiptBody({
  assessment,
  receipt,
}: {
  assessment: SoldTrustAssessment;
  receipt: SoldTrustReceipt;
}) {
  const sourceMeta = soldSourceMeta(receipt.source, receipt.confidence);
  const hasSample = receipt.sampleSize != null && receipt.sampleSize > 0;
  const thin = hasSample && receipt.sampleSize! < THIN_SAMPLE_MIN;
  const stale = soldStaleness(receipt.updatedAt) === "stale";
  return (
    <>
      <div className="sold-trust-receipt-head">
        <span className="sold-trust-receipt-value">{fmtCents(receipt.valueCents)}</span>
        <MeterGlyph assessment={assessment} decorative />
        <strong>{assessment.label} confidence</strong>
        {sourceMeta && (
          <span className={`sold-source-badge sold-source-badge--${sourceMeta.variant}`}>
            {sourceMeta.label}
          </span>
        )}
      </div>
      <ul className="sold-trust-receipt-lines">
        <li>{sourceMeta?.title ?? "Source unknown"}.</li>
        {receipt.source === "observed" && receipt.confidence != null && (
          <li>
            Confidence score: {Math.round(receipt.confidence * 100)}% (100% = confirmed by
            eBay quantity changes).
          </li>
        )}
        <li>
          {hasSample ? (
            <>
              Based on {soldSampleCountLabel(receipt.source, receipt.sampleSize)}.
              {thin && <em> Thin sample — lowers confidence.</em>}
            </>
          ) : (
            "Sample size unknown."
          )}
        </li>
        <li>
          {receipt.updatedAt ? (
            <>
              Value updated {formatRelativeAgo(receipt.updatedAt)}.
              {stale && <em> Over 21 days old — lowers confidence.</em>}
            </>
          ) : (
            "Last update time unknown."
          )}
        </li>
        {receipt.anyCondition && (
          <li data-testid="sold-trust-receipt-any-condition">Any condition: {ANY_CONDITION_TITLE}</li>
        )}
        <li
          className={
            assessment.flagged || assessment.disagreement ? "sold-trust-receipt-warn" : undefined
          }
        >
          {assessment.flagged
            ? `⚠ Outside the plausible range (${SOLD_COMP_RATIO_MIN * 100}%–${SOLD_COMP_RATIO_MAX * 100}%) of the TCGplayer price ${fmtCents(receipt.baselineCents)} — under review.`
            : assessment.disagreement
              ? `⚠ ${assessment.disagreement}.`
              : receipt.baselineCents != null
              ? `Sanity-checked against the TCGplayer price (${fmtCents(receipt.baselineCents)}) — within the plausible range.`
              : "No TCGplayer price available to sanity-check against."}
        </li>
      </ul>
      <a
        className="sold-trust-receipt-footer-link"
        href={PRICE_METHODOLOGY_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        How we calculate prices →
      </a>
    </>
  );
}

function ReceiptButton({
  assessment,
  receipt,
}: {
  assessment: SoldTrustAssessment;
  receipt: SoldTrustReceipt;
}) {
  // The popover is anchored to a fixed viewport position — the shared
  // useAnchoredPopover closes it (rather than letting it drift from the meter)
  // on scroll/resize, plus outside-pointerdown and Escape.
  const { pos, ref, open, close, isOpen } = useAnchoredPopover({
    width: RECEIPT_WIDTH,
    estHeight: RECEIPT_EST_HEIGHT,
  });

  const toggle = (e: React.MouseEvent) => {
    // Meters render inside grid-tile <Link>s — never navigate.
    e.preventDefault();
    e.stopPropagation();
    if (isOpen) {
      close();
      return;
    }
    open(e);
  };

  return (
    <>
      <button
        type="button"
        className="sold-trust-meter-btn"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={
          assessment.flagged
            ? "Flagged — outside plausible range. How was this calculated?"
            : `${assessment.label} confidence. How was this calculated?`
        }
        title={assessment.flagged ? SOLD_COMP_FLAGGED_TITLE : soldTrustTooltip(assessment)}
      >
        <MeterGlyph assessment={assessment} decorative />
      </button>
      <AnchoredPopover
        pos={pos}
        popRef={ref}
        className="sold-trust-receipt"
        ariaLabel="How this price was calculated"
      >
        <ReceiptBody assessment={assessment} receipt={receipt} />
      </AnchoredPopover>
    </>
  );
}

export default function SoldTrustMeter({
  assessment,
  receipt,
}: {
  assessment: SoldTrustAssessment;
  receipt?: SoldTrustReceipt;
}) {
  if (!receipt) return <MeterGlyph assessment={assessment} />;
  return <ReceiptButton assessment={assessment} receipt={receipt} />;
}
