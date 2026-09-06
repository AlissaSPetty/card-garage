import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { myCollectionsKey } from "./useMyCollections";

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

export function useBinderMembers(collectionId: string | null | undefined) {
  return useQuery({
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

function useBinderMutations(userId: string | undefined) {
  const qc = useQueryClient();

  function invalidateCollections() {
    if (userId) void qc.invalidateQueries({ queryKey: myCollectionsKey(userId) });
  }

  function invalidateMembers(collectionId: string) {
    void qc.invalidateQueries({ queryKey: binderMembersKey(collectionId) });
  }

  function invalidatePendingTransfers() {
    if (userId) void qc.invalidateQueries({ queryKey: pendingTransfersKey(userId) });
  }

  return { invalidateCollections, invalidateMembers, invalidatePendingTransfers };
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

export function useAcceptInvite(userId: string | undefined) {
  const { invalidateCollections } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (token: string) => {
      const { data, error } = await supabase.rpc("accept_invite", {
        p_token: token,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: invalidateCollections,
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
  const { invalidateMembers } = useBinderMutations(userId);
  return useMutation({
    mutationFn: async (args: { inviteId: string; collectionId: string }) => {
      const { error } = await supabase.rpc("revoke_invite", {
        p_invite_id: args.inviteId,
      });
      if (error) throw error;
    },
    onSuccess: (_data, args: { inviteId: string; collectionId: string }) =>
      invalidateMembers(args.collectionId),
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

export const BINDER_ERROR_CODES: Record<string, string> = {
  ZB021: "You need to be signed in.",
  ZB040: "You are not a member of this binder.",
  ZB041: "This binder is archived and read-only.",
  ZB042: "This action is not available for your personal collection.",
  ZB043: "Only the binder owner can do this.",
  ZB044: "Binder name cannot be blank.",
  ZB045: "Visibility must be public or private.",
  ZB046: "Binder is already in that archive state.",
  ZB047: "You have reached your binder limit — archive another binder first.",
  ZB050: "This invitation is not valid or has expired.",
  ZB051: "This invitation was sent to a different email address.",
  ZB052: "You are already a member of this binder.",
  ZB053: "This binder's collaborator limit has been reached.",
  ZB054: "Invitation not found.",
  ZB055: "That user is not a member of this binder.",
  ZB056: "The binder owner cannot be removed.",
  ZB057: "The owner cannot leave — transfer or delete the binder instead.",
  ZB060: "Transfer the binder to one of its current members.",
  ZB061: "A transfer for this binder is already pending.",
  ZB062: "This transfer is no longer valid.",
  ZB063: "This transfer was not offered to you.",
  ZB064: "You have reached your binder limit — archive one first.",
  ZB065: "You cannot transfer a binder to yourself.",
  ZB066: "Private binder cap reached — make an existing private binder public, or upgrade to add more.",
  ZB067: "Collaborator cap reached for this binder — upgrade a member's plan or remove an existing collaborator.",
};

export function binderErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code: string }).code;
    if (BINDER_ERROR_CODES[code]) return BINDER_ERROR_CODES[code];
  }
  if (err && typeof err === "object" && "message" in err) {
    return (err as { message: string }).message;
  }
  return "Something went wrong.";
}
