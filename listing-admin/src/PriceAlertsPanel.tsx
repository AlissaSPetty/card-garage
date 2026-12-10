import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { TcgFinish } from "./tcgFinishScope";
import { fmtCents, formatRelativeAgo } from "./priceFormat";
import type { GradedSummaryRow } from "./gradedSummaries";
import {
  useCreateAlert,
  useDeleteAlert,
  type AlertKind,
  type AlertSubscription,
} from "./useAlerts";
import PaidFeatureLock from "./PaidFeatureLock";
import { purchasesAllowed } from "./nativePlatform";
import { inLaunchWeek, priceDiscoveryPhase } from "./priceDiscovery";
import { Select } from "./ui";

export type PriceAlertsPanelProps = {
  activeFinishes: TcgFinish[];
  gradedSummaries: GradedSummaryRow[];
  cardAlerts: AlertSubscription[];
  createAlert: ReturnType<typeof useCreateAlert>;
  deleteAlert: ReturnType<typeof useDeleteAlert>;
  tierReady: boolean;
  alertsAllowed: boolean;
  /** Count of the user's alerts across ALL cards (for the cap usage meter). */
  totalAlertCount: number;
  /** This tier's alert cap; null = unlimited (operator / cap-exempt). */
  alertCap: number | null;
  sessionUserId: string | undefined;
  userEmail: string | null | undefined;
  signInHref: string;
  cardId: string;
  /** Current TCG price for a plain finish scope (null for graded scopes / no price). */
  currentTcgCentsForAlertFinish: (finish: string) => number | null;
  /**
   * Collaborative binders: `caps.canWriteAlerts` for the ACTIVE collection.
   * Defaults true (the pre-binder behaviour, and the behaviour whenever the
   * membership list hasn't resolved — see `collectionWriteGate.ts`).
   *
   * NOTE, deliberately recorded: `alert_subscriptions` carries NO collection
   * id — an alert is owned by the user, not by a binder, and no server rule
   * refuses one because some other collection is archived. This gate is
   * therefore a UX consistency choice, not an enforcement mirror, which is why
   * the disabled state names the way out (switch collections) rather than
   * pretending the alert itself is unavailable.
   */
  canWriteAlerts?: boolean;
  /** Sentence shown in place of "+ Add alert" when `canWriteAlerts` is false. */
  alertsBlockedNote?: string | null;
  /**
   * The card's `set_release_date` and sealed flag (blank card_number). While
   * the card is in presale / launch week the create form shows a one-line
   * hint: the sold + graded evaluators pause alerts until day 8 (migration
   * 20261103000000, price-discovery PR 4). Creation is NOT blocked — the
   * alert is paused, not dropped. Absent/null date = no hint.
   */
  releaseDate?: string | null;
  isSealed?: boolean;
};

/** Hint shown in the create form while the card is in presale / launch week. */
export const ALERT_LAUNCH_WEEK_HINT = "Alerts for this card start after its launch week (day 8).";

/**
 * "Price Alerts" section-row card — existing-alerts list, paid/sign-in lock,
 * the "+ Add alert" button, and the inline "sentence" create form. Owns the
 * form's local state (finish, kind, threshold, dollar/percent mode, error).
 */
export default function PriceAlertsPanel({
  activeFinishes,
  gradedSummaries,
  cardAlerts,
  createAlert,
  deleteAlert,
  tierReady,
  alertsAllowed,
  totalAlertCount,
  alertCap,
  sessionUserId,
  userEmail,
  signInHref,
  cardId,
  currentTcgCentsForAlertFinish,
  canWriteAlerts = true,
  alertsBlockedNote = null,
  releaseDate = null,
  isSealed = false,
}: PriceAlertsPanelProps) {
  const [alertFinish, setAlertFinish] = useState<string | null>(null);
  const [alertKind, setAlertKind] = useState<AlertKind>("sold_above");
  const [alertThreshold, setAlertThreshold] = useState("");
  /** "percent" is a client-only convenience — it's snapshotted to a plain
   *  threshold_cents (against today's TCG price) at submit time, same as
   *  typing a dollar amount directly. No schema/evaluator changes needed. */
  const [alertMode, setAlertMode] = useState<"dollar" | "percent">("dollar");
  const [alertError, setAlertError] = useState<string | null>(null);
  const alertThresholdRef = useRef<HTMLInputElement>(null);

  const openAddAlert = useCallback(() => {
    const finish = activeFinishes[0];
    setAlertFinish(finish);
    setAlertMode("dollar");
    const cents = finish ? currentTcgCentsForAlertFinish(finish) : null;
    setAlertThreshold(cents != null ? (cents / 100).toFixed(2) : "");
    setAlertError(null);
    setTimeout(() => alertThresholdRef.current?.focus(), 50);
  }, [activeFinishes, currentTcgCentsForAlertFinish]);

  if (activeFinishes.length === 0) return null;

  // Cap usage (proactive UX only — server trigger stays authoritative).
  const atCap = alertCap != null && totalAlertCount >= alertCap;
  // Same card-level phase CardPricingPanel / CardDetailPage compute.
  const alertsPausedForLaunch = inLaunchWeek(priceDiscoveryPhase(releaseDate, isSealed));

  return (
    <div className="cd-section cd-section-row-item">
      <div className="cd-section-head">
        <h3>Price Alerts</h3>
        {tierReady && alertsAllowed && alertCap != null && (
          <span
            className={`text-sm text-muted${atCap ? " cd-alert-cap-full" : ""}`}
            title="Alert count across all cards on your plan"
          >
            {totalAlertCount} of {alertCap} used
          </span>
        )}
        <Link to="/alerts" className="header-nav-link text-sm">
          View all alerts →
        </Link>
      </div>
      <div className="cd-alerts-body">
        {sessionUserId && (
          <div className="cd-alert-email-row">
            <p className="text-muted text-sm cd-alert-email-note">
              Alerts are sent to <strong>{userEmail ?? "—"}</strong>.{" "}
              {/* Changing this here would also change the user's login
                  email — that's an account-level change, not an
                  alert-panel one. Send them to the (not-yet-built)
                  settings panel instead of editing it inline. */}
              <Link to="/settings" className="cd-alert-email-link">
                Manage notification email
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h14" /><path d="M13 6l6 6-6 6" />
                </svg>
              </Link>
            </p>
          </div>
        )}

        {cardAlerts.length > 0 && (
          <ul className="cd-collection-list">
            {cardAlerts.map((a) => (
              <li key={a.id} className="cd-lot-row">
                <span className="cd-collection-finish">
                  {a.grading_company != null
                    ? `${a.grading_company} ${a.grade}`
                    : a.card_type === "Reverse Holo"
                    ? "Rev. Holo"
                    : a.card_type}
                </span>
                <span>
                  {a.alert_kind === "hot_mover_enter"
                    ? "enters Hot 24"
                    : `${
                      a.alert_kind === "sold_above" || a.alert_kind === "graded_sold_above"
                        ? "sold ≥ "
                        : "sold ≤ "
                    }${fmtCents(a.threshold_cents)}`}
                </span>
                <span className="cd-alert-last-triggered text-muted">
                  {a.last_triggered_at
                    ? `Triggered ${formatRelativeAgo(a.last_triggered_at)}`
                    : "Not triggered yet"}
                </span>
                <button
                  type="button"
                  className="cd-lot-delete"
                  aria-label="Delete alert"
                  onClick={() => deleteAlert.mutate({ alertId: a.id })}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        {tierReady && !alertsAllowed ? (
          <PaidFeatureLock
            message={sessionUserId ? "Price alerts are a paid feature." : "Sign in to set price alerts."}
            sessionUserId={sessionUserId}
            signInHref={signInHref}
          />
        ) : !canWriteAlerts ? (
          /* Checked BEFORE `alertFinish == null` on purpose: a form already
             open when the user switched to an archived binder must close, not
             sit there accepting input the panel would then refuse. Existing
             alerts stay listed and deletable above — an alert belongs to the
             user, and a read-only collection is no reason to strand one. */
          <p className="text-muted text-sm cd-alert-cap-note" role="status">
            {alertsBlockedNote ??
              "This collection is read-only, so new alerts are paused here."}{" "}
            Switch collections in the header to add one.
          </p>
        ) : alertFinish == null ? (
          atCap ? (
            <p className="text-muted text-sm cd-alert-cap-note">
              You've used all {alertCap} alerts on your plan.{" "}
              <Link to="/alerts" className="cd-alert-email-link">Manage alerts</Link>
              {purchasesAllowed() ? (
                <>
                  {" or "}
                  <Link to="/settings#set-sec-plan" className="cd-alert-email-link">upgrade</Link> for more.
                </>
              ) : (
                "."
              )}
            </p>
          ) : (
            <button type="button" className="cd-lot-add-btn" onClick={openAddAlert}>
              + Add alert
            </button>
          )
        ) : (
          <form
            className="cd-lot-form cd-alert-sentence"
            onSubmit={(e) => {
              e.preventDefault();
              if (!alertFinish) {
                setAlertError("Select a finish.");
                return;
              }
              // Graded scope options encode as "graded::PSA::10" — those
              // submit the graded alert kind with a 'Normal' card_type
              // placeholder (graded alerts are card-level, like
              // hot_mover_enter; see migration 20260725000000).
              const gradedParts = alertFinish.startsWith("graded::")
                ? alertFinish.split("::")
                : null;
              let thresholdCents: number;
              if (alertMode === "percent") {
                const pct = parseFloat(alertThreshold);
                const baseCents = currentTcgCentsForAlertFinish(alertFinish);
                if (baseCents == null) {
                  setAlertError("No current TCG price available to compute a percent threshold.");
                  return;
                }
                if (isNaN(pct) || pct <= 0) {
                  setAlertError("Enter a valid percent.");
                  return;
                }
                const sign = alertKind === "sold_below" ? -1 : 1;
                thresholdCents = Math.round(baseCents * (1 + (sign * pct) / 100));
                if (thresholdCents <= 0) {
                  setAlertError("That percent drop would go to $0 or below — enter a smaller percent.");
                  return;
                }
              } else {
                const priceDollars = parseFloat(alertThreshold);
                if (isNaN(priceDollars) || priceDollars <= 0) {
                  setAlertError("Enter a valid threshold price.");
                  return;
                }
                thresholdCents = Math.round(priceDollars * 100);
              }
              setAlertError(null);
              createAlert.mutate(
                {
                  cardId,
                  cardType: gradedParts ? "Normal" : alertFinish,
                  alertKind: gradedParts
                    ? (alertKind === "sold_above" ? "graded_sold_above" : "graded_sold_below")
                    : alertKind,
                  thresholdCents,
                  gradingCompany: gradedParts?.[1],
                  grade: gradedParts?.[2],
                },
                {
                  onSuccess: () => {
                    setAlertFinish(null);
                    setAlertThreshold("");
                    setAlertMode("dollar");
                    setAlertError(null);
                  },
                  onError: (err) => {
                    setAlertError(err instanceof Error ? err.message : "Failed to save. Try again.");
                  },
                },
              );
            }}
          >
            <span className="cd-alert-sentence-text">Alert me when</span>
            <Select
              className="cd-lot-input"
              value={alertFinish}
              onChange={(e) => {
                const finish = e.target.value;
                setAlertFinish(finish);
                if (alertMode === "dollar") {
                  const cents = currentTcgCentsForAlertFinish(finish);
                  setAlertThreshold(cents != null ? (cents / 100).toFixed(2) : "");
                }
              }}
              aria-label="Finish or grade"
            >
              {activeFinishes.map((finish) => (
                <option key={finish} value={finish}>
                  {finish === "Reverse Holo" ? "Rev. Holo" : finish}
                </option>
              ))}
              {/* Grades with price data (graded-cards Phase 3) —
                  alertable only when a summary exists to evaluate. */}
              {gradedSummaries.map((g) => (
                <option
                  key={`graded::${g.grading_company}::${g.grade}`}
                  value={`graded::${g.grading_company}::${g.grade}`}
                >
                  {g.grading_company} {g.grade}
                </option>
              ))}
            </Select>
            <span className="cd-alert-sentence-text">sold price</span>
            <Select
              className="cd-lot-input"
              value={alertKind}
              onChange={(e) => setAlertKind(e.target.value as AlertKind)}
              aria-label="Direction"
            >
              <option value="sold_above">rises to</option>
              <option value="sold_below">drops to</option>
            </Select>
            {!alertFinish.startsWith("graded::") && (
              <div className="cd-alert-mode-toggle" role="group" aria-label="Threshold unit">
                <button
                  type="button"
                  className={`cd-alert-mode-btn${alertMode === "dollar" ? " cd-alert-mode-btn--active" : ""}`}
                  onClick={() => {
                    setAlertMode("dollar");
                    const cents = currentTcgCentsForAlertFinish(alertFinish);
                    setAlertThreshold(cents != null ? (cents / 100).toFixed(2) : "");
                  }}
                >
                  $
                </button>
                <button
                  type="button"
                  className={`cd-alert-mode-btn${alertMode === "percent" ? " cd-alert-mode-btn--active" : ""}`}
                  onClick={() => {
                    setAlertMode("percent");
                    setAlertThreshold("");
                  }}
                >
                  %
                </button>
              </div>
            )}
            <input
              ref={alertThresholdRef}
              type="number"
              className="cd-lot-input cd-lot-input--price"
              value={alertThreshold}
              min={alertMode === "percent" ? 0.1 : 0.01}
              step={alertMode === "percent" ? "0.1" : "0.01"}
              onChange={(e) => setAlertThreshold(e.target.value)}
              aria-label={alertMode === "percent" ? "Threshold percent" : "Threshold price"}
              placeholder={alertMode === "percent" ? "%" : "Price"}
            />
            <button type="submit" className="cd-lot-save" disabled={createAlert.isPending}>
              {createAlert.isPending ? "…" : "Save"}
            </button>
            <button
              type="button"
              className="cd-lot-cancel"
              onClick={() => {
                setAlertFinish(null);
                setAlertMode("dollar");
                setAlertError(null);
              }}
            >
              Cancel
            </button>
            {alertsPausedForLaunch && (
              <span className="cd-alert-launch-hint text-muted text-sm" role="note">
                {ALERT_LAUNCH_WEEK_HINT}
              </span>
            )}
            {alertError && <span className="cd-lot-error">{alertError}</span>}
          </form>
        )}
      </div>
    </div>
  );
}
