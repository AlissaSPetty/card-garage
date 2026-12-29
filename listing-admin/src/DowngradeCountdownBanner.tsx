import { useState } from "react";
import { isPaidTier } from "./tierConfig";
import { purchasesAllowed } from "./nativePlatform";
import { Btn, Note } from "./ui";
import { useSubscriptionTier } from "./useSubscriptionTier";
import ChangesSheet from "./settings/ChangesSheet";
import { useBillingStatus } from "./settings/useDowngrade";
import { useStripe } from "./settings/useStripe";
import "./settings/settings.css";

/**
 * "Your payment didn’t go through", for a paid collector whose plan is past due
 * (collaborative binders §7). A renewing plan gets no notice: what would change
 * is shown only when switching to free. A plan set to end can't be told apart
 * from a renewing one, because we don't store Stripe's `cancel_at_period_end`.
 */
export default function DowngradeCountdownBanner({ userId }: { userId: string }) {
  const { tier, tierReady } = useSubscriptionTier(userId);
  const { data: status } = useBillingStatus(userId);
  const stripe = useStripe();
  const [open, setOpen] = useState(false);

  if (status !== "past_due" || !tierReady || !isPaidTier(tier)) return null;

  // iOS app: the same facts, with no way to pay (App Store 3.1.1/3.1.3).
  const canPurchase = purchasesAllowed();
  const updatePayment = () => void stripe.open("stripe-create-portal");

  return (
    <div className="ac-billing">
      <Note
        role="status"
        title="Your payment didn’t go through"
        actions={
          <>
            {canPurchase && (
              <Btn size="sm" variant="hero" busy={stripe.busy} onClick={updatePayment}>
                Update payment
              </Btn>
            )}
            <Btn size="sm" variant="quiet" onClick={() => setOpen(true)}>
              See what changes
            </Btn>
          </>
        }
      >
        {canPurchase
          ? "Update your card to keep your extra binders, price alerts and charts."
          : "We couldn’t renew your plan."}
        {stripe.error && (
          <p className="cx-error" role="alert">
            {stripe.error}
          </p>
        )}
      </Note>
      <ChangesSheet
        open={open}
        onClose={() => setOpen(false)}
        userId={userId}
        title="If we can’t renew your plan"
        sub="Nothing changes while we keep trying your card. After that:"
      >
        {canPurchase && (
          <Btn block busy={stripe.busy} onClick={updatePayment}>
            Update payment
          </Btn>
        )}
        <Btn variant="quiet" block onClick={() => setOpen(false)}>
          Close
        </Btn>
      </ChangesSheet>
    </div>
  );
}
