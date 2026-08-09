import { Link } from "react-router-dom";

/**
 * Upgrade→/Sign in→ CTA shared by CardDetailPage's paid-feature-gated
 * sections (graded prices, price history, alerts) and its session-gated
 * collection panel. Signed in (any tier, feature still blocked by RLS) shows
 * "Upgrade →"; logged out shows "Sign in →". Pass `requiresPaidTier={false}`
 * for a purely session-gated CTA (e.g. collection tracking, which is free
 * once signed in) — it never shows the Upgrade branch.
 */
export type PaidFeatureLockProps = {
  message: string;
  sessionUserId: string | undefined | null;
  signInHref: string;
  requiresPaidTier?: boolean;
  /** "centered" matches the old graded-prices lock's standalone panel look
   *  (message on its own line, CTA below, centered) — everywhere else is a
   *  single inline sentence with a trailing CTA link. */
  variant?: "inline" | "centered";
};

export default function PaidFeatureLock({
  message,
  sessionUserId,
  signInHref,
  requiresPaidTier = true,
  variant = "inline",
}: PaidFeatureLockProps) {
  const showUpgrade = requiresPaidTier && Boolean(sessionUserId);
  const cta = showUpgrade ? (
    <Link to="/settings#set-sec-plan" className="header-nav-link">
      Upgrade →
    </Link>
  ) : (
    <Link to={signInHref} className="header-nav-link">
      Sign in →
    </Link>
  );

  if (variant === "centered") {
    return (
      <div className="cd-paid-lock cd-paid-lock--centered">
        <p className="text-muted cd-paid-lock-message">{message}</p>
        {cta}
      </div>
    );
  }

  return (
    <p className="text-muted text-sm cd-paid-lock">
      {message} {cta}
    </p>
  );
}
