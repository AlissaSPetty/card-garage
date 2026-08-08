import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import { fmtCents } from "./priceFormat";
import { useCreateAlert, useDeleteAlert } from "./useAlerts";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useIsOperator } from "./useIsOperator";
import { tierAllowsAlerts, alertCapForTier } from "./tierConfig";
import { HoldingArt, LockedPanel, EmptyNote, SkeletonRows } from "./collection/CollectionPrimitives";
import { useWatchlist, useToggleWatchlist } from "./useWatchlist";
import { useAlertsData } from "./alerts/useAlertsData";
import AlertsTable from "./alerts/AlertsTable";
import NewAlertPopover from "./alerts/NewAlertPopover";
import DealsTab from "./alerts/DealsTab";
import WishlistTab from "./alerts/WishlistTab";
import { alertCounts, rowMatchesQuery, type AlertChip, type AlertRow } from "./alerts/alertsModel";

/** The three top-level views on the Price Alerts page. */
type AlertsTab = "all" | "deals" | "wishlist";

/** Stable empty set so a not-yet-loaded watchlist doesn't re-key row props. */
const EMPTY_WATCHED: ReadonlySet<string> = new Set();

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

/**
 * Price Alerts management page — rebuilt to the Ledger design
 * (docs/design/price-alerts-handoff/). Every alert the user owns on one screen,
 * grouped into Single cards and Sealed products, each row showing current sold
 * price + delta, a 90-day sparkline with the thresholds drawn on it, the alert
 * chips, and when each last fired.
 *
 * Built on the existing alert_subscriptions backend (useAlerts create/delete).
 * Creating alerts is paid-only (server-enforced by the tier cap trigger); the
 * UI mirrors the cap for proactive disabling only.
 */
export default function AlertsPage({ session, theme, setTheme, onSignOut }: Props) {
  const userId = session.user.id;
  const data = useAlertsData(userId);
  const createAlert = useCreateAlert(userId);
  const deleteAlert = useDeleteAlert(userId);

  const { tier, tierReady } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const alertsAllowed = tierAllowsAlerts(tier) || isOperator;
  const alertCap = isOperator ? null : alertCapForTier(tier);

  const [tab, setTab] = useState<AlertsTab>("all");
  const [query, setQuery] = useState("");
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<{ chip: AlertChip; row: AlertRow } | null>(null);

  const watchlistQuery = useWatchlist(userId);
  const watchedCount = watchlistQuery.data?.size ?? 0;
  const watchedIds = watchlistQuery.data ?? EMPTY_WATCHED;
  const toggleWatch = useToggleWatchlist(userId);
  const onToggleWatch = (cardId: string, watched: boolean) =>
    toggleWatch.mutate({ cardId, watched });

  const allRows = useMemo(() => [...data.singles, ...data.sealed], [data.singles, data.sealed]);
  const counts = useMemo(() => alertCounts(allRows), [allRows]);

  const applyQuery = (rows: AlertRow[]) => rows.filter((r) => rowMatchesQuery(r, query));
  const singles = applyQuery(data.singles);
  const sealed = applyQuery(data.sealed);

  const totalAlertCount = data.alerts.length;
  const atCap = alertCap != null && totalAlertCount >= alertCap;
  const alertedCardIds = useMemo(
    () => new Set(data.alerts.map((a) => a.pokemon_card_image_id)),
    [data.alerts],
  );

  const onRequestRemove = (chip: AlertChip, row: AlertRow) => {
    if (row.chips.length === 1) {
      setConfirmRemove({ chip, row });
    } else {
      deleteAlert.mutate({ alertId: chip.id });
    }
  };

  const hasAnyAlerts = totalAlertCount > 0;

  return (
    <div className="app-shell cg-cd">
      <header className="app-header">
        <div className="app-header-left">
          <Link to="/" className="app-title-link">Card Garage</Link>
        </div>
        <nav className="app-header-right">
          <Link to="/collection" className="header-nav-link">Collection</Link>
          <Link to="/alerts" className="header-nav-link header-nav-link--active">Alerts</Link>
          <Link to="/billing" className="header-nav-link">Billing</Link>
          <button className="sign-out-button" onClick={onSignOut}>Sign out</button>
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </nav>
      </header>

      <main className="cg-cd-main cg-cd-alerts-main">
        {/* Header */}
        <div className="cg-cd-header">
          <div className="cg-cd-header-titles">
            <div className="cg-cd-breadcrumb">
              <Link to="/collection" className="cg-cd-foot-link">My Collection</Link> / Price alerts
            </div>
            <h1 className="cg-cd-title">Price alerts</h1>
            <p className="cg-cd-methodology">
              {counts.total} {counts.total === 1 ? "alert" : "alerts"} on {allRows.length}{" "}
              {allRows.length === 1 ? "item" : "items"} · {counts.hit} triggered. We email the moment a
              price crosses your number, then wait 24 hours before that alert can fire again.
            </p>
          </div>
          {alertsAllowed && (
            <div className="cg-cd-header-actions">
              <button
                type="button"
                className="cg-cd-btn cg-cd-btn--primary"
                disabled={atCap}
                onClick={() => setPopoverOpen((v) => !v)}
                title={atCap ? "You've reached your plan's alert limit" : undefined}
              >
                + New alert
              </button>
              {popoverOpen && (
                <NewAlertPopover
                  createAlert={createAlert}
                  alertedCardIds={alertedCardIds}
                  onClose={() => setPopoverOpen(false)}
                />
              )}
            </div>
          )}
        </div>

        {/* Email-destination bar */}
        {alertsAllowed && (
          <div className="cg-cd-alert-emailbar">
            <i className="cg-cd-alert-emaildot" aria-hidden="true" />
            <span className="cg-cd-alert-emaillabel">SENDING TO</span>
            <span className="cg-cd-alert-emailaddr">{session.user.email ?? "—"}</span>
            <span className="cg-cd-alert-emailcadence">
              immediately, one email per crossing · 24-hour cooldown per alert
            </span>
            <Link to="/settings" className="cg-cd-foot-link cg-cd-alert-emailchange">
              Change →
            </Link>
          </div>
        )}

        {/* Locked (free tier) */}
        {tierReady && !alertsAllowed ? (
          <LockedPanel>
            Price alerts email you when a card or sealed product you follow crosses a threshold you
            set — whether you're waiting to sell high or buy low. They are a Collector Pro feature.
          </LockedPanel>
        ) : (
          <>
            {/* Tabs + search. The tabs are top-level views, not alert filters:
                ALL = your alerts, 25% OFF = the deal finder, WISHLIST = your
                watched cards (add an alert inline). Search only applies to the
                two personal, row-based tabs. */}
            <div className="cg-cd-alert-toolbar">
              <div className="cg-cd-seg cg-cd-seg--sm" role="group" aria-label="Alerts view">
                {(["all", "deals", "wishlist"] as AlertsTab[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`cg-cd-seg-btn${tab === t ? " is-active" : ""}`}
                    aria-pressed={tab === t}
                    onClick={() => setTab(t)}
                  >
                    {t === "all"
                      ? `ALL ${counts.total}`
                      : t === "deals"
                        ? "25% OFF"
                        : `WISHLIST ${watchedCount}`}
                  </button>
                ))}
              </div>
              {tab !== "deals" && (
                <input
                  type="text"
                  className="cg-cd-alert-searchbox"
                  value={query}
                  placeholder={tab === "wishlist" ? "Search your wishlist" : "Search your alerts"}
                  aria-label={tab === "wishlist" ? "Search your wishlist" : "Search your alerts"}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
            </div>

            {tab === "all" &&
              (data.isLoading ? (
                <div className="cg-cd-section cg-cd-section--raised">
                  <div className="cg-cd-section-head"><h2 className="cg-cd-eyebrow">Your alerts</h2></div>
                  <SkeletonRows count={5} />
                </div>
              ) : data.error ? (
                <div className="cg-cd-section cg-cd-section--raised">
                  <EmptyNote>Couldn't load your alerts. Refresh to try again.</EmptyNote>
                </div>
              ) : !hasAnyAlerts ? (
                <EmptyAlerts atCap={atCap} onNew={() => setPopoverOpen(true)} />
              ) : (
                <>
                  {singles.length > 0 && (
                    <AlertsTable
                      title="Single cards"
                      countMeta={tableMeta(singles, "card")}
                      rows={singles}
                      createAlert={createAlert}
                      deleteAlert={deleteAlert}
                      costBasisByKey={data.costBasisByKey}
                      atCap={atCap}
                      onRequestRemove={onRequestRemove}
                      dealByCard={data.dealByCard}
                      session={session}
                      watchedIds={watchedIds}
                      onToggleWatch={onToggleWatch}
                    />
                  )}
                  {sealed.length > 0 && (
                    <AlertsTable
                      title="Sealed products"
                      countMeta={tableMeta(sealed, "product")}
                      rows={sealed}
                      createAlert={createAlert}
                      deleteAlert={deleteAlert}
                      costBasisByKey={data.costBasisByKey}
                      atCap={atCap}
                      onRequestRemove={onRequestRemove}
                      dealByCard={data.dealByCard}
                      session={session}
                      watchedIds={watchedIds}
                      onToggleWatch={onToggleWatch}
                    />
                  )}
                  {singles.length === 0 && sealed.length === 0 && (
                    <EmptyNote>No alerts match this search.</EmptyNote>
                  )}
                </>
              ))}

            {tab === "deals" && <DealsTab session={session} />}

            {tab === "wishlist" && (
              <WishlistTab
                userId={userId}
                query={query}
                createAlert={createAlert}
                deleteAlert={deleteAlert}
                atCap={atCap}
                onRequestRemove={onRequestRemove}
                watchedIds={watchedIds}
                onToggleWatch={onToggleWatch}
              />
            )}
          </>
        )}
      </main>

      {confirmRemove && (
        <RemoveLastConfirm
          chip={confirmRemove.chip}
          row={confirmRemove.row}
          pending={deleteAlert.isPending}
          onKeep={() => setConfirmRemove(null)}
          onRemove={() => {
            deleteAlert.mutate(
              { alertId: confirmRemove.chip.id },
              { onSettled: () => setConfirmRemove(null) },
            );
          }}
        />
      )}
    </div>
  );
}

function tableMeta(rows: AlertRow[], noun: string): string {
  const alerts = rows.reduce((n, r) => n + r.chips.length, 0);
  return `${alerts} ${alerts === 1 ? "ALERT" : "ALERTS"} · ${rows.length} ${
    rows.length === 1 ? noun.toUpperCase() : `${noun.toUpperCase()}S`
  }`;
}

function EmptyAlerts({ atCap, onNew }: { atCap: boolean; onNew: () => void }) {
  return (
    <div className="cg-cd-section cg-cd-section--raised cg-cd-alert-empty">
      <h2 className="cg-cd-alert-empty-title">No alerts yet</h2>
      <p className="cg-cd-alert-empty-copy">
        Set a target on any card or sealed product and we'll email you the moment the market crosses
        it — whether you're waiting to sell high or buy low.
      </p>
      <button type="button" className="cg-cd-btn cg-cd-btn--primary" disabled={atCap} onClick={onNew}>
        + New alert
      </button>
    </div>
  );
}

function RemoveLastConfirm({
  chip,
  row,
  pending,
  onKeep,
  onRemove,
}: {
  chip: AlertChip;
  row: AlertRow;
  pending: boolean;
  onKeep: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="cg-cd-alert-modal-overlay" role="dialog" aria-modal="true" aria-label="Remove last alert">
      <div className="cg-cd-alert-modal">
        <h3 className="cg-cd-alert-modal-title">Remove your last alert on this {row.isSealed ? "product" : "card"}?</h3>
        <div className="cg-cd-alert-modal-item">
          <HoldingArt imageUrl={row.imageUrl} name={row.name} cardId={row.cardId} size="xs" />
          <span className="cg-cd-row-id">
            <span className="cg-cd-row-name">{row.name}</span>
            <span className="cg-cd-row-sub">
              {chip.glyph} {chip.word}
              {chip.thresholdCents != null && ` ${fmtCents(chip.thresholdCents)}`}
            </span>
          </span>
        </div>
        <p className="cg-cd-alert-modal-copy">
          The {row.isSealed ? "product" : "card"} drops off your alerts page but stays in your
          collection. You can add a new alert any time.
        </p>
        <div className="cg-cd-alert-modal-actions">
          <button type="button" className="cg-cd-btn cg-cd-btn--ghost" onClick={onKeep}>Keep it</button>
          <button type="button" className="cg-cd-btn cg-cd-btn--danger" disabled={pending} onClick={onRemove}>
            {pending ? "…" : "Remove alert"}
          </button>
        </div>
      </div>
    </div>
  );
}
