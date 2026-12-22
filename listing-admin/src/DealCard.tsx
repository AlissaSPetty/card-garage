import { isSingleCard } from "./catalogKind";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { fmtCents, formatRelativeAgo } from "./priceFormat";
import MarkSoldControl from "./MarkSoldControl";
import {
  isRealSoldSource,
  soldSourceMeta,
  soldSourceTooltip,
  type SoldSourceMeta,
} from "./soldCompSource";
import { resolveDealAnchors, type DealAnchor as DealAnchorValue } from "./dealAnchors";
import type { DealRow } from "./useDealFinder";
import { priceDiscoveryBadge, priceDiscoveryDay, priceDiscoveryPhase } from "./priceDiscovery";

/** Tooltip for the deal-card discovery chip (plan B.6): the TCG anchor is
 *  still above settled for weeks after launch, so "20% under" is a softer
 *  claim here than for a settled card. */
export const DEAL_DISCOVERY_TOOLTIP =
  "Prices for this set are still settling — compare against recent sales.";

/**
 * Headline discount (percent) at or above which the card asks the shopper to
 * verify the listing. A listing this far under BOTH price anchors is more often
 * the wrong card/printing or an unstated-condition copy than a real bargain
 * (deal-listing-identity diagnosis), so it reads as a caution, not a better
 * deal. Client-only — no view column; the deal row is unchanged.
 */
export const VERIFY_LISTING_DISCOUNT_PCT = 60;

/** True when the deal's headline discount warrants the "Verify listing" caution. */
export function dealNeedsVerification(deal: Pick<DealRow, "headline_discount_pct">): boolean {
  return Number.isFinite(deal.headline_discount_pct) &&
    deal.headline_discount_pct >= VERIFY_LISTING_DISCOUNT_PCT;
}

/**
 * One deal card — an active eBay BIN listing priced under the same card+finish
 * sold comp. Shared between the standalone `/deals` page (`DealsPage`) and the
 * Price Alerts page's "25% off" tab (`alerts/DealsTab`). The "View on eBay"
 * link is the affiliate surface, so it carries the sponsored rel.
 *
 * The "Mark sold" button lets a signed-in user report the listing has sold:
 * the mark shows immediately (optimistic), then market-listing-mark-sold
 * corroborates with a getItem call and, if the listing is gone, records the
 * sale + drops the deal off the finder. eBay cannot confirm a specific *sale*
 * from one call — only that a listing ended — so the copy stays honest about
 * what was and wasn't verified.
 */
export default function DealCard({
  deal,
  session,
}: {
  deal: DealRow;
  session?: Session | null;
}) {
  // market_deal_finder gates on is_real_sold_source, so this is always Sold /
  // Est. / Observed / PriceCharting — never the "Asking" variant — but the
  // three real-sold sources carry materially different trust levels, so the
  // same badge every other comp surface renders (CatalogGrid, CardPricingPanel,
  // AlertsTable) belongs here too. Gate on isRealSoldSource explicitly rather
  // than trusting the SQL view: soldSourceMeta falls back to a "Legacy" badge
  // for a null/unknown source, which would contradict the "always real-sold"
  // assumption if that gate ever changed — so render no badge in that case.
  const soldSourceBadge = isRealSoldSource(deal.sold_source)
    ? soldSourceMeta(deal.sold_source, null)
    : null;

  // The lower of the two anchors (sold comp vs. per-finish TCGplayer market)
  // is the headline — shown full-size beside the BIN price. The other anchor
  // (if any) becomes a small footnote rather than a second competing price
  // (operator feedback, data-audit PR 1 — see dealAnchors.ts). The badge and
  // "Saves $X" are the view's headline_discount_pct / headline_savings_cents —
  // measured against that same lower anchor server-side, and the exact numbers
  // the min-discount filter and discount/savings sorts read (useDealFinder).
  const { headline, footnote } = resolveDealAnchors(deal);
  const needsVerification = dealNeedsVerification(deal);

  // Price-discovery label (PR 7). market_deal_finder already hides presale /
  // launch week (20261105000000), so in practice this is days 8-59 (8-44
  // sealed). Sealed = not a single (catalogKind.ts — a blank card_number
  // alone also matches unnumbered cards, 20261116000000).
  const isSealed = !isSingleCard(deal);
  const discoveryPhase = priceDiscoveryPhase(deal.set_release_date ?? null, isSealed);
  const discoveryBadge = priceDiscoveryBadge(
    discoveryPhase,
    priceDiscoveryDay(deal.set_release_date ?? null),
  );

  return (
    <li className="deal-card">
      {/* The card name's stretched-link overlay already covers the art, so this
          link is pointer-only: hidden from AT and off the tab order, to avoid
          a second tab stop and a duplicate announcement for one destination. */}
      <Link
        to={`/card/${deal.pokemon_card_image_id}`}
        className="deal-card-thumb"
        aria-hidden="true"
        tabIndex={-1}
      >
        {deal.image_url ? (
          <img src={deal.image_url} alt="" loading="lazy" />
        ) : (
          <span className="deal-card-thumb-empty" aria-hidden="true" />
        )}
      </Link>

      <div className="deal-card-body">
        {/* Stretched link (see .deal-card-name::after): the whole card surface
            activates this, so the art and every line of copy are clickable,
            while the accessible name stays just the card name rather than a
            run-on of every price on the card. */}
        <Link to={`/card/${deal.pokemon_card_image_id}`} className="deal-card-name">
          {deal.name}
        </Link>
        <div className="deal-card-meta text-muted text-sm">
          {[deal.card_set, deal.card_number, deal.card_type].filter(Boolean).join(" · ")}
          {discoveryBadge && (
            <>
              {" "}
              <span
                className="sold-source-badge sold-source-badge--sm sold-source-badge--neutral"
                title={DEAL_DISCOVERY_TOOLTIP}
              >
                {discoveryBadge.label}
              </span>
            </>
          )}
        </div>

        <div className="deal-card-condition text-sm">
          {deal.bin_condition ? (
            <span className="deal-card-condition-chip">{deal.bin_condition}</span>
          ) : (
            <span className="text-muted">Condition not stated</span>
          )}
          {/* Caution, not a promotion: at >= VERIFY_LISTING_DISCOUNT_PCT the
              listing is often a different printing or condition than the
              title search matched. Plain visible text, so it reads the same
              for screen readers; no colour-only meaning. */}
          {needsVerification && (
            <span className="deal-card-verify">Verify listing — unusually low</span>
          )}
        </div>

        <div className="deal-card-prices">
          <span className="deal-card-bin tabular-nums">{fmtCents(deal.bin_price_cents)}</span>
          <DealHeadlineAnchor anchor={headline} deal={deal} soldSourceBadge={soldSourceBadge} />
          <span className="deal-card-badge">−{deal.headline_discount_pct}%</span>
        </div>

        {/* The other anchor, when there is one, reads as supporting context
            rather than a second competing price — smaller, muted, italic, no
            strike-through, and no badge of its own. */}
        {footnote && (
          <div className="deal-card-footnote text-muted tabular-nums">
            {footnote.kind === "tcg"
              ? `TCGplayer market ${fmtCents(footnote.cents)}`
              : `Sold comp ${fmtCents(footnote.cents)}`}
          </div>
        )}

        <div className="text-muted text-sm">
          {/* The comp is always a REAL sold source (market_deal_finder gates on
              is_real_sold_source), but not every real source publishes a sale
              count — PriceCharting returns a bare aggregate, so sold_sample_size
              is NULL there. Drop the clause rather than print "from null sales".
              The source badge sits beside the struck-through headline price. */}
          {`Saves ${fmtCents(deal.headline_savings_cents)}`}
          {deal.sold_sample_size != null &&
            ` · comp from ${deal.sold_sample_size} sale${deal.sold_sample_size === 1 ? "" : "s"}`}
          {` · listing seen ${formatRelativeAgo(deal.bin_updated_at)}`}
        </div>
      </div>

      <div className="deal-card-actions">
        <a
          className="deal-card-cta"
          href={deal.bin_listing_url}
          target="_blank"
          rel="noopener noreferrer nofollow sponsored"
        >
          View on eBay →
        </a>
        <MarkSoldControl
          cardId={deal.pokemon_card_image_id}
          cardType={deal.card_type}
          ebayItemId={deal.bin_ebay_item_id}
          binPriceCents={deal.bin_price_cents}
          session={session}
        />
      </div>
    </li>
  );
}

/**
 * The headline reference price the listing beats — whichever of the sold comp
 * or the TCGplayer market is lower (see dealAnchors.ts) — struck through, with
 * a small badge naming where the number came from instead of a text label:
 * "TCGplayer", or the comp's sold source (Est. / PriceCharting / Observed).
 * The badge text is real text, so the source still reads for screen readers.
 */
function DealHeadlineAnchor({
  anchor,
  deal,
  soldSourceBadge,
}: {
  anchor: DealAnchorValue;
  deal: DealRow;
  soldSourceBadge: SoldSourceMeta | null;
}) {
  return (
    <span className="deal-card-anchor">
      <span className="deal-card-comp text-muted tabular-nums">{fmtCents(anchor.cents)}</span>
      {anchor.kind === "tcg" ? (
        <span className="tcg-basis-badge tcg-basis-badge--sm">TCGplayer</span>
      ) : (
        soldSourceBadge && (
          <span
            className={`sold-source-badge sold-source-badge--sm sold-source-badge--${soldSourceBadge.variant}`}
            title={soldSourceTooltip(deal.sold_source, null, deal.sold_sample_size)}
          >
            {soldSourceBadge.label}
          </span>
        )
      )}
    </span>
  );
}
