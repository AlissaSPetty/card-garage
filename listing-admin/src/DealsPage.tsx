import { useState } from "react";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import DealCard from "./DealCard";
import {
  DEFAULT_DEAL_FILTERS,
  useDealFinder,
  type DealFilters,
} from "./useDealFinder";
import { Select } from "./ui";

type Props = {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

// Key order drives the option order in the sort <Select>; the default
// (`DEFAULT_DEAL_FILTERS.sort`) leads.
const SORT_LABELS: Record<DealFilters["sort"], string> = {
  newest: "Most recently seen",
  discount: "Biggest discount",
  savings: "Most saved",
  price: "Cheapest first",
  oldest: "Oldest deal seen",
};

/**
 * Deal finder — active BIN listings under the sold comp. Public (logged-out
 * included), matching the BIN data's free posture. All quality filtering lives
 * in the `market_deal_finder` view; this page only tunes thresholds.
 */
export default function DealsPage({ session }: Props) {
  const [filters, setFilters] = useState<DealFilters>(DEFAULT_DEAL_FILTERS);
  const { data, isPending, error } = useDealFinder(filters);
  const deals = data ?? [];
  const set = (patch: Partial<DealFilters>) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <div className="app-shell">
      <main className="billing-page deals-page">
        <h1 className="billing-page-title">Deals</h1>
        <p className="text-muted">
          Active eBay Buy-It-Now listings for the same card and finish, priced at least 20% under
          both recent sold prices (eBay sold data from our own tracking or third-party sold
          aggregates) and the TCGplayer market price — never asking prices. Sets in their first week aren&apos;t shown — launch prices aren&apos;t a fair baseline yet.
        </p>

        <div className="deal-filters">
          <label className="roi-input">
            <span className="text-muted text-sm">Min discount</span>
            <Select
              value={filters.minDiscountPct}
              onChange={(e) => set({ minDiscountPct: Number(e.target.value) })}
            >
              {[20, 30, 40, 50].map((v) => (
                <option key={v} value={v}>
                  {v}% or more
                </option>
              ))}
            </Select>
          </label>
          <label className="roi-input">
            <span className="text-muted text-sm">Min price</span>
            <Select
              value={filters.minPriceCents}
              onChange={(e) => set({ minPriceCents: Number(e.target.value) })}
            >
              {[
                [0, "Any"],
                [500, "$5+"],
                [2000, "$20+"],
                [10000, "$100+"],
              ].map(([v, label]) => (
                <option key={v} value={v as number}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          <label className="roi-input">
            <span className="text-muted text-sm">Comp confidence</span>
            <Select
              value={filters.minSampleSize}
              onChange={(e) => set({ minSampleSize: Number(e.target.value) })}
            >
              {[
                [1, "Any / not published"],
                [2, "2+ sales"],
                [5, "5+ sales"],
              ].map(([v, label]) => (
                <option key={v} value={v as number}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          <label className="roi-input">
            <span className="text-muted text-sm">Sort</span>
            <Select
              value={filters.sort}
              onChange={(e) => set({ sort: e.target.value as DealFilters["sort"] })}
            >
              {(Object.keys(SORT_LABELS) as DealFilters["sort"][]).map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s]}
                </option>
              ))}
            </Select>
          </label>
        </div>

        {error ? (
          <p className="text-muted">Couldn&apos;t load deals: {error.message}</p>
        ) : isPending ? (
          <p className="text-muted">Loading…</p>
        ) : deals.length === 0 ? (
          <p className="text-muted">
            No deals at these thresholds. Try a lower minimum
            discount — active listings are re-checked on a weekly crawl, so the list moves.
          </p>
        ) : (
          <>
            <p className="text-muted text-sm">
              {deals.length} deal{deals.length === 1 ? "" : "s"}
            </p>
            <ul className="deal-list">
              {deals.map((d) => (
                <DealCard
                  key={`${d.pokemon_card_image_id}::${d.card_type}`}
                  deal={d}
                  session={session}
                />
              ))}
            </ul>
          </>
        )}

        <p className="text-muted text-sm cd-section-note">
          Listing prices and sold comps are collected at different times and eBay listings
          can end at any moment — always check the live listing before buying. eBay&apos;s
          stated condition is shown when available, but condition, shipping, and seller
          reputation are not factored into the discount above.
        </p>
      </main>
    </div>
  );
}
