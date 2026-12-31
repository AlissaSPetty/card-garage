import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { EBAY_LINK_REL, ebayAffiliateUrl } from "../ebayAffiliate";
import { EBAY_DISCLOSURE } from "../ebayDisclosure";
import { supabase } from "../supabaseClient";
import { useActiveCollection } from "../activeCollection";
import { useAddCard } from "../addCard";
import { AlertSheet } from "../alerts/AlertSheet";
import { alertPrice, alertSide } from "../alerts/alertsModel";
import { stripTrailingCardNumber } from "../catalogTile";
import { isSingleCard } from "../catalogKind";
import { priceDiscoveryPhase } from "../priceDiscovery";
import { ProductTile, tilePrice, tileValue, type ProductTileRow } from "../ProductTile";
import { boxDisplayName, setDisplayName } from "../setKinds";
import { setPath } from "../setPath";
import { useToast } from "../toast";
import { useUserAlerts, type AlertSubscription } from "../useAlerts";
import { usePortfolioValuation, type PortfolioLine } from "../usePortfolioValuation";
import { useToggleWatchlist, useWatchlist } from "../useWatchlist";
import {
  BackTrail,
  BoxArt,
  Btn,
  CardArt,
  ErrorState,
  Hero,
  IconPlus,
  IconStar,
  Page,
  SectionHead,
  SkeletonList,
  TileGrid,
  formatMoney,
} from "../ui";
import { countSentence, valueBySet } from "./collectionView";
import {
  asMap,
  useEbayListingByHolding,
  useWatchedCardDetails,
  type BinQuote,
  type WatchedCard,
} from "./useCollectionInsights";
import "./collection.css";

type Wish = {
  id: string;
  row: ProductTileRow;
  name: string;
  box: boolean;
  cents: number | null;
  asking: boolean;
};

function toWish(c: WatchedCard): Wish {
  const row: ProductTileRow = {
    id: c.id,
    name: c.name,
    image_url: c.imageUrl,
    card_set: c.cardSet,
    card_number: c.cardNumber,
    rarity: c.rarity,
    tcgplayer_price_cents: c.priceCents,
    tcgplayer_prices_by_finish: c.pricesByFinish,
    set_release_date: c.setReleaseDate,
  };
  const box = !isSingleCard({ card_number: c.cardNumber, rarity: c.rarity, name: c.name });
  return {
    id: c.id,
    row,
    box,
    name: box ? boxDisplayName(c.name, c.cardSet) : stripTrailingCardNumber(c.name, c.cardNumber),
    ...tileValue(row, box),
  };
}

export default function WishlistPage({ session }: { session: Session }) {
  const userId = session.user.id;
  const watchlist = useWatchlist(userId);
  const ids = useMemo(() => [...(watchlist.data ?? [])].sort(), [watchlist.data]);
  const details = useWatchedCardDetails(ids);
  const listings = useEbayListingByHolding(ids);
  const alerts = useUserAlerts(userId);
  const toggle = useToggleWatchlist(userId);
  const { addToast } = useToast();
  const { openAdd, quantityOf, canAdd } = useAddCard();
  const [alertFor, setAlertFor] = useState<Wish | null>(null);

  const byId = asMap<WatchedCard>(details.data);
  const wishes = ids
    .flatMap((id) => (byId.has(id) ? [toWish(byId.get(id)!)] : []))
    .sort((a, b) => (b.cents ?? -1) - (a.cents ?? -1));
  const cheapest = useMemo(() => {
    const out = new Map<string, BinQuote>();
    for (const q of asMap<BinQuote>(listings.data).values()) {
      const had = out.get(q.cardId);
      if (!had || q.priceCents < had.priceCents) out.set(q.cardId, q);
    }
    return out;
  }, [listings.data]);

  const loading = watchlist.isLoading || (ids.length > 0 && details.isLoading);
  const failed = watchlist.error ?? details.error;
  const total = wishes.reduce((s, w) => s + (w.cents ?? 0), 0);
  const counts = { cards: wishes.filter((w) => !w.box).length, boxes: wishes.filter((w) => w.box).length };

  const remove = (w: Wish) =>
    toggle.mutate(
      { cardId: w.id, watched: true },
      {
        onSuccess: () =>
          addToast(`${w.name} is off your wishlist`, {
            label: "Undo",
            onClick: () => toggle.mutate({ cardId: w.id, watched: false }),
          }),
        onError: () => addToast(`We couldn’t remove ${w.name}. Try again.`),
      },
    );

  const empty = !loading && !failed && wishes.length === 0;
  return (
    <Page
      hero={
        <Hero
          trail={<BackTrail crumbs={[{ label: "Collection", to: "/collection" }]} />}
          title="Wishlist"
          sub={
            empty
              ? "Tap the star on any card or box you’re after."
              : wishes.length > 0
                ? total > 0
                  ? `${countSentence(counts)}, about ${formatMoney(total)} for all of them`
                  : countSentence(counts)
                : undefined
          }
        >
          {empty && (
            <Btn block to="/search" className="co-gap">
              Find a card
            </Btn>
          )}
        </Hero>
      }
    >
      {loading ? (
        <SkeletonList count={4} label="Loading your wishlist" />
      ) : failed ? (
        <ErrorState
          title="We couldn’t load your wishlist"
          onRetry={() => {
            void watchlist.refetch();
            void details.refetch();
          }}
        />
      ) : empty ? (
        <Missing userId={userId} />
      ) : (
        <>
          {cheapest.size > 0 && <p className="cx-sub">{EBAY_DISCLOSURE}</p>}
          <ul className="co-wishes">
            {wishes.map((w) => (
              <WishRow
                key={w.id}
                wish={w}
                listing={cheapest.get(w.id)}
                alerts={(alerts.data ?? []).filter((a) => a.pokemon_card_image_id === w.id)}
                owned={quantityOf(w.id)}
                onAdd={canAdd ? () => openAdd(w.row) : undefined}
                onAlert={() => setAlertFor(w)}
                onRemove={() => remove(w)}
              />
            ))}
          </ul>
          {cheapest.size > 0 && (
            <p className="co-foot">An asking price is what one seller wants, not a sale.</p>
          )}
        </>
      )}
      {alertFor && <AlertSheet card={alertFor.row} open onClose={() => setAlertFor(null)} />}
    </Page>
  );
}

function alertWords(alerts: readonly AlertSubscription[]): string | null {
  const first = alerts[0];
  if (!first) return null;
  if (alerts.length > 1) return `${alerts.length} alerts set`;
  if (first.threshold_cents == null) return "Alert set: biggest movers";
  return `Alert set: ${alertSide(first.alert_kind) === "down" ? "under" : "over"} ${alertPrice(first.threshold_cents)}`;
}

function WishRow({
  wish: w,
  listing,
  alerts,
  owned,
  onAdd,
  onAlert,
  onRemove,
}: {
  wish: Wish;
  listing?: BinQuote;
  alerts: readonly AlertSubscription[];
  owned: number;
  onAdd?: () => void;
  onAlert: () => void;
  onRemove: () => void;
}) {
  const Art = w.box ? BoxArt : CardArt;
  const phase = priceDiscoveryPhase(w.row.set_release_date, w.box);
  const settling = w.cents != null && phase !== "settled" && phase !== "null";
  return (
    <li className="co-wish">
      <Link to={`/card/${w.id}`} className="co-wish-art" tabIndex={-1} aria-hidden="true">
        <Art imageUrl={w.row.image_url} name={w.name} seed={w.id} />
      </Link>
      <div className="co-wish-main">
        <Link to={`/card/${w.id}`} className="co-wish-name">
          {w.name}
        </Link>
        {w.row.card_set && <span className="co-quiet">{setDisplayName(w.row.card_set)}</span>}
        {w.cents == null ? (
          <span className="co-quiet">No price yet</span>
        ) : (
          <b className="co-wish-price">
            {tilePrice(w.cents)}
            {(w.asking || settling) && (
              <span className="co-quiet"> {w.asking ? "asking" : phase === "presale" ? "presale" : "still settling"}</span>
            )}
          </b>
        )}
        {listing && (
          <a
            className="cx-link co-wish-link"
            href={ebayAffiliateUrl(listing.listingUrl, "wishlist")}
            target="_blank"
            rel={EBAY_LINK_REL}
          >
            On eBay for {tilePrice(listing.priceCents)}, asking price
          </a>
        )}
        <button type="button" className="cx-link co-wish-link" onClick={onAlert}>
          {alertWords(alerts) ?? "Add an alert"}
        </button>
        {owned > 0 && <span className="co-quiet">You have {owned}</span>}
      </div>
      <div className="co-wish-side">
        <button type="button" className="co-icon co-star" aria-label={`Remove ${w.name} from wishlist`} onClick={onRemove}>
          <IconStar size={24} filled />
        </button>
        {onAdd && (
          <button type="button" className="co-icon" aria-label={`Add ${w.name} to your collection`} onClick={onAdd}>
            <IconPlus size={24} />
          </button>
        )}
      </div>
    </li>
  );
}

/** Ideas for an empty wishlist: what's missing from the set you have the most in. */
function Missing({ userId }: { userId: string }) {
  const { collectionId } = useActiveCollection(userId);
  const { lines } = usePortfolioValuation(userId, collectionId);
  const top = valueBySet(lines.filter((l) => !l.isSealed))[0];
  return top ? <MissingFrom cardSet={top.cardSet} series={top.series} lines={lines} /> : null;
}

function MissingFrom({
  cardSet,
  series,
  lines,
}: {
  cardSet: string;
  series: string | null;
  lines: readonly PortfolioLine[];
}) {
  const { data } = useQuery({
    queryKey: ["wishlist-missing", cardSet],
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<ProductTileRow[]> => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select(
          "id, name, image_url, card_set, card_number, rarity, tcgplayer_price_cents, tcgplayer_prices_by_finish, set_release_date",
        )
        .eq("card_set", cardSet)
        .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
        .order("id", { ascending: true })
        .limit(100);
      if (error) throw new Error(error.message);
      return (data ?? []) as ProductTileRow[];
    },
  });
  const owned = new Set(lines.map((l) => l.cardId));
  const missing = (data ?? [])
    .filter((r) => !owned.has(r.id) && isSingleCard({ card_number: r.card_number, rarity: r.rarity, name: r.name }))
    .slice(0, 6);
  if (missing.length === 0) return null;
  const name = setDisplayName(cardSet);
  return (
    <section>
      <SectionHead
        title={`Missing from ${name}`}
        link={{ to: setPath(cardSet, series), label: "See all", srLabel: `See all of ${name}` }}
      />
      <TileGrid>
        {missing.map((r) => (
          <ProductTile key={r.id} row={r} />
        ))}
      </TileGrid>
    </section>
  );
}
