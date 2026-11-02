import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import {
  BILLING_PERIOD_QUERY_PREFIX,
  DOWNGRADE_PREVIEW_QUERY_PREFIX,
} from "./billingQuery";
import { isPaidTier } from "./tierConfig";
import { purchasesAllowed } from "./nativePlatform";
import { Button } from "./ui";
import { useSubscriptionTier } from "./useSubscriptionTier";

/**
 * DowngradeCountdownBanner — collaborative binders §7.
 *
 * Tells a paid collector, BEFORE it happens, exactly what a lapse would do to
 * their binders and alerts: which counts get archived, which private binder
 * becomes public, how many alerts go. The numbers come from
 * `preview_downgrade_effects()` (migration 20261043000000), which is the same
 * four passes `enforce_downgrade_for_user()` runs, measured against the free
 * caps — so the banner and the enforcement can't drift into disagreeing.
 *
 * WHY THE COPY NEVER SAYS "EXPIRES"
 * `billing_subscriptions` does not store Stripe's `cancel_at_period_end`
 * (Stripe reports a scheduled cancellation on `customer.subscription.updated`
 * with the status still `active`, and our webhook only records tier/status/
 * period end). So from our data a renewal date and an expiry date are the same
 * timestamp and we genuinely cannot tell them apart. Every sentence here is
 * therefore conditional — "if it doesn't renew" — because asserting an expiry
 * to someone whose card is about to be charged normally is a lie the product
 * would tell every month. Storing that flag is the follow-up that would let
 * this be assertive; until then, conditional is the honest register.
 *
 * SHOW RULES (all must hold, or it renders nothing):
 *   1. the viewer is on a paid tier, resolved (never flash at a free user);
 *   2. either the subscription is `past_due` — a real, represented problem —
 *      or the period end is inside the next 14 days;
 *   3. the preview says at least one thing would actually change. A banner
 *      that warns about nothing is noise, and it is the case for most users:
 *      five binders and no alerts survives a downgrade untouched.
 *
 * The whole component is one narrow surface deliberately: it does not offer to
 * archive anything, and it never blocks the page.
 */

export type DowngradePreview = {
  binders_to_archive: number;
  private_to_flip: number;
  alerts_to_delete: number;
  binders_over_collab_cap: number;
};

type BillingPeriodRow = {
  status: string | null;
  current_period_end: string | null;
};

/** Days from now until `iso`, rounded up. Null when there is no date. */
export function daysUntil(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  return Math.ceil((ms - now) / 86_400_000);
}

export const DOWNGRADE_WARNING_DAYS = 14;

/**
 * The plain-English list the banner reads out. Exported because the ordering
 * and pluralisation are the part worth pinning in a test — the component
 * around it is a div.
 *
 * Order matches the order enforcement applies the passes, so a reader who
 * checks afterwards sees things happen in the order they were promised.
 */
export function downgradeEffectSentences(preview: DowngradePreview): string[] {
  const out: string[] = [];
  const binders = (n: number) => (n === 1 ? "binder" : "binders");

  if (preview.binders_over_collab_cap > 0) {
    out.push(
      `${preview.binders_over_collab_cap} shared ${binders(preview.binders_over_collab_cap)} over the free collaborator limit would be archived`,
    );
  }
  if (preview.binders_to_archive > 0) {
    out.push(
      `your ${preview.binders_to_archive} least-recently-used ${binders(preview.binders_to_archive)} would be archived`,
    );
  }
  if (preview.private_to_flip > 0) {
    out.push(
      `${preview.private_to_flip} private ${binders(preview.private_to_flip)} would become public`,
    );
  }
  if (preview.alerts_to_delete > 0) {
    out.push(
      preview.alerts_to_delete === 1
        ? "your 1 price alert would be removed"
        : `all ${preview.alerts_to_delete} of your price alerts would be removed`,
    );
  }
  return out;
}

function useBillingPeriod(userId: string | undefined) {
  return useQuery<BillingPeriodRow | null>({
    queryKey: [BILLING_PERIOD_QUERY_PREFIX, userId],
    enabled: Boolean(userId),
    staleTime: 300_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("billing_subscriptions")
        .select("status, current_period_end")
        .eq("user_id", userId as string)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as BillingPeriodRow | null) ?? null;
    },
  });
}

function useDowngradePreview(userId: string | undefined, enabled: boolean) {
  return useQuery<DowngradePreview | null>({
    queryKey: [DOWNGRADE_PREVIEW_QUERY_PREFIX, userId],
    // The RPC is only worth a round trip once we know the viewer is in the
    // warning window at all.
    enabled: enabled && Boolean(userId),
    staleTime: 300_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("preview_downgrade_effects", {
        p_user_id: userId as string,
      });
      if (error) throw new Error(error.message);
      return (data as DowngradePreview | null) ?? null;
    },
  });
}

export default function DowngradeCountdownBanner({ userId }: { userId: string }) {
  const { tier, tierReady } = useSubscriptionTier(userId);
  const { data: billing } = useBillingPeriod(userId);

  const periodEnd = billing?.current_period_end ?? null;
  const isPastDue = billing?.status === "past_due";
  const days = daysUntil(periodEnd);
  const inRenewalWindow = days != null && days <= DOWNGRADE_WARNING_DAYS;

  // `tierReady` matters: without it the banner would blink on every load while
  // the tier query resolves from its fail-closed "free" default.
  const inWindow = tierReady && isPaidTier(tier) && (isPastDue || inRenewalWindow);

  const { data: preview } = useDowngradePreview(userId, inWindow);

  if (!inWindow || preview == null) return null;

  const effects = downgradeEffectSentences(preview);
  if (effects.length === 0) return null;

  const dateLabel = periodEnd
    ? new Date(periodEnd).toLocaleDateString(undefined, { month: "short", day: "numeric" })
    : null;

  const lead = isPastDue
    ? "Your last payment didn't go through."
    : dateLabel != null
      ? `Your plan renews ${dateLabel}.`
      : "Your plan is ending soon.";

  // iOS app: same warning, but no plan link and no "upgrade" wording (App
  // Store 3.1.1/3.1.3 — nativePlatform.ts purchasesAllowed()).
  const canPurchase = purchasesAllowed();

  return (
    <div className="cg-downgrade-banner" role="status">
      <p className="cg-downgrade-text">
        <strong>{lead}</strong> If it doesn&apos;t renew, {effects.join("; ")}. Archived
        binders keep everything in them
        {canPurchase ? " and can be restored by upgrading again." : "."}
      </p>
      {canPurchase && (
        <Button
          family="cd"
          variant="ghost"
          to="/settings#set-sec-plan"
          className="cg-downgrade-action"
        >
          Manage plan →
        </Button>
      )}
    </div>
  );
}
