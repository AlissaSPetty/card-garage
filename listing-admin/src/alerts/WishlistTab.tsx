import { Link } from "react-router-dom";
import type { useCreateAlert, useDeleteAlert } from "../useAlerts";
import { EmptyNote, SkeletonRows } from "../collection/CollectionPrimitives";
import AlertsTable from "./AlertsTable";
import { rowMatchesQuery, type AlertChip, type AlertRow } from "./alertsModel";
import { useWishlistData } from "./useWishlistData";

/**
 * "Wishlist" tab of the Price Alerts page — the user's watchlist (the
 * card-detail ☆ / `watchlist` table). Every watched card is a row in the same
 * table the ALL tab uses, so adding a price alert is one inline "+ ADD" away;
 * a watched card that already has alerts shows them as chips.
 *
 * Reuses `AlertsTable`, so removal goes through the page's shared remove-last
 * confirm via `onRequestRemove`, and creation obeys the account alert cap.
 */

type Props = {
  userId: string;
  query: string;
  createAlert: ReturnType<typeof useCreateAlert>;
  deleteAlert: ReturnType<typeof useDeleteAlert>;
  atCap: boolean;
  onRequestRemove: (chip: AlertChip, row: AlertRow) => void;
  watchedIds?: ReadonlySet<string>;
  onToggleWatch?: (cardId: string, watched: boolean) => void;
};

export default function WishlistTab({
  userId,
  query,
  createAlert,
  deleteAlert,
  atCap,
  onRequestRemove,
  watchedIds,
  onToggleWatch,
}: Props) {
  const data = useWishlistData(userId);

  const match = (rows: AlertRow[]) => rows.filter((r) => rowMatchesQuery(r, query));
  const singles = match(data.singles);
  const sealed = match(data.sealed);

  if (data.isLoading && data.watchedCount === 0) {
    return (
      <div className="cg-cd-section cg-cd-section--raised">
        <div className="cg-cd-section-head"><h2 className="cg-cd-eyebrow">Wishlist</h2></div>
        <SkeletonRows count={5} />
      </div>
    );
  }

  if (data.error) {
    return (
      <div className="cg-cd-section cg-cd-section--raised">
        <EmptyNote>Couldn&apos;t load your wishlist. Refresh to try again.</EmptyNote>
      </div>
    );
  }

  if (data.watchedCount === 0) {
    return (
      <div className="cg-cd-section cg-cd-section--raised cg-cd-alert-empty">
        <h2 className="cg-cd-alert-empty-title">Nothing on your wishlist yet</h2>
        <p className="cg-cd-alert-empty-copy">
          Tap the ☆ on any card&apos;s{" "}
          <Link to="/" className="cg-cd-foot-link">detail page</Link> to add it here, then set a price
          alert without leaving this page.
        </p>
      </div>
    );
  }

  return (
    <>
      {singles.length > 0 && (
        <AlertsTable
          title="Single cards"
          countMeta={wishlistMeta(singles, "card")}
          rows={singles}
          createAlert={createAlert}
          deleteAlert={deleteAlert}
          costBasisByKey={data.costBasisByKey}
          atCap={atCap}
          onRequestRemove={onRequestRemove}
          watchedIds={watchedIds}
          onToggleWatch={onToggleWatch}
        />
      )}
      {sealed.length > 0 && (
        <AlertsTable
          title="Sealed products"
          countMeta={wishlistMeta(sealed, "product")}
          rows={sealed}
          createAlert={createAlert}
          deleteAlert={deleteAlert}
          costBasisByKey={data.costBasisByKey}
          atCap={atCap}
          onRequestRemove={onRequestRemove}
          watchedIds={watchedIds}
          onToggleWatch={onToggleWatch}
        />
      )}
      {singles.length === 0 && sealed.length === 0 && (
        <EmptyNote>No watched cards match this search.</EmptyNote>
      )}
    </>
  );
}

function wishlistMeta(rows: AlertRow[], noun: string): string {
  const alerts = rows.reduce((n, r) => n + r.chips.length, 0);
  const nounPlural = rows.length === 1 ? noun.toUpperCase() : `${noun.toUpperCase()}S`;
  return `${rows.length} ${nounPlural} · ${alerts} ${alerts === 1 ? "ALERT" : "ALERTS"}`;
}
