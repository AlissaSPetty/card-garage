import { useState } from "react";
import { Btn, ConfirmSheet, ErrorState, SectionHead, Sheet, SkeletonList } from "../ui";
import {
  binderErrorMessage,
  useBinderMembers,
  useRevokeCollaborator,
  type BinderMember,
} from "../useBinder";
import type { CollectionCapabilities } from "../useCollectionCapabilities";
import { personName } from "./model";
import { PersonRow, TextAction } from "./parts";

export function People({
  userId,
  binderId,
  binderName,
  caps,
  offeredTo,
  onHandOver,
}: {
  userId: string;
  binderId: string;
  binderName: string;
  caps: CollectionCapabilities;
  /** Who the owner has asked to take over, if anyone. */
  offeredTo: string | null;
  /** Null while a handover can't be offered. */
  onHandOver: ((toUserId: string) => void) | null;
}) {
  const { data, isLoading, isError, refetch } = useBinderMembers(binderId);
  const revoke = useRevokeCollaborator(userId);
  const [managing, setManaging] = useState<BinderMember | null>(null);
  const [removing, setRemoving] = useState<BinderMember | null>(null);

  return (
    <section aria-labelledby="bn-people">
      <SectionHead id="bn-people" title="People" />
      {isLoading ? (
        <SkeletonList count={2} label="Loading people" />
      ) : isError && !data ? (
        <ErrorState title="The people in it didn’t load" onRetry={() => void refetch()} />
      ) : (
        <ul className="bn-list">
          {data?.map((m) => {
            const name = personName(m);
            const offered = m.user_id === offeredTo;
            return (
              <li key={m.user_id}>
                <PersonRow
                  name={m.display_name ?? m.username}
                  email={m.email}
                  avatarUrl={m.avatar_url}
                  title={m.user_id === userId ? "You" : name}
                  sub={
                    <>
                      {m.role === "owner"
                        ? "Owner"
                        : offered
                          ? "Asked to be the owner"
                          : caps.isArchived
                            ? "Can look"
                            : "Can add and remove cards"}
                      {/* Emails come back to the owner only. */}
                      {m.user_id !== userId && m.email && m.email !== name && (
                        <span className="bn-line">{m.email}</span>
                      )}
                    </>
                  }
                >
                  {caps.canManage && m.role !== "owner" ? (
                    <span className="bn-actions bn-actions--stack">
                      {offered && <span className="bn-tag">Waiting</span>}
                      <TextAction label={`Manage ${name}`} onClick={() => setManaging(m)}>
                        Manage
                      </TextAction>
                    </span>
                  ) : undefined}
                </PersonRow>
              </li>
            );
          })}
        </ul>
      )}

      <Sheet
        open={managing != null}
        onClose={() => setManaging(null)}
        title={managing ? personName(managing) : ""}
        sub={caps.isArchived ? undefined : "Can add and remove cards"}
      >
        {onHandOver && !caps.isArchived && (
          <Btn
            variant="outline"
            block
            onClick={() => {
              if (managing) onHandOver(managing.user_id);
              setManaging(null);
            }}
          >
            Make them the owner
          </Btn>
        )}
        <Btn
          variant="outline"
          block
          onClick={() => {
            revoke.reset();
            setRemoving(managing);
            setManaging(null);
          }}
        >
          Remove from this binder
        </Btn>
        <Btn variant="quiet" block onClick={() => setManaging(null)}>
          Cancel
        </Btn>
      </Sheet>

      <ConfirmSheet
        open={removing != null}
        title={`Remove ${removing ? personName(removing) : ""}?`}
        body={`They can’t add cards to ${binderName} anymore. The cards they added stay in it.`}
        confirmLabel="Remove them"
        busyLabel="Removing…"
        cancelLabel="Keep them"
        danger
        busy={revoke.isPending}
        error={revoke.error ? binderErrorMessage(revoke.error) : undefined}
        onConfirm={() => {
          if (!removing) return;
          revoke.mutate(
            { collectionId: binderId, targetUserId: removing.user_id },
            { onSuccess: () => setRemoving(null) },
          );
        }}
        onClose={() => setRemoving(null)}
      />
    </section>
  );
}
