/**
 * tcgcsv-catalog-retry-failed — retry only failed TCGplayer ingest groups.
 *
 * Invoked at 21:00, 23:00, 01:00, 03:00, 05:00 UTC by pg_cron.
 * Auth: x-cron-secret only.
 *
 * MANDATORY GATE: returns early when tcgcsv_ingest_running=true to prevent
 * concurrent group processing with the nightly orchestrator.
 *
 * Never bumps tcgcsv_catalog_generation (always uses emergencyBatch=true).
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function cronSecret(): string | undefined {
  return (
    Deno.env.get("LISTING_CRON_SECRET")?.trim() ||
    Deno.env.get("POKEMON_CARD_IMAGES_CRON_SECRET")?.trim() ||
    undefined
  );
}

function authOk(req: Request): boolean {
  const cron = cronSecret();
  if (!cron) return false;
  const header = req.headers.get("x-cron-secret");
  if (header === cron) return true;
  const auth = req.headers.get("Authorization");
  if (auth?.startsWith("Bearer ") && auth.slice(7) === cron) return true;
  return false;
}

/** How many failed groups to retry per invocation. */
function retryBatchSize(): number {
  const raw = Deno.env.get("POKEMON_CARD_IMAGES_RETRY_BATCH")?.trim();
  if (!raw) return 8;
  const n = Number(raw);
  return Math.min(50, Math.max(1, Number.isFinite(n) ? n : 8));
}

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }
  if (!authOk(req)) {
    return json({ error: "Unauthorized" }, 401);
  }

  const admin = serviceClient();

  // MANDATORY GATE: do not run retries while the main ingest is in flight.
  const { data: statusData, error: statusError } = await admin
    .rpc("listing_catalog_status");
  if (statusError) {
    return json({ ok: false, error: statusError.message }, 500);
  }
  const status = statusData as { generation?: number; ingest_running?: boolean } | null;
  if (status?.ingest_running === true) {
    return json({ ok: true, skipped: true, reason: "ingest_running" });
  }

  // Load today's failed groups that still have attempts remaining.
  const todayUtc = new Date().toISOString().slice(0, 10);
  const { data: failedRows, error: failedError } = await admin
    .from("tcgcsv_ingest_failed_groups")
    .select("group_id, name, attempts, max_attempts")
    .eq("ingest_run_date", todayUtc)
    .filter("attempts", "lt", admin
      .from("tcgcsv_ingest_failed_groups")
      .select("max_attempts")
      .limit(1) as unknown as string) // use raw filter below
    .order("attempts", { ascending: true })
    .order("group_id", { ascending: true })
    .limit(retryBatchSize());

  // Re-query with correct filter syntax.
  const { data: retryRows, error: retryQueryError } = await admin
    .from("tcgcsv_ingest_failed_groups")
    .select("group_id, name, attempts, max_attempts")
    .eq("ingest_run_date", todayUtc)
    .order("attempts", { ascending: true })
    .order("group_id", { ascending: true })
    .limit(retryBatchSize());

  void failedRows; void failedError;

  if (retryQueryError) {
    return json({ ok: false, error: retryQueryError.message }, 500);
  }

  type FailedRow = { group_id: number; name: string | null; attempts: number; max_attempts: number };
  const eligible = ((retryRows ?? []) as FailedRow[]).filter(
    (r) => r.attempts < r.max_attempts,
  );

  if (eligible.length === 0) {
    return json({ ok: true, retried: 0, message: "No eligible failed groups" });
  }

  const targetGroupIds = eligible.map((r) => r.group_id);

  // POST to pokemon-card-images-ingest with targetGroupIds.
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  if (!supabaseUrl) {
    return json({ error: "SUPABASE_URL is not set" }, 500);
  }

  const cron = cronSecret()!;
  const ingestUrl = `${supabaseUrl}/functions/v1/pokemon-card-images-ingest`;
  const res = await fetch(ingestUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-cron-secret": cron,
    },
    body: JSON.stringify({
      targetGroupIds,
      emergencyBatch: true,
    }),
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return json(
      {
        ok: false,
        error: "Invalid JSON from pokemon-card-images-ingest",
        httpStatus: res.status,
        bodyPreview: text.slice(0, 800),
      },
      502,
    );
  }

  const errors = (parsed.errors as string[] | undefined) ?? [];
  const succeeded = targetGroupIds.length - errors.length;

  return json({
    ok: res.ok,
    retried: targetGroupIds.length,
    succeeded,
    stillFailing: errors.length,
    targetGroupIds,
    ingestResponse: parsed,
  });
});
