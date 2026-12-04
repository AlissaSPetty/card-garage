import { useMemo } from "react";
import type { Session } from "@supabase/supabase-js";
import DealCard from "../DealCard";
import { DEFAULT_DEAL_FILTERS, useDealFinder } from "../useDealFinder";
import { EmptyNote, SkeletonRows } from "../collection/CollectionPrimitives";

/**
 * "25% off" tab of the Price Alerts page — the deal finder scoped to listings
 * whose headline discount (`headline_discount_pct`: vs the LOWER of the sold
 * comp and the TCGplayer market) is at least 25% — i.e. at least 25% under
 * both, and exactly the "−N%" the card's badge shows. Same data + card as the public `/deals` page
 * (`market_deal_finder` view via `useDealFinder`), just pre-filtered to the
 * headline discount and rendered inside the Ledger section chrome.
 *
 * Deals are whole-catalogue and public (the eBay link is the affiliate
 * surface), not scoped to the user's alerts — an intentional break from the
 * other two tabs, which are personal.
 */

const MIN_DISCOUNT_PCT = 25;

export default function DealsTab({ session }: { session: Session }) {
  const filters = useMemo(
    () => ({ ...DEFAULT_DEAL_FILTERS, minDiscountPct: MIN_DISCOUNT_PCT }),
    [],
  );
  const { data, isPending, error } = useDealFinder(filters);
  const deals = data ?? [];

  return (
    <section className="cg-cd-section cg-cd-section--raised">
      <div className="cg-cd-section-head">
        <h2 className="cg-cd-eyebrow">{MIN_DISCOUNT_PCT}% off or better</h2>
        <span className="cg-cd-section-meta">
          {isPending ? "" : `${deals.length} ${deals.length === 1 ? "deal" : "deals"}`}
        </span>
      </div>
      <p className="cg-cd-methodology">
        Active eBay Buy-It-Now listings for the same card and finish, priced at least{" "}
        {MIN_DISCOUNT_PCT}% under both recent sold prices (eBay sold data from our own tracking or
        third-party sold aggregates) and the TCGplayer market price — never asking prices.{" "}
        Sets in their first week aren&apos;t shown — launch prices aren&apos;t a fair baseline yet.
      </p>

      {error ? (
        <EmptyNote>Couldn&apos;t load deals. Refresh to try again.</EmptyNote>
      ) : isPending ? (
        <SkeletonRows count={5} />
      ) : deals.length === 0 ? (
        <EmptyNote>
          No deals at {MIN_DISCOUNT_PCT}% off or better right now. Active listings are re-checked on a
          rolling crawl, so this moves — check back later.
        </EmptyNote>
      ) : (
        <ul className="deal-list">
          {deals.map((d) => (
            <DealCard
              key={`${d.pokemon_card_image_id}::${d.card_type}`}
              deal={d}
              session={session}
            />
          ))}
        </ul>
      )}

      <p className="cg-cd-foot-note">
        Listing prices and sold comps are collected at different times and eBay listings can end at
        any moment — always check the live listing before buying.
      </p>
    </section>
  );
}
