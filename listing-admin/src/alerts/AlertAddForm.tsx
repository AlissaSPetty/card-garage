import { useMemo, useRef, useState } from "react";
import { priceSuggestions, type AlertRow } from "./alertsModel";
import { costBasisKey } from "./useAlertsData";
import type { useCreateAlert } from "../useAlerts";

/**
 * Inline add-a-threshold form for a row (handoff §5.1). Kept to the design's
 * "one up + one down per item" convention: it only offers directions the card
 * does not already have, and disappears when both exist.
 *
 * There is no threshold-edit path because `alert_subscriptions` has no UPDATE
 * RLS policy (migration 20260710000000 grants select/insert/delete only) — the
 * editor's "edit" is remove-the-chip-then-add, which is what the row's chip ✕
 * plus this form together provide.
 */
export default function AlertAddForm({
  row,
  createAlert,
  costBasisByKey,
  onDone,
}: {
  row: AlertRow;
  createAlert: ReturnType<typeof useCreateAlert>;
  costBasisByKey: ReadonlyMap<string, number>;
  onDone: () => void;
}) {
  const availableSides = useMemo<("up" | "down")[]>(() => {
    const sides: ("up" | "down")[] = [];
    if (!row.hasUp) sides.push("up");
    if (!row.hasDown) sides.push("down");
    return sides;
  }, [row.hasUp, row.hasDown]);

  const [side, setSide] = useState<"up" | "down">(availableSides[0] ?? "up");
  const [threshold, setThreshold] = useState(() =>
    row.currentPriceCents != null ? (row.currentPriceCents / 100).toFixed(2) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const priceRef = useRef<HTMLInputElement>(null);

  const costBasis = costBasisByKey.get(costBasisKey(row.cardId, row.primaryFinish)) ?? null;
  const suggestions = priceSuggestions(side, row.seriesValues, costBasis);

  const distancePct = useMemo(() => {
    const dollars = parseFloat(threshold);
    if (Number.isNaN(dollars) || row.currentPriceCents == null || row.currentPriceCents <= 0) return null;
    const cents = dollars * 100;
    return Math.round(((cents - row.currentPriceCents) / row.currentPriceCents) * 100);
  }, [threshold, row.currentPriceCents]);

  const save = () => {
    const dollars = parseFloat(threshold);
    if (Number.isNaN(dollars) || dollars <= 0) {
      setError("Enter a valid price.");
      return;
    }
    createAlert.mutate(
      {
        cardId: row.cardId,
        cardType: row.primaryFinish,
        alertKind: side === "up" ? "sold_above" : "sold_below",
        thresholdCents: Math.round(dollars * 100),
      },
      {
        onSuccess: onDone,
        onError: (err) => setError(err instanceof Error ? err.message : "Failed to save."),
      },
    );
  };

  return (
    <form
      className="cg-cd-alert-addform"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <span className="cg-cd-alert-addform-lead">Email me when the price goes</span>
      <span className="cg-cd-alert-dirseg" role="group" aria-label="Direction">
        {availableSides.map((s) => (
          <button
            key={s}
            type="button"
            className={`cg-cd-alert-dirseg-btn${side === s ? " is-active" : ""}`}
            aria-pressed={side === s}
            onClick={() => setSide(s)}
          >
            {s === "up" ? "↑ ABOVE" : "↓ BELOW"}
          </button>
        ))}
      </span>
      <span className="cg-cd-alert-draft-dollar">$</span>
      <input
        ref={priceRef}
        type="number"
        min={0.01}
        step="0.01"
        value={threshold}
        aria-label="Threshold price"
        onChange={(e) => setThreshold(e.target.value)}
      />
      {distancePct != null && (
        <span className={`cg-cd-delta cg-cd-delta--${distancePct >= 0 ? "up" : "down"}`}>
          {distancePct >= 0 ? "+" : ""}
          {distancePct}% from now
        </span>
      )}
      <button type="submit" className="cg-cd-btn cg-cd-btn--primary" disabled={createAlert.isPending}>
        {createAlert.isPending ? "…" : "Save"}
      </button>
      <button type="button" className="cg-cd-btn cg-cd-btn--ghost" onClick={onDone}>
        Cancel
      </button>
      {suggestions.length > 0 && (
        <span className="cg-cd-alert-suggests">
          {suggestions.map((sug) => (
            <button
              key={sug.label}
              type="button"
              className="cg-cd-alert-suggest"
              onClick={() => setThreshold((sug.cents / 100).toFixed(2))}
            >
              {sug.label} ${(sug.cents / 100).toFixed(0)}
            </button>
          ))}
        </span>
      )}
      {error && <span className="cg-cd-alert-draft-err">{error}</span>}
      <p className="cg-cd-alert-addform-note">
        Compared against the market sold average, not one listing · 24-hour cooldown per alert.
      </p>
    </form>
  );
}
