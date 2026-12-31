import { isSingleCard } from "./catalogKind";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { fmtCents, formatRelativeAgo } from "./priceFormat";
import { EBAY_LINK_REL, ebayAffiliateUrl } from "./ebayAffiliate";
import MarkSoldControl from "./MarkSoldControl";
import { stripTrailingCardNumber } from "./catalogTile";
import { resolveDealAnchors } from "./dealAnchors";
import type { DealRow } from "./useDealFinder";
import { priceDiscoveryBadge, priceDiscoveryDay, priceDiscoveryPhase } from "./priceDiscovery";
import { BoxArt, Btn, CardArt } from "./ui";
import "./deals.css";

/** Set prices are still high for weeks after launch, so "20% under" is a softer claim. */
export const DEAL_DISCOVERY_TOOLTIP =
  "Prices for this set are still settling. Compare with recent sales.";

/**
 * Headline discount (percent) at or above which the listing gets a caution: this
 * far under both anchors is more often the wrong printing or a damaged copy.
 */
export const VERIFY_LISTING_DISCOUNT_PCT = 60;

export function dealNeedsVerification(deal: Pick<DealRow, "headline_discount_pct">): boolean {
  return Number.isFinite(deal.headline_discount_pct) &&
    deal.headline_discount_pct >= VERIFY_LISTING_DISCOUNT_PCT;
}

/** One eBay Buy It Now listing priced under what the same card and finish sells for. */
export default function DealCard({
  deal,
  session,
  showPercent = false,
}: {
  deal: DealRow;
  session?: Session | null;
  /** When the list is sorted by % off. */
  showPercent?: boolean;
}) {
  // The headline is the LOWER of the sold comp and the TCGplayer market, and the
  // saving is the view's own figure against that same number (dealAnchors.ts).
  const { headline } = resolveDealAnchors(deal);
  const name = stripTrailingCardNumber(deal.name, deal.card_number);
  const sealed = !isSingleCard(deal);
  const releaseDate = deal.set_release_date ?? null;
  const discovery = priceDiscoveryBadge(
    priceDiscoveryPhase(releaseDate, sealed),
    priceDiscoveryDay(releaseDate),
  );
  const cardHref = `/card/${deal.pokemon_card_image_id}`;
  const Art = sealed ? BoxArt : CardArt;

  return (
    <li className="sd-deal">
      {/* Pointer only: the name link is the one tab stop. */}
      <Link to={cardHref} className="sd-deal-art" tabIndex={-1} aria-hidden="true">
        <Art imageUrl={deal.image_url} name={name} seed={deal.pokemon_card_image_id} />
      </Link>
      <div className="sd-deal-body">
        <Link to={cardHref} className="sd-deal-name">
          {name}
        </Link>
        <span className="cx-row-sub">
          {[deal.card_set, deal.card_number, sealed ? null : deal.card_type].filter(Boolean).join(", ")}
        </span>
        <span className="sd-deal-price">{fmtCents(deal.bin_price_cents)}</span>
        <p className="sd-deal-line">
          Asking price. {headline.kind === "tcg" ? "TCGplayer has it at" : "Usually sells for"}{" "}
          <span>{fmtCents(headline.cents)}</span>.
        </p>
        <p className="sd-deal-save">
          Save {fmtCents(deal.headline_savings_cents)}
          {showPercent && ` (${deal.headline_discount_pct}%)`}
        </p>
        {dealNeedsVerification(deal) && (
          <div className="sd-check">
            <strong>Check this one</strong>
            <span>Unusually low. It may be a different version or damaged.</span>
          </div>
        )}
        {discovery && (
          <span className="sd-settling" title={DEAL_DISCOVERY_TOOLTIP}>
            {discovery.label}
          </span>
        )}
        <p className="sd-deal-meta">{deal.bin_condition ?? "Condition not listed"}</p>
        <p className="sd-deal-meta">Listing seen {formatRelativeAgo(deal.bin_updated_at)}</p>
        <div className="sd-deal-actions">
          <Btn size="sm" href={ebayAffiliateUrl(deal.bin_listing_url, "deals")} target="_blank" rel={EBAY_LINK_REL}>
            View on eBay
          </Btn>
          <MarkSoldControl
            cardId={deal.pokemon_card_image_id}
            cardType={deal.card_type}
            ebayItemId={deal.bin_ebay_item_id}
            binPriceCents={deal.bin_price_cents}
            session={session}
          />
        </div>
      </div>
    </li>
  );
}
