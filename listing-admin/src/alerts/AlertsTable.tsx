import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { HoldingArt } from "../collection/CollectionPrimitives";
import { fmtCents, formatRelativeAgo } from "../priceFormat";
import { fmtDeltaDollars } from "../collection/collectionMetrics";
import AlertSparkline from "./AlertSparkline";
import AlertAddForm from "./AlertAddForm";
import { pctAway, type AlertChip, type AlertRow } from "./alertsModel";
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
              const canAdd = !(row.hasUp && row.hasDown) && !atCap;
              const isEditing = editing === row.cardId;
              const thresholds = row.chips
                .map((c) => c.thresholdCents)
                .filter((t): t is number => t != null);
              return (
                <Fragment key={row.cardId}>
                  <tr>
                    <td className="cg-cd-td-art">
                      <HoldingArt imageUrl={row.imageUrl} name={row.name} cardId={row.cardId} size="xs" />
                    </td>
                    <td>
                      <Link to={`/card/${row.cardId}`} className="cg-cd-row cg-cd-cell-link">
                        <span className="cg-cd-row-id">
                          <span className="cg-cd-row-name">{row.name}</span>
                          <span className="cg-cd-row-sub">{row.subtitle}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="cg-cd-num">
                      <span className="cg-cd-figure">{fmtCents(row.currentPriceCents)}</span>
                      {row.deltaCents != null && row.deltaCents !== 0 && (
                        <span
                          className={`cg-cd-delta cg-cd-delta--${row.deltaCents > 0 ? "up" : "down"} cg-cd-alert-delta`}
                        >
                          {row.deltaCents > 0 ? "▲" : "▼"} {fmtDeltaDollars(row.deltaCents)}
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
                            onClick={() => setEditing(row.cardId)}
                          >
                            + ADD
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="cg-cd-num cg-cd-muted">
                      {row.lastTriggeredAt == null ? "Never" : formatRelativeAgo(row.lastTriggeredAt)}
                    </td>
                    <td className="cg-cd-num">
                      {!(row.hasUp && row.hasDown) && !atCap && (
                        <button
                          type="button"
                          className="cg-cd-chip-btn"
                          aria-expanded={isEditing}
                          onClick={() => setEditing(isEditing ? null : row.cardId)}
                        >
                          {isEditing ? "CLOSE" : "EDIT"}
                        </button>
                      )}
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
      <button
        type="button"
        className="cg-cd-alert-chip-x"
        aria-label="Remove alert"
        disabled={removing}
        onClick={onRemove}
      >
        ✕
      </button>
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
