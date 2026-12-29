import { useState } from "react";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import DealCard from "./DealCard";
import { EBAY_DISCLOSURE } from "./ebayDisclosure";
import { DEFAULT_DEAL_FILTERS, useDealFinder, type DealSort } from "./useDealFinder";
import { Btn, EmptyState, ErrorState, Hero, Page, SkeletonList, SortBar, type SortDir, type SortOption } from "./ui";
import "./deals.css";

type Props = {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

type SortKey = "seen" | "discount" | "savings" | "price";

const SORTS: SortOption<SortKey>[] = [
  { value: "seen", label: "Newest", defaultDir: "desc" },
  { value: "discount", label: "% off", defaultDir: "desc" },
  { value: "savings", label: "Saving", defaultDir: "desc" },
  { value: "price", label: "Price" },
];

// Only "seen" can be turned around; the others have one useful direction.
const toDealSort = (key: SortKey, dir: SortDir): DealSort =>
  key === "seen" ? (dir === "asc" ? "oldest" : "newest") : key;

/**
 * Active eBay listings under what the card sells for. Public, like the data
 * under it. All quality rules live in the `market_deal_finder` view.
 */
export default function DealsPage({ session }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "seen", dir: "desc" });
  const { data, isPending, error, refetch } = useDealFinder({
    ...DEFAULT_DEAL_FILTERS,
    sort: toDealSort(sort.key, sort.dir),
  });
  const deals = data ?? [];

  return (
    <Page
      hero={
        <Hero title="Deals" sub="On eBay now, for at least 20% less than the card has been selling for.">
          <p className="sd-sponsored">{EBAY_DISCLOSURE}</p>
        </Hero>
      }
    >
      <SortBar
        sticky
        options={SORTS}
        value={sort.key}
        dir={sort.dir}
        onChange={(key, dir) =>
          setSort({ key, dir: key === "seen" ? dir : (SORTS.find((s) => s.value === key)?.defaultDir ?? "asc") })
        }
      />
      {error ? (
        <ErrorState title="Deals didn’t load" onRetry={() => void refetch()} />
      ) : isPending ? (
        <SkeletonList count={5} label="Loading deals" />
      ) : deals.length === 0 ? (
        <EmptyState title="No deals right now" action={<Btn to="/sets">Browse sets</Btn>}>
          We check eBay again through the week, so look back soon.
        </EmptyState>
      ) : (
        <ul className="sd-deals">
          {deals.map((d) => (
            <DealCard key={`${d.pokemon_card_image_id}::${d.card_type}`} deal={d} session={session} showPercent={sort.key === "discount"} />
          ))}
        </ul>
      )}
      <p className="sd-foot">
        Listings can end at any time, so check eBay before you buy. Savings don’t include shipping. Sets in their first
        week aren’t shown.
      </p>
    </Page>
  );
}
