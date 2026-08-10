import PaidLock from "./ui/PaidLock";

/**
 * Thin back-compat wrapper over the shared {@link PaidLock}. Kept so the
 * CardDetailPage panels can keep importing `PaidFeatureLock` by name; new code
 * should import `ui/PaidLock` directly.
 */
export type PaidFeatureLockProps = {
  message: string;
  sessionUserId: string | undefined | null;
  signInHref: string;
  requiresPaidTier?: boolean;
  variant?: "inline" | "centered";
};

export default function PaidFeatureLock({
  message,
  sessionUserId,
  signInHref,
  requiresPaidTier = true,
  variant = "inline",
}: PaidFeatureLockProps) {
  return (
    <PaidLock
      message={message}
      variant={variant}
      sessionUserId={sessionUserId}
      signInHref={signInHref}
      requiresPaidTier={requiresPaidTier}
    />
  );
}
