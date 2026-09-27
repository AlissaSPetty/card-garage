import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { HoldingArt } from "../collection/CollectionPrimitives";
import { fmtCents, formatRelativeAgo } from "../priceFormat";
import { fmtDeltaDollars, fmtPct, pctChange } from "../collection/collectionMetrics";
import {
  SOLD_COMP_FLAGGED_TITLE,
  soldCompFlaggedForFinish,
  soldSourceMeta,
  soldSourceTooltip,
} from "../soldCompSource";
import MarkSoldControl from "../MarkSoldControl";
import { IconPlus, IconPencil, IconClose, IconStar } from "../ui/icons";
import AlertSparkline from "./AlertSparkline";
import AlertAddForm from "./AlertAddForm";
import { pctAway, type AlertChip, type AlertDeal, type AlertRow } from "./alertsModel";
import type { useCreateAlert, useDeleteAlert } from "../useAlerts";

/**
 * One alerts table (Single cards OR Sealed products — same grid, handoff §3.4
 * / §3.5). The two are separate lists, never merged. Rows carry the current
 * sold price + delta, a 90-day sparkline with the thresholds drawn on it, the
 * alert chips (armed grey / fired violet — value-neutral, §2), last-fired, and
 * an inline add-threshold affordance.
 */

export type AlertsTableProps = {
  title: string;
  countMeta: string;
  rows: AlertRow[];
  createAlert: ReturnType<typeof useCreateAlert>;
  deleteAlert: ReturnType<typeof useDeleteAlert>;
  costBasisByKey: ReadonlyMap<string, number>;
  atCap: boolean;
  /** Page decides whether a removal needs the remove-last confirm. */
  onRequestRemove: (chip: AlertChip, row: AlertRow) => void;
  /**
   * Live BIN deal per card (biggest discount). A row whose card has one gets a
   * "Mark sold" affordance in its actions cell. Omit to hide the control (e.g.
   * the Wishlist tab, which doesn't fetch deals).
   */
  dealByCard?: ReadonlyMap<string, AlertDeal>;
  /** Needed by Mark sold; the alerts page is always signed-in. */
  session?: Session | null;
  /** Cards on the user's watchlist — drives the favorite star's filled state. */
  watchedIds?: ReadonlySet<string>;
  /** Toggle a card's watchlist (favorites) membership. Omit to hide the star. */
  onToggleWatch?: (cardId: string, watched: boolean) => void;
};

export default function AlertsTable({
  title,
  countMeta,
  rows,
  createAlert,
  deleteAlert,
  costBasisByKey,
  atCap,
  onRequestRemove,
  dealByCard,
  session,
  watchedIds,
  onToggleWatch,
}: AlertsTableProps) {
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <section className="cg-cd-section cg-cd-section--raised cg-cd-alert-tablewrap">
      <div className="cg-cd-section-head">
        <h2 className="cg-cd-eyebrow">{title}</h2>
        <span className="cg-cd-section-meta">{countMeta}</span>
      </div>
      <div className="cg-cd-table-scroll">
        <table className="cg-cd-table cg-cd-alerts-table">
          <thead>
            <tr>
              <th scope="col" className="cg-cd-th-art">
                <span className="sr-only">Art</span>
              </th>
              <th scope="col">{title === "Sealed products" ? "Product" : "Card"}</th>
              <th scope="col" className="cg-cd-num">Price now</th>
              <th scope="col">90 days</th>
              <th scope="col">Alerts</th>
              <th scope="col" className="cg-cd-num">Last fired</th>
              <th scope="col" className="cg-cd-num">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const canAdd = !atCap;
              const isEditing = editing === row.cardId;
              const deal = dealByCard?.get(row.cardId);
              const watched = watchedIds?.has(row.cardId) ?? false;
              const thresholds = row.chips
                .map((c) => c.thresholdCents)
                .filter((t): t is number => t != null);
              // The 24h move as a % of the prior price, measured on the basis
              // the delta is actually on: `deltaCents` is the TCGplayer move,
              // so the denominator must be the TCG price, NOT "Price now"
              // (which is the sold comp whenever one exists). Mixing them
              // divided a TCG move by a sold value and printed an impossible
              // figure — Lugia 149/147 showed "-$3,100 · -58.9%" against a
              // $2,166 sold price whose real TCG move was $4,500 → $1,400
              // (-68.9%). Null without a TCG baseline: there is no honest
              // denominator, and no percentage is better than a wrong one.
              const deltaPct =
                row.deltaCents != null && row.tcgBaselineCents != null
                  ? pctChange(row.tcgBaselineCents - row.deltaCents, row.tcgBaselineCents)
                  : null;
              // "Price now" is a sold comp only when a source-backed sample
              // exists; otherwise it's the plain TCG price (no sold claim, no
              // badge). browse_estimate rows still reach this display path (only
              // alert FIRING is gated to real sold), so the badge is what keeps
              // an asking value from reading as a sold one here.
              // sampleSize 0 = verified-empty placeholder (no value to badge).
              // NULL means the source publishes no count (PriceCharting) while
              // the price is real, so it must still carry its badge.
              const soldBadge =
                row.source != null && row.sampleSize !== 0
                  ? soldSourceMeta(row.source, null)
                  : null;
              const soldFlagged =
                soldBadge != null &&
                soldCompFlaggedForFinish(
                  row.currentPriceCents,
                  row.primaryFinish,
                  { tcgplayer_price_cents: row.tcgBaselineCents },
                  { source: row.source, sampleSize: row.sampleSize },
                );
              return (
                <Fragment key={row.cardId}>
                  <tr>
                    <td className="cg-cd-td-art">
                      <HoldingArt imageUrl={row.imageUrl} name={row.name} cardId={row.cardId} size="xs" />
                    </td>
                    <td>
                      <div className="cg-cd-row cg-cd-alert-namecell">
                        <span className="cg-cd-row-id">
                          <span className="cg-cd-row-name-line">
                            <Link
                              to={`/card/${row.cardId}`}
                              className="cg-cd-cell-link cg-cd-row-name"
                            >
                              {row.name}
                            </Link>
                            {onToggleWatch && (
                              <button
                                type="button"
                                className={`cg-cd-alert-star${watched ? " is-active" : ""}`}
                                aria-label={watched ? "Remove from favorites" : "Add to favorites"}
                                aria-pressed={watched}
                                title={watched ? "Remove from favorites" : "Add to favorites"}
                                onClick={() => onToggleWatch(row.cardId, watched)}
                              >
                                <IconStar size={14} filled={watched} />
                              </button>
                            )}
                          </span>
                          <Link
                            to={`/card/${row.cardId}`}
                            className="cg-cd-cell-link cg-cd-row-sub"
                          >
                            {row.subtitle}
                          </Link>
                        </span>
                      </div>
                    </td>
                    <td className="cg-cd-num">
                      <span className={`cg-cd-figure${soldFlagged ? " sold-value--flagged" : ""}`}>
                        {fmtCents(row.currentPriceCents)}
                      </span>
                      {soldBadge && (
                        <span
                          className={`sold-source-badge sold-source-badge--sm sold-source-badge--${soldBadge.variant}`}
                          title={
                            soldFlagged
                              ? SOLD_COMP_FLAGGED_TITLE
                              : soldSourceTooltip(row.source, null, row.sampleSize)
                          }
                        >
                          {soldBadge.label}
                        </span>
                      )}
                      {row.deltaCents != null && row.deltaCents !== 0 && (
                        <span
                          className={`cg-cd-delta cg-cd-delta--${row.deltaCents > 0 ? "up" : "down"} cg-cd-alert-delta`}
                        >
                          {row.deltaCents > 0 ? "▲" : "▼"} {fmtDeltaDollars(row.deltaCents)}
                          {deltaPct != null && ` · ${fmtPct(deltaPct)}`}
                        </span>
                      )}
                    </td>
                    <td className="cg-cd-alert-sparkcell">
                      <AlertSparkline values={row.seriesValues} thresholds={thresholds} />
                    </td>
                    <td>
                      <div className="cg-cd-chiprow">
                        {row.chips.map((chip) => (
                          <Chip
                            key={chip.id}
                            chip={chip}
                            currentPriceCents={row.currentPriceCents}
                            onRemove={() => onRequestRemove(chip, row)}
                            removing={deleteAlert.isPending}
                          />
                        ))}
                        {canAdd && !isEditing && (
                          <button
                            type="button"
                            className="cg-cd-alert-addchip"
                            aria-label="Add price alert"
                            title="Add price alert"
                            onClick={() => setEditing(row.cardId)}
                          >
                            <IconPlus size={14} aria-hidden />
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="cg-cd-num cg-cd-muted">
                      {row.lastTriggeredAt == null ? "Never" : formatRelativeAgo(row.lastTriggeredAt)}
                    </td>
                    <td className="cg-cd-num">
                      <div className="cg-cd-alert-actions">
                        {!atCap && (
                          <button
                            type="button"
                            className="cg-cd-chip-btn"
                            aria-expanded={isEditing}
                            aria-label={isEditing ? "Close editor" : "Edit alerts"}
                            title={isEditing ? "Close editor" : "Edit alerts"}
                            onClick={() => setEditing(isEditing ? null : row.cardId)}
                          >
                            {isEditing ? <IconClose size={14} aria-hidden /> : <IconPencil size={14} aria-hidden />}
                          </button>
                        )}
                        {deal && (
                          <MarkSoldControl
                            variant="inline"
                            cardId={deal.cardId}
                            cardType={deal.cardType}
                            ebayItemId={deal.ebayItemId}
                            binPriceCents={deal.binPriceCents}
                            session={session}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                  {isEditing && (
                    <tr className="cg-cd-alert-editrow">
                      <td colSpan={7}>
                        <AlertAddForm
                          row={row}
                          createAlert={createAlert}
                          costBasisByKey={costBasisByKey}
                          onDone={() => setEditing(null)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Chip({
  chip,
  currentPriceCents,
  onRemove,
  removing,
}: {
  chip: AlertChip;
  currentPriceCents: number | null;
  onRemove: () => void;
  removing: boolean;
}) {
  const meta = chipMeta(chip, currentPriceCents);
  return (
    <span className={`cg-cd-alert-chip cg-cd-alert-chip--${chip.fired ? "fired" : "armed"}`}>
      <span className="cg-cd-alert-chip-body">
        {chip.glyph} {chip.word}
        {chip.thresholdCents != null && ` ${fmtCents(chip.thresholdCents)}`}
        {chip.finishLabel && <span className="cg-cd-alert-chip-fin"> · {chip.finishLabel}</span>}
        {meta && <span className="cg-cd-alert-chip-meta"> {meta}</span>}
      </span>
      {/* Hot-24-entry alerts are not user-removable: there is no create path
          for them anywhere in the app (the add form only offers ABOVE/BELOW),
          so a delete would strand the user with an alert they cannot get back. */}
      {chip.side !== "hot" && (
        <button
          type="button"
          className="cg-cd-alert-chip-x"
          aria-label="Remove alert"
          disabled={removing}
          onClick={onRemove}
        >
          ✕
        </button>
      )}
    </span>
  );
}

function chipMeta(chip: AlertChip, currentPriceCents: number | null): string | null {
  if (chip.side === "hot") return null;
  if (chip.fired) return `· fired ${formatRelativeAgo(chip.lastTriggeredAt)}`;
  const pct = pctAway(chip.side, chip.thresholdCents, currentPriceCents);
  if (pct == null) return null;
  return `· ${Math.abs(pct)}% away`;
}
