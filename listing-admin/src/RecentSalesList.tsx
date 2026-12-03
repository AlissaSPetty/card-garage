import { priceDiscoveryDay, LAUNCH_WEEK_LAST_DAY } from "./priceDiscovery";
import { fmtCents, formatRelativeAgo } from "./priceFormat";

export type RecentSale = {
  observed_at: string;
  price_cents: number | null;
  card_type: string;
  method?: string | null;
};

export type RecentSalesListProps = {
  /** Most-recent-first; the caller trims to the last ≤10 (A.1). */
  sales: RecentSale[];
  /** The card/product's set release date, for the presale/launch-week tag. */
  releaseDate: string | null | undefined;
};

/**
 * `market_observed_sales` entries recorded while a card is in its
 * price-discovery window (A.1, `CardDetailPage.tsx`'s Sales research tab).
 * Each sale is tagged against ITS OWN observed date relative to release —
 * not "now" — so a card that has since settled still shows which of its
 * early sales happened presale or in launch week.
 */
export default function RecentSalesList({ sales, releaseDate }: RecentSalesListProps) {
  if (sales.length === 0) return null;
  return (
    <ul className="cd-recent-sales">
      {sales.map((s, i) => {
        const day = priceDiscoveryDay(releaseDate, Date.parse(s.observed_at));
        const tag = day == null ? null : day < 0 ? "presale" : day <= LAUNCH_WEEK_LAST_DAY ? "launch week" : null;
        return (
          <li key={`${s.observed_at}-${i}`} className="cd-recent-sale">
            <time className="cd-recent-sale-date" dateTime={s.observed_at} title={s.observed_at}>
              {formatRelativeAgo(s.observed_at)}
            </time>
            <span className="cd-recent-sale-finish">{s.card_type}</span>
            <span className="cd-recent-sale-price">{fmtCents(s.price_cents)}</span>
            {tag && <span className="cd-recent-sale-tag">{tag}</span>}
          </li>
        );
      })}
    </ul>
  );
}
