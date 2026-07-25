import { useState } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import { fmtCents, formatRelativeAgo } from "./priceFormat";
import { signInPath } from "./authRedirect";
import {
  DEFAULT_DEAL_FILTERS,
  useDealFinder,
  type DealFilters,
  type DealRow,
} from "./useDealFinder";

type Props = {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

const SORT_LABELS: Record<DealFilters["sort"], string> = {
  discount: "Biggest discount",
  savings: "Most saved",
  price: "Cheapest first",
};

function DealCard({ deal }: { deal: DealRow }) {
  return (
    <li className="deal-card">
      <Link to={`/card/${deal.pokemon_card_image_id}`} className="deal-card-thumb">
        {deal.image_url ? (
          <img src={deal.image_url} alt="" loading="lazy" />
        ) : (
          <span className="deal-card-thumb-empty" aria-hidden="true" />
        )}
      </Link>

      <div className="deal-card-body">
        <Link to={`/card/${deal.pokemon_card_image_id}`} className="deal-card-name">
          {deal.name}
        </Link>
        <div className="deal-card-meta text-muted text-sm">
          {[deal.card_set, deal.card_number, deal.card_type].filter(Boolean).join(" · ")}
        </div>

        <div className="deal-card-prices">
          <span className="deal-card-bin tabular-nums">{fmtCents(deal.bin_price_cents)}</span>
          <span className="deal-card-comp text-muted tabular-nums">
            comp {fmtCents(deal.sold_avg_cents)}
          </span>
          <span className="deal-card-badge">−{deal.discount_pct}%</span>
        </div>

        <div className="text-muted text-sm">
          Saves {fmtCents(deal.savings_cents)} · comp from {deal.sold_sample_size} sale
          {deal.sold_sample_size === 1 ? "" : "s"} · listing seen{" "}
          {formatRelativeAgo(deal.bin_updated_at)}
        </div>
      </div>

      <a
        className="deal-card-cta"
        href={deal.bin_listing_url}
        target="_blank"
        rel="noopener noreferrer nofollow sponsored"
      >
        View on eBay →
      </a>
    </li>
  );
}

/**
 * Deal finder — active BIN listings under the sold comp. Public (logged-out
 * included), matching the BIN data's free posture. All quality filtering lives
 * in the `market_deal_finder` view; this page only tunes thresholds.
 */
export default function DealsPage({ session, theme, setTheme, onSignOut }: Props) {
  const [filters, setFilters] = useState<DealFilters>(DEFAULT_DEAL_FILTERS);
  const { data, isPending, error } = useDealFinder(filters);
  const deals = data ?? [];
  const set = (patch: Partial<DealFilters>) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <Link to="/" className="app-title-link">
            Pokemon Cards
          </Link>
        </div>
        <nav className="app-header-right">
          <Link to="/deals" className="header-nav-link header-nav-link--active">
            Deals
          </Link>
          {session ? (
            <>
              <Link to="/collection" className="header-nav-link">
                Collection
              </Link>
              <Link to="/alerts" className="header-nav-link">
                Alerts
              </Link>
              <Link to="/billing" className="header-nav-link">
                Billing
              </Link>
              <button className="sign-out-button" onClick={onSignOut}>
                Sign out
              </button>
            </>
          ) : (
            <Link to={signInPath("/deals")} className="header-nav-link">
              Sign in
            </Link>
          )}
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </nav>
      </header>

      <main className="billing-page">
        <h1 className="billing-page-title">Deals</h1>
        <p className="text-muted">
          Active eBay Buy-It-Now listings priced below what the same card and finish has
          actually been selling for. Comps come from observed sales, not asking prices.
        </p>

        <div className="deal-filters">
          <label className="roi-input">
            <span className="text-muted text-sm">Min discount</span>
            <select
              value={filters.minDiscountPct}
              onChange={(e) => set({ minDiscountPct: Number(e.target.value) })}
            >
              {[20, 30, 40, 50].map((v) => (
                <option key={v} value={v}>
                  {v}% or more
                </option>
              ))}
            </select>
          </label>
          <label className="roi-input">
            <span className="text-muted text-sm">Min price</span>
            <select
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
            </select>
          </label>
          <label className="roi-input">
            <span className="text-muted text-sm">Comp confidence</span>
            <select
              value={filters.minSampleSize}
              onChange={(e) => set({ minSampleSize: Number(e.target.value) })}
            >
              {[
                [1, "Any sale count"],
                [2, "2+ sales"],
                [5, "5+ sales"],
              ].map(([v, label]) => (
                <option key={v} value={v as number}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="roi-input">
            <span className="text-muted text-sm">Sort</span>
            <select
              value={filters.sort}
              onChange={(e) => set({ sort: e.target.value as DealFilters["sort"] })}
            >
              {(Object.keys(SORT_LABELS) as DealFilters["sort"][]).map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {error ? (
          <p className="text-muted">Couldn&apos;t load deals: {error.message}</p>
        ) : isPending ? (
          <p className="text-muted">Loading…</p>
        ) : deals.length === 0 ? (
          <p className="text-muted">
            No listings currently under comp at these thresholds. Try a lower minimum
            discount — active listings are re-checked on a weekly crawl, so the list moves.
          </p>
        ) : (
          <>
            <p className="text-muted text-sm">
              {deals.length} listing{deals.length === 1 ? "" : "s"} under comp
            </p>
            <ul className="deal-list">
              {deals.map((d) => (
                <DealCard key={`${d.pokemon_card_image_id}::${d.card_type}`} deal={d} />
              ))}
            </ul>
          </>
        )}

        <p className="text-muted text-sm cd-section-note">
          Listing prices and sold comps are collected at different times and eBay listings
          can end at any moment — always check the live listing before buying. Condition,
          shipping, and seller reputation are not factored in.
        </p>
      </main>
    </div>
  );
}
