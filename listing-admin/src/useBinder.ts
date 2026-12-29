import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { myCollectionsKey } from "./useMyCollections";
import { purchasesAllowed } from "./nativePlatform";

export type PendingTransfer = {
  id: string;
  collection_id: string;
  collection_name: string;
  from_user: string;
  from_display_name: string | null;
  expires_at: string;
};

export function pendingTransfersKey(userId: string) {
  return ["pending-transfers", userId] as const;
}

export type PendingInvite = {
  id: string;
  collection_id: string;
  invited_email: string;
  created_at: string;
  expires_at: string;
};

export function pendingInvitesKey(collectionId: string) {
  return ["pending-invites", collectionId] as const;
}

export function usePendingInvites(collectionId: string | null | undefined) {
  return useQuery({
    queryKey: pendingInvitesKey(collectionId ?? ""),
    queryFn: async (): Promise<PendingInvite[]> => {
      const { data, error } = await supabase
        .from("collection_invites")
        // The column is `email`; alias it to invited_email so PendingInvite /
        // the UI keep that name (matches the invite request-body field).
        .select("id, collection_id, invited_email:email, created_at, expires_at")
        .eq("collection_id", collectionId)
        .eq("status", "pending")
        .order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return (data ?? []) as PendingInvite[];
    },
    enabled: Boolean(collectionId),
    staleTime: 30_000,
  });
}

type CardType = "Normal" | "Holofoil" | "Reverse Holofoil" | string;

export type BinderMember = {
  user_id: string;
  role: "owner" | "collaborator";
  added_at: string;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
  email: string | null;
};

export function binderMembersKey(collectionId: string) {
  return ["binder-members", collectionId] as const;
}

/**
 * A pending collaboration request for a binder, as the OWNER sees it (via the
 * binder_join_requests() RPC, which reads co-user profiles + email under
 * elevated rights — profiles is own-row-only under RLS, so a PostgREST embed
 * would return NULLs). The email is present only because the caller is the
 * owner deciding whether to admit this person.
 */
export type BinderJoinRequest = {
  request_id: string;
  requester_user_id: string;
  created_at: string;
  message: string | null;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
  email: string | null;
};

export function binderJoinRequestsKey(collectionId: string) {
  return ["binder-join-requests", collectionId] as const;
}

/**
 * Pending join requests for a binder — OWNER only. binder_join_requests()
 * raises ZB043 for a non-owner, so callers must gate `enabled` on ownership
 * (BinderSettingsPage passes caps.canManage).
 */
export function useBinderJoinRequests(
  collectionId: string | null | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: binderJoinRequestsKey(collectionId ?? ""),
    queryFn: async (): Promise<BinderJoinRequest[]> => {
      const { data, error } = await supabase.rpc("binder_join_requests", {
        p_collection_id: collectionId,
      });
      if (error) throw error;
      return (data ?? []) as BinderJoinRequest[];
    },
    enabled: Boolean(collectionId) && enabled,
    staleTime: 30_000,
  });
}

/** The caller's own LATEST request for a binder, whatever its status, or null.
 *  Drives every requester-facing state on PublicBinderPage. Reads
 *  collection_join_requests directly — the requester may SELECT their own rows
 *  (RLS).
 *
 *  Deliberately NOT filtered to status = 'pending'. It was, and the effect was
 *  that declining someone sent their page straight back to a fresh "Request to
 *  collaborate" button with no trace of what happened — from their side the
 *  request had simply vanished, so re-clicking was the reasonable reading. The
 *  declined state has to be visible or the app looks broken and invites exactly
 *  the repeat requests 20261066000000 then has to throttle. */
export type MyJoinRequest = { id: string; status: string; created_at: string };

export function myJoinRequestKey(collectionId: string, userId: string) {
  return ["my-join-request", collectionId, userId] as const;
}

export function useMyJoinRequest(
  collectionId: string | null | undefined,
  userId: string | null | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: myJoinRequestKey(collectionId ?? "", userId ?? ""),
    queryFn: async (): Promise<MyJoinRequest | null> => {
      const { data, error } = await supabase
        .from("collection_join_requests")
        .select("id, status, created_at")
        .eq("collection_id", collectionId as string)
        .eq("requester_user_id", userId as string)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data ?? null) as MyJoinRequest | null;
    },
    enabled: Boolean(collectionId) && Boolean(userId) && enabled,
    staleTime: 30_000,
  });
}

/** Whether the caller is blocked from requesting this binder (20261066000000).
 *  The requester may SELECT their own collection_join_request_blocks row, so
 *  the page can say so plainly instead of offering a button that can only ever
 *  raise ZB085. A missing row means not blocked. */
export type MyJoinBlock = { rejected_count: number; blocked_at: string | null };

export function myJoinBlockKey(collectionId: string, userId: string) {
  return ["my-join-block", collectionId, userId] as const;
}

export function useMyJoinBlock(
  collectionId: string | null | undefined,
  userId: string | null | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: myJoinBlockKey(collectionId ?? "", userId ?? ""),
    queryFn: async (): Promise<MyJoinBlock | null> => {
      const { data, error } = await supabase
        .from("collection_join_request_blocks")
        .select("rejected_count, blocked_at")
        .eq("collection_id", collectionId as string)
        .eq("requester_user_id", userId as string)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data ?? null) as MyJoinBlock | null;
    },
    enabled: Boolean(collectionId) && Boolean(userId) && enabled,
    staleTime: 30_000,
  });
}

export function binderMembersOptions(collectionId: string | null | undefined) {
  return queryOptions({
    queryKey: binderMembersKey(collectionId ?? ""),
    queryFn: async (): Promise<BinderMember[]> => {
      const { data, error } = await supabase.rpc("binder_members", {
        p_collection_id: collectionId,
      });
      if (error) throw error;
      return (data ?? []) as BinderMember[];
    },
    enabled: Boolean(collectionId),
    staleTime: 30_000,
  });
}

export function useBinderMembers(collectionId: string | null | undefined) {
  return useQuery(binderMembersOptions(collectionId));
}

/** The handover this owner has offered and not had an answer to. */
export type OutgoingTransfer = { id: string; to_user: string; created_at: string; expires_at: string };

/**
 * The pending handover of one binder, for its owner. Reads the table directly:
 * RLS shows a row only to the two people in it. The key sits under
 * binderMembersKey, so it is refreshed with the roster and never persisted.
 */
export function useOutgoingTransfer(collectionId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: [...binderMembersKey(collectionId ?? ""), "outgoing-transfer"],
    queryFn: async (): Promise<OutgoingTransfer | null> => {
      const { data, error } = await supabase
        .from("collection_ownership_transfers")
        .select("id, to_user, created_at, expires_at")
        .eq("collection_id", collectionId as string)
        .eq("status", "pending")
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data ?? null) as OutgoingTransfer | null;
    },
    enabled: Boolean(collectionId) && enabled,
    staleTime: 30_000,
  });
}

/**
 * Query-key PREFIXES every read of a collection's contents is built on.
 *
 * An import rewrites a whole collection at once, so the per-card invalidation
 * the single-card mutations do (useCollectionLots) can't cover it — nothing
 * knows which cards moved. These are matched as prefixes by
 * invalidateQueries(), which is why the user/collection/card suffixes are
 * omitted. They are string literals rather than imports because two of the
 * four key builders (lotsKey, the portfolio-valuation keys) are module-private;
 * keep them in step with useCollection.ts / useGradedCollection.ts /
 * useCollectionLots.ts / usePortfolioValuation.ts.
 */
const COLLECTION_CONTENT_KEY_PREFIXES = [
  "user-collection",
  "user-graded-collection",
  "collection-lots",
  "portfolio-valuation-cards",
  "portfolio-valuation-sold",
  "portfolio-valuation-lots",
] as const;

function useBinderMutations(userId: string | undefined) {
  const qc = useQueryClient();

  function invalidateCollections() {
    if (userId) void qc.invalidateQueries({ queryKey: myCollectionsKey(userId) });
  }

  /** Everything an import can have changed: the item reads AND the header list
   *  (last_activity_at moves with an item write). */
  function invalidateCollectionContents() {
    invalidateCollections();
    for (const prefix of COLLECTION_CONTENT_KEY_PREFIXES) {
      void qc.invalidateQueries({ queryKey: [prefix] });
    }
  }

  function invalidateMembers(collectionId: string) {
    void qc.invalidateQueries({ queryKey: binderMembersKey(collectionId) });
  }

  function invalidatePendingTransfers() {
    if (userId) void qc.invalidateQueries({ queryKey: pendingTransfersKey(userId) });
  }

  function invalidatePendingInvites(collectionId: string) {
    void qc.invalidateQueries({ queryKey: pendingInvitesKey(collectionId) });
  }

  function invalidateJoinRequests(collectionId: string) {
    void qc.invalidateQueries({ queryKey: binderJoinRequestsKey(collectionId) });
  }

  function invalidateMyJoinRequest(collectionId: string) {
    if (userId)
      void qc.invalidateQueries({
        queryKey: myJoinRequestKey(collectionId, userId),
      });
  }

  function invalidateBlockedRequesters(collectionId: string) {
    void qc.invalidateQueries({
      queryKey: binderBlockedRequestersKey(collectionId),
    });
  }

  return {
    invalidateCollections,
    invalidateCollectionContents,
    invalidateMembers,
    invalidatePendingTransfers,
    invalidatePendingInvites,
    invalidateJoinRequests,
    invalidateMyJoinRequest,
    invalidateBlockedRequesters,
  };
}

/**
 * Pending ownership transfers addressed TO the current user.
 * Joins the binder name via the collection_id FK so the banner has a name to
 * show. The sender's display name is NOT fetched here — profiles.id → auth.users
 * is a two-hop join PostgREST can't follow from collection_ownership_transfers —
 * so the banner phrases the offer by binder name only ("You've been offered
 * ownership of 'Holos'").
 */
export function usePendingTransfers(userId: string | undefined) {
  return useQuery({
    queryKey: pendingTransfersKey(userId ?? ""),
    queryFn: async (): Promise<PendingTransfer[]> => {
      const { data, error } = await supabase
        .from("collection_ownership_transfers")
        .select("id, collection_id, expires_at, from_user, user_collections!collection_id(name)")
        .eq("status", "pending")
        .eq("to_user", userId as string)
        .order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as Array<{
        id: string;
        collection_id: string;
        expires_at: string;
        from_user: string;
        user_collections: { name: string } | null;
      }>).map((r) => ({
        id: r.id,
        collection_id: r.collection_id,
        collection_name: r.user_collections?.name ?? "Unnamed binder",
        from_user: r.from_user,
        from_display_name: null,
        expires_at: r.expires_at,
      }));
    },
    enabled: Boolean(userId),
    staleTime: 60_000,
  });
}

export function useCreateBinder(userId: string | undefined) {
  const { invalidateCollections } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { name: string; visibility?: "public" | "private" }) => {
      const { data, error } = await supabase.rpc("create_binder", {
        p_name: args.name,
        p_visibility: args.visibility ?? "private",
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: invalidateCollections,
  });
}

export function useRenameBinder(userId: string | undefined) {
  const { invalidateCollections } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { collectionId: string; name: string }) => {
      const { error } = await supabase.rpc("rename_binder", {
        p_collection_id: args.collectionId,
        p_name: args.name,
      });
      if (error) throw error;
    },
    onSuccess: invalidateCollections,
  });
}

export function useSetBinderVisibility(userId: string | undefined) {
  const { invalidateCollections } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { collectionId: string; visibility: "public" | "private" }) => {
      const { error } = await supabase.rpc("set_binder_visibility", {
        p_collection_id: args.collectionId,
        p_visibility: args.visibility,
      });
      if (error) throw error;
    },
    onSuccess: invalidateCollections,
  });
}

export function useArchiveBinder(userId: string | undefined) {
  const { invalidateCollections } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (collectionId: string) => {
      const { error } = await supabase.rpc("archive_binder", {
        p_collection_id: collectionId,
      });
      if (error) throw error;
    },
    onSuccess: invalidateCollections,
  });
}

export function useUnarchiveBinder(userId: string | undefined) {
  const { invalidateCollections } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (collectionId: string) => {
      const { error } = await supabase.rpc("unarchive_binder", {
        p_collection_id: collectionId,
      });
      if (error) throw error;
    },
    onSuccess: invalidateCollections,
  });
}

export function useDeleteBinder(userId: string | undefined) {
  const { invalidateCollections } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (collectionId: string) => {
      const { error } = await supabase.rpc("delete_binder", {
        p_collection_id: collectionId,
      });
      if (error) throw error;
    },
    onSuccess: invalidateCollections,
  });
}

export function useBinderAdjustQuantity() {
  return useMutation({
    mutationFn: async (args: {
      collectionId: string;
      cardId: string;
      cardType: CardType;
      delta: number;
    }) => {
      const { data, error } = await supabase.rpc("binder_adjust_quantity", {
        p_collection_id: args.collectionId,
        p_card_id: args.cardId,
        p_card_type: args.cardType,
        p_delta: args.delta,
      });
      if (error) throw error;
      return data as number;
    },
  });
}

/** Prefix of the one-shot invite-accept query key (also excluded from IndexedDB
 *  persistence in main.tsx — a token-keyed accept result shouldn't outlive the session). */
export const ACCEPT_INVITE_QUERY_KEY_PREFIX = "accept-invite";

/**
 * Redeem a binder invite as a token-keyed QUERY rather than a mutation fired
 * from an effect. accept_invite() is a one-shot side effect (it consumes the
 * token and adds the member), and a useMutation triggered inside useEffect is
 * lost under React StrictMode's dev double-mount: the throwaway first mount
 * fires + consumes the accept, the surviving mount's observer stays idle, and
 * the page hangs on "Accepting…" even though the accept succeeded. A query
 * dedupes by queryKey so it runs EXACTLY ONCE across the double-mount, and its
 * result is cached, so the surviving mount reads the real success/error. It must
 * never refetch (a second call hits the now-consumed token): staleTime/gcTime
 * Infinity, retry + every refetch trigger off.
 */
export function useAcceptInviteQuery(
  userId: string | undefined,
  token: string,
  enabled: boolean,
) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: [ACCEPT_INVITE_QUERY_KEY_PREFIX, token],
    enabled: enabled && Boolean(token),
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async (): Promise<{ collectionId: string; name: string | null }> => {
      const { data, error } = await supabase.rpc("accept_invite", {
        p_token: token,
      });
      if (error) throw error;
      const collectionId = data as string;
      // The binder name for the success toast — the user is now a member, so RLS
      // allows this read. Best-effort: a missing name just yields a generic toast.
      let name: string | null = null;
      if (collectionId) {
        const { data: coll } = await supabase
          .from("user_collections")
          .select("name")
          .eq("id", collectionId)
          .maybeSingle();
        name = (coll?.name as string | null) ?? null;
      }
      // The join changed the user's collection list — refresh it. Done here (not
      // a separate effect) so it runs once, with the single deduped fetch.
      if (userId) {
        void qc.invalidateQueries({ queryKey: myCollectionsKey(userId) });
      }
      return { collectionId, name };
    },
  });
}

export function useRevokeCollaborator(userId: string | undefined) {
  const { invalidateMembers } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { collectionId: string; targetUserId: string }) => {
      const { error } = await supabase.rpc("revoke_collaborator", {
        p_collection_id: args.collectionId,
        p_user_id: args.targetUserId,
      });
      if (error) throw error;
    },
    onSuccess: (_data, args: { collectionId: string; targetUserId: string }) =>
      invalidateMembers(args.collectionId),
  });
}

export function useLeave(userId: string | undefined) {
  const { invalidateCollections } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (collectionId: string) => {
      const { error } = await supabase.rpc("leave_binder", {
        p_collection_id: collectionId,
      });
      if (error) throw error;
    },
    onSuccess: invalidateCollections,
  });
}

export function useRevokeInvite(userId: string | undefined) {
  const { invalidateMembers, invalidatePendingInvites } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { inviteId: string; collectionId: string }) => {
      const { error } = await supabase.rpc("revoke_invite", {
        p_invite_id: args.inviteId,
      });
      if (error) throw error;
    },
    onSuccess: (_data, args: { inviteId: string; collectionId: string }) => {
      invalidateMembers(args.collectionId);
      invalidatePendingInvites(args.collectionId);
    },
  });
}

export function useInitiateTransfer(userId: string | undefined) {
  const { invalidateMembers } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { collectionId: string; toUserId: string }) => {
      const { data, error } = await supabase.rpc("initiate_ownership_transfer", {
        p_collection_id: args.collectionId,
        p_to_user_id: args.toUserId,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: (_data, args: { collectionId: string; toUserId: string }) =>
      invalidateMembers(args.collectionId),
  });
}

export function useAcceptTransfer(userId: string | undefined) {
  const { invalidateCollections, invalidatePendingTransfers } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (transferId: string) => {
      const { error } = await supabase.rpc("accept_ownership_transfer", {
        p_transfer_id: transferId,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateCollections();
      invalidatePendingTransfers();
    },
  });
}

export function useRejectTransfer(userId: string | undefined) {
  const { invalidatePendingTransfers } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (transferId: string) => {
      const { error } = await supabase.rpc("reject_ownership_transfer", {
        p_transfer_id: transferId,
      });
      if (error) throw error;
    },
    onSuccess: invalidatePendingTransfers,
  });
}

/**
 * Copy every card, graded copy and lot from one collection into another
 * (§8, migration 20261042000000).
 *
 * The server decides who may do this — owner of the source, member of a
 * non-archived target — and answers with ZB068–ZB071, which
 * `binderErrorMessage()` translates. The import is ADDITIVE and not
 * idempotent: quantities are summed and lots are appended, so calling it twice
 * doubles the source's contents. Say so wherever the button lives.
 */
export function useImportCollection(userId: string | undefined) {
  const { invalidateCollectionContents } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { sourceId: string; targetId: string }) => {
      const { error } = await supabase.rpc("import_collection_contents", {
        p_source_collection_id: args.sourceId,
        p_target_collection_id: args.targetId,
      });
      if (error) throw error;
    },
    onSuccess: invalidateCollectionContents,
  });
}

/**
 * Create a binder and copy the caller's personal collection into it. Returns
 * the new binder's id.
 *
 * No UI calls this yet. It belongs on a personal-collection surface
 * (BinderSwitcher / CollectionPage).
 */
export function useDuplicatePersonal(userId: string | undefined) {
  const { invalidateCollectionContents } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { name: string; visibility?: "public" | "private" }) => {
      const { data, error } = await supabase.rpc("duplicate_personal_to_binder", {
        p_name: args.name,
        p_visibility: args.visibility ?? "private",
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: invalidateCollectionContents,
  });
}

export function useSetFavoriteBinder(userId: string | undefined) {
  const { invalidateCollections } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (collectionId: string) => {
      const { error } = await supabase.rpc("set_favorite_binder", {
        p_collection_id: collectionId,
      });
      if (error) throw error;
    },
    onSuccess: invalidateCollections,
  });
}

/**
 * Ask to collaborate on a PUBLIC binder (issue #57). The inverse of an invite:
 * the requester initiates and the owner approves/rejects. The server refuses
 * anything but a live public binder the caller isn't already in (ZB084/ZB041/
 * ZB052) and a second pending request (ZB080). Returns the request id.
 */
export function useRequestCollaboration(userId: string | undefined) {
  const { invalidateMyJoinRequest } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { collectionId: string; message?: string }) => {
      const { data, error } = await supabase.rpc("request_binder_collaboration", {
        p_collection_id: args.collectionId,
        p_message: args.message ?? null,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: (_data, args) => invalidateMyJoinRequest(args.collectionId),
  });
}

/** Requester withdraws their own pending request. */
export function useCancelJoinRequest(userId: string | undefined) {
  const { invalidateMyJoinRequest } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { requestId: string; collectionId: string }) => {
      const { error } = await supabase.rpc("cancel_join_request", {
        p_request_id: args.requestId,
      });
      if (error) throw error;
    },
    onSuccess: (_data, args) => invalidateMyJoinRequest(args.collectionId),
  });
}

/** Owner approves a pending request — adds the collaborator membership. */
export function useApproveJoinRequest(userId: string | undefined) {
  const { invalidateJoinRequests, invalidateMembers } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { requestId: string; collectionId: string }) => {
      const { data, error } = await supabase.rpc("approve_join_request", {
        p_request_id: args.requestId,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: (_data, args) => {
      invalidateJoinRequests(args.collectionId);
      invalidateMembers(args.collectionId);
    },
  });
}

/** Owner rejects a pending request. */
export function useRejectJoinRequest(userId: string | undefined) {
  const { invalidateJoinRequests, invalidateBlockedRequesters } =
    useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { requestId: string; collectionId: string }) => {
      const { error } = await supabase.rpc("reject_join_request", {
        p_request_id: args.requestId,
      });
      if (error) throw error;
    },
    onSuccess: (_data, args) => {
      invalidateJoinRequests(args.collectionId);
      // A decline records a strike and may auto-block at the limit
      // (20261066000000), so the block list can change on any reject.
      invalidateBlockedRequesters(args.collectionId);
    },
  });
}

/** Owner-only roster of requesters blocked from asking about this binder. */
export type BlockedRequester = {
  requester_user_id: string;
  email: string | null;
  username: string | null;
  avatar_url: string | null;
  rejected_count: number;
  blocked_at: string;
  block_reason: string | null;
};

export function binderBlockedRequestersKey(collectionId: string) {
  return ["binder-blocked-requesters", collectionId] as const;
}

export function useBinderBlockedRequesters(
  collectionId: string | null | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: binderBlockedRequestersKey(collectionId ?? ""),
    queryFn: async (): Promise<BlockedRequester[]> => {
      const { data, error } = await supabase.rpc("binder_blocked_requesters", {
        p_collection_id: collectionId,
      });
      if (error) throw error;
      return (data ?? []) as BlockedRequester[];
    },
    enabled: Boolean(collectionId) && enabled,
    staleTime: 30_000,
  });
}

/** Block a requester outright — three strikes is the wrong answer for
 *  harassment, so the owner can end it on the first request. Also declines
 *  anything of theirs still pending, server-side. */
export function useBlockJoinRequester(userId: string | undefined) {
  const { invalidateJoinRequests, invalidateBlockedRequesters } =
    useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { collectionId: string; requesterUserId: string }) => {
      const { error } = await supabase.rpc("block_join_requester", {
        p_collection_id: args.collectionId,
        p_requester_user_id: args.requesterUserId,
      });
      if (error) throw error;
    },
    onSuccess: (_data, args) => {
      invalidateJoinRequests(args.collectionId);
      invalidateBlockedRequesters(args.collectionId);
    },
  });
}

/** Lift a block and clear the strike count (the row is deleted server-side),
 *  so a decline-by-mistake is fully recoverable. */
export function useUnblockJoinRequester(userId: string | undefined) {
  const { invalidateBlockedRequesters } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { collectionId: string; requesterUserId: string }) => {
      const { error } = await supabase.rpc("unblock_join_requester", {
        p_collection_id: args.collectionId,
        p_requester_user_id: args.requesterUserId,
      });
      if (error) throw error;
    },
    onSuccess: (_data, args) => invalidateBlockedRequesters(args.collectionId),
  });
}

export const BINDER_ERROR_CODES: Record<string, string> = {
  ZB021: "Sign in first.",
  ZB040: "You’re not in this binder anymore.",
  ZB041: "This binder is archived. Restore it to make changes.",
  ZB042: "You can’t do this with your own collection.",
  ZB043: "Only the owner can do this.",
  ZB044: "Give the binder a name.",
  ZB045: "Choose private or public.",
  ZB046: "That’s already done. Reload the page to see it.",
  ZB047: "You’ve used all your binders. Archive one to make room.",
  ZB050: "This invitation has expired or was canceled.",
  ZB051: "This invitation was sent to a different email address.",
  ZB052: "You’re already in this binder.",
  ZB053: "This binder is full.",
  ZB054: "We can’t find that invitation.",
  ZB055: "That person isn’t in this binder anymore.",
  ZB056: "The owner can’t be removed.",
  ZB057: "You’re the owner. Hand the binder over first, or delete it.",
  ZB060: "Pick someone who’s already in the binder.",
  ZB061: "You’ve already asked someone to take over this binder.",
  ZB062: "This offer has run out.",
  ZB063: "This offer was made to someone else.",
  ZB064: "You’ve used all your binders. Archive one to make room, then accept.",
  ZB065: "Pick someone other than yourself.",
  ZB066: "You’ve used your private binders. Make one of them public, or upgrade to keep every binder private.",
  ZB067: "This binder is full. Remove someone, or upgrade to add more people.",
  ZB068: "You can only copy from a binder you own.",
  ZB069: "You’re not in that binder anymore.",
  ZB070: "This binder is archived. Restore it first.",
  ZB071: "Pick a different binder to copy from.",
  ZB072: "You can only see plan changes for your own account.",
  ZB080: "You’ve already asked to join.",
  ZB081: "We can’t find that request.",
  ZB082: "That request was already answered.",
  ZB083: "That request isn’t yours.",
  ZB084: "This binder isn’t taking requests.",
  // Same wording as the declined state in PublicBinderPage: a blocked
  // requester is never told they are blocked, only that they were declined.
  ZB085: "The owner declined your request.",
  ZB086: "That person isn’t blocked.",
};

/**
 * iOS-app wording for the cap errors whose web copy says "upgrade": App Store
 * 3.1.1/3.1.3 forbid upgrade prompts without in-app purchase
 * (nativePlatform.ts purchasesAllowed()).
 */
const NATIVE_BINDER_ERROR_OVERRIDES: Record<string, string> = {
  ZB066: "You’ve used your private binders. Make one of them public to add another.",
  ZB067: "This binder is full. Remove someone to add another person.",
};

export function binderErrorCode(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && code in BINDER_ERROR_CODES ? code : null;
}

export function binderErrorMessage(err: unknown): string {
  const code = binderErrorCode(err);
  if (code == null) return "That didn’t work. Try again.";
  if (!purchasesAllowed() && NATIVE_BINDER_ERROR_OVERRIDES[code]) {
    return NATIVE_BINDER_ERROR_OVERRIDES[code];
  }
  return BINDER_ERROR_CODES[code];
}
