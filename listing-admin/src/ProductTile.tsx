import type { ReactNode } from "react";
import { useAddCard } from "./addCard";
import { stripTrailingCardNumber, tcgPrimaryCents, tcgcsvPricesForFinish } from "./catalogTile";
import { priceDiscoveryPhase } from "./priceDiscovery";
import { boxDisplayName } from "./setKinds";
import { tcgPrimaryBasis } from "./tcgPriceBasis";
import { collectionStepperFinishes, tcgCardLevelPriceBasis } from "./tcgFinishScope";
import { BoxTile, CardTile, cx } from "./ui";
import { useCardDetailPrefetch } from "./useCardDetailPrefetch";
import "./sets.css";

/** What a tile reads. Every catalog row, mover and set row already has these. */
export type ProductTileRow = {
  id: string;
  name: string;
  image_url: string | null;
  card_set?: string | null;
  card_number?: string | null;
  rarity?: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish?: Record<string, unknown> | null;
  set_release_date?: string | null;
};

/** "$2,998", "$243.99": cents only when there are some. */
export function tilePrice(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/**
 * The price a tile shows: the card's first version, else the card's own price.
 * `asking` = TCGplayer has no market price, so this is one seller's listing.
 */
export function tileValue(row: ProductTileRow, box: boolean): { cents: number | null; asking: boolean } {
  if (box) {
    const basis = tcgCardLevelPriceBasis(row);
    return { cents: row.tcgplayer_price_cents, asking: basis === "low" || basis === "direct" };
  }
  const finish = collectionStepperFinishes({
    tcgplayer_prices_by_finish: row.tcgplayer_prices_by_finish ?? null,
    tcgplayer_price_cents: row.tcgplayer_price_cents,
  })[0];
  const detail = finish ? tcgcsvPricesForFinish(row.tcgplayer_prices_by_finish, finish) : null;
  if (!detail) return { cents: row.tcgplayer_price_cents, asking: false };
  const basis = tcgPrimaryBasis(detail);
  return { cents: tcgPrimaryCents(detail), asking: basis === "low" || basis === "direct" };
}

/** Only sold in one place, worked out from the product name. */
export function onlyAt(name: string): string | null {
  if (/pok[eé]mon center/i.test(name)) return "Pokémon Center";
  if (/\bcostco\b/i.test(name)) return "Costco";
  if (/sam['’]?s club/i.test(name)) return "Sam’s Club";
  if (/\btarget exclusive\b/i.test(name)) return "Target";
  if (/\bwalmart exclusive\b/i.test(name)) return "Walmart";
  if (/\bgamestop exclusive\b/i.test(name)) return "GameStop";
  return null;
}

/**
 * One card or box, wired up: owned check, + button, page link with prefetch, and the
 * honest price words ("asking", "Still settling", "Presale").
 */
export function ProductTile({
  row,
  box = false,
  square = false,
  rank,
  sub,
  extra,
  action,
  showPrice = true,
  showSettling = true,
  loading,
}: {
  row: ProductTileRow;
  box?: boolean;
  /** Square box art, for a page of boxes only. */
  square?: boolean;
  /** "1. Lucario" */
  rank?: number;
  sub?: ReactNode;
  extra?: ReactNode;
  /** Replaces the + button, e.g. useOwnedStepper(). */
  action?: ReactNode;
  showPrice?: boolean;
  /** Off where the page already says it for the whole set. */
  showSettling?: boolean;
  loading?: "lazy" | "eager";
}) {
  const { openAdd, quantityOf, canAdd } = useAddCard();
  const { prefetchCardDetail, cancelPrefetchCardDetail } = useCardDetailPrefetch();
  const qty = quantityOf(row.id);
  const { cents, asking } = tileValue(row, box);
  const phase = priceDiscoveryPhase(row.set_release_date, box);
  const settling =
    !showSettling || !showPrice || cents == null || phase === "settled" || phase === "null"
      ? null
      : phase === "presale"
        ? "Presale"
        : "Still settling";
  const name = box
    ? boxDisplayName(row.name, row.card_set)
    : stripTrailingCardNumber(row.name, row.card_number);
  const store = box ? onlyAt(row.name) : null;
  const Tile = box ? BoxTile : CardTile;
  return (
    <Tile
      name={rank == null ? name : `${rank}. ${name}`}
      imageUrl={row.image_url}
      seed={row.id}
      to={`/card/${row.id}`}
      linkProps={{
        onMouseEnter: () => prefetchCardDetail(row.id),
        onMouseLeave: () => cancelPrefetchCardDetail(row.id),
        onFocus: () => prefetchCardDetail(row.id),
      }}
      owned={qty > 0}
      quantity={qty}
      sub={sub}
      price={
        !showPrice ? undefined : cents == null ? (
          <span className="hs-quiet">No price yet</span>
        ) : asking ? (
          <>
            {tilePrice(cents)} <span className="hs-quiet">asking</span>
          </>
        ) : (
          tilePrice(cents)
        )
      }
      extra={
        extra != null || settling || store ? (
          <>
            {extra != null && <span className="hs-line">{extra}</span>}
            {settling && <span className="hs-line hs-quiet">{settling}</span>}
            {store && <span className="hs-only">Only at {store}</span>}
          </>
        ) : undefined
      }
      onAdd={canAdd ? () => openAdd(row) : undefined}
      action={qty > 0 || canAdd ? action : undefined}
      loading={loading}
      {...(box ? { square } : {})}
    />
  );
}

/** Three cards standing together in a Hero, the middle one bigger. Decoration only. */
export function CardFan({ cards }: { cards: readonly { id: string; name: string; image_url: string | null }[] }) {
  const slots = [cards[1], cards[0], cards[2]];
  return (
    <div className="hs-fan" aria-hidden="true">
      {slots.map((c, i) =>
        c?.image_url ? (
          <img key={c.id} src={c.image_url} alt="" className="hs-fan-card" />
        ) : (
          <span key={i} className={cx("hs-fan-card", "cx-skel")} />
        ),
      )}
    </div>
  );
}
