import { EmptyState, ErrorState, Hero, BackTrail, Page, SkeletonList } from "../ui";
import { binderErrorMessage, useBinderBlockedRequesters, useUnblockJoinRequester } from "../useBinder";
import { personName } from "./model";
import { PersonRow, TextAction } from "./parts";

/** `/collection/binder?view=blocked`. The caller has already checked `caps.canManage`. */
export function BlockedPeople({
  userId,
  binderId,
  binderName,
}: {
  userId: string;
  binderId: string;
  binderName: string;
}) {
  const { data, isLoading, isError, refetch } = useBinderBlockedRequesters(binderId);
  const unblock = useUnblockJoinRequester(userId);
  return (
    <Page
      narrow
      hero={
        <Hero
          narrow
          trail={
            <BackTrail
              crumbs={[
                { label: "Collection", to: "/collection" },
                { label: binderName, to: "/collection/binder" },
              ]}
            />
          }
          title="Blocked people"
          sub={`They can’t ask to join ${binderName}`}
        />
      }
    >
      {isLoading ? (
        <SkeletonList count={2} />
      ) : isError && !data ? (
        <ErrorState title="The list didn’t load" onRetry={() => void refetch()} />
      ) : !data?.length ? (
        <EmptyState title="Nobody is blocked">
          If someone keeps asking to join, you can decline and block them.
        </EmptyState>
      ) : (
        <>
          <ul className="bn-list">
            {data.map((b) => {
              const name = personName(b);
              return (
                <li key={b.requester_user_id}>
                  <PersonRow
                    name={b.username}
                    email={b.email}
                    avatarUrl={b.avatar_url}
                    title={name}
                    sub={
                      b.block_reason === "auto"
                        ? `Blocked after ${b.rejected_count} declined ${
                            b.rejected_count === 1 ? "request" : "requests"
                          }`
                        : "Blocked by you"
                    }
                  >
                    <TextAction
                      label={`Unblock ${name}`}
                      disabled={unblock.isPending}
                      onClick={() =>
                        unblock.mutate({
                          collectionId: binderId,
                          requesterUserId: b.requester_user_id,
                        })
                      }
                    >
                      {unblock.isPending && unblock.variables.requesterUserId === b.requester_user_id
                        ? "Unblocking…"
                        : "Unblock"}
                    </TextAction>
                  </PersonRow>
                </li>
              );
            })}
          </ul>
          {unblock.error && (
            <p className="cx-error" role="alert">
              {binderErrorMessage(unblock.error)}
            </p>
          )}
          <p className="cx-hint">
            Unblocking someone lets them ask again. It doesn’t add them to the binder. You can still
            invite someone you’ve blocked.
          </p>
        </>
      )}
    </Page>
  );
}
