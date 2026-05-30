/**
 * market-comps-scheduled-ingest — orchestrator for BIN comps.
 *
 * Chains POST to market-comps-ingest until `completed:true`, advancing the
 * cursor on each iteration. Mirrors tcgcsv-catalog-scheduled-ingest.
 *
 * Invoked by the market-comps-weekly-ingest pg_cron schedule (Sun 03:00 UTC)
 * and available for manual operator use via cron secret.
 *
 * Auth: x-cron-secret only.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

type MarketCompsResponse = {
  ok?: boolean;
  error?: string;
  completed?: boolean;
  nextOffset?: number | null;
  nextCursor?: { lastAt?: string; id?: string } | null;
  partial?: boolean;
  order?: string;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function cronSecret(): string | undefined {
  return Deno.env.get("LISTING_CRON_SECRET")?.trim() || undefined;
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

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }
  if (!cronSecret()) {
    return json({ error: "LISTING_CRON_SECRET is not configured" }, 500);
  }
  if (!authOk(req)) {
    return json({ error: "Unauthorized" }, 401);
  }

  const cron = cronSecret()!;
  const maxBatches = Math.min(
    10_000,
    Math.max(1, Number(Deno.env.get("MARKET_COMPS_ORCHESTRATOR_MAX_BATCHES") ?? "2000")),
  );

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  if (!supabaseUrl) {
    return json({ error: "SUPABASE_URL is not set" }, 500);
  }

  const ingestUrl = `${supabaseUrl}/functions/v1/market-comps-ingest`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-cron-secret": cron,
  };

  let batch = 0;
  let cursorLastAt: string | null = null;
  let cursorId: string | null = null;
  let totalBatches = 0;

  for (;;) {
    batch++;
    if (batch > maxBatches) {
      return json(
        {
          ok: false,
          error: `Stopped after ${maxBatches} batches (MARKET_COMPS_ORCHESTRATOR_MAX_BATCHES)`,
          batchesRun: batch - 1,
        },
        500,
      );
    }

    const bodyObj =
      cursorLastAt && cursorId
        ? { order: "stale" as const, cursorLastAt, cursorId }
        : { order: "stale" as const };

    const res = await fetch(ingestUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(bodyObj),
    });

    const text = await res.text();
    let parsed: MarketCompsResponse;
    try {
      parsed = JSON.parse(text) as MarketCompsResponse;
    } catch {
      return json(
        {
          ok: false,
          error: "Invalid JSON from market-comps-ingest",
          httpStatus: res.status,
          bodyPreview: text.slice(0, 800),
        },
        502,
      );
    }

    totalBatches = batch;
    if (!res.ok || parsed.error) {
      return json(
        {
          ok: false,
          httpStatus: res.status,
          batchesRun: batch,
          lastResponse: parsed,
        },
        502,
      );
    }

    if (parsed.completed === true) {
      return json({
        ok: true,
        completed: true,
        batchesRun: totalBatches,
      });
    }

    const nc = parsed.nextCursor;
    const hasCursor =
      nc &&
      typeof nc.lastAt === "string" &&
      nc.lastAt.length > 0 &&
      typeof nc.id === "string" &&
      nc.id.length > 0;

    if (!hasCursor) {
      return json({
        ok: true,
        completed: true,
        batchesRun: totalBatches,
        note: "No nextCursor — treating as completed",
      });
    }

    cursorLastAt = nc!.lastAt!;
    cursorId = nc!.id!;
  }
});
