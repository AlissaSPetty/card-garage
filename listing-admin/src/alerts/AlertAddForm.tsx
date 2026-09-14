import { useMemo, useRef, useState } from "react";
import { friendlyAlertError, priceSuggestions, type AlertRow } from "./alertsModel";
import { costBasisKey } from "./useAlertsData";
import { Button } from "../ui";
import { IconClose } from "../ui/icons";
import type { useCreateAlert } from "../useAlerts";

/**
 * Inline add-a-threshold form for a row (handoff §5.1). A card can carry as
 * many alerts as the user wants — several thresholds, both directions — so this
 * always offers both ↑ ABOVE and ↓ BELOW. The DB still refuses an EXACT
 * duplicate (same finish + direction + threshold, uq_alert_subscriptions_sold);
 * that surfaces as `friendlyAlertError`'s "you already have that exact alert".
 *
 * There is no threshold-edit path because `alert_subscriptions` has no UPDATE
 * RLS policy (migration 20260710000000 grants select/insert/delete only) — the
 * editor's "edit" is remove-the-chip-then-add, which is what the row's chip ✕
 * plus this form together provide.
 *
 * The $/% unit toggle offers a percent target, but the % option is DISABLED
 * (UI-overhaul decision D9 / deferral B4): `alert_subscriptions` has only a
 * `threshold_cents` column — no percent field or stored baseline — so a percent
 * alert has nowhere to persist. The toggle is a signposted "coming soon"; the
 * form always submits a dollar (`sold_above` / `sold_below`) alert.
 */

const PERCENT_SOON_HINT = "% targets are coming soon — use a dollar target for now";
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
  // Both directions are always offered — a card can hold any number of alerts.
  const availableSides: ("up" | "down")[] = ["up", "down"];

  const [side, setSide] = useState<"up" | "down">("up");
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
        onError: (err) =>
          setError(friendlyAlertError(err instanceof Error ? err.message : "Failed to save.")),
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
      {/* $/% unit toggle — % is deferred (no percent column exists), so it
          ships disabled with a visible reason and never submits (D9 / B4). */}
      <span className="cg-cd-alert-unitseg" role="group" aria-label="Target type">
        <button
          type="button"
          className="cg-cd-alert-dirseg-btn is-active"
          aria-pressed={true}
        >
          $
        </button>
        <button
          type="button"
          className="cg-cd-alert-dirseg-btn"
          disabled
          aria-disabled="true"
          aria-pressed={false}
          title={PERCENT_SOON_HINT}
        >
          %
        </button>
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
      <Button family="cd" variant="primary" type="submit" disabled={createAlert.isPending}>
        {createAlert.isPending ? "…" : "Save"}
      </Button>
      <Button family="cd" variant="ghost" onClick={onDone} aria-label="Cancel" title="Cancel" className="cg-cd-alert-cancel-btn">
        <IconClose size={15} aria-hidden />
      </Button>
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
      <span className="cg-cd-alert-unithint">{PERCENT_SOON_HINT}</span>
      <p className="cg-cd-alert-addform-note">
        Compared against the market sold average, not one listing · 24-hour cooldown per alert.
      </p>
    </form>
  );
}
