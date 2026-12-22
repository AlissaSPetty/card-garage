/**
 * Presentational pricing panel — the hero sold/TCG price row plus the
 * per-finish Market Overview table and sold-freshness footnote.
 *
 * Shared between the authenticated CardDetailPage and the public SEO price
 * pages (POST-03): pure props, no Supabase reads, no session, no Realtime —
 * callers own all data fetching. Keep it that way; anything requiring auth or
 * a client-side subscription belongs in the caller.
 */
import { isSingleCard, type CatalogKindRow } from "./catalogKind";
import { useState } from "react";
import type { TcgFinish } from "./tcgFinishScope";
import {
  soldCompFlaggedForFinish,
  SOLD_COMP_FLAGGED_TITLE,
  soldSourceMeta,
  soldSourceTooltip,
  soldStaleness,
  soldTrustFor,
  soldCompAnyCondition,
  soldCompConditionGapHeadlinesTcg,
  type SoldTrustTier,
} from "./soldCompSource";
import SoldTrustMeter from "./SoldTrustMeter";
import AnyConditionNote from "./AnyConditionNote";
import { tcgPrimaryBasis, tcgPriceBasisBadge } from "./tcgPriceBasis";
import {
  priceDiscoveryDay,
  priceDiscoveryPhase,
  priceDiscoveryBadge,
  soldHeadlineFor,
  inPriceDiscoveryWindow,
  releaseMovementPhrase,
} from "./priceDiscovery";
import { ebaySoldSearchUrl } from "./ebaySoldSearchUrl";
import { fmtCents, formatRelativeAgo } from "./priceFormat";
import { soldRangeLabel, isThinSoldSample } from "./soldRange";
import { timeAgo } from "./timeAgo";

export type PricingCardInfo = {
  name: string;
  series: string | null;
  card_set: string | null;
  card_number: string | null;
  /**
   * TCGplayer rarity — with a blank card_number it separates an unnumbered
   * single (Victory Medal, Jumbo promo) from sealed product (isSealedProduct).
   * Optional so existing callers compile; absent = blank (treated as sealed).
   */
  rarity?: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
  /**
   * The set's release date, for the price-discovery chip / phase
   * (`priceDiscovery.ts`). Optional so existing callers compile; absent simply
   * means no chip — the standing silence-on-unknown convention.
   */
  set_release_date?: string | null;
  /** ISO timestamp of the last TCGplayer price sync for this card. */
  updated_at?: string | null;
};

export type SoldCompDisplayRow = {
  card_type: string;
  average_price_cents: number | null;
  /** NULL = the source publishes no count (PriceCharting); 0 = verified empty. */
  sample_size: number | null;
  updated_at: string;
  source: string | null;
  source_confidence: number | null;
  last_checked_at: string | null;
  last_verified_empty_at: string | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  most_recent_sold_price_cents: number | null;
  most_recent_sold_end_at: string | null;
  /**
   * market_sold_comps.launch_week_included (20261104000000): the observed comp
   * still holds presale / launch-week sales (not enough later sales yet).
   * Optional — the public-pages read does not select it, and absent = no note.
   */
  launch_week_included?: boolean | null;
};

// Moved to priceFormat.ts; re-exported here so existing importers keep working.
export { fmtCents, formatRelativeAgo } from "./priceFormat";

/**
 * Sealed product = NOT a single (catalogKind.ts isSingleCard, the client mirror
 * of SQL catalog_is_single). A blank card_number alone is not enough since
 * 20261116000000: unnumbered cards (Victory Medals, Jumbo promos, World
 * Championship deck cards) carry a rarity and are singles.
 */
export function isSealedProduct(card: CatalogKindRow | null | undefined): boolean {
  return !card || !isSingleCard(card);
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

type TcgMode = "market" | "low" | "high" | "direct";

const TCG_MODES: ReadonlyArray<{ mode: TcgMode; label: string }> = [
  { mode: "market", label: "Market" },
  { mode: "low", label: "Low" },
  { mode: "high", label: "High" },
  { mode: "direct", label: "Direct" },
];

function tcgModeCents(d: TcgFinishPrices | null, fallback: number | null, mode: TcgMode): number | null {
  if (mode === "market") return fallback;
  if (mode === "low") return d?.low_cents ?? null;
  if (mode === "high") return d?.high_cents ?? null;
  return d?.direct_cents ?? null;
}

/** "today" / "1 day ago" / "N days ago" — the eBay Sold last-sale headline's caption (A.1). */
function daysAgoPhrase(days: number): string {
  if (days <= 0) return "today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

/** Worst tier across every finish with a sold value — a single card can't
 *  read as "high confidence" overall if any of its finishes is shaky. */
function overallConfidenceTier(tiers: SoldTrustTier[]): SoldTrustTier | null {
  if (tiers.length === 0) return null;
  if (tiers.includes("low")) return "low";
  if (tiers.includes("medium")) return "medium";
  return "high";
}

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
  /**
   * Release-week reference TCG price per finish (`useReleaseMovement`), for
   * the "Down N% since release week" line (price-discovery plan A.3). Passed
   * in rather than fetched here: this component is shared with the
   * public-pages build, which must not pull in Supabase. Omit to show no line.
   */
  releaseReferenceByFinish?: Readonly<Record<string, number>>;
};

export default function CardPricingPanel({
  card,
  cardLoading,
  soldLoading,
  soldByFinish,
  activeFinishes,
  soldJustUpdated = EMPTY_SET,
  children,
  releaseReferenceByFinish,
}: CardPricingPanelProps) {
  const soldSearchUrl = card ? ebaySoldSearchUrl(card) : null;
  const [tcgModeByFinish, setTcgModeByFinish] = useState<Record<string, TcgMode>>({});

  // Price-discovery phase (A.2) is a CARD property, not a per-finish one — one
  // chip in the section head, not one per finish. "Asking" (tcgPriceBasisBadge
  // below) stays per finish, since that basis genuinely varies by finish.
  const discoveryPhase = card
    ? priceDiscoveryPhase(card.set_release_date, isSealedProduct(card))
    : "null";
  const discoveryDay = card ? priceDiscoveryDay(card.set_release_date) : null;
  const discoveryBadge = priceDiscoveryBadge(discoveryPhase, discoveryDay);

  // Overall confidence meter (section header) — worst tier across every
  // finish with a sold value, so a card can't read "high confidence" overall
  // when one of its finishes is shaky.
  const trustTiers: SoldTrustTier[] = [];
  for (const finish of activeFinishes) {
    const row = soldByFinish[finish];
    // sample_size 0 = verified-empty placeholder (no value to rate). NULL means
    // the source publishes no count but the price is real — rate it.
    if (row && row.sample_size !== 0) {
      trustTiers.push(soldTrustFor(row, finish, card).assessment.tier);
    }
  }
  const overallTier = overallConfidenceTier(trustTiers);
  const freshestSoldAt = Object.values(soldByFinish).reduce<string | null>(
    (max, r) => (!max || r.updated_at > max ? r.updated_at : max),
    null,
  );

  return (
    <>
      {/* ── Market Overview ──────────────────────────────────────────── */}
      <div className="cd-section">
        <div className="cd-section-head">
          <h3>Market Overview</h3>
          <div className="cd-section-head-right">
            {discoveryBadge && (
              <span
                className="sold-source-badge sold-source-badge--neutral"
                title={discoveryBadge.title}
              >
                {discoveryBadge.label}
              </span>
            )}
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
            <div className="cd-price-source-list">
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
                const flagged = soldCompFlaggedForFinish(
                  soldRow?.average_price_cents,
                  finish,
                  card,
                  soldRow ? { source: soldRow.source, sampleSize: soldRow.sample_size } : undefined,
                );
                const trust = soldRow ? soldTrustFor(soldRow, finish, card) : null;
                const tcgMode = tcgModeByFinish[finish] ?? "market";
                const tcgValueCents = tcgModeCents(tcgDetail, tcgSummary, tcgMode);
                // A.3: movement since release, against the market-mode price
                // (the card's primary number) regardless of the selected tab,
                // so the line doesn't change meaning when the reader clicks
                // Low/High. In window only; null on presale / day 0.
                const releaseMovement = inPriceDiscoveryWindow(discoveryPhase)
                  ? releaseMovementPhrase(
                      releaseReferenceByFinish?.[finish] ?? null,
                      tcgModeCents(tcgDetail, tcgSummary, "market"),
                      discoveryDay,
                      (c) => fmtCents(c),
                    )
                  : null;
                const justUpdated = soldJustUpdated.has(finish);
                // Only relevant on the default "Market" tab — Low/High/Direct
                // are explicit user choices already labeled by the tab itself.
                // The price-discovery chip is NOT repeated per finish here —
                // it is a card property, shown once in the section head above
                // (A.2). Only the per-finish "Asking" badge lives here.
                const tcgBasisBadges =
                  tcgValueCents != null
                    ? [tcgPriceBasisBadge(tcgMode === "market" && tcgDetail ? tcgPrimaryBasis(tcgDetail) : null)].filter(
                        (b): b is NonNullable<typeof b> => b != null,
                      )
                    : [];
                // eBay Sold headline (A.1): in a price-discovery phase, lead
                // with the most recent dated sale when it's recent enough,
                // rather than the 90-day average.
                const soldHeadline = soldRow
                  ? soldHeadlineFor(
                      {
                        average_price_cents: soldRow.average_price_cents,
                        sample_size: soldRow.sample_size,
                        source: soldRow.source,
                        most_recent_sold_price_cents: soldRow.most_recent_sold_price_cents,
                        most_recent_sold_end_at: soldRow.most_recent_sold_end_at,
                      },
                      discoveryPhase,
                    )
                  : { kind: "default" as const };
                const soldHeadlineCents =
                  soldHeadline.kind === "default" ? soldRow?.average_price_cents ?? null : soldHeadline.cents;
                const hasSoldValue = !!soldRow && soldRow.sample_size !== 0;
                const anyCondition = hasSoldValue && soldCompAnyCondition(soldRow!.source, card);
                const tcgFirst =
                  hasSoldValue &&
                  soldCompConditionGapHeadlinesTcg(soldRow!.average_price_cents, soldRow!.source, finish, card);

                // eBay Sold card. Condition gap (20261109000000, option c):
                // (a) a PriceCharting value on a pre-2014 card carries an
                // "any condition" note; (b) when that value also sits well
                // below its own finish's TCG market (corroboration low-side
                // near / uncorroborated) the TCGplayer card is rendered FIRST
                // (DOM order, so screen readers agree) and this one second.
                const soldCard = (
                  <div
                    className={`cd-price-source-card${justUpdated ? " cd-price-source-card--just-updated" : ""}${tcgFirst ? " cd-price-source-card--secondary" : ""}`}
                  >
                    <div className="cd-price-source-head">
                      <span className="cd-price-source-name">eBay Sold</span>
                      {sourceMeta && soldRow && soldRow.sample_size !== 0 && (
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
                    </div>
                    {soldLoading ? (
                      <div className="skeleton-block skeleton-block--cell" style={{ marginTop: 6 }} />
                    ) : soldRow && soldRow.sample_size !== 0 ? (
                      <>
                        <div className="cd-price-source-value-row">
                          <span
                            className={`sold-value cd-market-price-value sold-value--${staleness ?? "fresh"}${flagged ? " sold-value--flagged" : ""}`}
                            title={flagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                          >
                            {fmtCents(soldHeadlineCents)}
                            {soldHeadline.kind === "last_sale" && (
                              <span className="cd-price-source-last-sale-tag">
                                {" · last sale, "}
                                {daysAgoPhrase(soldHeadline.daysAgo)}
                              </span>
                            )}
                          </span>
                          {anyCondition && <AnyConditionNote />}
                          {trust && <SoldTrustMeter assessment={trust.assessment} receipt={trust.receipt} />}
                        </div>
                        {tcgFirst && (
                          <div className="cd-price-source-sub" data-testid="cd-sold-secondary-note">
                            Below TCGplayer's near-mint price — TCGplayer shown first
                          </div>
                        )}
                        {(() => {
                          const rangeLabel = soldRangeLabel(soldRow.min_price_cents, soldRow.max_price_cents, soldRow.sample_size);
                          return rangeLabel ? (
                            <div className="cd-price-source-range">
                              Range: {rangeLabel}
                            </div>
                          ) : null;
                        })()}
                        <div className="cd-price-source-sub">
                          {soldHeadline.kind === "last_sale" ? (
                            // A.1: the average is demoted to a labelled
                            // second line — the headline above is the
                            // most recent dated sale, not the 90-day
                            // median, while the card is in a
                            // price-discovery phase.
                            <>
                              Median {fmtCents(soldHeadline.medianCents)}
                              {soldHeadline.sampleSize != null && (
                                <>
                                  {" · "}
                                  {soldHeadline.sampleSize} sale{soldHeadline.sampleSize === 1 ? "" : "s"} (90 days)
                                </>
                              )}
                            </>
                          ) : soldHeadline.kind === "undated_pricecharting" ? (
                            // PriceCharting publishes one current
                            // aggregate with no date — label why there's
                            // no "last sale" line rather than implying one.
                            <>
                              {formatRelativeAgo(soldRow.updated_at)}
                              {" · PriceCharting aggregate — can't be split by date"}
                            </>
                          ) : (
                            <>
                              {formatRelativeAgo(soldRow.updated_at)}
                              {/* No count is published for every source (PriceCharting
                                  returns a bare aggregate) — print nothing rather
                                  than "0 verified sales" under a real price. */}
                              {soldRow.sample_size != null && (
                                <>
                                  {" · "}
                                  <span className="cd-price-source-sample-count">
                                    {soldRow.sample_size} verified sale{soldRow.sample_size === 1 ? "" : "s"}
                                  </span>
                                  {isThinSoldSample(soldRow.sample_size) && (
                                    <span className="sold-thin-note"> · thin</span>
                                  )}
                                </>
                              )}
                            </>
                          )}
                        </div>
                        {soldRow.launch_week_included === true && (
                          <div
                            className="cd-price-source-sub text-muted"
                            title="Not enough sales since launch week yet to leave the launch-week ones out — early sales often run well above where prices settle."
                          >
                            Includes launch-week sales
                          </div>
                        )}
                      </>
                    ) : soldRow?.last_checked_at ? (
                      <span className="text-muted text-sm">Not individually sold</span>
                    ) : isSealedProduct(card) ? (
                      // Sealed became sold-comp-eligible 2026-07-25
                      // (20260923010000) — it is queued catalog-wide, so a
                      // sealed product with no row yet is simply awaiting
                      // its first sweep, not permanently untracked.
                      <span className="text-muted text-sm">Not checked yet</span>
                    ) : (
                      <span className="cd-price-source-value-row">—</span>
                    )}
                  </div>
                );

                // TCGplayer card.
                const tcgCard = (
                  <div className="cd-price-source-card">
                    <div className="cd-price-source-head">
                      <span className="cd-price-source-name">TCGplayer</span>
                      {tcgBasisBadges.map((b) => (
                        <span key={b.label} className="sold-source-badge sold-source-badge--estimate" title={b.title}>
                          {b.label}
                        </span>
                      ))}
                    </div>
                    <div className="cd-price-source-value-row">
                      <span className="cd-market-price-value">{fmtCents(tcgValueCents)}</span>
                    </div>
                    {releaseMovement && (
                      <div className="cd-price-source-sub cd-release-movement">{releaseMovement}</div>
                    )}
                    <div className="cd-tcg-mode-tabs" role="group" aria-label={`TCGplayer price mode for ${finish}`}>
                      {TCG_MODES.map(({ mode, label }) => (
                        <button
                          key={mode}
                          type="button"
                          className={`cd-tcg-mode-tab${tcgMode === mode ? " cd-tcg-mode-tab--active" : ""}`}
                          onClick={() => setTcgModeByFinish((prev) => ({ ...prev, [finish]: mode }))}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {card?.updated_at && (
                      <span className="tcg-last-synced">
                        Prices updated nightly · synced {timeAgo(card.updated_at)}
                      </span>
                    )}
                  </div>
                );

                return (
                  <div key={finish} className="cd-price-finish-block">
                    {activeFinishes.length > 1 && (
                      <div className="cd-price-finish-label">{finish}</div>
                    )}
                    <div
                      className={`cd-price-source-cards${tcgFirst ? " cd-price-source-cards--tcg-first" : ""}`}
                      data-testid={tcgFirst ? "cd-price-tcg-first" : undefined}
                    >
                      {tcgFirst ? (
                        <>
                          {tcgCard}
                          {soldCard}
                        </>
                      ) : (
                        <>
                          {soldCard}
                          {tcgCard}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {(freshestSoldAt || overallTier) && (
              <div className="cd-price-sources-meta cd-price-sources-meta--footer">
                {freshestSoldAt && (
                  <span className="cd-price-sources-refreshed">
                    refreshed {formatRelativeAgo(freshestSoldAt)}
                  </span>
                )}
                {overallTier && (
                  <span
                    className="cd-confidence-meter"
                    title="Confidence reflects the sold-price source's reliability, sample size, and freshness — low confidence means treat the value as a rough estimate."
                  >
                    <span className="cd-confidence-bar cd-confidence-bar--1 cd-confidence-bar--on" />
                    <span className={`cd-confidence-bar cd-confidence-bar--2${overallTier !== "low" ? " cd-confidence-bar--on" : ""}`} />
                    <span className={`cd-confidence-bar cd-confidence-bar--3${overallTier === "high" ? " cd-confidence-bar--on" : ""}`} />
                    <span className="cd-confidence-label">{overallTier} confidence</span>
                  </span>
                )}
              </div>
            )}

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
