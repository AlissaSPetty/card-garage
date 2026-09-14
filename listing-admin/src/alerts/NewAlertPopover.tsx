import { useMemo, useRef, useState } from "react";
import { useQuickAddSearch } from "../collection/useQuickAddSearch";
import { fmtCents } from "../priceFormat";
import { Button } from "../ui";
import { IconClose } from "../ui/icons";
import { HoldingArt } from "../collection/CollectionPrimitives";
import { friendlyAlertError } from "./alertsModel";
import type { useCreateAlert } from "../useAlerts";

/**
 * The "+ NEW ALERT" popover (handoff §5.2): one search box over the WHOLE
 * catalogue — singles and sealed, owned or not. Picking a result and a
 * direction reveals an inline threshold field; Save creates the alert.
 *
 * Search reuses `useQuickAddSearch` with an empty owned-set so it does NOT
 * exclude owned cards (its collection-quick-add default would). Thresholds are
 * stored against a plain finish `card_type`; the evaluator compares them to the
 * sold average (migration 20260710000000).
 *
 * The draft offers a $/% unit toggle, but % is DISABLED (D9 / B4): there is no
 * percent column or stored baseline in `alert_subscriptions`, so a percent alert
 * cannot persist. The popover only ever creates a dollar alert.
 */

const PERCENT_SOON_HINT = "% targets are coming soon — use a dollar target for now";

export type NewAlertPopoverProps = {
  createAlert: ReturnType<typeof useCreateAlert>;
  /** Cards that already have an alert — flagged "IN LIST" (informational; a card
   *  can still take more alerts, so the direction buttons stay available). */
  alertedCardIds: ReadonlySet<string>;
  onClose: () => void;
};

type Draft = { cardId: string; side: "up" | "down"; finish: string };

export default function NewAlertPopover({ createAlert, alertedCardIds, onClose }: NewAlertPopoverProps) {
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [threshold, setThreshold] = useState("");
  const [error, setError] = useState<string | null>(null);
  const priceRef = useRef<HTMLInputElement>(null);

  const emptyOwned = useMemo(() => new Set<string>(), []);
  const { candidates, isSearching } = useQuickAddSearch(query, emptyOwned, false);

  const openDraft = (cardId: string, side: "up" | "down", finish: string, priceCents: number | null) => {
    setDraft({ cardId, side, finish });
    setThreshold(priceCents != null ? (priceCents / 100).toFixed(2) : "");
    setError(null);
    setTimeout(() => priceRef.current?.focus(), 30);
  };

  const save = () => {
    if (!draft) return;
    const dollars = parseFloat(threshold);
    if (Number.isNaN(dollars) || dollars <= 0) {
      setError("Enter a valid price.");
      return;
    }
    createAlert.mutate(
      {
        cardId: draft.cardId,
        cardType: draft.finish,
        alertKind: draft.side === "up" ? "sold_above" : "sold_below",
        thresholdCents: Math.round(dollars * 100),
      },
      {
        onSuccess: () => {
          setDraft(null);
          setThreshold("");
          setQuery("");
          setError(null);
          onClose();
        },
        onError: (err) =>
          setError(friendlyAlertError(err instanceof Error ? err.message : "Failed to save.")),
      },
    );
  };

  return (
    <div className="cg-cd-alert-pop" role="dialog" aria-label="Add a price alert">
      <div className="cg-cd-alert-pop-search">
        <span aria-hidden="true">⌕</span>
        <input
          type="text"
          value={query}
          autoFocus
          placeholder="Search any card or sealed product…"
          aria-label="Search the catalogue"
          onChange={(e) => {
            setQuery(e.target.value);
            setDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
          }}
        />
        <button type="button" className="cg-cd-alert-pop-esc" onClick={onClose} aria-label="Close" title="Close">
          <IconClose size={16} aria-hidden />
        </button>
      </div>

      <p className="cg-cd-alert-pop-hint">
        One field, no filters. Search covers the whole catalogue, not just what you own.
      </p>

      <div className="cg-cd-alert-pop-results">
        {query.trim().length < 3 ? (
          <p className="cg-cd-empty">Type at least 3 characters.</p>
        ) : isSearching ? (
          <p className="cg-cd-empty">Searching…</p>
        ) : candidates.length === 0 ? (
          <p className="cg-cd-empty">No matches.</p>
        ) : (
          candidates.map((c) => {
            const finish = c.finishes[0] ?? "Normal";
            const isDraft = draft?.cardId === c.id;
            return (
              <div key={c.id} className="cg-cd-alert-pop-row">
                <div className="cg-cd-alert-pop-hit">
                  <HoldingArt imageUrl={c.imageUrl} name={c.name} cardId={c.id} size="xs" />
                  <span className="cg-cd-row-id">
                    <span className="cg-cd-row-name">{c.name}</span>
                    <span className="cg-cd-row-sub">
                      {[c.cardNumber, c.cardSet].filter(Boolean).join(" · ") ||
                        (c.isSealed ? "Sealed" : "—")}
                    </span>
                  </span>
                  <span className="cg-cd-alert-pop-price">{fmtCents(c.priceCents)}</span>
                  <span className="cg-cd-alert-pop-dirs">
                    {alertedCardIds.has(c.id) && (
                      <span className="cg-cd-alert-pop-inlist">IN LIST</span>
                    )}
                    <button
                      type="button"
                      className={`cg-cd-alert-dirbtn${isDraft && draft?.side === "up" ? " is-active" : ""}`}
                      aria-label="Alert when price rises above"
                      onClick={() => openDraft(c.id, "up", finish, c.priceCents)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className={`cg-cd-alert-dirbtn${isDraft && draft?.side === "down" ? " is-active" : ""}`}
                      aria-label="Alert when price drops below"
                      onClick={() => openDraft(c.id, "down", finish, c.priceCents)}
                    >
                      ↓
                    </button>
                  </span>
                </div>
                {isDraft && (
                  <form
                    className="cg-cd-alert-pop-draft"
                    onSubmit={(e) => {
                      e.preventDefault();
                      save();
                    }}
                  >
                    <span className="cg-cd-alert-draft-word">
                      {draft.side === "up" ? "↑ ABOVE" : "↓ BELOW"}
                    </span>
                    <span className="cg-cd-alert-unitseg" role="group" aria-label="Target type">
                      <button type="button" className="cg-cd-alert-dirseg-btn is-active" aria-pressed={true}>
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
                    <Button family="cd" variant="primary" type="submit" disabled={createAlert.isPending}>
                      {createAlert.isPending ? "…" : "SAVE"}
                    </Button>
                    {error && <span className="cg-cd-alert-draft-err">{error}</span>}
                  </form>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
