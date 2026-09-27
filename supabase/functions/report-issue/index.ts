import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

/**
 * report-issue — the in-app "Send feedback" action.
 *
 * Accepts a feedback submission from the browser (works for BOTH anonymous and
 * signed-in callers — verify_jwt=false in config.toml) and files a GitHub
 * issue in GITHUB_ISSUE_REPO. Fails soft (HTTP 200 stub) when its secrets are
 * unset, mirroring alert-dispatcher's inert-until-configured pattern.
 *
 * Trust boundary: identity is NEVER read from the body. The opaque user id
 * comes from the verified JWT (auth.getUser()); the body's diagnostics.tier /
 * .signedIn are client-supplied hints only and are surfaced as such.
 *
 * Safety: labels are a frozen server-side ALLOWLIST. The client cannot supply
 * a label; every label sent to GitHub must be in ALLOWED_LABELS, none of which
 * is the Agent Issue Resolver's autonomous-trigger label or its agent state
 * labels. This is a positive allowlist (not a denylist), so those trigger
 * strings appear nowhere in this file and categorically cannot be applied.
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

type FeedbackType = "bug" | "feature" | "improvement" | "other" | "data_error";

// Frozen server-side map: client input is a bare type key, never a label.
const TYPE_LABEL: Readonly<Record<FeedbackType, string>> = Object.freeze({
  bug: "bug",
  feature: "feature",
  improvement: "enhancement",
  other: "question",
  // TODO: the "data-error" label must be pre-created in the GitHub repo before
  // issues can be filed with it:
  //   gh label create "data-error" --color "#e4e669" --description "Incorrect price or catalog data"
  data_error: "data-error",
});

const TYPE_WORD: Readonly<Record<FeedbackType, string>> = Object.freeze({
  bug: "Bug",
  feature: "Feature",
  improvement: "Improvement",
  other: "Feedback",
  data_error: "Data error",
});

// Constant label on every filed issue — marks it as user feedback, NOT triaged
// by the Agent Issue Resolver.
const FEEDBACK_LABEL = "user-feedback";

// Positive allowlist: the ONLY label strings this function may ever send to
// GitHub. The Agent Issue Resolver's autonomous-trigger label and its agent
// state labels are deliberately NOT in this set (and, being an allowlist, are
// not named anywhere in this file), so they cannot be applied by construction.
const ALLOWED_LABELS = Object.freeze([
  ...Object.values(TYPE_LABEL),
  FEEDBACK_LABEL,
]);

const DETAILS_MAX = 5000;

function clampStr(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

function clampInt(v: unknown, max: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0;
  if (n < 0) return 0;
  return n > max ? max : n;
}

function firstIp(xff: string | null): string {
  const first = (xff ?? "").split(",")[0]?.trim();
  return first && first.length > 0 ? first : "unknown";
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // --- Parse + validate the body defensively -------------------------------
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid body" }, 400);
  }
  if (!body || typeof body !== "object") {
    return json({ error: "Invalid body" }, 400);
  }

  const type = body.type;
  if (
    type !== "bug" && type !== "feature" && type !== "improvement" &&
    type !== "other" && type !== "data_error"
  ) {
    return json({ error: "Invalid type" }, 400);
  }
  const feedbackType = type as FeedbackType;

  const details = clampStr(body.details, DETAILS_MAX).trim();
  const page = clampStr(body.page, 300) || "(unknown)";

  // Whitelist + clamp diagnostics — never echo arbitrary body keys.
  const rawDiag = (body.diagnostics && typeof body.diagnostics === "object")
    ? body.diagnostics as Record<string, unknown>
    : {};
  const rawViewport =
    (rawDiag.viewport && typeof rawDiag.viewport === "object")
      ? rawDiag.viewport as Record<string, unknown>
      : {};
  const diag = {
    userAgent: clampStr(rawDiag.userAgent, 500),
    viewport: {
      w: clampInt(rawViewport.w, 100000),
      h: clampInt(rawViewport.h, 100000),
    },
    language: clampStr(rawDiag.language, 40),
    timezone: clampStr(rawDiag.timezone, 80),
    timestamp: clampStr(rawDiag.timestamp, 40),
    appCommit: clampStr(rawDiag.appCommit, 80),
    tier: clampStr(rawDiag.tier, 40),
  };

  // --- Identity: derive from the JWT, never the body -----------------------
  const authHeader = req.headers.get("Authorization") ?? "";
  let uid: string | null = null;
  if (authHeader.startsWith("Bearer ")) {
    try {
      const supabaseAnon = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: authHeader } } },
      );
      const { data: { user } } = await supabaseAnon.auth.getUser();
      uid = user?.id ?? null;
    } catch {
      // Fall through as anonymous — an unverifiable/anon token is not fatal.
      uid = null;
    }
  }

  // --- Throttle key (never store a raw IP) ---------------------------------
  let throttleKey: string;
  if (uid) {
    throttleKey = `user:${uid}`;
  } else {
    const salt = Deno.env.get("FEEDBACK_IP_SALT") ??
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const ipHash = await sha256Hex(firstIp(req.headers.get("x-forwarded-for")) + salt);
    throttleKey = `ip:${ipHash}`;
  }

  const windowMinutes = Math.min(
    1440,
    Math.max(1, clampInt(Number(Deno.env.get("FEEDBACK_WINDOW_MINUTES") ?? 60), 1440) || 60),
  );
  const rateLimit = Math.min(
    100,
    Math.max(1, clampInt(Number(Deno.env.get("FEEDBACK_RATE_LIMIT") ?? 5), 100) || 5),
  );

  // --- Rate limit BEFORE the stub check, so abuse can't spam even when the
  //     GitHub secrets are unset. --------------------------------------------
  const admin = serviceClient();
  const { data: allowed, error: throttleErr } = await admin.rpc(
    "consume_feedback_submission",
    { p_key: throttleKey, p_window_minutes: windowMinutes, p_limit: rateLimit },
  );
  if (throttleErr) {
    console.error(`[report-issue] throttle rpc failed: ${throttleErr.message}`);
    return json({ error: "Could not process feedback right now." }, 500);
  }
  if (allowed === false) {
    return json(
      { error: "You've sent a lot of feedback recently — please try again later." },
      429,
    );
  }

  // --- Fail-soft when the GitHub secrets aren't configured -----------------
  const token = Deno.env.get("GITHUB_ISSUE_TOKEN")?.trim();
  const repo = Deno.env.get("GITHUB_ISSUE_REPO")?.trim();
  if (!token || !repo) {
    console.log(
      `[report-issue] stub-mode (no GitHub secrets) type=${feedbackType} ` +
        `page=${page} signedIn=${uid ? "yes" : "no"}` +
        (uid ? ` user=${uid}` : ""),
    );
    return json({ ok: true, mode: "stub" });
  }

  // --- Labels: frozen server map + allowlist assert ------------------------
  const labels = [TYPE_LABEL[feedbackType], FEEDBACK_LABEL];
  if (!labels.every((l) => ALLOWED_LABELS.includes(l))) {
    // Unreachable given the frozen maps, but this assert is the hard guarantee
    // that only allowlisted labels can ever reach GitHub — no autonomous-agent
    // trigger or state label can be applied.
    console.error(`[report-issue] refused non-allowlisted label in ${JSON.stringify(labels)}`);
    return json({ error: "Could not file the issue." }, 500);
  }

  // --- Compose the issue ---------------------------------------------------
  const firstLine = details.split("\n")[0]?.trim() ?? "";
  const title = firstLine
    ? `[${TYPE_WORD[feedbackType]}] ${firstLine.slice(0, 70)}`
    : `[${TYPE_WORD[feedbackType]}] Feedback from ${page}`;

  const diagLines = [
    `- Submitted: ${diag.timestamp || "(unknown)"}`,
    `- Signed in: ${uid ? "yes" : "no"}${uid ? ` (user \`${uid}\`)` : ""}`,
    `- Tier (client-reported): ${diag.tier || "(unknown)"}`,
    `- Page: ${page}`,
    `- Viewport: ${diag.viewport.w}×${diag.viewport.h}`,
    `- User agent: ${diag.userAgent || "(unknown)"}`,
    `- Language: ${diag.language || "(unknown)"}`,
    `- Timezone: ${diag.timezone || "(unknown)"}`,
    `- App build: ${diag.appCommit || "(unknown)"}`,
  ].join("\n");

  const issueBody = [
    `**Type:** ${TYPE_WORD[feedbackType]}`,
    `**Page:** ${page}`,
    "",
    details || "_(No additional details provided.)_",
    "",
    "<details><summary>Diagnostics (no keys or secrets)</summary>",
    "",
    diagLines,
    "",
    "</details>",
    "",
    "_Filed via in-app feedback — not triaged by the Agent Issue Resolver._",
  ].join("\n");

  // --- Create the GitHub issue ---------------------------------------------
  let resp: Response;
  try {
    resp = await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "card-garage-feedback",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title, body: issueBody, labels }),
    });
  } catch (err) {
    console.error(
      `[report-issue] github fetch threw: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return json({ error: "Could not file the issue." }, 502);
  }

  if (!resp.ok) {
    const detail = (await resp.text()).slice(0, 300);
    console.error(`[report-issue] github ${resp.status}: ${detail}`);
    return json({ error: "Could not file the issue." }, 502);
  }

  const issue = await resp.json() as { html_url?: string };
  return json({ ok: true, url: issue.html_url });
});
