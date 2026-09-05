import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { signInPath } from "./authRedirect";
import { writeActiveCollectionId } from "./activeCollection";
import { useAcceptInvite, binderErrorMessage } from "./useBinder";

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
  const acceptInvite = useAcceptInvite(session?.user?.id);
  const attemptedRef = useRef(false);
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "working" }
    | { kind: "joined" }
    | { kind: "already" }
    | { kind: "failed"; message: string }
  >({ kind: "idle" });

  const signedIn = session != null;
  // The mutate fn is stable for a given mutation instance; the effect is
  // one-shot anyway (attemptedRef), so it is deliberately not in the deps.
  const mutate = acceptInvite.mutate;

  useEffect(() => {
    if (!signedIn || !token || attemptedRef.current) return;
    attemptedRef.current = true;
    setState({ kind: "working" });
    mutate(token, {
      onSuccess: (collectionId) => {
        // Land them in the binder they just joined — otherwise "go to my
        // collection" shows the personal one and the invite looks like it
        // did nothing.
        if (typeof collectionId === "string" && collectionId) {
          writeActiveCollectionId(collectionId);
        }
        setState({ kind: "joined" });
      },
      onError: (err) => {
        const code = errorCode(err);
        if (code === "ZB052") {
          setState({ kind: "already" });
          return;
        }
        setState({
          kind: "failed",
          message: (code && INVITE_ERROR_COPY[code]) || binderErrorMessage(err),
        });
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, token]);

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
        ) : state.kind === "working" || state.kind === "idle" ? (
          <p className="text-muted" aria-live="polite">
            Accepting your invitation…
          </p>
        ) : state.kind === "joined" ? (
          <>
            <p className="text-muted" role="status">
              You&apos;ve joined the binder!
            </p>
            <Link className="cg-cd-btn cg-cd-btn--primary" to="/collection">
              Go to my collection →
            </Link>
          </>
        ) : state.kind === "already" ? (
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
              {state.message}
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
