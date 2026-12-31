import { Link } from "react-router-dom";
import { signInPath } from "../authRedirect";
import { EBAY_LINK_REL, ebayAffiliateUrl, type EbayLinkPlace } from "../ebayAffiliate";
import { EBAY_DISCLOSURE } from "../ebayDisclosure";
import MarkSoldControl from "../MarkSoldControl";
import { timeAgo } from "../timeAgo";
import { Btn, ErrorState, Hero, BackTrail, Note, Page, SectionHead, Segmented, SkeletonList } from "../ui";
import type { CardView, Listing } from "./cardView";
import { listingCompare, price } from "./model";
import { setPath } from "../setPath";

export function ListingRow({ view, listing, place }: { view: CardView; listing: Listing; place: EbayLinkPlace }) {
  const v = view.views[listing.finish];
  return (
    <li className="cp-listing">
      <div className="cp-listing-top">
        <span className="cx-row-title">{listing.title}</span>
        <b>{price(listing.price_cents)}</b>
      </div>
      {!view.sealed && <span className="cx-row-sub">{listing.finish}</span>}
      <span className="cx-row-sub">
        {listingCompare(listing.price_cents, v?.sold, v?.tcgAsking ? null : (v?.tcgCents ?? null))}
      </span>
      <div className="cp-listing-do">
        <Btn
          size="sm"
          href={ebayAffiliateUrl(listing.href, place)}
          target="_blank"
          rel={EBAY_LINK_REL}
          aria-label={`View on eBay: ${listing.title}`}
        >
          View on eBay
        </Btn>
        <MarkSoldControl
          cardId={view.card.id}
          cardType={listing.finish}
          ebayItemId={listing.ebay_item_id}
          binPriceCents={listing.price_cents}
          session={view.session}
          variant="inline"
        />
      </div>
    </li>
  );
}

const checked = (at: string | null) => (at ? `, checked ${timeAgo(at)}` : "");

/** The first two listings on the card's page. */
export function OnEbayNow({ view, finish, all }: { view: CardView; finish: string; all: string }) {
  const { listings, allListings, session, card, sealed } = view;
  const mine = allListings.filter((l) => l.finish === finish);
  const count = allListings.length;
  return (
    <section aria-busy={listings.busy || undefined}>
      <SectionHead
        title="On eBay now"
        sub={count > 0 ? `These are asking prices${checked(listings.checkedAt)}` : undefined}
        link={count > 2 || (count > 0 && mine.length === 0) ? { to: all, label: `See all ${count}` } : undefined}
      />
      {mine.length > 0 ? (
        <>
          <p className="cx-sub">{EBAY_DISCLOSURE}</p>
          <ul className="cp-listings">
            {mine.slice(0, 2).map((l) => (
              <ListingRow key={l.href} view={view} listing={l} place="card" />
            ))}
          </ul>
        </>
      ) : listings.busy ? (
        <SkeletonList count={2} label="Checking eBay" />
      ) : listings.error ? null : !session && !listings.known ? (
        <p className="cx-sub">
          We haven’t checked eBay for this one yet.{" "}
          <Link className="cx-link" to={signInPath(`/card/${card.id}`)}>
            Sign in
          </Link>{" "}
          and we’ll look.
        </p>
      ) : (
        <p className="cx-sub">
          {count > 0 && !sealed
            ? `Nobody is selling a ${finish} copy right now.`
            : `Nobody is selling ${sealed ? "this" : "this card"} on eBay right now${checked(listings.checkedAt)}.`}
        </p>
      )}
      {!listings.busy && listings.error && (
        <p className="cx-sub" role="alert">
          We couldn’t check eBay just now.{" "}
          <button type="button" className="cx-link" onClick={listings.retry}>
            Try again
          </button>
        </p>
      )}
    </section>
  );
}

/** Every listing we know about, by version. */
export function ListingsView({
  view,
  tab,
  onTab,
}: {
  view: CardView;
  tab: string;
  onTab: (t: string) => void;
}) {
  const { allListings, listings, name, card, setName, finishes } = view;
  const withSome = finishes.filter((f) => allListings.some((l) => l.finish === f));
  const current = withSome.includes(tab) ? tab : "All";
  const shown = current === "All" ? allListings : allListings.filter((l) => l.finish === current);
  const tabs = ["All", ...withSome].map((f) => ({
    value: f,
    label: `${f} ${f === "All" ? allListings.length : allListings.filter((l) => l.finish === f).length}`,
  }));
  return (
    <Page
      hero={
        <Hero
          trail={
            <BackTrail
              crumbs={[
                ...(card.card_set && setName ? [{ label: setName, to: setPath(card.card_set, card.series) }] : []),
                { label: name, to: `/card/${card.id}` },
              ]}
            />
          }
          title={`${name} on eBay`}
          sub={`Asking prices${checked(listings.checkedAt)}`}
        >
          {withSome.length > 1 && <Segmented label="Version" value={current} onChange={onTab} options={tabs} />}
          <p className="cx-sub">{EBAY_DISCLOSURE}</p>
        </Hero>
      }
    >
      {shown.length > 0 ? (
        <>
          <ul className="cp-listings cp-listings--all">
            {shown.map((l) => (
              <ListingRow key={`${l.finish} ${l.href}`} view={view} listing={l} place="listings" />
            ))}
          </ul>
          <Note>
            <b>See one that’s gone?</b> Tap “Mark sold”. We check with eBay, and it helps keep prices accurate.
          </Note>
        </>
      ) : listings.busy ? (
        <SkeletonList count={4} label="Checking eBay" />
      ) : listings.error ? (
        <ErrorState title="We couldn’t check eBay" onRetry={listings.retry}>
          It’s usually back in a minute.
        </ErrorState>
      ) : (
        <p className="cx-sub cp-gap">Nobody is selling this on eBay right now.</p>
      )}
    </Page>
  );
}
