import { fmtCents } from "./priceFormat";
import type { CollectionLot } from "./useCollectionLots";
import { valueAtAddNote, valueAtAddSummary } from "./lotValueAtAdd";
import { ReduceLotButton, EditLotPriceButton, EditLotDateButton } from "./CollectionQuantityStepper";

export function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export type LotLineListProps = {
  /** Lots already scoped to the relevant finish (or graded company+grade). */
  lots: CollectionLot[];
  /** Owned quantity not represented by any lot row (quantity-only adds). */
  unloggedQty: number;
  /** Per-lot label for aria-labels/popovers, e.g. "Holo added Jul 22". */
  itemLabel: (lot: CollectionLot) => string;
  /** Label for the synthetic unlogged line, e.g. "Holo (no purchase details)". */
  unloggedItemLabel: string;
  /** Raw finishes show the avg-paid summary line; graded holdings don't. */
  showAvgPaid?: boolean;
  /**
   * Today's unit value for this finish/holding, used to turn each lot's
   * captured value-at-add into a "since added" percentage. Omitted (graded
   * holdings, where this panel has no grade price) falls back to printing the
   * captured amount alone.
   */
  currentUnitCents?: number | null;
  onSetPrice: (lotId: string, priceCents: number) => void;
  onSetDate: (lotId: string, acquiredAt: string) => void;
  onReduceLot: (lotId: string, amount: number) => void;
  onDeleteAllLot: (lotId: string, quantity: number) => void;
  onDeletePricedLot: (lotId: string) => void;
  onReduceUnlogged: (amount: number) => void;
  onDeleteAllUnlogged: () => void;
  /**
   * Read-only mode (collaborative binders): the active collection refuses lot
   * writes — an archived binder. Every edit/reduce/delete affordance goes away
   * and the lines render as plain data. The DB refuses these writes anyway
   * (`collection_delete_lot()` etc. re-check archive state); this is the UX
   * layer so a member of an archived binder isn't offered a control that will
   * only fail. Reason string comes from `collectionWriteGate.ts`.
   */
  readOnly?: boolean;
  /** One-phrase tooltip for the read-only state, e.g. "Archived — read only". */
  readOnlyReason?: string;
};

/**
 * Owned-lot line list — the same shape duplicated near-verbatim for raw
 * finishes and graded holdings in CardDetailPage: an optional "added without
 * details" unlogged line, each logged lot row (qty + click-to-edit price +
 * click-to-edit date + reduce/delete), and (raw finishes only) the avg-paid
 * summary line. The caller's `<li>` wrapper (with its "N owned" header)
 * stays outside this component — it only renders the inner `<ul
 * className="cd-lot-list">`.
 */
export default function LotLineList({
  lots,
  unloggedQty,
  itemLabel,
  unloggedItemLabel,
  showAvgPaid = false,
  currentUnitCents,
  onSetPrice,
  onSetDate,
  onReduceLot,
  onDeleteAllLot,
  onDeletePricedLot,
  onReduceUnlogged,
  onDeleteAllUnlogged,
  readOnly = false,
  readOnlyReason,
}: LotLineListProps) {
  if (lots.length === 0 && unloggedQty === 0) return null;

  const pricedLots = lots.filter((l) => l.price_cents != null);
  const totalSpentCents = pricedLots.reduce((s, l) => s + (l.price_cents ?? 0) * l.quantity, 0);
  const totalLotQty = pricedLots.reduce((s, l) => s + l.quantity, 0);
  const avgPaidCents = totalLotQty > 0 ? Math.round(totalSpentCents / totalLotQty) : null;

  return (
    <ul className="cd-lot-list">
      {unloggedQty > 0 && (
        <li className="cd-lot-row">
          <span className="cd-lot-qty">{unloggedQty}×</span>
          <span className="cd-lot-price-wrap text-muted">added without details</span>
          <span className="cd-lot-date" />
          <ReduceLotButton
            quantity={unloggedQty}
            itemLabel={unloggedItemLabel}
            onReduce={onReduceUnlogged}
            onDeleteAll={onDeleteAllUnlogged}
            disabled={readOnly}
            disabledTitle={readOnlyReason}
          />
        </li>
      )}
      {lots.map((lot) => (
        <li key={lot.id} className="cd-lot-row">
          <span className="cd-lot-qty">{lot.quantity}×</span>
          <EditLotPriceButton
            priceCents={lot.price_cents}
            itemLabel={itemLabel(lot)}
            onSave={(priceCents) => onSetPrice(lot.id, priceCents)}
            disabled={readOnly}
            disabledTitle={readOnlyReason}
          >
            {lot.price_cents == null ? (
              // The price cell is what the user PAID and nothing else. The
              // market value captured at add used to stand in here as an
              // "est." basis; it is not a cost, so it moved to the
              // since-added cell below (20261003010000).
              <span className="cd-lot-price-wrap text-muted">no price logged</span>
            ) : (
              <span className="cd-lot-price-wrap">
                <span className="cd-lot-price-sym">$</span>
                <span className="cd-lot-price">{(lot.price_cents / 100).toFixed(2)}</span>
              </span>
            )}
          </EditLotPriceButton>
          <EditLotDateButton
            acquiredAt={lot.acquired_at}
            itemLabel={itemLabel(lot)}
            onSave={(acquiredAt) => onSetDate(lot.id, acquiredAt)}
            disabled={readOnly}
            disabledTitle={readOnlyReason}
          >
            <span className="cd-lot-date">{fmtShortDate(lot.acquired_at)}</span>
          </EditLotDateButton>
          {(() => {
            // What the copy has done since it entered the collection — the
            // captured market value's only job. Never a cost, so it is never
            // styled or placed like the price cell.
            const since = valueAtAddSummary(lot, currentUnitCents);
            if (!since) return null;
            return (
              <span
                className={`cd-lot-since cd-lot-since--${since.direction}`}
                title={valueAtAddNote(lot)}
              >
                {since.text}
              </span>
            );
          })()}
          {lot.price_cents == null ? (
            <ReduceLotButton
              quantity={lot.quantity}
              itemLabel={itemLabel(lot)}
              onReduce={(amount) => onReduceLot(lot.id, amount)}
              onDeleteAll={() => onDeleteAllLot(lot.id, lot.quantity)}
              disabled={readOnly}
              disabledTitle={readOnlyReason}
            />
          ) : (
            <button
              type="button"
              className="cd-lot-delete"
              aria-label="Delete lot"
              disabled={readOnly}
              title={readOnly ? readOnlyReason : undefined}
              onClick={() => onDeletePricedLot(lot.id)}
            >
              ×
            </button>
          )}
        </li>
      ))}
      {showAvgPaid && avgPaidCents != null && (
        <li className="cd-lot-summary">
          <span>{totalLotQty} logged · avg paid {fmtCents(avgPaidCents)}</span>
        </li>
      )}
    </ul>
  );
}
