import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

/**
 * Calls pokemon-card-images-ingest repeatedly until tcgcsv groups are fully processed
 * (same behavior as listing-pipeline/cli/refresh-pokemon-card-images.ts).
 *
 * Intended for pg_cron / CI: POST with x-cron-secret only (no user JWT).
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

type PokemonIngestResponse = {
  ok?: boolean;
  partial?: boolean;
  done?: boolean;
  nextStartGroupIndex?: number | null;
  rowsUpserted?: number;
  startGroupIndex?: number;
  endGroupIndex?: number;
  totalGroups?: number;
  errors?: string[];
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

/**
 * Supabase Edge Functions have a ~150s wall-clock limit, but in practice the
 * runtime kills the function much sooner (observed ~62s). We exit cleanly at
 * ORCHESTRATOR_DEADLINE_MS (50s by default) so ingest_running gets cleared
 * rather than the function being killed mid-loop with the flag stuck true.
 * Same-day-skip in subsequent pg_cron runs will process remaining groups.
 * Override via TCGCSV_CATALOG_ORCHESTRATOR_DEADLINE_MS.
 */
function deadlineMs(): number {
  const raw = Deno.env.get("TCGCSV_CATALOG_ORCHESTRATOR_DEADLINE_MS")?.trim();
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return Math.min(140_000, n);
  }
  return 50_000;
}

async function refreshTcgplayerPriceDeltas(
  supabaseUrl: string,
  serviceRoleKey: string | undefined,
): Promise<void> {
  if (!serviceRoleKey) {
    console.warn("[refresh_tcgplayer_price_deltas] SUPABASE_SERVICE_ROLE_KEY not set, skipping");
    return;
  }
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/rpc/refresh_tcgplayer_price_deltas`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: "{}",
      },
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error(
        `[refresh_tcgplayer_price_deltas] HTTP ${res.status}: ${body.slice(0, 200)}`,
      );
    }
  } catch (err) {
    console.error("[refresh_tcgplayer_price_deltas] fetch error:", err);
  }
}

async function clearIngestRunning(
  supabaseUrl: string,
  serviceRoleKey: string | undefined,
): Promise<void> {
  if (!serviceRoleKey) return;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/rpc/set_listing_catalog_ingest_running`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({ running: false }),
      },
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error(`[clear_ingest_running] HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
  } catch (err) {
    console.error("[clear_ingest_running] fetch error:", err);
  }
}

async function clearStaleIngestLock(
  supabaseUrl: string,
  serviceRoleKey: string | undefined,
  maxAgeMinutes = 120,
): Promise<void> {
  if (!serviceRoleKey) return;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/rpc/reset_stale_catalog_ingest_lock`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({ p_max_age_minutes: maxAgeMinutes }),
      },
    );
    if (res.ok) {
      const body = await res.text().catch(() => "");
      if (body && body !== "null") {
        console.warn(`[orchestrator] stale ingest lock detected and cleared (age > ${maxAgeMinutes}m)`);
      }
    }
  } catch (err) {
    console.error("[clear_stale_ingest_lock] fetch error:", err);
  }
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
    return json(
      {
        error:
          "LISTING_CRON_SECRET (or POKEMON_CARD_IMAGES_CRON_SECRET) is not configured",
      },
      500,
    );
  }

  if (!authOk(req)) {
    return json({ error: "Unauthorized" }, 401);
  }

  const cron = cronSecret()!;
  const maxBatches = Math.min(
    10_000,
    Math.max(
      1,
      Number(
        Deno.env.get("TCGCSV_CATALOG_ORCHESTRATOR_MAX_BATCHES") ?? "2000",
      ),
    ),
  );

  let startGroupIndex = 0;
  let fullNightlyRerun = false;
  try {
    const t = await req.text();
    if (t) {
      const body = JSON.parse(t) as {
        startGroupIndex?: number;
        fullNightlyRerun?: boolean;
      };
      if (
        typeof body?.startGroupIndex === "number" &&
        Number.isFinite(body.startGroupIndex) &&
        body.startGroupIndex >= 0
      ) {
        startGroupIndex = Math.floor(body.startGroupIndex);
      }
      fullNightlyRerun = body?.fullNightlyRerun === true;
    }
  } catch {
    startGroupIndex = 0;
    fullNightlyRerun = false;
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  if (!supabaseUrl) {
    return json({ error: "SUPABASE_URL is not set" }, 500);
  }
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  // Self-heal: if a previous run crashed without clearing the flag, reset it
  // before proceeding so this run isn't blocked by stale state.
  await clearStaleIngestLock(supabaseUrl, serviceRoleKey, 120);

  const ingestUrl = `${supabaseUrl}/functions/v1/pokemon-card-images-ingest`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-cron-secret": cron,
  };

  const startMs = Date.now();
  const budget = deadlineMs();

  let batch = 0;
  let totalRowsUpserted = 0;
  const batchSummaries: Array<{
    batch: number;
    startGroupIndex?: number;
    endGroupIndex?: number;
    rowsUpserted?: number;
    totalGroups?: number;
  }> = [];

  for (;;) {
    // Exit before the wall-clock limit kills us with ingest_running stuck true.
    if (Date.now() - startMs >= budget) {
      console.warn(`[orchestrator] deadline reached after ${batch} batches, clearing ingest_running`);
      await clearIngestRunning(supabaseUrl, serviceRoleKey);
      return json({
        ok: true,
        timedOut: true,
        batchesRun: batch,
        totalRowsUpserted,
        nextStartGroupIndex: startGroupIndex,
        note: "Deadline reached — ingest_running cleared. Next pg_cron run will resume from group 0.",
        batchSummaries,
      });
    }

    batch++;
    if (batch > maxBatches) {
      await clearIngestRunning(supabaseUrl, serviceRoleKey);
      return json(
        {
          ok: false,
          error: `Stopped after ${maxBatches} batches (TCGCSV_CATALOG_ORCHESTRATOR_MAX_BATCHES)`,
          batchesRun: batch - 1,
          totalRowsUpserted,
          nextStartGroupIndex: startGroupIndex,
          batchSummaries,
        },
        500,
      );
    }

    const prevStart = startGroupIndex;
    let res: Response;
    try {
      res = await fetch(ingestUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          startGroupIndex,
          fullNightlyRerun,
          emergencyBatch: false,
        }),
      });
    } catch (err) {
      console.error("[orchestrator] fetch to pokemon-card-images-ingest threw:", err);
      await clearIngestRunning(supabaseUrl, serviceRoleKey);
      return json(
        {
          ok: false,
          error: `fetch threw: ${(err as Error).message}`,
          batchesRun: batch,
          totalRowsUpserted,
          batchSummaries,
        },
        502,
      );
    }

    const text = await res.text();
    let parsed: PokemonIngestResponse;
    try {
      parsed = JSON.parse(text) as PokemonIngestResponse;
    } catch {
      await clearIngestRunning(supabaseUrl, serviceRoleKey);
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

    batchSummaries.push({
      batch,
      startGroupIndex: parsed.startGroupIndex,
      endGroupIndex: parsed.endGroupIndex,
      rowsUpserted: parsed.rowsUpserted,
      totalGroups: parsed.totalGroups,
    });

    if (!res.ok) {
      await clearIngestRunning(supabaseUrl, serviceRoleKey);
      return json(
        {
          ok: false,
          httpStatus: res.status,
          batchesRun: batch,
          totalRowsUpserted,
          lastResponse: parsed,
          batchSummaries,
        },
        502,
      );
    }

    totalRowsUpserted += parsed.rowsUpserted ?? 0;

    if (parsed.done === true) {
      await refreshTcgplayerPriceDeltas(supabaseUrl, serviceRoleKey);
      return json({
        ok: true,
        done: true,
        batchesRun: batch,
        totalRowsUpserted,
        totalGroups: parsed.totalGroups,
        lastResponse: parsed,
        batchSummaries,
      });
    }

    const next = parsed.nextStartGroupIndex;
    if (next == null || next < 0) {
      await refreshTcgplayerPriceDeltas(supabaseUrl, serviceRoleKey);
      return json({
        ok: true,
        done: true,
        batchesRun: batch,
        totalRowsUpserted,
        note: "Ingest returned done=false but no nextStartGroupIndex",
        lastResponse: parsed,
        batchSummaries,
      });
    }

    if (next === prevStart) {
      await clearIngestRunning(supabaseUrl, serviceRoleKey);
      return json(
        {
          ok: false,
          error:
            "Progress stalled: nextStartGroupIndex equals previous startGroupIndex",
          nextStartGroupIndex: next,
          batchesRun: batch,
          batchSummaries,
        },
        500,
      );
    }

    startGroupIndex = next;
  }
});
