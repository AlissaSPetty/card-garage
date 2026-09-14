import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { TcgFinish } from "./tcgFinishScope";
import { fmtCents, formatRelativeAgo } from "./priceFormat";
import { allLinkedBinSamples, type BinObservationRow, type BinRow } from "./binListing";
import MarkSoldControl from "./MarkSoldControl";

export type ActiveListingsPanelProps = {
  binLoading: boolean;
  binShowSkeleton: boolean;
  binShowOverlay: boolean;
  binError: string | null;
  fetchedMeta: { fetchedAt: string | null; cached: boolean } | null;
  cachedNotice: string | null;
  sessionUserId: string | undefined;
  /** Full session — threaded to MarkSoldControl, which needs it (not just the
   *  user id) to decide logged-out vs. mutate. */
  session: Session | null;
  signInHref: string;
  /** The card this panel's listings belong to — MarkSoldControl needs it to
   *  route the confirmed sale to the right card. */
  cardId: string;
  activeFinishes: TcgFinish[];
  binObservations: BinObservationRow[];
  binByFinish: Record<string, BinRow>;
  onRetry: () => void;
};

/** "Active eBay Listings" section — flat list of linked BIN samples across
 *  active finishes, with skeleton/error/stale-while-revalidate states. */
export default function ActiveListingsPanel({
  binLoading,
  binShowSkeleton,
  binShowOverlay,
  binError,
  fetchedMeta,
  cachedNotice,
  sessionUserId,
  session,
  signInHref,
  cardId,
  activeFinishes,
  binObservations,
  binByFinish,
  onRetry,
}: ActiveListingsPanelProps) {
  return (
    <div className="cd-section" aria-busy={binLoading || undefined}>
      <div className="cd-section-head">
        <h3>Active eBay Listings</h3>
        {!binLoading && fetchedMeta && (() => {
          const count = allLinkedBinSamples(activeFinishes, binObservations, binByFinish).length;
          return <span className="text-muted text-sm">{count} listing{count !== 1 ? "s" : ""}</span>;
        })()}
      </div>

      {/* Affiliate/sponsored disclosure (handoff §8): the "View on eBay" links
          are the eBay Partner Network affiliate surface, so every visitor must
          see that these are sponsored links and where the data comes from. */}
      <p className="text-muted text-sm cd-bin-disclosure">
        Sponsored · affiliate links — prices and availability come from eBay
        {fetchedMeta?.fetchedAt ? `, checked ${formatRelativeAgo(fetchedMeta.fetchedAt)}` : ""}.
      </p>

      {binShowSkeleton && (
        <p className="text-muted text-sm cd-section-body-pad" aria-live="polite">
          Fetching Buy It Now listings from eBay…
        </p>
      )}

      {!binShowSkeleton && binError && (
        <p className="error cd-section-body-pad">
          {binError}{" "}
          <button type="button" className="secondary" onClick={onRetry}>
            Retry
          </button>
        </p>
      )}

      {!sessionUserId && !binShowSkeleton && !fetchedMeta && !binError && (
        <p className="text-muted text-sm cd-section-body-pad">
          No stored listings yet.{" "}
          <Link to={signInHref} className="header-nav-link">
            Sign in →
          </Link>{" "}
          to fetch live listings from eBay.
        </p>
      )}

      {!binShowSkeleton && fetchedMeta && (
        <div className="card-detail-section-busy-wrap">
          {binShowOverlay && (
            <div className="card-detail-section-busy-overlay" aria-live="polite" role="status">
              <div className="card-detail-refresh-spinner" aria-hidden />
              <span className="card-detail-section-busy-label">Updating listings…</span>
            </div>
          )}
          {cachedNotice && (
            <p className="text-muted text-sm cd-cached-notice" role="status">
              {cachedNotice}
            </p>
          )}
          {activeFinishes.length === 0 ? (
            <p className="text-muted text-sm cd-section-body-pad">
              No TCGplayer-priced finishes — Buy It Now listings are not fetched for this card.
            </p>
          ) : (() => {
            const samples = allLinkedBinSamples(activeFinishes, binObservations, binByFinish);
            return samples.length === 0 ? (
              <p className="text-muted text-sm cd-section-body-pad">No active listings found.</p>
            ) : (
              <div className="cd-bin-list">
                {samples.map((s, idx) => (
                  <div key={`${s.href}-${idx}`} className="cd-bin-row">
                    <div className="cd-bin-row-left">
                      <span className="cd-bin-row-title">{s.title}</span>
                      <span className="cd-bin-row-sub">{s.finish}</span>
                    </div>
                    <div className="cd-bin-row-right">
                      <span className="cd-bin-row-price">{fmtCents(s.price_cents)}</span>
                      <a href={s.href} target="_blank" rel="noopener noreferrer" className="cd-bin-row-link">
                        View on eBay →
                      </a>
                      <MarkSoldControl
                        cardId={cardId}
                        cardType={s.finish}
                        ebayItemId={s.ebay_item_id}
                        binPriceCents={s.price_cents}
                        session={session}
                        variant="inline"
                      />
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
          <p className="text-muted text-sm cd-bin-asof">
            As of {fetchedMeta.fetchedAt ? formatRelativeAgo(fetchedMeta.fetchedAt) : "—"}
          </p>
        </div>
      )}
    </div>
  );
}
