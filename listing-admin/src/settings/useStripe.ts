import { useState } from "react";
import { supabase, supabaseUrl } from "../supabaseClient";
import { purchasesAllowed } from "../nativePlatform";

export type StripeFunction = "stripe-create-checkout" | "stripe-create-portal";

/** Sends the signed-in user to Stripe Checkout or the billing portal. */
export function useStripe() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open(path: StripeFunction) {
    // Nothing renders a Stripe trigger on iOS; never open one if a control slips in.
    if (!purchasesAllowed()) return;
    setError(null);
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const res = await fetch(`${supabaseUrl}/functions/v1/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session?.access_token}`,
        },
      });
      const body = await res.json();
      if (!res.ok || !body.url) throw new Error(body.error ?? "Something went wrong");
      window.location.href = body.url as string;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  }

  return { open, busy, error };
}
