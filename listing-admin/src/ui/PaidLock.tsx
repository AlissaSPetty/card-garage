import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { purchasesAllowed } from "../nativePlatform";

/**
 * The single "this is behind a paywall / sign-in" affordance.
 *
 * Two versions had grown up in parallel — `PaidFeatureLock` (`cd-paid-lock`,
 * inline/centered, branches Sign-in vs Upgrade on session) and
 * CollectionPrimitives' `LockedPanel` (`cg-cd-locked`, always Upgrade). This is
 * both, keyed by `variant`. The design rule is visible-but-locked: free users
 * see the feature exists and what it would tell them, never a blank space.
 *
 * CTA logic:
 *  - `signInHref` omitted  → pure upgrade lock (the panel case).
 *  - `signInHref` provided → signed-in (any tier, still RLS-blocked) shows
 *    "Upgrade →"; logged out shows "Sign in →". `requiresPaidTier={false}`
 *    is a session-only gate that never shows the Upgrade branch.
 *
 * In the iOS app (App Store 3.1.1/3.1.3) the Upgrade branch renders NO CTA at
 * all — just the message — since there is no in-app purchase and pointing at
 * buying elsewhere is forbidden. The Sign-in branch is unaffected.
 */

export type PaidLockVariant = "inline" | "centered" | "panel";

export type PaidLockProps = {
  message: ReactNode;
  variant?: PaidLockVariant;
  sessionUserId?: string | null;
  /** Sign-in destination (with ?next=). Omit for a pure upgrade lock. */
  signInHref?: string;
  requiresPaidTier?: boolean;
  /** Overrides the upgrade CTA label. */
  cta?: string;
};

export default function PaidLock({
  message,
  variant = "inline",
  sessionUserId,
  signInHref,
  requiresPaidTier = true,
  cta,
}: PaidLockProps) {
  const canSignIn = signInHref != null;
  const showUpgrade = requiresPaidTier && (!canSignIn || Boolean(sessionUserId));
  const upgradeLabel = cta ?? (variant === "panel" ? "Upgrade to Collector Pro →" : "Upgrade →");
  const canPurchase = purchasesAllowed();

  if (variant === "panel") {
    return (
      <div className="cg-cd-locked">
        <p className="cg-cd-locked-copy">{message}</p>
        {showUpgrade ? (
          canPurchase && (
            <Link to="/settings#set-sec-plan" className="cg-cd-locked-cta">
              {upgradeLabel}
            </Link>
          )
        ) : (
          <Link to={signInHref!} className="cg-cd-locked-cta">
            Sign in →
          </Link>
        )}
      </div>
    );
  }

  const ctaLink = showUpgrade ? (
    canPurchase ? (
      <Link to="/settings#set-sec-plan" className="header-nav-link">
        {upgradeLabel}
      </Link>
    ) : null
  ) : (
    <Link to={signInHref!} className="header-nav-link">
      Sign in →
    </Link>
  );

  if (variant === "centered") {
    return (
      <div className="cd-paid-lock cd-paid-lock--centered">
        <p className="text-muted cd-paid-lock-message">{message}</p>
        {ctaLink}
      </div>
    );
  }

  return (
    <p className="text-muted text-sm cd-paid-lock">
      {message} {ctaLink}
    </p>
  );
}
