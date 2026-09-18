import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

export const MY_COLLECTIONS_QUERY_PREFIX = "my-collections";

export type MyCollection = {
  id: string;
  name: string;
  is_default: boolean;
  visibility: "public" | "private";
  share_token: string | null;
  archived_at: string | null;
  last_activity_at: string | null;
  owner_user_id: string;
  role: "owner" | "collaborator";
  is_favorite: boolean;
};

export function myCollectionsKey(userId: string) {
  return [MY_COLLECTIONS_QUERY_PREFIX, userId] as const;
}

export function useMyCollections(userId: string | undefined) {
  return useQuery({
    queryKey: myCollectionsKey(userId ?? "anonymous"),
    queryFn: async (): Promise<MyCollection[]> => {
      // Scope to THIS user's membership rows explicitly. RLS is deliberately
      // wider than "my memberships" — collection_members_select is
      // `user_id = auth.uid() OR is_collection_owner(collection_id)`, so an
      // owner can read every member row of their own binder (binder_members()
      // needs that). Without this filter a binder you own came back once per
      // member: your owner row plus one row per collaborator, all mapping to
      // the same collection — the binder appeared twice in the switcher, and
      // the extra copy carried the OTHER member's role and is_favorite.
      const { data, error } = await supabase
        .from("collection_members")
        .select(
          "role, is_favorite, added_at, user_collections(id, name, is_default, visibility, share_token, archived_at, last_activity_at, user_id)",
        )
        .eq("user_id", userId as string)
        .order("added_at", { ascending: true });
      if (error) throw error;
      return ((data ?? []) as Record<string, unknown>[]).map((row) => {
        const uc = row.user_collections as Record<string, unknown>;
        return {
          id: uc.id as string,
          name: uc.name as string,
          is_default: uc.is_default as boolean,
          visibility: uc.visibility as "public" | "private",
          share_token: uc.share_token as string | null,
          archived_at: uc.archived_at as string | null,
          last_activity_at: uc.last_activity_at as string | null,
          owner_user_id: uc.user_id as string,
          role: row.role as "owner" | "collaborator",
          is_favorite: row.is_favorite as boolean,
        };
      });
    },
    enabled: Boolean(userId),
    staleTime: 30_000,
  });
}

/** Returns the personal (is_default) collection for the user. */
export function usePersonalCollection(userId: string | undefined) {
  const { data } = useMyCollections(userId);
  return data?.find((c) => c.is_default) ?? null;
}

/** Returns the favorite collection, falling back to personal. */
export function useFavoriteCollection(userId: string | undefined) {
  const { data } = useMyCollections(userId);
  if (!data) return null;
  return data.find((c) => c.is_favorite) ?? data.find((c) => c.is_default) ?? null;
}

export function useInvalidateMyCollections() {
  const qc = useQueryClient();
  return (userId: string) => {
    void qc.invalidateQueries({ queryKey: myCollectionsKey(userId) });
  };
}
