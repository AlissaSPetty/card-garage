import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import {
  isWithinReleaseWindow,
  mapTcgcsvProductToRow,
  resolveGroupReleaseDate,
  tcgcsvFinishPriceMapFromResults,
  tcgcsvGroupPricePlausibility,
  tcgcsvPriceRowMapFromResults,
  tcgcsvSeriesPrefixFromGroupName,
  validateTcgcsvGroupPayload,
  type TcgcsvGroup,
  type TcgcsvPriceDetail,
} from "../_shared/listing/tcgcsv_product.ts";
import {
  ensurePokemonSeriesPrefixes,
  fetchTcgdexSeriesBriefs,
  syncPokemonSeriesDisplayFromTcgdex,
} from "../_shared/listing/tcgdex_series.ts";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

/** Default: Pokémon category on tcgcsv (TCGPlayer categoryId = 3). */
const DEFAULT_TCGCSV_BASE = "https://tcgcsv.com/tcgplayer/3";
/** Smaller chunks reduce memory spikes (helps avoid Edge WORKER_LIMIT). */
const UPSERT_CHUNK = 50;

type TcgcsvListPayload = {
  success?: boolean;
  results?: unknown[];
  totalItems?: number;
  errors?: unknown[];
};

type TcgplayerSnapshotInsert = {
  pokemon_card_image_id: string | null;
  tcgplayer_product_id: number;
  sub_type_name: string;
  market_price_cents: number | null;
  low_price_cents: number | null;
  high_price_cents: number | null;
  direct_low_price_cents: number | null;
  ingested_at: string;
};

type RunLogEntry = {
  triggeredBy: string;
  ok: boolean;
  done: boolean;
  durationMs: number;
  totalGroups: number;
  groupsProcessed: number;
  groupsSkipped: number;
  groupsFailed: number;
  rowsUpserted: number;
  errorSummary: string | null;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

async function authOk(req: Request): Promise<boolean> {
  const cron =
    Deno.env.get("LISTING_CRON_SECRET") ??
      Deno.env.get("POKEMON_CARD_IMAGES_CRON_SECRET");
  const secretHeader = req.headers.get("x-cron-secret");
  if (cron && secretHeader === cron) return true;

  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return false;
  const bearer = auth.slice(7);
  if (cron && bearer === cron) return true;

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const supabaseUser = createClient(url, anon, {
    global: { headers: { Authorization: auth } },
  });
  const { data: { user }, error } = await supabaseUser.auth.getUser();
  return !error && !!user;
}

function jsonHeaders(): HeadersInit {
  return {
    Accept: "application/json",
    "User-Agent": "tcgcard-research-price-app/1.0",
  };
}

async function fetchJson(url: string): Promise<TcgcsvListPayload> {
  const res = await fetch(url, { headers: jsonHeaders() });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return (await res.json()) as TcgcsvListPayload;
}

/** Track a group failure for targeted retry (tcgcsv-catalog-retry-failed). */
async function recordFailedGroup(
  admin: ReturnType<typeof serviceClient>,
  group: TcgcsvGroup,
  todayUtc: string,
  errMsg: string,
): Promise<void> {
  const { error } = await admin
    .from("tcgcsv_ingest_failed_groups")
    .upsert({
      group_id: group.groupId,
      name: group.name,
      ingest_run_date: todayUtc,
      attempts: 1,
      max_attempts: 3,
      last_attempt_at: new Date().toISOString(),
      last_error: errMsg,
    }, { onConflict: "group_id" });
  if (error) {
    console.error("tcgcsv_ingest_failed_groups upsert:", error.message);
  }
}

/**
 * Sum of rows_written across every pokemon-card-images-ingest run-log row since
 * the last catalog-finalize — i.e. the rows written by the current pass so far
 * (prior batches are already logged; the calling batch's own rows are added by
 * the caller). Returns null when the log can't be read, so callers fall back to
 * bumping the generation rather than risk skipping it.
 */
async function rowsWrittenSinceLastFinalize(
  admin: ReturnType<typeof serviceClient>,
): Promise<number | null> {
  const { data: lastFinalize, error: finErr } = await admin
    .from("ingest_run_log")
    .select("ran_at")
    .eq("function_name", "catalog-finalize")
    .order("ran_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (finErr) return null;

  let q = admin
    .from("ingest_run_log")
    .select("rows_written")
    .eq("function_name", "pokemon-card-images-ingest");
  if (lastFinalize?.ran_at) q = q.gt("ran_at", lastFinalize.ran_at);

  const { data, error } = await q;
  if (error || !data) return null;
  return data.reduce(
    (sum, r) => sum + (typeof r.rows_written === "number" ? r.rows_written : 0),
    0,
  );
}

async function writeRunLog(
  admin: ReturnType<typeof serviceClient>,
  entry: RunLogEntry,
): Promise<void> {
  try {
    await admin.from("ingest_run_log").insert({
      function_name: "pokemon-card-images-ingest",
      triggered_by: entry.triggeredBy,
      ok: entry.ok,
      done: entry.done,
      duration_ms: entry.durationMs,
      items_processed: entry.groupsProcessed,
      items_skipped: entry.groupsSkipped,
      items_failed: entry.groupsFailed,
      rows_written: entry.rowsUpserted,
      error_summary: entry.errorSummary,
      meta: { total_groups: entry.totalGroups },
    });
  } catch (e) {
    console.error("ingest_run_log write:", (e as Error).message);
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

  if (!(await authOk(req))) {
    return json({ error: "Unauthorized" }, 401);
  }

  let body: {
    startGroupIndex?: number;
    groupsPerRun?: number;
    emergencyBatch?: boolean;
    fullNightlyRerun?: boolean;
    /** Targeted retry mode: only process these specific groupIds. */
    targetGroupIds?: number[];
  } = {};
  try {
    const t = await req.text();
    if (t) body = JSON.parse(t) as typeof body;
  } catch {
    body = {};
  }

  const base = (
    Deno.env.get("TCGCSV_CATEGORY_BASE")?.trim() || DEFAULT_TCGCSV_BASE
  ).replace(/\/$/, "");

  const groupsPerRun = Math.min(
    500,
    Math.max(
      1,
      Number(Deno.env.get("POKEMON_CARD_IMAGES_GROUPS_PER_RUN") ?? "500"),
    ),
  );
  const startGroupIndex = Math.max(
    0,
    Math.floor(Number(body.startGroupIndex ?? 0)),
  );
  const emergencyBatch = body.emergencyBatch === true;
  const fullNightlyRerun = body.fullNightlyRerun === true;
  // runIsGenerationBumpEligible: retries always set emergencyBatch=true and never
  // fullNightlyRerun=true, so this guard prevents generation bumps from retries.
  const runIsGenerationBumpEligible = !emergencyBatch || fullNightlyRerun;
  const runCount = Math.min(
    500,
    Math.max(1, Number(body.groupsPerRun ?? groupsPerRun)),
  );
  // Targeted retry mode: when targetGroupIds is provided, skip cursor/pagination.
  const targetGroupIds: Set<number> | null =
    Array.isArray(body.targetGroupIds) && body.targetGroupIds.length > 0
      ? new Set(body.targetGroupIds.map(Number).filter(Number.isFinite))
      : null;

  const triggeredBy = targetGroupIds !== null
    ? "retry"
    : emergencyBatch && !fullNightlyRerun
    ? "retry"
    : "cron";

  const delayMs = Math.max(
    0,
    Number(Deno.env.get("POKEMON_CARD_IMAGES_GROUP_DELAY_MS") ?? "150"),
  );

  const admin = serviceClient();
  const startMs = Date.now();

  // Only set ingest_running=true on the first batch of a full nightly run.
  // targetGroupIds retry mode never sets ingest_running.
  if (startGroupIndex === 0 && !targetGroupIds) {
    const { error: ingestStartErr } = await admin.rpc("set_listing_catalog_ingest_running", {
      p_running: true,
    });
    if (ingestStartErr) {
      return json(
        {
          ok: false,
          errors: [`set_listing_catalog_ingest_running(true): ${ingestStartErr.message}`],
        },
        500,
      );
    }
  }
  const errors: string[] = [];
  let rowsUpserted = 0;
  let groupsSkipped = 0;
  let groupsFailed = 0;
  let generationBumpSkipped = false;

  let allGroups: TcgcsvGroup[] = [];
  try {
    const gPayload = await fetchJson(`${base}/groups`);
    const raw = gPayload.results ?? [];
    if (!Array.isArray(raw)) {
      const errMsg = "tcgcsv groups: invalid results array";
      await writeRunLog(admin, {
        triggeredBy,
        ok: false,
        done: false,
        durationMs: Date.now() - startMs,
        totalGroups: 0,
        groupsProcessed: 0,
        groupsSkipped: 0,
        groupsFailed: 0,
        rowsUpserted: 0,
        errorSummary: errMsg,
      });
      return json({ ok: false, errors: [errMsg] }, 500);
    }
    allGroups = raw
      .map((r) => {
        const o = r as Record<string, unknown>;
        const groupId = o.groupId;
        if (groupId == null) return null;
        const id = Number(groupId);
        if (!Number.isFinite(id)) return null;
        return {
          groupId: id,
          name: String(o.name ?? "").trim() || `Group ${id}`,
          publishedOn: o.publishedOn != null
            ? String(o.publishedOn)
            : undefined,
        } as TcgcsvGroup;
      })
      .filter((g): g is TcgcsvGroup => g != null);
  } catch (e) {
    const errMsg = `fetch_groups: ${(e as Error).message}`;
    await writeRunLog(admin, {
      triggeredBy,
      ok: false,
      done: false,
      durationMs: Date.now() - startMs,
      totalGroups: 0,
      groupsProcessed: 0,
      groupsSkipped: 0,
      groupsFailed: 0,
      rowsUpserted: 0,
      errorSummary: errMsg,
    });
    return json(
      { ok: false, errors: [errMsg], sourceBase: base },
      500,
    );
  }

  const totalGroups = allGroups.length;
  if (totalGroups === 0) {
    await writeRunLog(admin, {
      triggeredBy,
      ok: true,
      done: true,
      durationMs: Date.now() - startMs,
      totalGroups: 0,
      groupsProcessed: 0,
      groupsSkipped: 0,
      groupsFailed: 0,
      rowsUpserted: 0,
      errorSummary: null,
    });
    return json({
      ok: true,
      sourceBase: base,
      totalGroups: 0,
      startGroupIndex: 0,
      endGroupIndex: -1,
      groupsProcessed: 0,
      rowsUpserted: 0,
      nextStartGroupIndex: null,
      done: true,
      errors: [],
    });
  }

  const seriesPrefixes = [
    ...new Set(
      allGroups
        .map((g) => tcgcsvSeriesPrefixFromGroupName(g.name))
        .filter((x): x is string => !!x),
    ),
  ];
  try {
    await ensurePokemonSeriesPrefixes(admin, seriesPrefixes);
    const briefs = await fetchTcgdexSeriesBriefs();
    await syncPokemonSeriesDisplayFromTcgdex(admin, briefs);
  } catch (e) {
    // Non-fatal: catalog ingest must succeed if tcgcsv is up; labels fall back to prefix in UI.
    console.error("tcgdex_series_display:", (e as Error).message);
  }

  const endIdxExclusive = Math.min(
    startGroupIndex + runCount,
    totalGroups,
  );
  if (startGroupIndex >= totalGroups && !targetGroupIds) {
    await writeRunLog(admin, {
      triggeredBy,
      ok: true,
      done: true,
      durationMs: Date.now() - startMs,
      totalGroups,
      groupsProcessed: 0,
      groupsSkipped: 0,
      groupsFailed: 0,
      rowsUpserted: 0,
      errorSummary: "startGroupIndex is past the end of the group list",
    });
    return json({
      ok: true,
      sourceBase: base,
      totalGroups,
      startGroupIndex,
      endGroupIndex: totalGroups - 1,
      groupsProcessed: 0,
      rowsUpserted: 0,
      nextStartGroupIndex: null,
      done: true,
      errors: ["startGroupIndex is past the end of the group list"],
    });
  }

  // Pre-load the curated set_release_date_override table ONCE (19 rows) so the
  // release-window check resolves through it instead of trusting tcgcsv's
  // publishedOn, which is a rolling bogus recent date for those groups
  // (migration 20261024000000). Membership is meaningful: a row pinned to NULL
  // means "no release date", i.e. never in a release window.
  //
  // A READ FAILURE DISABLES THE RELEASE WINDOW ENTIRELY, and that direction is
  // deliberate: an empty map is NOT the strict posture, it is the LOOSE one —
  // every bogus-publishedOn group would then resolve to "released yesterday"
  // and sit in a relaxed gate. Failing back to the steady-state 0.5 bar costs
  // one more refused night on a genuinely launching set; the other way round
  // silently unlocks the 19 groups this table exists to hold shut.
  const releaseDateOverrides = new Map<string, string | null>();
  let releaseWindowEnabled = true;
  {
    const { data: overrideRows, error: overrideErr } = await admin
      .from("set_release_date_override")
      .select("card_set, release_date");
    if (overrideErr) {
      releaseWindowEnabled = false;
      console.error(
        "set_release_date_override read (release window disabled for this run):",
        overrideErr.message,
      );
    } else {
      for (const r of (overrideRows ?? []) as Array<{ card_set: string; release_date: string | null }>) {
        releaseDateOverrides.set(String(r.card_set ?? "").trim(), r.release_date ?? null);
      }
    }
  }

  // Pre-load today's successful group IDs for the same-day skip check.
  // Only needed in non-targetGroupIds mode; retries explicitly target groups
  // that are still in tcgcsv_ingest_failed_groups.
  const todayUtc = new Date().toISOString().slice(0, 10);
  const todaySuccessGroupIds = new Set<number>();
  if (!targetGroupIds) {
    const batchGroupIds = allGroups
      .slice(startGroupIndex, endIdxExclusive)
      .map((g) => g.groupId);
    if (batchGroupIds.length > 0) {
      const { data: successRows } = await admin
        .from("tcgcsv_group_last_success_date")
        .select("group_id, last_success_date")
        .in("group_id", batchGroupIds)
        .eq("last_success_date", todayUtc);
      for (const r of (successRows ?? []) as Array<{ group_id: number; last_success_date: string }>) {
        todaySuccessGroupIds.add(r.group_id);
      }
    }
  }

  // Determine the groups to iterate: targetGroupIds mode overrides cursor logic.
  const groupsToProcess = targetGroupIds
    ? allGroups.filter((g) => targetGroupIds.has(g.groupId))
    : allGroups.slice(startGroupIndex, endIdxExclusive);

  for (const group of groupsToProcess) {
    const gi = allGroups.indexOf(group);
    // Same-day skip: in non-targetGroupIds mode, skip already-successful groups.
    if (!targetGroupIds && todaySuccessGroupIds.has(group.groupId)) {
      groupsSkipped++;
      continue;
    }

    let prodPayload: TcgcsvListPayload;
    try {
      prodPayload = await fetchJson(`${base}/${group.groupId}/products`);
    } catch (e) {
      const errMsg = `group_${group.groupId}_fetch: ${(e as Error).message}`;
      errors.push(errMsg);
      groupsFailed++;
      await recordFailedGroup(admin, group, todayUtc, errMsg);
      if (delayMs > 0 && gi + 1 < endIdxExclusive) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      continue;
    }

    // A failed /prices fetch must fail the group closed: proceeding would
    // upsert every row with tcgplayer_price_cents null, wiping stored prices.
    let priceResults: unknown[];
    try {
      const pricePayload = await fetchJson(`${base}/${group.groupId}/prices`);
      priceResults = pricePayload.results ?? [];
    } catch (e) {
      const errMsg = `group_${group.groupId}_prices_fetch: ${(e as Error).message}`;
      errors.push(errMsg);
      groupsFailed++;
      await recordFailedGroup(admin, group, todayUtc, errMsg);
      if (delayMs > 0 && gi + 1 < endIdxExclusive) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      continue;
    }

    // Strict contract validation (DATA_STRUCTURE_PLAN item 6): a payload that
    // fails field/type/range checks is refused wholesale — no partial upsert.
    const products = prodPayload.results ?? [];
    const validation = validateTcgcsvGroupPayload(products, priceResults);
    if (validation.kind === "shape_mismatch") {
      const errMsg = `group_${group.groupId}_shape_mismatch: ${validation.reason}`;
      errors.push(errMsg);
      groupsFailed++;
      await recordFailedGroup(admin, group, todayUtc, errMsg);
      if (delayMs > 0 && gi + 1 < endIdxExclusive) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      continue;
    }

    const priceByProductId = tcgcsvPriceRowMapFromResults(priceResults);
    const finishPriceByProductId: Map<number, Record<string, TcgcsvPriceDetail>> =
      tcgcsvFinishPriceMapFromResults(priceResults);

    const rows = products
      .map((c) => {
        const rec = c as Record<string, unknown>;
        const pid = Number(rec.productId);
        const priceRow = Number.isFinite(pid) && pid > 0
          ? priceByProductId.get(pid)
          : undefined;
        const priceFinish = Number.isFinite(pid) && pid > 0
          ? finishPriceByProductId.get(pid) ?? null
          : null;
        return mapTcgcsvProductToRow(rec, group, priceRow, priceFinish);
      })
      .filter((r): r is NonNullable<typeof r> => r != null);

    // Run-level plausibility gate (DATA_STRUCTURE_PLAN item 6): refuse the
    // group when the incoming payload would null or materially shift most of
    // its existing non-null prices — upstream data bug until proven otherwise;
    // the catalog keeps yesterday's prices.
    {
      const incomingCents = new Map<number, number | null>(
        rows.map((r) => [r.tcgplayer_product_id, r.tcgplayer_price_cents]),
      );
      const existingCents = new Map<number, number>();
      const pids = [...incomingCents.keys()];
      let existingFetchFailed = false;
      for (let i = 0; i < pids.length; i += 200) {
        const { data: existRows, error: existErr } = await admin
          .from("pokemon_card_images")
          .select("tcgplayer_product_id, tcgplayer_price_cents")
          .in("tcgplayer_product_id", pids.slice(i, i + 200))
          .not("tcgplayer_price_cents", "is", null);
        if (existErr) {
          // Can't evaluate the gate — fail closed rather than write unchecked.
          const errMsg = `group_${group.groupId}_plausibility_fetch: ${existErr.message}`;
          errors.push(errMsg);
          groupsFailed++;
          await recordFailedGroup(admin, group, todayUtc, errMsg);
          existingFetchFailed = true;
          break;
        }
        for (const r of (existRows ?? []) as Array<{ tcgplayer_product_id: number; tcgplayer_price_cents: number }>) {
          existingCents.set(r.tcgplayer_product_id, r.tcgplayer_price_cents);
        }
      }
      if (existingFetchFailed) {
        if (delayMs > 0 && gi + 1 < endIdxExclusive) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        continue;
      }
      // A group inside its release window gets a relaxed relative-change bar
      // (0.5 → 0.95) and NOTHING else — see tcgcsvGroupPricePlausibility().
      const inReleaseWindow = releaseWindowEnabled &&
        isWithinReleaseWindow(resolveGroupReleaseDate(group, releaseDateOverrides));
      const plausibility = tcgcsvGroupPricePlausibility(existingCents, incomingCents, {
        inReleaseWindow,
      });
      if (plausibility.kind === "implausible") {
        const errMsg = `group_${group.groupId}_plausibility: ${plausibility.reason}`;
        errors.push(errMsg);
        groupsFailed++;
        await recordFailedGroup(admin, group, todayUtc, errMsg);
        if (delayMs > 0 && gi + 1 < endIdxExclusive) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        continue;
      }
    }

    const imageIdByProductId = new Map<number, string>();
    let groupUpsertFailed = false;
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      const chunk = rows.slice(i, i + UPSERT_CHUNK);
      const { data: upRows, error: upErr } = await admin
        .from("pokemon_card_images")
        .upsert(
          chunk,
          { onConflict: "tcgplayer_product_id" },
        )
        .select("id, tcgplayer_product_id");
      if (upErr) {
        errors.push(`group_${group.groupId}_upsert: ${upErr.message}`);
        groupUpsertFailed = true;
        break;
      }
      for (const row of (upRows ?? []) as Array<{ id: string; tcgplayer_product_id: number }>) {
        if (typeof row.tcgplayer_product_id === "number" && row.id) {
          imageIdByProductId.set(row.tcgplayer_product_id, row.id);
        }
      }
      rowsUpserted += chunk.length;
    }

    // Rows suppressed as no-op updates (trg_pokemon_card_images_noop_suppress)
    // are absent from the upsert RETURNING; fetch their ids so snapshot rows
    // still carry pokemon_card_image_id. Fail closed like the upsert itself —
    // the retry path re-ingests the group.
    if (!groupUpsertFailed) {
      const missingPids = rows
        .map((r) => r.tcgplayer_product_id)
        .filter((pid) => !imageIdByProductId.has(pid));
      for (let i = 0; i < missingPids.length; i += 200) {
        const { data: idRows, error: idErr } = await admin
          .from("pokemon_card_images")
          .select("id, tcgplayer_product_id")
          .in("tcgplayer_product_id", missingPids.slice(i, i + 200));
        if (idErr) {
          errors.push(`group_${group.groupId}_id_backfill: ${idErr.message}`);
          groupUpsertFailed = true;
          break;
        }
        for (const row of (idRows ?? []) as Array<{ id: string; tcgplayer_product_id: number }>) {
          if (typeof row.tcgplayer_product_id === "number" && row.id) {
            imageIdByProductId.set(row.tcgplayer_product_id, row.id);
          }
        }
      }
    }

    // Persist append-only TCGPlayer/tcgcsv price history for charting.
    if (!groupUpsertFailed && rows.length > 0) {
      const nowIso = new Date().toISOString();
      const snapshots: TcgplayerSnapshotInsert[] = [];
      for (const r of rows) {
        const byFinish = finishPriceByProductId.get(r.tcgplayer_product_id);
        if (byFinish && Object.keys(byFinish).length > 0) {
          for (const [subTypeName, p] of Object.entries(byFinish)) {
            snapshots.push({
              pokemon_card_image_id: imageIdByProductId.get(r.tcgplayer_product_id) ?? null,
              tcgplayer_product_id: r.tcgplayer_product_id,
              sub_type_name: subTypeName,
              market_price_cents: p.market_cents,
              low_price_cents: p.low_cents,
              high_price_cents: p.high_cents,
              direct_low_price_cents: p.direct_cents,
              ingested_at: nowIso,
            });
          }
        } else if (r.tcgplayer_price_cents != null) {
          snapshots.push({
            pokemon_card_image_id: imageIdByProductId.get(r.tcgplayer_product_id) ?? null,
            tcgplayer_product_id: r.tcgplayer_product_id,
            sub_type_name: "Normal",
            market_price_cents: r.tcgplayer_price_cents,
            low_price_cents: null,
            high_price_cents: null,
            direct_low_price_cents: null,
            ingested_at: nowIso,
          });
        }
      }

      // Only write snapshot rows where market_price_cents changed since the last
      // stored value for that (product_id, sub_type_name) pair. Cards with stable
      // prices generate zero writes; cards that moved generate exactly one new row.
      // The RPC handles the change-detection in a single query per chunk using a
      // LATERAL index seek on idx_tcgplayer_price_snapshots_product_ingested.
      for (let i = 0; i < snapshots.length; i += UPSERT_CHUNK) {
        const chunk = snapshots.slice(i, i + UPSERT_CHUNK);
        const { error: snapErr } = await admin
          .rpc("insert_tcgplayer_snapshots_if_changed", { p_snapshots: chunk });
        if (snapErr) {
          errors.push(`group_${group.groupId}_price_snapshots: ${snapErr.message}`);
          break;
        }
      }
    }

    // Per-group outcome tracking.
    if (groupUpsertFailed) {
      groupsFailed++;
      const errMsg = errors[errors.length - 1] ?? `group_${group.groupId}: upsert failed`;
      await recordFailedGroup(admin, group, todayUtc, errMsg);
    } else {
      // Success: remove from failed groups + record last success date.
      // `.select()` returns the row we just deleted — that is the ONLY moment
      // the prior refusal is still knowable (the row is gone immediately after,
      // and catalog-finalize runs later in the request), so the freeze-recovery
      // marker has to be written here.
      const { data: clearedRows } = await admin
        .from("tcgcsv_ingest_failed_groups")
        .delete()
        .eq("group_id", group.groupId)
        .select("last_error");
      const clearedError = String(
        ((clearedRows ?? []) as Array<{ last_error: string | null }>)[0]?.last_error ?? "",
      );

      // Freeze recovery (P0 alert/hot-mover guard). A group that was refused by
      // the PLAUSIBILITY gate had no rows and no snapshots written for the whole
      // refusal, so the first successful run afterwards produces a delta that
      // spans the freeze — a multi-day correction wearing a 24-hour label. Mark
      // it so refresh_tcgplayer_price_deltas() can suppress exactly that one
      // delta. Only the plausibility refusal qualifies: a fetch/shape failure is
      // a different (and usually single-run) thing. Best-effort — a missing
      // table or a failed insert must never fail an otherwise-good group.
      if (clearedError.includes("_plausibility:")) {
        const { data: prevSuccess } = await admin
          .from("tcgcsv_group_last_success_date")
          .select("last_success_date")
          .eq("group_id", group.groupId)
          .maybeSingle();
        const frozenSince =
          (prevSuccess as { last_success_date: string } | null)?.last_success_date ?? null;
        if (frozenSince && frozenSince < todayUtc) {
          const { error: recoveryErr } = await admin
            .from("catalog_group_freeze_recovery")
            .upsert({
              group_id: group.groupId,
              card_set: group.name,
              frozen_since: frozenSince,
              recovered_on: todayUtc,
              recovered_at: new Date().toISOString(),
              last_error: clearedError.slice(0, 1000),
            }, { onConflict: "group_id" });
          if (recoveryErr) {
            console.error("catalog_group_freeze_recovery upsert:", recoveryErr.message);
          }
        }
      }

      await admin
        .from("tcgcsv_group_last_success_date")
        .upsert({ group_id: group.groupId, last_success_date: todayUtc }, { onConflict: "group_id" });
    }

    if (delayMs > 0 && gi < endIdxExclusive - 1) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  // In targetGroupIds mode the run is always "done" (no cursor to advance).
  if (targetGroupIds) {
    const ok = errors.length === 0;
    await writeRunLog(admin, {
      triggeredBy,
      ok,
      done: true,
      durationMs: Date.now() - startMs,
      totalGroups,
      groupsProcessed: groupsToProcess.length - groupsFailed,
      groupsSkipped,
      groupsFailed,
      rowsUpserted,
      errorSummary: errors[0] ?? null,
    });
    return json({
      ok,
      partial: !ok,
      sourceBase: base,
      totalGroups,
      groupsProcessed: groupsToProcess.length,
      rowsUpserted,
      done: true,
      nextStartGroupIndex: null,
      targetGroupIds: [...targetGroupIds],
      errors,
    });
  }

  const endGroupIndex = endIdxExclusive - 1;
  const nextStart = endIdxExclusive < totalGroups ? endIdxExclusive : null;
  const done = nextStart === null;
  const partial = errors.length > 0;
  const groupsProcessed = endIdxExclusive - startGroupIndex - groupsSkipped;

  if (done) {
    // A "pass" is every ingest batch since the last catalog-finalize. When the
    // whole pass wrote zero rows, every group was same-day-skipped, so finalize
    // would rebuild identical hot movers and bump the catalog generation for
    // nothing — invalidating frontend caches on every cron cycle once the day's
    // real work is already done. Skip the bump in that case. If the log can't be
    // read (null) we still bump, preserving the old always-finalize behavior
    // rather than risk a stuck generation.
    let shouldBumpGeneration = runIsGenerationBumpEligible;
    if (runIsGenerationBumpEligible) {
      const priorPassRows = await rowsWrittenSinceLastFinalize(admin);
      const passRowsWritten =
        priorPassRows === null ? null : priorPassRows + rowsUpserted;
      if (passRowsWritten === 0) {
        shouldBumpGeneration = false;
        generationBumpSkipped = true;
        console.log(
          "[catalog] generation bump skipped — pass wrote 0 rows (all groups same-day-skipped)",
        );
      }
    }

    if (shouldBumpGeneration) {
      const { data: generation, error: finalizeErr } = await admin.rpc(
        "finalize_listing_catalog_generation_bump",
        { p_triggered_by: "cron" },
      );
      if (finalizeErr) {
        await writeRunLog(admin, {
          triggeredBy,
          ok: false,
          done: true,
          durationMs: Date.now() - startMs,
          totalGroups,
          groupsProcessed,
          groupsSkipped,
          groupsFailed,
          rowsUpserted,
          errorSummary: `finalize_listing_catalog_generation_bump: ${finalizeErr.message}`,
        });
        return json(
          {
            ok: false,
            partial,
            sourceBase: base,
            totalGroups,
            startGroupIndex,
            endGroupIndex,
            groupsProcessed: endIdxExclusive - startGroupIndex,
            rowsUpserted,
            nextStartGroupIndex: nextStart,
            done,
            errors: [...errors, `finalize_listing_catalog_generation_bump: ${finalizeErr.message}`],
          },
          500,
        );
      }
      // Null generation means the UPDATE of listing_catalog_meta matched 0 rows:
      // ingest_running stays stuck true and the generation never bumped.
      if (generation == null) {
        const silentFailMsg =
          "finalize_listing_catalog_generation_bump returned null — listing_catalog_meta UPDATE matched 0 rows";
        await writeRunLog(admin, {
          triggeredBy,
          ok: false,
          done: true,
          durationMs: Date.now() - startMs,
          totalGroups,
          groupsProcessed,
          groupsSkipped,
          groupsFailed,
          rowsUpserted,
          errorSummary: silentFailMsg,
        });
        return json(
          {
            ok: false,
            partial,
            sourceBase: base,
            totalGroups,
            startGroupIndex,
            endGroupIndex,
            groupsProcessed: endIdxExclusive - startGroupIndex,
            rowsUpserted,
            nextStartGroupIndex: nextStart,
            done,
            errors: [...errors, silentFailMsg],
          },
          500,
        );
      }
      // finalize writes its own catalog-finalize row to ingest_run_log; write the
      // pokemon-card-images-ingest row here so both phases are independently visible.
      await writeRunLog(admin, {
        triggeredBy,
        ok: !partial,
        done: true,
        durationMs: Date.now() - startMs,
        totalGroups,
        groupsProcessed,
        groupsSkipped,
        groupsFailed,
        rowsUpserted,
        errorSummary: errors[0] ?? null,
      });
      return json({
        ok: !partial,
        partial,
        sourceBase: base,
        totalGroups,
        startGroupIndex,
        endGroupIndex,
        groupsProcessed: endIdxExclusive - startGroupIndex,
        rowsUpserted,
        nextStartGroupIndex: nextStart,
        done,
        generation,
        ingestRunning: false,
        errors,
      });
    }

    const { error: ingestStopErr } = await admin.rpc("set_listing_catalog_ingest_running", {
      p_running: false,
    });
    if (ingestStopErr) {
      await writeRunLog(admin, {
        triggeredBy,
        ok: false,
        done: true,
        durationMs: Date.now() - startMs,
        totalGroups,
        groupsProcessed,
        groupsSkipped,
        groupsFailed,
        rowsUpserted,
        errorSummary: `set_listing_catalog_ingest_running(false): ${ingestStopErr.message}`,
      });
      return json(
        {
          ok: false,
          partial,
          sourceBase: base,
          totalGroups,
          startGroupIndex,
          endGroupIndex,
          groupsProcessed: endIdxExclusive - startGroupIndex,
          rowsUpserted,
          nextStartGroupIndex: nextStart,
          done,
          errors: [...errors, `set_listing_catalog_ingest_running(false): ${ingestStopErr.message}`],
        },
        500,
      );
    }
  }

  // HTTP 200 so callers advance nextStartGroupIndex even when some groups failed.
  await writeRunLog(admin, {
    triggeredBy,
    ok: !partial,
    done,
    durationMs: Date.now() - startMs,
    totalGroups,
    groupsProcessed,
    groupsSkipped,
    groupsFailed,
    rowsUpserted,
    errorSummary: errors[0] ?? null,
  });
  return json({
    ok: !partial,
    partial,
    sourceBase: base,
    totalGroups,
    startGroupIndex,
    endGroupIndex,
    groupsProcessed: endIdxExclusive - startGroupIndex,
    rowsUpserted,
    nextStartGroupIndex: nextStart,
    done,
    ingestRunning: done ? false : true,
    generationBumpEligible: runIsGenerationBumpEligible,
    generationBumpSkipped,
    errors,
  });
});
