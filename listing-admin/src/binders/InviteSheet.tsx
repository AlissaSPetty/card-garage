import { useState, type FormEvent } from "react";
import { Btn, Field, Note, Sheet, Unlock } from "../ui";
import { purchasesAllowed } from "../nativePlatform";
import { collaboratorCapForTier, type SubscriptionTier } from "../tierConfig";
import { useSendInvite } from "./useSendInvite";

type Props = {
  binderId: string;
  /** The owner's own plan. */
  tier: SubscriptionTier;
  /** People in the binder besides the owner. */
  others: number;
  trialAvailable: boolean;
  onSent: (result: { email: string; emailed: boolean }) => void;
  onClose: () => void;
};

/**
 * Free binders have room for one other person, unless someone in the binder has
 * a paid plan, which only the server can see. So a full free binder shows the
 * upgrade first and still lets the owner carry on.
 */
export function InviteSheet({ open, ...p }: Props & { open: boolean }) {
  const cap = collaboratorCapForTier(p.tier);
  // Above the cap, a paid member must have lifted it already.
  const full = cap >= 0 && p.others === cap;
  return (
    <Sheet
      open={open}
      onClose={p.onClose}
      title="Invite someone"
      right={full ? `${p.others} of ${cap} used` : undefined}
    >
      <InviteBody {...p} full={full} cap={cap} />
    </Sheet>
  );
}

function InviteBody({
  binderId,
  full,
  cap,
  trialAvailable,
  onSent,
  onClose,
}: Props & { full: boolean; cap: number }) {
  const send = useSendInvite(binderId);
  const [email, setEmail] = useState("");
  const [anyway, setAnyway] = useState(false);

  if (full && !anyway) {
    const room = `you and ${cap} other ${cap === 1 ? "person" : "people"}`;
    return (
      <>
        {purchasesAllowed() ? (
          <Unlock title="Collect with more friends" trialAvailable={trialAvailable}>
            Free binders have room for {room}. Upgrade to invite as many as you like.
          </Unlock>
        ) : (
          <Note title="This binder is full.">It has room for {room}.</Note>
        )}
        <Btn variant="quiet" block onClick={onClose}>
          Not now
        </Btn>
        <p className="cx-hint bn-center">
          {purchasesAllowed() ? "Is someone in it on a paid plan? Then there’s room for more." : "Some binders have room for more."}{" "}
          <button type="button" className="cx-link" onClick={() => setAnyway(true)}>
            Invite them
          </button>
        </p>
      </>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (email.trim() === "" || send.isPending) return;
    send.mutate(email.trim(), { onSuccess: onSent });
  }
  return (
    <form onSubmit={submit}>
      <Field
        label="Their email address"
        type="email"
        value={email}
        required
        data-autofocus=""
        autoComplete="off"
        placeholder="friend@example.com"
        hint="They’ll get a link by email. It works for 7 days, with this address only."
        error={send.error?.message}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Btn type="submit" block disabled={email.trim() === ""} busy={send.isPending}>
        {send.isPending ? "Sending…" : "Send invitation"}
      </Btn>
      <Btn variant="quiet" block disabled={send.isPending} onClick={onClose}>
        Cancel
      </Btn>
    </form>
  );
}
