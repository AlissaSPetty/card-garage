import { SectionHead } from "../ui";
import {
  binderErrorMessage,
  usePendingInvites,
  useRevokeInvite,
  type PendingInvite,
} from "../useBinder";
import { dayWord } from "./model";
import { PersonRow, TextAction } from "./parts";
import { useSendInvite } from "./useSendInvite";

/** Invitations nobody has answered yet. Owner only (RLS returns nothing to others). */
export function PendingInvites({
  userId,
  binderId,
  canResend,
  onSent,
}: {
  userId: string;
  binderId: string;
  /** False for an archived binder, which can't take invitations. */
  canResend: boolean;
  onSent: (result: { email: string; emailed: boolean }) => void;
}) {
  const { data } = usePendingInvites(binderId);
  const revoke = useRevokeInvite(userId);
  const send = useSendInvite(binderId);
  if (!data?.length) return null;
  const busy = revoke.isPending || send.isPending;

  function resend(inv: PendingInvite) {
    revoke.reset();
    send.mutate(inv.invited_email, {
      onSuccess: (result) => {
        onSent(result);
        // The new link replaces the old one.
        revoke.mutate({ inviteId: inv.id, collectionId: binderId });
      },
    });
  }

  return (
    <section aria-labelledby="bn-invites">
      <SectionHead id="bn-invites" title="Waiting for an answer" />
      <ul className="bn-list">
        {data.map((inv) => {
          const expired = Date.parse(inv.expires_at) <= Date.now();
          return (
            <li key={inv.id}>
              <PersonRow
                name={null}
                email={inv.invited_email}
                title={inv.invited_email}
                sub={
                  <>
                    Invited {dayWord(inv.created_at)}
                    <span className="bn-line">
                      {expired ? "Ran out" : "Runs out"} {dayWord(inv.expires_at)}
                    </span>
                    {canResend && (
                      <button
                        type="button"
                        className="cx-link bn-fine-act"
                        aria-label={`Send the invitation to ${inv.invited_email} again`}
                        disabled={busy}
                        onClick={() => resend(inv)}
                      >
                        {send.isPending && send.variables === inv.invited_email
                          ? "Sending…"
                          : "Send it again"}
                      </button>
                    )}
                  </>
                }
              >
                <TextAction
                  label={`Cancel the invitation to ${inv.invited_email}`}
                  disabled={busy}
                  onClick={() => {
                    send.reset();
                    revoke.mutate({ inviteId: inv.id, collectionId: binderId });
                  }}
                >
                  Cancel
                </TextAction>
              </PersonRow>
            </li>
          );
        })}
      </ul>
      {(send.error || revoke.error) && (
        <p className="cx-error" role="alert">
          {send.error?.message ?? binderErrorMessage(revoke.error)}
        </p>
      )}
    </section>
  );
}
