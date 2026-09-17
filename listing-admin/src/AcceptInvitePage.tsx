import { useEffect, useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { signInPath } from "./authRedirect";
import { writeActiveCollectionId } from "./activeCollection";
import { useAcceptInviteQuery, binderErrorMessage } from "./useBinder";
import { useToast } from "./toast";

/**
 * AcceptInvitePage — the `/accept-invite?token=…` landing page for a binder
 * invitation email.
 *
 * Public route: an invitee usually arrives logged out (often on a device that
 * has never seen this app), so the signed-out state is a first-class branch,
 * not an error. It links to `/auth?next=/accept-invite?token=…` so the token
 * survives the round trip through sign-up.
 *
 * Signed in, the token is redeemed once on mount. There is deliberately no
 * retry button: `accept_invite()` is not idempotent in its *messaging* — a
 * second call on a token that already worked answers ZB052 "already a member",
 * which is a fine thing to read but a terrible thing to make somebody trigger.
 * The one-shot ref guard below also absorbs StrictMode's double effect in dev.
 */

/** Per-code copy. Anything not listed falls through to binderErrorMessage(). */
const INVITE_ERROR_COPY: Record<string, string> = {
  ZB050: "This invitation has expired or is not valid.",
  ZB051: "This invitation was sent to a different email address.",
  ZB052: "You're already a member of this binder.",
};

function errorCode(err: unknown): string | null {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return null;
}

export default function AcceptInvitePage({ session }: { session: Session | null }) {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";
  const signedIn = session != null;
  // Redeem the invite as a token-keyed QUERY (useAcceptInviteQuery), NOT a
  // mutation fired from an effect. A useMutation triggered in useEffect is lost
  // under StrictMode's dev double-mount — the throwaway first mount consumes the
  // one-shot accept and the surviving mount's observer stays idle, hanging the
  // page on "Accepting…" while the accept itself succeeded. A query dedupes by
  // key (fires once) and caches its result, so the surviving mount reads the
  // real success/error. See the hook for the one-shot no-refetch settings.
  const accept = useAcceptInviteQuery(session?.user?.id, token, signedIn);

  // On success: mark the joined binder active, toast it by name, and go to My
  // Collection (replace history so Back doesn't return to this consumed link).
  // handledRef fires the side effect once — the token-keyed query result is
  // cached, so a StrictMode remount or a revisit re-reads success but must not
  // re-toast/redirect.
  const navigate = useNavigate();
  const { addToast } = useToast();
  const handledRef = useRef(false);
  useEffect(() => {
    if (!accept.isSuccess || handledRef.current) return;
    handledRef.current = true;
    const name = accept.data?.name?.trim() || "the binder";
    if (accept.data?.collectionId) {
      writeActiveCollectionId(accept.data.collectionId);
    }
    addToast(`Successfully joined ${name}`);
    navigate("/collection", { replace: true });
  }, [accept.isSuccess, accept.data, addToast, navigate]);

  const errCode = accept.isError ? errorCode(accept.error) : null;

  return (
    // `cg-cd` carries the --cd-* token block the cg-cd-btn classes below read;
    // it is otherwise only a background, so it composes with the auth shell.
    <div className="app-shell app-shell--auth cg-cd">
      <h1 className="app-title">Card Garage</h1>
      <section className="auth-check-email cg-invite">
        <h2 className="cg-invite-title">Binder invitation</h2>

        {!token ? (
          <p className="text-muted">
            This link is missing its invitation token. Open the link from your invitation
            email again, or ask whoever invited you to send a new one.
          </p>
        ) : !signedIn ? (
          <>
            <p className="text-muted">
              You need an account to accept this invitation.
            </p>
            {/* signInPath() encodes the whole path, so the ?token= survives
                the round trip (sanitizeNextPath preserves a query string). */}
            <Link
              className="cg-cd-btn cg-cd-btn--primary"
              to={signInPath(`/accept-invite?token=${token}`)}
            >
              Sign in / Create account →
            </Link>
          </>
        ) : accept.isPending ? (
          <p className="text-muted" aria-live="polite">
            Accepting your invitation…
          </p>
        ) : accept.isSuccess ? (
          <p className="text-muted" role="status">
            You&apos;ve joined — taking you to your collection…
          </p>
        ) : errCode === "ZB052" ? (
          <>
            <p className="text-muted" role="status">
              {INVITE_ERROR_COPY.ZB052}
            </p>
            <Link className="cg-cd-btn cg-cd-btn--primary" to="/collection">
              Go to my collection →
            </Link>
          </>
        ) : (
          <>
            <p className="error" role="alert">
              {(errCode && INVITE_ERROR_COPY[errCode]) ||
                binderErrorMessage(accept.error)}
            </p>
            <Link className="cg-cd-btn cg-cd-btn--ghost" to="/collection">
              Go to my collection →
            </Link>
          </>
        )}
      </section>
    </div>
  );
}
