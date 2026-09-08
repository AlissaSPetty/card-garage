import { SkeletonRows, SkeletonSection } from "./CollectionPrimitives";
import type { ScopeMode } from "./collectionMetrics";

/**
 * CollectionSkeleton.tsx — the whole page in its loading state.
 *
 * Every module here depends on the valuation query, so until it lands NONE of
 * them can say anything true. The previous behaviour rendered them all against
 * an empty `lines` array, which is worse than a wait: a hero reading $0, a
 * donut saying "Nothing to break down yet" and a watchlist saying "no alerts"
 * are all confident claims about a collection nobody has read yet.
 *
 * The skeleton mirrors the real layout — same rows, same 50/50 splits, same
 * order — so nothing jumps when the data arrives. That includes the module
 * SET: the sealed scope swaps several modules out, and a skeleton showing
 * "Sell or grade" and "Set completion" before rendering neither would jump.
 *
 * Flagged pending design review, like the other three undesigned states.
 */
export default function CollectionSkeleton({ scope = "all" }: { scope?: ScopeMode }) {
  if (scope === "sealed") return <SealedSkeleton />;
  return (
    <div className="cg-cd-body" aria-busy="true" aria-label="Loading your collection">
      <div className="cg-cd-topband">
        <div className="cg-cd-hero">
          <div className="cg-cd-hero-value">
            <SkeletonRows count={3} />
          </div>
          <div className="cg-cd-hero-chart">
            <SkeletonRows count={3} />
          </div>
        </div>
      </div>

      <SkeletonSection title="Value confidence" rows={2} />

      <div className="cg-cd-pair">
        <SkeletonSection title="Where value sits" rows={4} />
        {/* All mixes singles and sealed, so the ranked module is "holdings"
            there; only the Singles scope is purely cards (mirrors the live
            title in CollectionPage). */}
        <SkeletonSection
          title={scope === "all" ? "Highest-value holdings" : "Highest-value cards"}
          rows={5}
        />
      </div>

      <div className="cg-cd-breakdowns">
        <SkeletonSection title="Highest-value series" rows={5} tone="raised" />
        <SkeletonSection title="Highest-value sets" rows={5} tone="raised" />
      </div>

      <div className="cg-cd-pair">
        <SkeletonSection title="Movers today" rows={5} tone="raised" />
        <SkeletonSection title="Alerts & watchlist" rows={5} tone="raised" />
      </div>

      <SkeletonSection title="Sell or grade" rows={5} />
      <SkeletonSection title="Set completion" rows={4} />

      {/* The holdings panel has no padding of its own (its bar and rows supply
          it), so the skeleton borrows a section's shell instead. */}
      <SkeletonSection title="Holdings" rows={6} />
    </div>
  );
}

/** The sealed module stack: no grading, no set completion, plus Held longest. */
function SealedSkeleton() {
  return (
    <div className="cg-cd-body" aria-busy="true" aria-label="Loading your sealed products">
      <div className="cg-cd-topband">
        <div className="cg-cd-hero">
          <div className="cg-cd-hero-value">
            <SkeletonRows count={3} />
          </div>
          <div className="cg-cd-hero-chart">
            <SkeletonRows count={3} />
          </div>
        </div>
      </div>

      <SkeletonSection title="Value confidence" rows={2} />

      <div className="cg-cd-pair">
        <SkeletonSection title="Where value sits" rows={4} />
        <SkeletonSection title="Highest-value products" rows={4} />
      </div>

      <div className="cg-cd-breakdowns">
        <SkeletonSection title="Value by product line" rows={5} tone="raised" />
      </div>

      <div className="cg-cd-pair">
        <SkeletonSection title="Movers today" rows={5} tone="raised" />
        <SkeletonSection title="Held longest" rows={5} tone="raised" />
      </div>

      <SkeletonSection title="Alerts & watchlist" rows={5} />
      <SkeletonSection title="Sealed holdings" rows={6} />
    </div>
  );
}
