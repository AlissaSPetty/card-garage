import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { signInPath } from "./authRedirect";
import { writeActiveCollectionId } from "./activeCollection";
import {
  ACCEPT_INVITE_QUERY_KEY_PREFIX,
  binderErrorCode,
  binderErrorMessage,
  useAcceptInviteQuery,
} from "./useBinder";
import { supabase } from "./supabaseClient";
import { useToast } from "./toast";
import { Btn, CardArt, Hero, Page } from "./ui";
import "./binders.css";

/**
 * `/accept-invite?token=…`, where the link in an invitation email lands.
 *
 * Public: an invitee usually arrives signed out, often on a device that has
 * never seen this app, so that is a first-class state. Its button goes to
 * `/auth?next=/accept-invite?token=…`, so the token survives signing up.
 *
 * Signed in, the token is redeemed once on mount. A refusal from the server
 * (expired, wrong address, already in) is final, so only a failure without one
 * of its codes (no connection) offers another try.
 */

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
  const qc = useQueryClient();
  const [switching, setSwitching] = useState(false);
  const handledRef = useRef(false);
  useEffect(() => {
    if (!accept.isSuccess || handledRef.current) return;
    handledRef.current = true;
    const name = accept.data?.name?.trim() || "the binder";
    if (accept.data?.collectionId) {
      writeActiveCollectionId(accept.data.collectionId);
    }
    addToast(`You’ve joined ${name}`);
    navigate("/collection", { replace: true });
  }, [accept.isSuccess, accept.data, addToast, navigate]);

  const authPath = signInPath(`/accept-invite?token=${encodeURIComponent(token)}`);

  /** Sign out, then come back to this invitation as someone else. */
  async function switchAccounts() {
    setSwitching(true);
    await supabase.auth.signOut();
    // The refusal belonged to the old account; the next one gets its own answer.
    qc.removeQueries({ queryKey: [ACCEPT_INVITE_QUERY_KEY_PREFIX, token] });
    navigate(authPath, { replace: true });
  }

  const toCollection = (variant: "hero" | "quiet") => (
    <Btn variant={variant} to="/collection">
      Go to my collection
    </Btn>
  );

  if (!token) {
    return (
      <Invitation
        title="This link is incomplete"
        sub="Open the link in your invitation email again, or ask for a new one."
      >
        {signedIn ? toCollection("hero") : <Btn variant="hero" to="/">Go to Card Garage</Btn>}
      </Invitation>
    );
  }
  if (!signedIn && !switching) {
    return (
      <Invitation
        title="You’re invited to a binder"
        sub="Collect together. You’ll both be able to add cards."
        below="Use the email address the invitation was sent to. You’ll land in the binder right after."
      >
        <Btn variant="hero" to={authPath}>
          Create an account or log in
        </Btn>
      </Invitation>
    );
  }
  if (switching || accept.isPending) {
    return (
      <Invitation title="You’re invited to a binder" sub={switching ? "Signing you out…" : "Opening it…"} live />
    );
  }
  if (accept.isSuccess) {
    return <Invitation title="You’re in" sub="Taking you to the binder…" live />;
  }

  switch (binderErrorCode(accept.error)) {
    case "ZB050":
      return (
        <Invitation title="This invitation has expired" sub="Ask the person who sent it for a new one." live>
          {toCollection("hero")}
        </Invitation>
      );
    case "ZB051": {
      const email = session?.user.email;
      return (
        <Invitation
          title="This invitation is for another email"
          sub={`${
            email ? `You’re signed in as ${email}. ` : ""
          }Sign in with the address the invitation was sent to.`}
          live
        >
          <Btn variant="hero" onClick={() => void switchAccounts()}>
            Switch accounts
          </Btn>
          {toCollection("quiet")}
        </Invitation>
      );
    }
    case "ZB052":
      return (
        <Invitation title="You’re already in this binder" sub="You’ll find it in your binders." live>
          {toCollection("hero")}
        </Invitation>
      );
    case "ZB053":
    case "ZB067":
      return (
        <Invitation
          title="This binder is full"
          sub="Ask the person who invited you to make room, then open the link again."
          live
        >
          {toCollection("hero")}
        </Invitation>
      );
    case null:
      return (
        <Invitation title="That didn’t work" sub="Check your connection and try again." live>
          <Btn variant="hero" busy={accept.isFetching} onClick={() => void accept.refetch()}>
            Try again
          </Btn>
          {toCollection("quiet")}
        </Invitation>
      );
    default:
      return (
        <Invitation title="We can’t open this invitation" sub={binderErrorMessage(accept.error)} live>
          {toCollection("hero")}
        </Invitation>
      );
  }
}

/** Decoration only: the invitation does not say which binder until it is accepted. */
const FAN = [
  { id: 85503, name: "Flareon" },
  { id: 726565, name: "Eevee" },
  { id: 90139, name: "Umbreon" },
];

function Invitation({
  title,
  sub,
  below,
  live = false,
  children,
}: {
  title: string;
  sub: string;
  below?: string;
  /** Read out: it appears after the page has loaded. */
  live?: boolean;
  children?: ReactNode;
}) {
  return (
    <Page
      hero={
        <Hero title={title} sub={<span role={live ? "status" : undefined}>{sub}</span>}>
          <div className="bn-fan" aria-hidden="true">
            {FAN.map((c) => (
              <CardArt
                key={c.id}
                name={c.name}
                loading="eager"
                imageUrl={`https://tcgplayer-cdn.tcgplayer.com/product/${c.id}_400w.jpg`}
              />
            ))}
          </div>
          {children}
        </Hero>
      }
    >
      {below && <p className="cx-sub bn-below">{below}</p>}
    </Page>
  );
}
