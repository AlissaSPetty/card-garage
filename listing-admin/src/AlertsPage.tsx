import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import { supabase } from "./supabaseClient";
import { useUserAlerts, useDeleteAlert } from "./useAlerts";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useIsOperator } from "./useIsOperator";
import { tierAllowsAlerts } from "./tierConfig";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

function fmtCents(cents: number | null): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toFixed(2)}`;
}

export default function AlertsPage({ session, theme, setTheme, onSignOut }: Props) {
  const userId = session.user.id;
  const alerts = useUserAlerts(userId);
  const deleteAlert = useDeleteAlert(userId);
  // MVP-03: creating alerts is paid-only. Existing alerts stay listed and
  // deletable regardless of tier (grandfathered — the cap trigger only
  // blocks new inserts).
  const { tier, tierReady } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const alertsAllowed = tierAllowsAlerts(tier) || isOperator;

  const cardIds = useMemo(
    () => [...new Set((alerts.data ?? []).map((a) => a.pokemon_card_image_id))],
    [alerts.data],
  );
  const cardNames = useQuery({
    queryKey: ["alerts-card-names", cardIds],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select("id, name")
        .in("id", cardIds);
      if (error) throw new Error(error.message);
      const map: Record<string, string> = {};
      for (const row of (data ?? []) as { id: string; name: string }[]) map[row.id] = row.name;
      return map;
    },
    enabled: cardIds.length > 0,
  });

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <Link to="/" className="app-title-link">
            Pokemon Cards
          </Link>
        </div>
        <nav className="app-header-right">
          <Link to="/collection" className="header-nav-link">
            Collection
          </Link>
          <Link to="/alerts" className="header-nav-link header-nav-link--active">
            Alerts
          </Link>
          <Link to="/billing" className="header-nav-link">
            Billing
          </Link>
          <button className="sign-out-button" onClick={onSignOut}>
            Sign out
          </button>
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </nav>
      </header>

      <main className="billing-page">
        <h1 className="billing-page-title">Price Alerts</h1>
        <p className="text-muted">
          Track when a card&apos;s eBay sold average crosses your threshold, or when a card
          enters the Hot 24. Add alerts from any card&apos;s detail page or the Hot 24 widget.
        </p>
        <p className="text-muted text-sm">
          Triggered alerts are emailed to your account address.
        </p>
        {tierReady && !alertsAllowed && (
          <p className="text-muted text-sm">
            Creating new alerts is a paid feature — existing alerts keep working.{" "}
            <Link to="/billing" className="header-nav-link">Upgrade →</Link>
          </p>
        )}

        {alerts.isLoading ? (
          <p className="text-muted">Loading…</p>
        ) : !alerts.data || alerts.data.length === 0 ? (
          <p className="text-muted">No alerts yet.</p>
        ) : (
          <ul className="cd-collection-list">
            {alerts.data.map((a) => (
              <li key={a.id} className="cd-lot-row">
                <Link to={`/card/${a.pokemon_card_image_id}`}>
                  {cardNames.data?.[a.pokemon_card_image_id] ?? "Card"}
                </Link>
                {a.alert_kind !== "hot_mover_enter" && (
                  <span className="cd-collection-finish">
                    {a.grading_company != null
                      ? `${a.grading_company} ${a.grade}`
                      : a.card_type === "Reverse Holo"
                      ? "Rev. Holo"
                      : a.card_type}
                  </span>
                )}
                <span>
                  {a.alert_kind === "hot_mover_enter"
                    ? "enters Hot 24"
                    : `${
                      a.alert_kind === "sold_above" || a.alert_kind === "graded_sold_above"
                        ? "sold ≥ "
                        : "sold ≤ "
                    }${fmtCents(a.threshold_cents)}`}
                </span>
                {a.last_triggered_at && (
                  <span className="text-muted text-sm">
                    last sent {new Date(a.last_triggered_at).toLocaleDateString()}
                  </span>
                )}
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
      </main>
    </div>
  );
}
