import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";
import { writeActiveCollectionId } from "./activeCollection";
import { publicAppOrigin } from "./nativePlatform";
import { avatarInitials } from "./settings/settingsModel";
import { useIsOperator } from "./useIsOperator";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useCollectionCapabilities } from "./useCollectionCapabilities";
import { useMyCollections } from "./useMyCollections";
import {
  binderErrorMessage,
  pendingInvitesKey,
  useApproveJoinRequest,
  useArchiveBinder,
  useBinderBlockedRequesters,
  useBinderJoinRequests,
  useBinderMembers,
  useDeleteBinder,
  useImportCollection,
  useInitiateTransfer,
  useLeave,
  usePendingInvites,
  useBlockJoinRequester,
  useRejectJoinRequest,
  useUnblockJoinRequester,
  useRenameBinder,
  useRevokeCollaborator,
  useRevokeInvite,
  useSetBinderVisibility,
  useUnarchiveBinder,
  type BinderMember,
} from "./useBinder";
import { IconClose, IconPencil, IconTrash, Select } from "./ui";

/**
 * BinderManagePanel — the owner/collaborator controls for a shared binder,
 * shown at the top of `/collection` whenever the ACTIVE collection is a binder
 * rather than the personal one.
 *
 * Every write goes through the hooks in `useBinder.ts` (which own their cache
 * invalidation). The one direct Supabase call is the invite, because sending it
 * is an Edge Function fetch rather than an RPC.
 *
 * What the UI offers is decided by `useCollectionCapabilities` — the same
 * membership × archive × tier posture every other write surface consumes — so
 * the panel can't drift from the rest of the app about who may do what. The
 * server is still the gate: the RPCs re-check ownership and archive state and
 * answer with the ZB0xx codes `binderErrorMessage()` translates.
 */

type Props = {
  session: Session | null;
  collectionId: string;
};

export default function BinderManagePanel({ session, collectionId }: Props) {
  // Outer/inner split so the hooks below never run on a logged-out render.
  if (!session) return null;
  return <Panel session={session} collectionId={collectionId} />;
}

function memberName(m: BinderMember): string {
  return m.display_name?.trim() || m.username?.trim() || m.email || "Member";
}

function Panel({ session, collectionId }: { session: Session; collectionId: string }) {
  const userId = session.user.id;
  const navigate = useNavigate();

  const { data: collections } = useMyCollections(userId);
  const collection = useMemo(
    () => collections?.find((c) => c.id === collectionId) ?? null,
    [collections, collectionId],
  );

  const { tier } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const caps = useCollectionCapabilities(collection, tier, isOperator);

  const qc = useQueryClient();
  const membersQuery = useBinderMembers(collection ? collectionId : null);
  const pendingInvitesQuery = usePendingInvites(collection ? collectionId : null);
  // Join requests are OWNER-only (binder_join_requests() raises ZB043 otherwise),
  // so gate the read on canManage.
  const joinRequestsQuery = useBinderJoinRequests(
    collection && caps.canManage ? collectionId : null,
    caps.canManage,
  );
  // Same owner-only posture (binder_blocked_requesters() raises ZB043).
  const blockedQuery = useBinderBlockedRequesters(
    collection && caps.canManage ? collectionId : null,
    caps.canManage,
  );

  const rename = useRenameBinder(userId);
  const setVisibility = useSetBinderVisibility(userId);
  const archive = useArchiveBinder(userId);
  const unarchive = useUnarchiveBinder(userId);
  const deleteBinder = useDeleteBinder(userId);
  const revoke = useRevokeCollaborator(userId);
  const revokeInvite = useRevokeInvite(userId);
  const approveRequest = useApproveJoinRequest(userId);
  const rejectRequest = useRejectJoinRequest(userId);
  const blockRequester = useBlockJoinRequester(userId);
  const unblockRequester = useUnblockJoinRequester(userId);
  const transfer = useInitiateTransfer(userId);
  const leave = useLeave(userId);
  const importFrom = useImportCollection(userId);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteDraft, setDeleteDraft] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteNote, setInviteNote] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [importSourceId, setImportSourceId] = useState("");
  const [importNote, setImportNote] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  /**
   * Who we've just offered the binder to. There is no read path for pending
   * transfers — `binder_members()` doesn't return them and reading
   * `collection_ownership_transfers` directly isn't this component's job — so
   * this indicator is session-local: it reflects what happened in THIS visit,
   * and a reload clears it. The server is authoritative either way (a second
   * offer comes back ZB061 "already pending"), so the worst case is a missing
   * badge, never a false one about somebody else's state.
   */
  const [transferOffered, setTransferOffered] = useState<Set<string>>(new Set());
  const [copiedLink, setCopiedLink] = useState(false);

  /**
   * What this binder can be imported FROM. The server requires the caller to
   * OWN the source (ZB068), so a binder we merely collaborate on is not an
   * option; an archived source would be readable, but offering it invites the
   * question of why it's archived, so it's left out too. The personal
   * collection is deliberately included — it's the common source.
   */
  const importSources = useMemo(
    () =>
      (collections ?? []).filter(
        (c) => c.id !== collectionId && c.role === "owner" && c.archived_at === null,
      ),
    [collections, collectionId],
  );

  // Not a member (or the memberships haven't loaded): render nothing rather
  // than a panel making claims about a binder we can't see.
  if (!collection) return null;

  const isArchived = caps.isArchived;

  function clearErrors() {
    setActionError(null);
  }

  function submitRename(e: React.FormEvent) {
    e.preventDefault();
    const next = nameDraft.trim();
    if (!next || next === collection!.name) {
      setEditingName(false);
      return;
    }
    clearErrors();
    rename.mutate(
      { collectionId, name: next },
      {
        onSuccess: () => setEditingName(false),
        onError: (err) => setActionError(binderErrorMessage(err)),
      },
    );
  }

  function toggleVisibility() {
    clearErrors();
    setVisibility.mutate(
      { collectionId, visibility: caps.isPublic ? "private" : "public" },
      { onError: (err) => setActionError(binderErrorMessage(err)) },
    );
  }

  function submitImport(e: React.FormEvent) {
    e.preventDefault();
    const source = importSources.find((c) => c.id === importSourceId);
    if (!source || importFrom.isPending) return;
    setImportError(null);
    setImportNote(null);
    importFrom.mutate(
      { sourceId: source.id, targetId: collectionId },
      {
        onSuccess: () => {
          setImportSourceId("");
          setImportNote(`Copied everything from “${source.name}” into this binder.`);
        },
        onError: (err) => setImportError(binderErrorMessage(err)),
      },
    );
  }

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email || inviteBusy) return;
    setInviteBusy(true);
    setInviteError(null);
    setInviteNote(null);
    try {
      const { data, error } = await supabase.functions.invoke<{
        invite_id?: string;
        mode?: "sent" | "stub";
        error?: string;
      }>("collection-invite", {
        body: { collection_id: collectionId, invited_email: email },
      });
      if (error) {
        // A non-2xx arrives as a FunctionsHttpError whose own message is
        // generic ("non-2xx status code"). The useful sentence — the rate
        // limit, "only the owner can invite", a bad address — is in the
        // response body, so read it rather than showing the placeholder.
        // KONG gateway errors use `message`; function errors use `error`.
        let detail: string | null = null;
        const ctx = (error as { context?: Response }).context;
        if (ctx && typeof ctx.json === "function") {
          try {
            const body = (await ctx.json()) as { error?: string; message?: string };
            const msg = body?.error ?? body?.message;
            if (typeof msg === "string") detail = msg;
          } catch {
            // body wasn't JSON — fall through to the generic message
          }
        }
        setInviteError(detail ?? error.message);
        return;
      }
      if (data?.error) {
        setInviteError(data.error);
        return;
      }
      void qc.invalidateQueries({ queryKey: pendingInvitesKey(collectionId) });
      // "stub" means the invite row exists but email delivery isn't configured,
      // so nothing was actually sent. Saying "invite sent" there would leave an
      // owner waiting on a message that never went out.
      setInviteNote(
        data?.mode === "stub"
          ? `Invitation created for ${email}, but email delivery isn't configured yet — it wasn't sent.`
          : `Invite sent to ${email}.`,
      );
      setInviteEmail("");
      setInviting(false);
    } catch (err) {
      setInviteError(binderErrorMessage(err));
    } finally {
      setInviteBusy(false);
    }
  }

  const members = membersQuery.data ?? [];
  const collaborators = members.filter((m) => m.role !== "owner");

  return (
    <section className="cg-cd-section cg-binder-panel" aria-label="Binder settings">
      {isArchived && (
        <div className="cg-binder-archived" role="status">
          <span>This binder is archived. Cards cannot be added.</span>
          {caps.canManage && (
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              disabled={unarchive.isPending}
              onClick={() => {
                clearErrors();
                unarchive.mutate(collectionId, {
                  onError: (err) => setActionError(binderErrorMessage(err)),
                });
              }}
            >
              {unarchive.isPending ? "Restoring…" : "Unarchive"}
            </button>
          )}
        </div>
      )}

      <div className="cg-binder-head">
        {editingName ? (
          <form className="cg-binder-nameform" onSubmit={submitRename}>
            <input
              className="cg-binder-input"
              type="text"
              value={nameDraft}
              autoFocus
              maxLength={80}
              aria-label="Binder name"
              onChange={(e) => setNameDraft(e.target.value)}
            />
            <button
              type="submit"
              className="cg-cd-btn cg-cd-btn--primary"
              disabled={rename.isPending}
            >
              {rename.isPending ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              onClick={() => setEditingName(false)}
              aria-label="Cancel rename"
              title="Cancel rename"
            >
              <IconClose size={14} aria-hidden />
            </button>
          </form>
        ) : (
          <div className="cg-binder-nameline">
            <h2 className="cg-binder-name">{collection.name}</h2>
            {caps.canManage && !isArchived && (
              <button
                type="button"
                className="cg-binder-iconbtn"
                aria-label="Rename binder"
                title="Rename binder"
                onClick={() => {
                  setNameDraft(collection.name);
                  setEditingName(true);
                }}
              >
                <IconPencil size={14} aria-hidden />
              </button>
            )}
          </div>
        )}

        {/* Visibility is a claim about who can see this binder, so it renders
            for every member — only the owner gets the toggle. */}
        {caps.canManage && !isArchived ? (
          <button
            type="button"
            className={`cg-binder-vis${caps.isPublic ? " is-public" : ""}`}
            onClick={toggleVisibility}
            disabled={setVisibility.isPending}
            title={caps.isPublic ? "Make this binder private" : "Make this binder public"}
          >
            {caps.isPublic ? "Public" : "Private"}
          </button>
        ) : (
          <span className={`cg-binder-vis is-static${caps.isPublic ? " is-public" : ""}`}>
            {caps.isPublic ? "Public" : "Private"}
          </span>
        )}

        <div className="cg-binder-headactions">
          {caps.canManage && !isArchived && (
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              onClick={() => {
                clearErrors();
                setConfirmArchive(true);
              }}
            >
              Archive
            </button>
          )}
          {caps.canManage && isArchived && (
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--danger"
              onClick={() => {
                clearErrors();
                setConfirmDelete(true);
              }}
            >
              <IconTrash size={14} aria-hidden /> Delete
            </button>
          )}
          {caps.isMember && !caps.isOwner && (
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              onClick={() => {
                clearErrors();
                setConfirmLeave(true);
              }}
            >
              Leave binder
            </button>
          )}
        </div>
      </div>

      {confirmArchive && (
        <div className="cg-binder-confirm" role="alertdialog" aria-label="Archive this binder?">
          <p className="cg-binder-confirm-copy">
            Archive <strong>{collection.name}</strong>? It becomes read-only for everyone —
            nothing is deleted, and you can restore it later.
          </p>
          <div className="cg-binder-confirm-actions">
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--primary"
              disabled={archive.isPending}
              onClick={() =>
                archive.mutate(collectionId, {
                  onSuccess: () => setConfirmArchive(false),
                  onError: (err) => {
                    setActionError(binderErrorMessage(err));
                    setConfirmArchive(false);
                  },
                })
              }
            >
              {archive.isPending ? "Archiving…" : "Archive binder"}
            </button>
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              onClick={() => setConfirmArchive(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="cg-binder-confirm" role="alertdialog" aria-label="Delete this binder?">
          <p className="cg-binder-confirm-copy">
            Deleting <strong>{collection.name}</strong> permanently removes it, its members and
            every card and lot recorded in it. This cannot be undone. Type <code>DELETE</code>{" "}
            to confirm.
          </p>
          <div className="cg-binder-confirm-actions">
            <input
              className="cg-binder-input"
              type="text"
              value={deleteDraft}
              autoFocus
              aria-label="Type DELETE to confirm"
              placeholder="DELETE"
              onChange={(e) => setDeleteDraft(e.target.value)}
            />
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--danger"
              disabled={deleteDraft !== "DELETE" || deleteBinder.isPending}
              onClick={() =>
                deleteBinder.mutate(collectionId, {
                  onSuccess: () => {
                    setConfirmDelete(false);
                    setDeleteDraft("");
                    // The active collection no longer exists — fall back to
                    // personal so the rest of the app isn't pointing at a
                    // deleted row.
                    writeActiveCollectionId(null);
                    navigate("/collection");
                  },
                  onError: (err) => setActionError(binderErrorMessage(err)),
                })
              }
            >
              {deleteBinder.isPending ? "Deleting…" : "Delete permanently"}
            </button>
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              onClick={() => {
                setConfirmDelete(false);
                setDeleteDraft("");
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {confirmLeave && (
        <div className="cg-binder-confirm" role="alertdialog" aria-label="Leave this binder?">
          <p className="cg-binder-confirm-copy">
            Leave <strong>{collection.name}</strong>? You&apos;ll lose access until someone
            invites you again. The cards stay with the binder.
          </p>
          <div className="cg-binder-confirm-actions">
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--danger"
              disabled={leave.isPending}
              onClick={() =>
                leave.mutate(collectionId, {
                  onSuccess: () => {
                    setConfirmLeave(false);
                    writeActiveCollectionId(null);
                    navigate("/collection");
                  },
                  onError: (err) => {
                    setActionError(binderErrorMessage(err));
                    setConfirmLeave(false);
                  },
                })
              }
            >
              {leave.isPending ? "Leaving…" : "Leave binder"}
            </button>
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              onClick={() => setConfirmLeave(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {actionError && (
        <p className="cg-binder-error" role="alert" style={{ color: "var(--cg-error, #e53e3e)" }}>
          {actionError}
        </p>
      )}

      <div className="cg-binder-members">
        <div className="cg-binder-members-head">
          <h3 className="cg-binder-subtitle">Members</h3>
          {caps.canInvite && !isArchived && !inviting && (
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              onClick={() => {
                setInviting(true);
                setInviteNote(null);
                setInviteError(null);
              }}
            >
              Invite someone
            </button>
          )}
        </div>

        {inviting && (
          <form className="cg-binder-inviteform" onSubmit={sendInvite}>
            <input
              className="cg-binder-input"
              type="email"
              value={inviteEmail}
              autoFocus
              required
              placeholder="name@example.com"
              aria-label="Email address to invite"
              onChange={(e) => setInviteEmail(e.target.value)}
            />
            <button
              type="submit"
              className="cg-cd-btn cg-cd-btn--primary"
              disabled={inviteBusy || inviteEmail.trim() === ""}
            >
              {inviteBusy ? "Sending…" : "Send"}
            </button>
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              onClick={() => {
                setInviting(false);
                setInviteError(null);
              }}
            >
              Cancel
            </button>
          </form>
        )}

        {inviteError && (
          <p className="cg-binder-error" role="alert" style={{ color: "var(--cg-error, #e53e3e)" }}>
            {inviteError}
          </p>
        )}
        {inviteNote && (
          <p className="cg-binder-note" role="status">
            {inviteNote}
          </p>
        )}

        {membersQuery.isLoading ? (
          <p className="cg-binder-note">Loading members…</p>
        ) : membersQuery.error ? (
          <p className="cg-binder-error" role="alert" style={{ color: "var(--cg-error, #e53e3e)" }}>
            Couldn&apos;t load the member list.
          </p>
        ) : (
          <ul className="cg-binder-memberlist">
            {members.map((m) => {
              const name = memberName(m);
              const isSelf = m.user_id === userId;
              const offered = transferOffered.has(m.user_id);
              return (
                <li key={m.user_id} className="cg-binder-member">
                  {m.avatar_url ? (
                    <img className="cg-binder-avatar" src={m.avatar_url} alt="" width={28} height={28} />
                  ) : (
                    <span className="cg-binder-avatar">
                      {avatarInitials(m.display_name, m.email)}
                    </span>
                  )}
                  <span className="cg-binder-member-id">
                    <span className="cg-binder-member-name">
                      {name}
                      {isSelf && <span className="cg-bs-tag">You</span>}
                    </span>
                    {/* binder_members() returns email to the OWNER only. */}
                    {m.email && m.email !== name && (
                      <span className="cg-binder-member-email">{m.email}</span>
                    )}
                  </span>
                  <span className={`cg-binder-role${m.role === "owner" ? " is-owner" : ""}`}>
                    {m.role === "owner" ? "Owner" : "Collaborator"}
                  </span>
                  {offered && <span className="cg-binder-pending">Transfer pending</span>}
                  <span className="cg-binder-member-actions">
                    {caps.canTransfer && !isArchived && m.role !== "owner" && !offered && (
                      <button
                        type="button"
                        className="cg-cd-btn cg-cd-btn--ghost"
                        disabled={transfer.isPending}
                        onClick={() => {
                          clearErrors();
                          transfer.mutate(
                            { collectionId, toUserId: m.user_id },
                            {
                              onSuccess: () =>
                                setTransferOffered((prev) => new Set(prev).add(m.user_id)),
                              onError: (err) => setActionError(binderErrorMessage(err)),
                            },
                          );
                        }}
                      >
                        Transfer ownership
                      </button>
                    )}
                    {caps.canManage && m.role !== "owner" && (
                      <button
                        type="button"
                        className="cg-cd-btn cg-cd-btn--ghost"
                        disabled={revoke.isPending}
                        onClick={() => {
                          clearErrors();
                          revoke.mutate(
                            { collectionId, targetUserId: m.user_id },
                            { onError: (err) => setActionError(binderErrorMessage(err)) },
                          );
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {!membersQuery.isLoading && collaborators.length === 0 && (
          <p className="cg-binder-note">
            No collaborators yet
            {caps.canInvite && !isArchived ? " — invite someone to share this binder." : "."}
          </p>
        )}

        {caps.canManage && (pendingInvitesQuery.data?.length ?? 0) > 0 && (
          <div className="cg-binder-pending-invites">
            <h4 className="cg-binder-subtitle cg-binder-subtitle--sm">Pending invites</h4>
            {pendingInvitesQuery.data!.map((inv) => (
              <div key={inv.id} className="cg-binder-member">
                <span className="cg-binder-member-id">
                  <span className="cg-binder-member-name">{inv.invited_email}</span>
                  <span className="cg-binder-member-email">
                    Expires {new Date(inv.expires_at).toLocaleDateString()}
                  </span>
                </span>
                <button
                  type="button"
                  className="cg-cd-btn cg-cd-btn--ghost"
                  disabled={revokeInvite.isPending}
                  onClick={() =>
                    revokeInvite.mutate(
                      { inviteId: inv.id, collectionId },
                      { onError: (err) => setActionError(binderErrorMessage(err)) },
                    )
                  }
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        )}

        {caps.canManage && (joinRequestsQuery.data?.length ?? 0) > 0 && (
          <div className="cg-binder-join-requests">
            <h4 className="cg-binder-subtitle cg-binder-subtitle--sm">Requests to join</h4>
            {joinRequestsQuery.data!.map((r) => {
              const name =
                r.display_name?.trim() || r.username?.trim() || r.email || "Someone";
              const approving =
                approveRequest.isPending &&
                approveRequest.variables?.requestId === r.request_id;
              const rejecting =
                rejectRequest.isPending &&
                rejectRequest.variables?.requestId === r.request_id;
              const blocking =
                blockRequester.isPending &&
                blockRequester.variables?.requesterUserId === r.requester_user_id;
              const busy = approving || rejecting || blocking;
              return (
                <div key={r.request_id} className="cg-binder-member">
                  {r.avatar_url ? (
                    <img className="cg-binder-avatar" src={r.avatar_url} alt="" width={28} height={28} />
                  ) : (
                    <span className="cg-binder-avatar">
                      {avatarInitials(r.display_name, r.email)}
                    </span>
                  )}
                  <span className="cg-binder-member-id">
                    <span className="cg-binder-member-name">{name}</span>
                    {r.email && r.email !== name && (
                      <span className="cg-binder-member-email">{r.email}</span>
                    )}
                    {r.message && (
                      <span className="cg-binder-member-email">&ldquo;{r.message}&rdquo;</span>
                    )}
                  </span>
                  <span className="cg-binder-member-actions">
                    <button
                      type="button"
                      className="cg-cd-btn cg-cd-btn--primary"
                      disabled={busy}
                      onClick={() => {
                        clearErrors();
                        approveRequest.mutate(
                          { requestId: r.request_id, collectionId },
                          { onError: (err) => setActionError(binderErrorMessage(err)) },
                        );
                      }}
                    >
                      {approving ? "Approving…" : "Approve"}
                    </button>
                    <button
                      type="button"
                      className="cg-cd-btn cg-cd-btn--ghost"
                      disabled={busy}
                      onClick={() => {
                        clearErrors();
                        rejectRequest.mutate(
                          { requestId: r.request_id, collectionId },
                          { onError: (err) => setActionError(binderErrorMessage(err)) },
                        );
                      }}
                    >
                      {rejecting ? "Declining…" : "Decline"}
                    </button>
                    <button
                      type="button"
                      className="cg-cd-btn cg-cd-btn--ghost"
                      disabled={busy}
                      title="Decline and stop this person asking again"
                      onClick={() => {
                        clearErrors();
                        blockRequester.mutate(
                          { collectionId, requesterUserId: r.requester_user_id },
                          { onError: (err) => setActionError(binderErrorMessage(err)) },
                        );
                      }}
                    >
                      {blocking ? "Blocking…" : "Decline & block"}
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {caps.canManage && (blockedQuery.data?.length ?? 0) > 0 && (
          <div className="cg-binder-join-requests">
            <h4 className="cg-binder-subtitle cg-binder-subtitle--sm">
              Blocked from requesting
            </h4>
            <p className="cg-binder-note">
              These people can&apos;t send you join requests for this binder. You
              can still invite them directly.
            </p>
            {blockedQuery.data!.map((b) => {
              const name = b.username?.trim() || b.email || "Someone";
              const unblocking =
                unblockRequester.isPending &&
                unblockRequester.variables?.requesterUserId === b.requester_user_id;
              return (
                <div key={b.requester_user_id} className="cg-binder-member">
                  {b.avatar_url ? (
                    <img className="cg-binder-avatar" src={b.avatar_url} alt="" width={28} height={28} />
                  ) : (
                    <span className="cg-binder-avatar">
                      {avatarInitials(b.username, b.email)}
                    </span>
                  )}
                  <span className="cg-binder-member-id">
                    <span className="cg-binder-member-name">{name}</span>
                    <span className="cg-binder-member-email">
                      {b.block_reason === "auto"
                        ? `Blocked automatically after ${b.rejected_count} declined ${
                            b.rejected_count === 1 ? "request" : "requests"
                          }`
                        : "Blocked by you"}
                    </span>
                  </span>
                  <span className="cg-binder-member-actions">
                    <button
                      type="button"
                      className="cg-cd-btn cg-cd-btn--ghost"
                      disabled={unblocking}
                      title="Let this person request again (also clears their declined count)"
                      onClick={() => {
                        clearErrors();
                        unblockRequester.mutate(
                          { collectionId, requesterUserId: b.requester_user_id },
                          { onError: (err) => setActionError(binderErrorMessage(err)) },
                        );
                      }}
                    >
                      {unblocking ? "Unblocking…" : "Unblock"}
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {caps.isPublic && collection.share_token && (
          <div className="cg-binder-sharerow">
            <span className="cg-binder-shareurl" aria-label="Public share URL">
              {publicAppOrigin()}/b/{collection.share_token}
            </span>
            <button
              type="button"
              className="cg-cd-btn cg-cd-btn--ghost"
              onClick={() => {
                void navigator.clipboard
                  .writeText(`${publicAppOrigin()}/b/${collection.share_token!}`)
                  .then(() => {
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  });
              }}
            >
              {copiedLink ? "Copied!" : "Copy link"}
            </button>
          </div>
        )}
      </div>

      {/*
        Import (§8). Shown to the OWNER of a live binder only — deliberately
        stricter than the server, which admits any member of the target
        (import_collection_contents re-checks both ends anyway, so this can be
        relaxed to caps.canWriteCards if collaborators should be able to bring
        their own cards in).

        TODO(§8): the sibling RPC duplicate_personal_to_binder() has no UI. It
        belongs on a personal-collection surface (BinderSwitcher's "New binder"
        form, or CollectionPage), not here — this panel is only mounted when the
        active collection IS a binder, so "duplicate my personal collection"
        has nowhere sensible to sit in it. useDuplicatePersonal() is ready.
      */}
      {caps.canImport && !isArchived && (
        <div className="cg-binder-import">
          <h3 className="cg-binder-subtitle">Import cards</h3>
          {importSources.length === 0 ? (
            <p className="cg-binder-note">
              You don&apos;t own another active collection to import from.
            </p>
          ) : (
            <>
              <form className="cg-binder-importform" onSubmit={submitImport}>
                <label className="cg-binder-importlabel" htmlFor="cg-binder-import-source">
                  Import from:
                </label>
                <Select
                  id="cg-binder-import-source"
                  className="cg-binder-input cg-binder-importselect"
                  value={importSourceId}
                  onChange={(e) => {
                    setImportSourceId(e.target.value);
                    setImportError(null);
                    setImportNote(null);
                  }}
                >
                  <option value="">Choose a collection…</option>
                  {importSources.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.is_default ? `${c.name} (personal)` : c.name}
                    </option>
                  ))}
                </Select>
                <button
                  type="submit"
                  className="cg-cd-btn cg-cd-btn--primary"
                  disabled={importSourceId === "" || importFrom.isPending}
                >
                  {importFrom.isPending ? "Importing…" : "Import"}
                </button>
              </form>
              {/* The RPC is additive and not idempotent — saying so is the
                  difference between a surprise and a choice. */}
              <p className="cg-binder-note cg-binder-importnote">
                Copies every card, graded copy and lot into this binder. Quantities are summed;
                lots are copied verbatim. Nothing is removed from the source, and importing the
                same collection twice adds it twice.
              </p>
            </>
          )}
          {importError && (
            <p className="cg-binder-error" role="alert" style={{ color: "var(--cg-error, #e53e3e)" }}>
              {importError}
            </p>
          )}
          {importNote && (
            <p className="cg-binder-note" role="status">
              {importNote}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
