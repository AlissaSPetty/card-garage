import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import { supabase, supabaseUrl } from "./supabaseClient";
import ThemeToggle from "./ThemeToggle";

export const BILLING_QUERY_PREFIX = "billing-subscription";

type BillingRow = {
  tier: "free" | "collector_pro" | "seller_pro" | "collector_seller" | "shop";
  status: "active" | "trialing" | "past_due" | "canceled" | "incomplete";
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  current_period_end: string | null;
};

const TIER_LABELS: Record<BillingRow["tier"], string> = {
  free: "Free",
  collector_pro: "Collector Pro",
  seller_pro: "Seller Pro",
  collector_seller: "Collector + Seller",
  shop: "Shop",
};

const TIER_PRICE: Record<BillingRow["tier"], string> = {
  free: "",
  collector_pro: "$8/mo",
  seller_pro: "$12/mo",
  collector_seller: "$18/mo",
  shop: "$25/mo",
};

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

export default function BillingPage({ session, theme, setTheme, onSignOut }: Props) {
  const userId = session.user.id;
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: billing, isLoading } = useQuery<BillingRow | null>({
    queryKey: [BILLING_QUERY_PREFIX, userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_subscriptions")
        .select("tier, status, stripe_customer_id, stripe_subscription_id, current_period_end")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });

  async function callEdgeFunction(path: string): Promise<string> {
    const res = await fetch(`${supabaseUrl}/functions/v1/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
    });
    const body = await res.json();
    if (!res.ok || !body.url) {
      throw new Error(body.error ?? "Unexpected error");
    }
    return body.url as string;
  }

  async function handleUpgrade() {
    setActionError(null);
    setBusy(true);
    try {
      const url = await callEdgeFunction("stripe-create-checkout");
      window.location.href = url;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  }

  async function handleManage() {
    setActionError(null);
    setBusy(true);
    try {
      const url = await callEdgeFunction("stripe-create-portal");
      window.location.href = url;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  }

  const tier = billing?.tier ?? "free";
  const status = billing?.status ?? "active";
  const hasStripeSubscription = !!billing?.stripe_subscription_id;
  const periodEnd = billing?.current_period_end
    ? new Date(billing.current_period_end).toLocaleDateString()
    : null;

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
          <Link to="/alerts" className="header-nav-link">
            Alerts
          </Link>
          <Link to="/billing" className="header-nav-link header-nav-link--active">
            Billing
          </Link>
          <button className="sign-out-button" onClick={onSignOut}>
            Sign out
          </button>
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </nav>
      </header>

      <main className="billing-page">
        <h1 className="billing-page-title">Billing &amp; Subscription</h1>
        <p className="text-muted">{session.user.email}</p>

        {isLoading ? (
          <p className="text-muted">Loading…</p>
        ) : (
          <div className="billing-card">
            {status === "past_due" && (
              <div className="billing-banner billing-banner--warning">
                <strong>Payment failed.</strong> Update your payment method to keep Seller Pro
                access.{" "}
                {hasStripeSubscription && (
                  <button
                    className="billing-banner-link"
                    onClick={handleManage}
                    disabled={busy}
                  >
                    Update payment method
                  </button>
                )}
              </div>
            )}

            <div className="billing-plan-row">
              <div>
                <span className="billing-tier-badge billing-tier-badge--{tier}">
                  {TIER_LABELS[tier]}
                  {TIER_PRICE[tier] ? ` · ${TIER_PRICE[tier]}` : ""}
                </span>

                {status === "trialing" && (
                  <span className="billing-status-badge billing-status-badge--trial">
                    Free trial
                    {periodEnd ? ` · ends ${periodEnd}` : ""}
                  </span>
                )}
                {status === "canceled" && (
                  <span className="billing-status-badge billing-status-badge--canceled">
                    Canceled
                  </span>
                )}
              </div>

              <div className="billing-actions">
                {tier === "free" && (
                  <button
                    className="billing-upgrade-button"
                    onClick={handleUpgrade}
                    disabled={busy}
                  >
                    {busy ? "Redirecting…" : "Upgrade to Seller Pro · $12/mo"}
                  </button>
                )}

                {hasStripeSubscription && tier !== "free" && (
                  <button
                    className="billing-manage-button"
                    onClick={handleManage}
                    disabled={busy}
                  >
                    {busy ? "Redirecting…" : "Manage subscription"}
                  </button>
                )}
              </div>
            </div>

            {actionError && <p className="error">{actionError}</p>}

            <div className="billing-plan-features">
              {tier === "free" ? (
                <ul>
                  <li>Full catalog — 250k+ cards</li>
                  <li>Hot 24 price movers</li>
                  <li>Finish-aware sold comps (Normal / Holo / Reverse Holo)</li>
                  <li>eBay active listings per card</li>
                  <li className="billing-feature--locked">Graded card prices (PSA / CGC / BGS / SGC)</li>
                  <li className="billing-feature--locked">Price alerts</li>
                  <li className="billing-feature--locked">Price history charts</li>
                </ul>
              ) : (
                <ul>
                  <li>Full catalog — 250k+ cards</li>
                  <li>Finish-aware sold comps + eBay active listings</li>
                  <li>Graded card prices (PSA / CGC / BGS / SGC)</li>
                  <li>Price alerts</li>
                  <li>Price history charts</li>
                  <li>Portfolio history &amp; unrealized P&amp;L</li>
                </ul>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
