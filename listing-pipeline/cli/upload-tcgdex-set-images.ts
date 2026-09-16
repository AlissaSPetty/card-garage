/**
 * Upload TCGdex set logo/symbol images to the `pokemon-sets` Storage bucket.
 *
 * Reads every row from `pokemon_set_images`, fetches the image from TCGdex for
 * each non-null path that doesn't already exist in Storage, and uploads it.
 * Safe to re-run — already-uploaded files are skipped (--force to overwrite).
 *
 * TCGdex image URLs:
 *   logo:   https://assets.tcgdex.net/en/<tcgdex_set_id>/logo.webp
 *   symbol: https://assets.tcgdex.net/en/<tcgdex_set_id>/symbol.webp
 *
 * Storage path convention (matches what's seeded in pokemon_set_images):
 *   tcgdex-set-images/<tcgdex_set_id>-logo.webp
 *   tcgdex-set-images/<tcgdex_set_id>-symbol.webp
 *
 * Run:
 *   npx tsx listing-pipeline/cli/upload-tcgdex-set-images.ts
 *   npx tsx listing-pipeline/cli/upload-tcgdex-set-images.ts --force
 *
 * Requires: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in .env (service role
 * needed to write to Storage).
 */

import { createClient } from "@supabase/supabase-js";
import { loadEnvFromProjectRoot } from "./load-env.js";

loadEnvFromProjectRoot();

const BUCKET = "pokemon-sets";
const TCGDEX_API = "https://api.tcgdex.net/v2/en/sets";
const CONCURRENCY = 5;
const FORCE = process.argv.includes("--force");

const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url) { console.error("Set SUPABASE_URL"); process.exit(1); }
if (!serviceRoleKey) { console.error("Set SUPABASE_SERVICE_ROLE_KEY"); process.exit(1); }

const supabase = createClient(url, serviceRoleKey);

type SetImageRow = {
  card_set: string;
  tcgdex_set_id: string;
  logo_path: string | null;
  symbol_path: string | null;
};

// Cache set API responses so logo + symbol lookups share one fetch per set.
const setApiCache = new Map<string, { logo?: string; symbol?: string }>();

async function getSetUrls(tcgdexSetId: string): Promise<{ logo?: string; symbol?: string }> {
  if (setApiCache.has(tcgdexSetId)) return setApiCache.get(tcgdexSetId)!;
  try {
    const res = await fetch(`${TCGDEX_API}/${tcgdexSetId}`);
    if (!res.ok) { setApiCache.set(tcgdexSetId, {}); return {}; }
    const d = await res.json() as { logo?: string; symbol?: string };
    const entry = { logo: d.logo, symbol: d.symbol };
    setApiCache.set(tcgdexSetId, entry);
    return entry;
  } catch {
    setApiCache.set(tcgdexSetId, {});
    return {};
  }
}

async function fetchImage(tcgdexSetId: string, kind: "logo" | "symbol"): Promise<ArrayBuffer | null> {
  const urls = await getSetUrls(tcgdexSetId);
  const base = urls[kind];
  if (!base) return null; // TCGdex has no image of this kind for this set
  const imageUrl = base.endsWith(".webp") ? base : `${base}.webp`;
  try {
    const res = await fetch(imageUrl);
    if (!res.ok) {
      if (res.status === 404) return null;
      throw new Error(`HTTP ${res.status} for ${imageUrl}`);
    }
    return res.arrayBuffer();
  } catch (err) {
    console.warn(`  WARN fetch failed for ${imageUrl}: ${err}`);
    return null;
  }
}

async function uploadPath(storagePath: string, data: ArrayBuffer): Promise<boolean> {
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(storagePath, data, {
      contentType: "image/webp",
      upsert: FORCE,
    });
  if (error) {
    // "already exists" is expected when not using --force
    if ((error as { statusCode?: string }).statusCode === "409" || error.message?.includes("already exists")) {
      return false; // skipped
    }
    throw new Error(`Storage upload failed for ${storagePath}: ${error.message}`);
  }
  return true;
}

async function processRow(row: SetImageRow): Promise<{ uploaded: number; skipped: number; failed: number }> {
  let uploaded = 0, skipped = 0, failed = 0;

  for (const kind of ["logo", "symbol"] as const) {
    const storagePath = kind === "logo" ? row.logo_path : row.symbol_path;
    if (!storagePath) continue;

    const data = await fetchImage(row.tcgdex_set_id, kind);
    if (!data) {
      console.log(`  SKIP ${row.card_set} ${kind} — not found on TCGdex`);
      skipped++;
      continue;
    }

    try {
      const wasUploaded = await uploadPath(storagePath, data);
      if (wasUploaded) {
        console.log(`  OK   ${storagePath}`);
        uploaded++;
      } else {
        console.log(`  SKIP ${storagePath} (already exists, use --force to overwrite)`);
        skipped++;
      }
    } catch (err) {
      console.error(`  FAIL ${storagePath}: ${err}`);
      failed++;
    }
  }

  return { uploaded, skipped, failed };
}

async function main() {
  console.log(`Fetching rows from pokemon_set_images...`);
  const { data: rows, error } = await supabase
    .from("pokemon_set_images")
    .select("card_set, tcgdex_set_id, logo_path, symbol_path")
    .order("card_set");

  if (error) { console.error("DB error:", error.message); process.exit(1); }
  if (!rows || rows.length === 0) { console.log("No rows found — run supabase db push first."); process.exit(0); }

  console.log(`Found ${rows.length} sets. Uploading to bucket '${BUCKET}'${FORCE ? " (--force: overwrite)" : ""}...\n`);

  let totalUploaded = 0, totalSkipped = 0, totalFailed = 0;

  // Process in batches of CONCURRENCY
  for (let i = 0; i < rows.length; i += CONCURRENCY) {
    const batch = (rows as SetImageRow[]).slice(i, i + CONCURRENCY);
    console.log(`Processing ${batch.map(r => r.card_set).join(", ")}...`);
    const results = await Promise.all(batch.map(processRow));
    for (const r of results) {
      totalUploaded += r.uploaded;
      totalSkipped += r.skipped;
      totalFailed += r.failed;
    }
  }

  console.log(`\nDone. Uploaded: ${totalUploaded}  Skipped: ${totalSkipped}  Failed: ${totalFailed}`);
  if (totalFailed > 0) process.exit(1);
}

main().catch(err => { console.error(err); process.exit(1); });
