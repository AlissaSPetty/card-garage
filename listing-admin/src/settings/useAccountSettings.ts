import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { supabase, supabaseUrl } from "../supabaseClient";
import type { NotifKey } from "./settingsModel";

export const PROFILE_QUERY_PREFIX = "profile";

export type ProfileRow = {
  id: string;
  email: string | null;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
  notif_price_alerts: boolean;
  notif_weekly_digest: boolean;
  notif_product_news: boolean;
  notif_account_security: boolean;
};

const PROFILE_COLUMNS =
  "id, email, display_name, username, avatar_url, notif_price_alerts, notif_weekly_digest, notif_product_news, notif_account_security";

/** The signed-in user's profile row (name, @handle, photo, notification prefs). */
export function useProfile(userId: string | undefined) {
  return useQuery<ProfileRow | null>({
    queryKey: [PROFILE_QUERY_PREFIX, userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .eq("id", userId as string)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data as ProfileRow | null;
    },
  });
}

export type ProfilePatch = Partial<
  Pick<ProfileRow, "display_name" | "username" | "avatar_url">
>;

/** Postgres unique_violation on the case-insensitive username index. */
function isUsernameTaken(err: { code?: string; message?: string }): boolean {
  return err.code === "23505" || /duplicate key|already/i.test(err.message ?? "");
}

/** Update editable profile fields (display name, username, avatar_url). */
export function useUpdateProfile(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: ProfilePatch) => {
      const { error } = await supabase
        .from("profiles")
        .update(patch)
        .eq("id", userId as string);
      if (error) {
        throw new Error(
          isUsernameTaken(error)
            ? "That username is already taken."
            : error.message,
        );
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [PROFILE_QUERY_PREFIX, userId] });
    },
  });
}

/** Optimistic notification-preference toggle — flips immediately, persists. */
export function useToggleNotif(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, value }: { key: NotifKey; value: boolean }) => {
      const { error } = await supabase
        .from("profiles")
        .update({ [key]: value })
        .eq("id", userId as string);
      if (error) throw new Error(error.message);
    },
    onMutate: async ({ key, value }) => {
      const qk = [PROFILE_QUERY_PREFIX, userId];
      await qc.cancelQueries({ queryKey: qk });
      const prev = qc.getQueryData<ProfileRow | null>(qk);
      if (prev) qc.setQueryData(qk, { ...prev, [key]: value });
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev !== undefined) {
        qc.setQueryData([PROFILE_QUERY_PREFIX, userId], ctx.prev);
      }
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [PROFILE_QUERY_PREFIX, userId] });
    },
  });
}

const EXT_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** Upload a profile photo to avatars/<uid>/ and point the profile at it. */
export function useUploadAvatar(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const ext = EXT_BY_TYPE[file.type];
      if (!ext) {
        throw new Error("Please choose a PNG, JPG or WebP image.");
      }
      if (file.size > 2 * 1024 * 1024) {
        throw new Error("Image must be 2 MB or smaller.");
      }
      const path = `${userId}/avatar.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("avatars")
        .upload(path, file, { upsert: true, contentType: file.type });
      if (upErr) throw new Error(upErr.message);

      const { data } = supabase.storage.from("avatars").getPublicUrl(path);
      // Cache-bust so the <img> reloads after an in-place replace.
      const url = `${data.publicUrl}?v=${Date.now()}`;
      const { error: updErr } = await supabase
        .from("profiles")
        .update({ avatar_url: url })
        .eq("id", userId as string);
      if (updErr) throw new Error(updErr.message);
      return url;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [PROFILE_QUERY_PREFIX, userId] });
    },
  });
}

/** Clear the profile photo (row only; the object is harmless to leave). */
export function useRemoveAvatar(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("profiles")
        .update({ avatar_url: null })
        .eq("id", userId as string);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [PROFILE_QUERY_PREFIX, userId] });
    },
  });
}

/** Calls the delete-account edge function, then signs out locally. */
export function useDeleteAccount(session: Session) {
  return useMutation({
    mutationFn: async () => {
      const res = await fetch(`${supabaseUrl}/functions/v1/delete-account`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) {
        throw new Error(body.error ?? "Could not delete your account.");
      }
    },
  });
}
