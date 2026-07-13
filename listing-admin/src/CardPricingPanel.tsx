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
  soldCompFlaggedForFinish,
  SOLD_COMP_FLAGGED_TITLE,
  soldSourceMeta,
  soldSourceTooltip,
  soldStaleness,
  soldTrustFor,
} from "./soldCompSource";
import SoldTrustMeter from "./SoldTrustMeter";
import { ebaySoldSearchUrl } from "./ebaySoldSearchUrl";
import { fmtCents, formatRelativeAgo } from "./priceFormat";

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

// Moved to priceFormat.ts; re-exported here so existing importers keep working.
export { fmtCents, formatRelativeAgo } from "./priceFormat";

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
  /** Rendered below the Market Overview section. */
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
  const soldSearchUrl = card ? ebaySoldSearchUrl(card) : null;

  return (
    <>
      {/* ── Market Overview ──────────────────────────────────────────── */}
      <div className="cd-section">
        <div className="cd-section-head">
          <h3>Market Overview</h3>
          {soldSearchUrl && (
            <a
              className="cd-sold-ebay-link"
              href={soldSearchUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              View sold on eBay ↗
            </a>
          )}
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
            <div className="cd-market-table-wrap">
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
                  // Same per-finish baseline as admin_sold_comp_outliers /
                  // sold_comp_ratio_ok() so this agrees with the admin panel.
                  const flagged = soldCompFlaggedForFinish(soldRow?.average_price_cents, finish, card);
                  const trust = soldRow ? soldTrustFor(soldRow, finish, card) : null;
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
                              className={`sold-value cd-market-price-value sold-value--${staleness ?? "fresh"}${flagged ? " sold-value--flagged" : ""}`}
                              title={flagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                            >
                              {fmtCents(soldRow.average_price_cents)}
                            </span>
                            {sourceMeta && (
                              <span
                                className={`sold-source-badge sold-source-badge--${sourceMeta.variant}`}
                                title={
                                  flagged
                                    ? SOLD_COMP_FLAGGED_TITLE
                                    : soldSourceTooltip(soldRow.source, soldRow.source_confidence, soldRow.sample_size)
                                }
                              >
                                {sourceMeta.label}
                              </span>
                            )}
                            {trust && <SoldTrustMeter assessment={trust.assessment} receipt={trust.receipt} />}
                          </span>
                        ) : soldRow?.last_checked_at ? (
                          <span className="text-muted text-sm">Not individually sold</span>
                        ) : isSealedProduct(card) ? (
                          <span className="text-muted text-sm">Not tracked (sealed)</span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="tabular-nums cd-market-price-value" style={{ textAlign: "right" }}>{fmtCents(tcgSummary)}</td>
                      <td className="tabular-nums cd-market-price-value" style={{ textAlign: "right" }}>{fmtCents(tcgDetail?.low_cents ?? null)}</td>
                      <td className="tabular-nums cd-market-price-value" style={{ textAlign: "right" }}>{fmtCents(tcgDetail?.high_cents ?? null)}</td>
                      <td className="tabular-nums cd-market-price-value" style={{ textAlign: "right" }}>{fmtCents(tcgDetail?.direct_cents ?? null)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>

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

      {children}
    </>
  );
}
