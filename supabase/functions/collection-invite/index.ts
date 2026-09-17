import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { resolveAppUrl } from "../_shared/app_url.ts";

/**
 * collection-invite — send a binder collaboration invite email.
 *
 * Called by a binder owner to invite someone by email address.
 *
 * Flow:
 *  1. Verify JWT (verify_jwt = true — callers must be signed in).
 *  2. Validate the request body: { collection_id, invited_email }.
 *  3. Confirm caller is an owner of the binder via is_collection_owner().
 *  4. Confirm binder is not archived via is_collection_archived().
 *  5. Rate-limit the caller via consume_collection_invite() (5 per hour).
 *  6. Generate an invite token, insert a row into collection_invites (service role).
 *  7. Send the invite email via Resend.
 *  8. Return { invite_id, mode: "sent" | "stub" }.
 *
 * Fail-soft: if RESEND_API_KEY, INVITE_EMAIL_FROM, or the app URL (resolved from
 * DEV_APP_URL/LIVE_APP_URL by environment) are
 * unset, returns 200 { mode: "stub" } and logs the invite without sending
 * the email — mirrors alert-dispatcher / report-issue.
 *
 * Rate-limit: 5 invites per owner per binder per hour, enforced by the
 * consume_collection_invite() SECURITY DEFINER RPC (service_role only).
 * The throttle key is `${collection_id}:${user_id}`.
 *
 * Security: the invite token is a UUID with dashes stripped (32 hex chars),
 * matches the token format from create_binder(). The insert sets
 * expires_at = now() + 7 days. The accept flow (accept_invite() RPC) verifies
 * both the token and the invited_email against the caller's auth.users email.
 *
 * The invite email contains the accept URL:
 *   {app_url}/accept-invite?token={token}   (app_url = DEV_APP_URL or LIVE_APP_URL)
 * That route is handled by AcceptInvitePage.tsx (built in the UI step).
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

const EMAIL_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

async function sendViaResend(
  apiKey: string,
  from: string,
  to: string,
  subject: string,
  text: string,
  html: string,
): Promise<{ ok: boolean; status: number; detail: string }> {
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
  });
  const detail = resp.ok ? "" : (await resp.text()).slice(0, 300);
  return { ok: resp.ok, status: resp.status, detail };
}

function buildInviteEmail(opts: {
  inviterName: string;
  binderName: string;
  acceptUrl: string;
  expiresInDays: number;
}): { subject: string; text: string; html: string } {
  const { inviterName, binderName, acceptUrl, expiresInDays } = opts;
  const subject = `${inviterName} invited you to collaborate on "${binderName}"`;

  const text = [
    `${inviterName} has invited you to collaborate on their Pokémon card binder "${binderName}" on Card Garage.`,
    ``,
    `Accept the invitation here:`,
    acceptUrl,
    ``,
    `This link expires in ${expiresInDays} day${expiresInDays !== 1 ? "s" : ""}.`,
    ``,
    `If you do not have a Card Garage account, you will be prompted to sign up first.`,
    ``,
    `If you did not expect this invitation, you can safely ignore this email.`,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:sans-serif;max-width:520px;margin:40px auto;color:#1a1a1a">
  <h2 style="margin-bottom:8px">You're invited to collaborate</h2>
  <p style="margin-top:0;color:#555">
    <strong>${escHtml(inviterName)}</strong> has invited you to collaborate on
    the Pokémon card binder <strong>"${escHtml(binderName)}"</strong> on Card Garage.
  </p>
  <a href="${escHtml(acceptUrl)}"
     style="display:inline-block;margin:24px 0;padding:12px 28px;background:#6c47ff;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">
    Accept invitation
  </a>
  <p style="color:#888;font-size:14px">
    This link expires in ${expiresInDays} day${expiresInDays !== 1 ? "s" : ""}.
    If you don't have a Card Garage account yet, you'll be prompted to sign up first.
  </p>
  <p style="color:#bbb;font-size:12px">
    If you didn't expect this invitation, you can safely ignore this email.
  </p>
</body>
</html>`;

  return { subject, text, html };
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // --- 1. Verify caller identity from JWT ---
  // The global override MUST use the capital-A "Authorization" key: supabase-js
  // sets `hasCustomAuthorizationHeader` from a case-sensitive `'Authorization' in
  // headers` check, and getUser() (no stored session, server-side) returns
  // AuthSessionMissingError unless that flag is true — surfacing to the caller as
  // a bogus 401 "Unauthorized" even with a perfectly valid bearer token. A
  // lowercase "authorization" key silently defeats it. Every other Edge Function
  // that verifies a JWT this way uses the capital-A form; keep it consistent.
  const authHeader = req.headers.get("authorization") ?? "";
  const callerClient = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user }, error: userError } = await callerClient.auth.getUser();
  if (userError || !user) return json({ error: "Unauthorized" }, 401);

  // --- 2. Parse + validate body ---
  let body: { collection_id?: string; invited_email?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const { collection_id, invited_email } = body;

  if (!collection_id || typeof collection_id !== "string") {
    return json({ error: "collection_id required" }, 400);
  }
  if (
    !invited_email ||
    typeof invited_email !== "string" ||
    !EMAIL_RE.test(invited_email.trim())
  ) {
    return json({ error: "invited_email must be a valid email address" }, 400);
  }
  const normalizedEmail = invited_email.trim().toLowerCase();

  const admin = serviceClient();

  // --- 3 & 4. Verify caller is owner + binder is not archived ---
  // Use admin to query user_collections directly. The callerClient.rpc() path
  // for is_collection_owner/is_collection_archived routes through KONG and
  // requires the apikey header, which can be dropped in Deno's fetch when
  // global.headers overrides the authorization header — causing a "No API key"
  // error that surfaces in the UI. Admin has service-role access to the table
  // directly, and user.id from the verified JWT is the ownership check.
  const { data: collectionMeta, error: metaErr } = await admin
    .from("user_collections")
    .select("user_id, archived_at")
    .eq("id", collection_id)
    .maybeSingle();
  if (metaErr) {
    console.error("[collection-invite] collection lookup error:", metaErr);
    return json({ error: "Failed to verify binder." }, 500);
  }
  if (!collectionMeta || collectionMeta.user_id !== user.id) {
    return json({ error: "Only the binder owner can invite." }, 403);
  }
  if (collectionMeta.archived_at != null) {
    return json({ error: "Cannot invite to an archived binder." }, 403);
  }

  // --- 5. Rate-limit via consume_collection_invite() ---
  // Key: "{collection_id}:{user_id}"  — 5 per hour (60 min window)
  const throttleKey = `${collection_id}:${user.id}`;
  const { data: throttleOk, error: throttleErr } = await admin.rpc(
    "consume_collection_invite",
    {
      p_key: throttleKey,
      p_window_minutes: 60,
      p_limit: 5,
    },
  );
  if (throttleErr) {
    console.error("[collection-invite] throttle error:", throttleErr);
    return json({ error: "Rate limit check failed" }, 500);
  }
  if (!throttleOk) {
    return json(
      { error: "Too many invitations sent. Please wait before inviting again." },
      429,
    );
  }

  // --- 6. Generate token + insert invite row ---
  const token = crypto.randomUUID().replace(/-/g, "");
  const expiresInDays = 7;
  const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000).toISOString();

  // Fetch binder name for the email
  const { data: collectionRow, error: collectionErr } = await admin
    .from("user_collections")
    .select("name")
    .eq("id", collection_id)
    .single();
  if (collectionErr || !collectionRow) {
    return json({ error: "Binder not found." }, 404);
  }
  const binderName = collectionRow.name as string;

  // Fetch inviter display name / email for the email
  const { data: inviterProfile } = await admin
    .from("profiles")
    .select("display_name, username")
    .eq("id", user.id)
    .single();
  const inviterName =
    (inviterProfile?.display_name as string | null) ??
    (inviterProfile?.username as string | null) ??
    user.email?.split("@")[0] ??
    "Someone";

  // Insert the invite (service role — collection_invites has no authenticated INSERT policy)
  const { data: inviteRow, error: insertErr } = await admin
    .from("collection_invites")
    .insert({
      collection_id,
      invited_by: user.id,
      email: normalizedEmail,
      token,
      expires_at: expiresAt,
      status: "pending",
    })
    .select("id")
    .single();
  if (insertErr || !inviteRow) {
    console.error("[collection-invite] insert error:", insertErr);
    return json({ error: "Failed to create invitation." }, 500);
  }
  const inviteId = inviteRow.id as string;

  // --- 7. Build email + send (fail-soft if secrets unset) ---
  const resendKey = Deno.env.get("RESEND_API_KEY")?.trim();
  const fromAddress = Deno.env.get("INVITE_EMAIL_FROM")?.trim();
  const appUrl = resolveAppUrl();

  if (!resendKey || !fromAddress || !appUrl) {
    console.log(
      `[collection-invite] stub mode — invite_id=${inviteId} collection=${collection_id} to=${normalizedEmail}`,
    );
    return json({ invite_id: inviteId, mode: "stub" });
  }

  const acceptUrl = `${appUrl}/accept-invite?token=${token}`;
  const { subject, text, html } = buildInviteEmail({
    inviterName,
    binderName,
    acceptUrl,
    expiresInDays,
  });

  const sendResult = await sendViaResend(
    resendKey,
    fromAddress,
    normalizedEmail,
    subject,
    text,
    html,
  );

  if (!sendResult.ok) {
    console.error(
      `[collection-invite] resend failed invite_id=${inviteId} status=${sendResult.status} ${sendResult.detail}`,
    );
    // Return 500 but keep the invite row — owner can retry; the token is still valid until expires_at
    return json(
      { error: "Invitation created but email delivery failed. Please try again." },
      500,
    );
  }

  return json({ invite_id: inviteId, mode: "sent" });
});
