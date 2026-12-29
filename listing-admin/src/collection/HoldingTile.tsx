import type { ReactNode } from "react";
import type { PortfolioLine } from "../usePortfolioValuation";
import { setDisplayName } from "../setKinds";
import { useCardDetailPrefetch } from "../useCardDetailPrefetch";
import { tilePrice } from "../ProductTile";
import { BoxTile, CardTile, Delta, cx } from "../ui";
import { isGraded } from "./collectionMetrics";
import { lineName, lineVersion, priceCaveat, type HoldingChange } from "./collectionView";

/** One thing you own: a version or a grade is its own tile. */
export default function HoldingTile({
  line,
  change,
  showSet = false,
  inSet = false,
  showVersion = true,
  showPrice = true,
  sub,
  action,
}: {
  line: PortfolioLine;
  change?: HoldingChange | null;
  showSet?: boolean;
  /** Under its set's heading: the set's name is left out. */
  inSet?: boolean;
  showVersion?: boolean;
  showPrice?: boolean;
  sub?: ReactNode;
  /** Sits on the picture, e.g. a Stepper. */
  action?: ReactNode;
}) {
  const { prefetchCardDetail, cancelPrefetchCardDetail } = useCardDetailPrefetch();
  const graded = isGraded(line);
  const caveat = showPrice ? priceCaveat(line) : null;
  const version = lineVersion(line);
  const Tile = line.isSealed ? BoxTile : CardTile;
  const lines = [
    graded ? (
      <span className="co-grade">{version}</span>
    ) : showVersion && !line.onlyVersion ? (
      version
    ) : null,
    showSet && !line.isSealed && line.cardSet ? setDisplayName(line.cardSet) : null,
    sub,
  ].filter((x) => x != null);
  return (
    <div className={cx("co-tile", graded && "co-tile--slab")}>
      <Tile
        name={lineName(line, inSet)}
        imageUrl={line.imageUrl}
        seed={line.cardId}
        to={`/card/${line.cardId}`}
        linkProps={{
          onMouseEnter: () => prefetchCardDetail(line.cardId),
          onMouseLeave: () => cancelPrefetchCardDetail(line.cardId),
          onFocus: () => prefetchCardDetail(line.cardId),
        }}
        quantity={line.quantity}
        sub={
          lines.length > 0
            ? lines.map((x, i) => (
                <span key={i} className="co-line">
                  {x}
                </span>
              ))
            : undefined
        }
        price={
          !showPrice ? undefined : line.unitValueCents == null ? (
            <span className="co-quiet">No price yet</span>
          ) : (
            tilePrice(line.lineTotalCents)
          )
        }
        extra={
          change || caveat ? (
            <>
              {change && (
                <span className="co-line">
                  <Delta cents={change.cents} short />
                </span>
              )}
              {caveat && <span className="co-line co-quiet">{caveat}</span>}
            </>
          ) : undefined
        }
        action={action}
      />
    </div>
  );
}
