import { SectionHead } from "../ui";
import {
  binderErrorMessage,
  useApproveJoinRequest,
  useBinderJoinRequests,
  useBlockJoinRequester,
  useRejectJoinRequest,
} from "../useBinder";
import { dayWord, personName } from "./model";
import { PersonRow, TextAction } from "./parts";

/** People asking to join. Owner only: the read is refused for anyone else. */
export function JoinRequests({ userId, binderId }: { userId: string; binderId: string }) {
  const { data, isError } = useBinderJoinRequests(binderId);
  const approve = useApproveJoinRequest(userId);
  const reject = useRejectJoinRequest(userId);
  const block = useBlockJoinRequester(userId);
  const busy = approve.isPending || reject.isPending || block.isPending;
  const error = approve.error ?? reject.error ?? block.error;
  const clear = () => {
    approve.reset();
    reject.reset();
    block.reset();
  };

  if (!isError && !data?.length) return null;
  return (
    <section aria-labelledby="bn-requests">
      <SectionHead id="bn-requests" title="Wants to join" />
      {isError && <p className="cx-sub">We couldn’t check for requests. Reload to try again.</p>}
      <ul className="bn-list">
        {data?.map((r) => {
          const name = personName(r);
          return (
            <li key={r.request_id}>
              <PersonRow
                name={r.display_name ?? r.username}
                email={r.email}
                avatarUrl={r.avatar_url}
                title={name}
                sub={
                  <>
                    Asked {dayWord(r.created_at)}
                    {r.email && r.email !== name && <span className="bn-line">{r.email}</span>}
                  </>
                }
              >
                <TextAction
                  label={`Accept ${name}`}
                  disabled={busy}
                  onClick={() => {
                    clear();
                    approve.mutate({ requestId: r.request_id, collectionId: binderId });
                  }}
                >
                  Accept
                </TextAction>
                <TextAction
                  plain
                  label={`Decline ${name}`}
                  disabled={busy}
                  onClick={() => {
                    clear();
                    reject.mutate({ requestId: r.request_id, collectionId: binderId });
                  }}
                >
                  Decline
                </TextAction>
              </PersonRow>
              {r.message && <p className="bn-msg">“{r.message}”</p>}
              <p className="bn-fine">
                Someone keeps asking?{" "}
                <button
                  type="button"
                  className="cx-link bn-fine-act"
                  aria-label={`Decline and block ${name}`}
                  disabled={busy}
                  onClick={() => {
                    clear();
                    block.mutate({ collectionId: binderId, requesterUserId: r.requester_user_id });
                  }}
                >
                  Decline and block
                </button>
              </p>
            </li>
          );
        })}
      </ul>
      {error != null && (
        <p className="cx-error" role="alert">
          {binderErrorMessage(error)}
        </p>
      )}
    </section>
  );
}
