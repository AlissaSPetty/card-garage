/**
 * Presentational pricing panel — the hero sold/TCG price row plus the
 * per-finish Market Overview table and sold-freshness footnote.
 *
 * Shared between the authenticated CardDetailPage and the public SEO price
 * pages (POST-03): pure props, no Supabase reads, no session, no Realtime —
 * callers own all data fetching. Keep it that way; anything requiring auth or
 * a client-side subscription belongs in the caller.
 */
import type { TcgFinish } from "./tcgFinishScope";
import {
  soldCompFlagged,
  SOLD_COMP_FLAGGED_TITLE,
  soldSourceMeta,
  soldStaleness,
} from "./soldCompSource";
import { ebaySoldSearchUrl } from "./ebaySoldSearchUrl";

export type PricingCardInfo = {
  name: string;
  series: string | null;
  card_set: string | null;
  card_number: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
};

export type SoldCompDisplayRow = {
  card_type: string;
  average_price_cents: number | null;
  sample_size: number;
  updated_at: string;
  source: string | null;
  source_confidence: number | null;
  last_checked_at: string | null;
  last_verified_empty_at: string | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  most_recent_sold_price_cents: number | null;
  most_recent_sold_end_at: string | null;
};

export function fmtCents(cents: number | null): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toFixed(2)}`;
}

export function formatRelativeAgo(iso: string | null | undefined): string {
  if (iso == null || iso === "") return "—";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const sec = Math.round((Date.now() - then) / 1000);
  if (sec < 10) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 14) return `${d}d ago`;
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: d > 300 ? "numeric" : undefined,
  });
}

export function isSealedProduct(
  card: { card_number: string | null } | null | undefined,
): boolean {
  return !card?.card_number || !card.card_number.trim();
}

export type TcgFinishPrices = {
  market_cents: number | null;
  low_cents: number | null;
  high_cents: number | null;
  direct_cents: number | null;
};

function parseTcgFinishPrices(v: unknown): TcgFinishPrices | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const n = (k: string) => {
    const x = o[k];
    return typeof x === "number" && Number.isFinite(x) ? x : null;
  };
  return {
    market_cents: n("market_cents"),
    low_cents: n("low_cents"),
    high_cents: n("high_cents"),
    direct_cents: n("direct_cents"),
  };
}

export function tcgcsvPricesForFinish(
  raw: Record<string, unknown> | null | undefined,
  finish: TcgFinish,
): TcgFinishPrices | null {
  if (!raw) return null;
  const tryKeys: Record<TcgFinish, string[]> = {
    Normal: ["Normal", "normal"],
    Holo: ["Holofoil", "Holo", "holofoil"],
    "Reverse Holo": ["Reverse Holofoil", "Reverse Holo", "reverse holofoil"],
  };
  for (const key of tryKeys[finish]) {
    const d = parseTcgFinishPrices(raw[key]);
    if (
      d &&
      (d.market_cents != null ||
        d.low_cents != null ||
        d.high_cents != null ||
        d.direct_cents != null)
    ) {
      return d;
    }
  }
  return null;
}

export function tcgPrimaryCents(d: TcgFinishPrices | null): number | null {
  if (!d) return null;
  return d.market_cents ?? d.low_cents ?? d.direct_cents ?? null;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

export type CardPricingPanelProps = {
  card: PricingCardInfo | null;
  cardLoading: boolean;
  soldLoading: boolean;
  soldByFinish: Record<string, SoldCompDisplayRow>;
  activeFinishes: TcgFinish[];
  /** Finishes whose sold comp just changed (Realtime highlight); omit on public pages. */
  soldJustUpdated?: ReadonlySet<string>;
  /** Rendered between the hero price row and the Market Overview section. */
  children?: React.ReactNode;
};

export default function CardPricingPanel({
  card,
  cardLoading,
  soldLoading,
  soldByFinish,
  activeFinishes,
  soldJustUpdated = EMPTY_SET,
  children,
}: CardPricingPanelProps) {
  return (
    <>
      {/* ── Hero price row ───────────────────────────────────────────── */}
      {activeFinishes.length > 0 && (() => {
        const primaryFinish = activeFinishes[0];
        const soldRow = soldByFinish[primaryFinish];
        const tcgRaw = card?.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
        const tcgDetail = tcgcsvPricesForFinish(tcgRaw ?? null, primaryFinish);
        const tcgMktCents = tcgPrimaryCents(tcgDetail) ?? card?.tcgplayer_price_cents ?? null;
        const eBayAvg = soldRow?.average_price_cents ?? null;
        const deltaPct =
          eBayAvg != null && tcgMktCents != null && tcgMktCents > 0
            ? ((eBayAvg - tcgMktCents) / tcgMktCents) * 100
            : null;
        const trendingUp =
          soldRow?.most_recent_sold_price_cents != null && soldRow?.average_price_cents != null
            ? soldRow.most_recent_sold_price_cents >= soldRow.average_price_cents
            : null;
        const soldSearchUrl = card ? ebaySoldSearchUrl(card) : null;
        const soldSearchLink = soldSearchUrl && (
          <a
            className="cd-hero-ebay-link"
            href={soldSearchUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            View sold on eBay ↗
          </a>
        );
        if (isSealedProduct(card) && eBayAvg == null) {
          return (
            <div className="cd-hero-row">
              <div className="cd-hero-sold cd-hero-sold--sealed">
                <div className="cd-hero-sold-header">
                  <span className="cd-hero-sold-title">TCGplayer Market Price</span>
                  {soldSearchLink}
                </div>
                <div className="cd-hero-price">
                  {cardLoading ? (
                    <div className="skeleton-block" style={{ width: 120, height: 40, borderRadius: 6 }} />
                  ) : (
                    fmtCents(tcgMktCents)
                  )}
                </div>
                <div className="cd-hero-meta">
                  <span className="cd-hero-time text-muted">
                    Sold comps aren&apos;t tracked for sealed products yet.
                  </span>
                </div>
              </div>
            </div>
          );
        }
        return (
          <div className="cd-hero-row">
            <div className="cd-hero-sold">
              <div className="cd-hero-sold-header">
                <span className="cd-hero-sold-title">eBay Sold</span>
                <span className="cd-hero-ebay-badge">eBay</span>
                {soldSearchLink}
              </div>
              <div className="cd-hero-price">
                {soldLoading ? (
                  <div className="skeleton-block" style={{ width: 120, height: 40, borderRadius: 6 }} />
                ) : (
                  fmtCents(eBayAvg)
                )}
              </div>
              <div className="cd-hero-meta">
                {!soldLoading && deltaPct != null && (
                  <span className={`cd-hero-delta cd-hero-delta--${deltaPct >= 0 ? "up" : "down"}`}>
                    {deltaPct >= 0 ? "+" : ""}{deltaPct.toFixed(1)}% vs TCG
                  </span>
                )}
                {trendingUp != null && (
                  <span className={`cd-hero-trend-badge cd-hero-trend-badge--${trendingUp ? "up" : "down"}`}>
                    {trendingUp ? "↑ trending up" : "↓ trending down"}
                  </span>
                )}
                {!soldLoading && soldRow?.most_recent_sold_end_at && (
                  <span className="cd-hero-time">
                    {formatRelativeAgo(soldRow.most_recent_sold_end_at)}
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {children}

      {/* ── Market Overview ──────────────────────────────────────────── */}
      <div className="cd-section">
        <div className="cd-section-head">
          <h3>Market Overview</h3>
        </div>

        {cardLoading ? (
          <div style={{ padding: "0.75rem 1rem", display: "flex", flexDirection: "column", gap: 8 }}>
            {[0, 1].map((i) => (
              <div key={i} className="skeleton-block" style={{ height: 28, borderRadius: 5 }} />
            ))}
          </div>
        ) : activeFinishes.length === 0 ? (
          <p className="text-muted text-sm" style={{ padding: "0.75rem 1rem", margin: 0 }}>
            No TCGplayer prices for any finish — eBay pricing is not tracked for this card.
          </p>
        ) : (
          <>
            <table className="market-pricing-table cd-market-table">
              <thead>
                <tr>
                  <th scope="col">Finish</th>
                  <th scope="col" style={{ textAlign: "right" }}>eBay Sold</th>
                  <th scope="col" style={{ textAlign: "right" }}>TCG Mkt</th>
                  <th scope="col" style={{ textAlign: "right" }}>Low</th>
                  <th scope="col" style={{ textAlign: "right" }}>High</th>
                  <th scope="col" style={{ textAlign: "right" }}>Direct</th>
                </tr>
              </thead>
              <tbody>
                {activeFinishes.map((finish) => {
                  const soldRow = soldByFinish[finish];
                  const tcgRaw = card!.tcgplayer_prices_by_finish as Record<string, unknown> | null | undefined;
                  const tcgDetail = tcgcsvPricesForFinish(tcgRaw ?? null, finish);
                  const tcgSummary =
                    tcgPrimaryCents(tcgDetail) ??
                    (finish === "Normal" ? card!.tcgplayer_price_cents : null);
                  const sourceMeta = soldRow ? soldSourceMeta(soldRow.source, soldRow.source_confidence) : null;
                  const staleness = soldRow ? soldStaleness(soldRow.updated_at) : null;
                  // Same card-level baseline as admin_sold_comp_outliers /
                  // sold_comp_ratio_ok() so this always agrees with the admin panel.
                  const flagged = soldCompFlagged(soldRow?.average_price_cents, card!.tcgplayer_price_cents);
                  return (
                    <tr
                      key={finish}
                      className={soldJustUpdated.has(finish) ? "card-detail-row--just-updated" : undefined}
                    >
                      <td className="cd-finish-cell">{finish}</td>
                      <td className="tabular-nums" style={{ textAlign: "right" }}>
                        {soldLoading ? (
                          <div className="skeleton-block skeleton-block--cell" style={{ marginLeft: "auto" }} />
                        ) : soldRow && soldRow.sample_size > 0 ? (
                          <span>
                            <span
                              className={`sold-value sold-value--${staleness ?? "fresh"}${flagged ? " sold-value--flagged" : ""}`}
                              title={flagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                            >
                              {fmtCents(soldRow.average_price_cents)}
                            </span>
                            {sourceMeta && (
                              <span
                                className={`sold-source-badge sold-source-badge--${sourceMeta.variant}`}
                                title={sourceMeta.title}
                              >
                                {sourceMeta.label}
                              </span>
                            )}
                          </span>
                        ) : soldRow?.last_checked_at ? (
                          <span className="text-muted text-sm">Not individually sold</span>
                        ) : isSealedProduct(card) ? (
                          <span className="text-muted text-sm">Not tracked (sealed)</span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="tabular-nums" style={{ textAlign: "right" }}>{fmtCents(tcgSummary)}</td>
                      <td className="tabular-nums" style={{ textAlign: "right" }}>{fmtCents(tcgDetail?.low_cents ?? null)}</td>
                      <td className="tabular-nums" style={{ textAlign: "right" }}>{fmtCents(tcgDetail?.high_cents ?? null)}</td>
                      <td className="tabular-nums" style={{ textAlign: "right" }}>{fmtCents(tcgDetail?.direct_cents ?? null)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Sold as-of footnote */}
            {(() => {
              const soldRows = Object.values(soldByFinish);
              if (soldLoading) {
                return (
                  <div
                    className="skeleton-block skeleton-block--line-short"
                    style={{ margin: "0.5rem 1rem 0.75rem" }}
                  />
                );
              }
              if (!soldRows.length) {
                return (
                  <p className="text-muted text-sm" style={{ margin: "0.5rem 1rem 0.75rem" }}>
                    No sold comp data yet.
                  </p>
                );
              }
              const asOf = soldRows.reduce(
                (max, r) => (r.updated_at > max ? r.updated_at : max),
                soldRows[0].updated_at,
              );
              const lastChecked = soldRows.reduce<string>(
                (max, r) => (r.last_checked_at && r.last_checked_at > max ? r.last_checked_at : max),
                asOf,
              );
              const lastVerifiedEmpty = soldRows.reduce<string | null>(
                (max, r) =>
                  r.last_verified_empty_at && (!max || r.last_verified_empty_at > max)
                    ? r.last_verified_empty_at
                    : max,
                null,
              );
              const STALE_MS = 7 * 24 * 60 * 60 * 1000;
              const lastCheckedAgeMs = lastChecked
                ? Date.now() - new Date(lastChecked).getTime()
                : Infinity;
              const updatedAgeMs = Date.now() - new Date(asOf).getTime();
              if (lastCheckedAgeMs > STALE_MS && updatedAgeMs > STALE_MS) {
                return (
                  <p className="text-muted text-sm" style={{ margin: "0.5rem 1rem 0.75rem" }}>
                    Sold data as of{" "}
                    <time dateTime={asOf} title={asOf}>{formatRelativeAgo(asOf)}</time>
                    {" "}· last checked{" "}
                    <time dateTime={lastChecked} title={lastChecked}>{formatRelativeAgo(lastChecked)}</time>
                    {" "}· <span style={{ color: "var(--pk-red-700)" }}>not currently refreshing</span>
                  </p>
                );
              }
              const verifiedEmptyRecent =
                lastVerifiedEmpty &&
                Date.now() - new Date(lastVerifiedEmpty).getTime() < STALE_MS;
              return (
                <p className="text-muted text-sm" style={{ margin: "0.5rem 1rem 0.75rem" }}>
                  Sold as of{" "}
                  <time dateTime={asOf} title={asOf}>{formatRelativeAgo(asOf)}</time>
                  {verifiedEmptyRecent && lastVerifiedEmpty ? (
                    <>
                      {" "}· verified no new sales as of{" "}
                      <time dateTime={lastVerifiedEmpty} title={lastVerifiedEmpty}>
                        {formatRelativeAgo(lastVerifiedEmpty)}
                      </time>
                    </>
                  ) : lastChecked > asOf ? (
                    <>
                      {" "}· last checked{" "}
                      <time dateTime={lastChecked} title={lastChecked}>
                        {formatRelativeAgo(lastChecked)}
                      </time>
                      , no newer sales found
                    </>
                  ) : null}.
                </p>
              );
            })()}
          </>
        )}
      </div>
    </>
  );
}
