import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { pendingInvitesKey } from "../useBinder";
import { inviteErrorCopy } from "./model";

/**
 * Sends an invitation through the collection-invite function, which owns the
 * owner check, the hourly limit and the email. `emailed: false` means the
 * invitation exists but no email is set up on this server, so nothing went out.
 */
export function useSendInvite(binderId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (email: string): Promise<{ email: string; emailed: boolean }> => {
      const { data, error } = await supabase.functions.invoke<{
        mode?: "sent" | "stub";
        error?: string;
      }>("collection-invite", { body: { collection_id: binderId, invited_email: email } });
      if (error) throw new Error(inviteErrorCopy(await responseMessage(error)));
      if (data?.error) throw new Error(inviteErrorCopy(data.error));
      return { email, emailed: data?.mode !== "stub" };
    },
    // Also on failure: the invitation can exist although its email bounced.
    onSettled: () => qc.invalidateQueries({ queryKey: pendingInvitesKey(binderId) }),
  });
}

/** supabase-js says only "non-2xx status code"; the reason is in the response body. */
async function responseMessage(error: { message: string; context?: unknown }): Promise<string> {
  const ctx = error.context as Response | undefined;
  if (ctx && typeof ctx.json === "function") {
    try {
      const body = (await ctx.json()) as { error?: unknown; message?: unknown };
      const msg = body?.error ?? body?.message;
      if (typeof msg === "string") return msg;
    } catch {
      // Not JSON.
    }
  }
  return error.message;
}
