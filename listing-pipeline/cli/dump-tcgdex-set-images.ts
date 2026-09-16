/**
 * One-time dump of all TCGdex set logos and symbols.
 *
 * Usage:
 *   cd listing-pipeline
 *   npx tsx cli/dump-tcgdex-set-images.ts [--format webp|png] [--out <dir>]
 *
 * Output:
 *   <out>/tcgdex-set-images/
 *     {setId}-logo.png     (or .webp)
 *     {setId}-symbol.png
 *   <out>/tcgdex-set-images.zip
 *
 * Set list is hardcoded from github.com/tcgdex/cards-database (extracted 2026-09-15).
 * Image URL pattern (https://tcgdex.dev/assets):
 *   https://assets.tcgdex.net/en/{serieId}/{setId}/logo.{ext}
 *   https://assets.tcgdex.net/en/{serieId}/{setId}/symbol.{ext}
 *
 * Flags:
 *   --format webp|png      image format (default: png)
 *   --out <dir>            where to save files (default: current dir)
 *   --upload <bucket>      also upload to this Supabase Storage bucket
 *                          (reads SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env)
 */

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { loadEnvFromProjectRoot } from "./load-env.ts";

loadEnvFromProjectRoot();

// ── Config ────────────────────────────────────────────────────────────────────

// Both logos and symbols live under /en/{serieId}/{setId}/ per https://tcgdex.dev/assets
const LOGO_BASE = "https://assets.tcgdex.net/en";
const SYMBOL_BASE = "https://assets.tcgdex.net/en";
const CONCURRENCY = 12;

const args = process.argv.slice(2);
const fIdx = args.indexOf("--format");
const oIdx = args.indexOf("--out");
const uIdx = args.indexOf("--upload");
const formatArg = fIdx !== -1 ? args[fIdx + 1] : "png";
const outArg = oIdx !== -1 ? args[oIdx + 1] : ".";
const uploadBucket = uIdx !== -1 ? args[uIdx + 1] : null;
const FORMAT = ["webp", "png", "jpg"].includes(formatArg) ? formatArg : "png";
const OUT_DIR = path.resolve(outArg, "tcgdex-set-images");
const ZIP_PATH = path.resolve(outArg, "tcgdex-set-images.zip");

// ── Hardcoded set list ────────────────────────────────────────────────────────
// [serieId, setId] — extracted from github.com/tcgdex/cards-database on 2026-09-15

const SETS: [string, string][] = [
  // Base
  ["base", "base1"], ["base", "base2"], ["base", "base3"], ["base", "base4"],
  ["base", "base5"], ["base", "basep"], ["base", "wp"],
  // Black & White
  ["bw", "bw1"], ["bw", "bw2"], ["bw", "bw3"], ["bw", "bw4"], ["bw", "bw5"],
  ["bw", "bw6"], ["bw", "bw7"], ["bw", "bw8"], ["bw", "bw9"], ["bw", "bw10"],
  ["bw", "bw11"], ["bw", "bwp"], ["bw", "dv1"], ["bw", "rc"],
  // Call of Legends
  ["col", "col1"],
  // Diamond & Pearl
  ["dp", "dp1"], ["dp", "dp2"], ["dp", "dp3"], ["dp", "dp4"], ["dp", "dp5"],
  ["dp", "dp6"], ["dp", "dp7"], ["dp", "dpp"],
  // E-Card
  ["ecard", "ecard1"], ["ecard", "ecard2"], ["ecard", "ecard3"],
  ["ecard", "bog"], ["ecard", "sp"],
  // EX
  ["ex", "ex1"], ["ex", "ex2"], ["ex", "ex3"], ["ex", "ex4"], ["ex", "ex5"],
  ["ex", "ex5.5"], ["ex", "ex6"], ["ex", "ex7"], ["ex", "ex8"], ["ex", "ex9"],
  ["ex", "ex10"], ["ex", "ex11"], ["ex", "ex12"], ["ex", "ex13"], ["ex", "ex14"],
  ["ex", "ex15"], ["ex", "ex16"], ["ex", "exu"],
  // Gym
  ["gym", "gym1"], ["gym", "gym2"],
  // HeartGold & SoulSilver
  ["hgss", "hgss1"], ["hgss", "hgss2"], ["hgss", "hgss3"], ["hgss", "hgss4"],
  ["hgss", "hgssp"],
  // Legendary Collection
  ["lc", "lc"],
  // McDonald's Collection
  ["mc", "2011bw"], ["mc", "2012bw"], ["mc", "2013bw"],
  ["mc", "2014xy"], ["mc", "2015xy"], ["mc", "2016xy"],
  ["mc", "2017sm"], ["mc", "2018sm"], ["mc", "2018sm-fr"],
  ["mc", "2019sm"], ["mc", "2019sm-fr"],
  ["mc", "2021swsh"], ["mc", "2022swsh"],
  ["mc", "2023sv"], ["mc", "2024sv"],
  // Mega Evolution
  ["me", "me01"], ["me", "me02"], ["me", "me02.5"], ["me", "me03"],
  ["me", "me04"], ["me", "me05"], ["me", "mep"],
  // Miscellaneous
  ["misc", "jumbo"], ["misc", "miscp"],
  // Neo
  ["neo", "neo1"], ["neo", "neo2"], ["neo", "neo3"], ["neo", "neo4"],
  ["neo", "si1"],
  // POP
  ["pop", "np"], ["pop", "pop1"], ["pop", "pop2"], ["pop", "pop3"],
  ["pop", "pop4"], ["pop", "pop5"], ["pop", "pop6"], ["pop", "pop7"],
  ["pop", "pop8"], ["pop", "pop9"],
  // Platinum
  ["pl", "pl1"], ["pl", "pl2"], ["pl", "pl3"], ["pl", "pl4"], ["pl", "ru1"],
  // Pokémon TCG Pocket
  ["tcgp", "A1"], ["tcgp", "A1a"], ["tcgp", "A2"], ["tcgp", "A2a"],
  ["tcgp", "A2b"], ["tcgp", "A3"], ["tcgp", "A3a"], ["tcgp", "A3b"],
  ["tcgp", "A4"], ["tcgp", "A4a"], ["tcgp", "B1"], ["tcgp", "B1a"],
  ["tcgp", "B2"], ["tcgp", "B2a"], ["tcgp", "P-A"],
  // Scarlet & Violet
  ["sv", "sv01"], ["sv", "sv02"], ["sv", "sv03"], ["sv", "sv03.5"],
  ["sv", "sv04"], ["sv", "sv04.5"], ["sv", "sv05"], ["sv", "sv06"],
  ["sv", "sv06.5"], ["sv", "sv07"], ["sv", "sv08"], ["sv", "sv08.5"],
  ["sv", "sv09"], ["sv", "sv10"], ["sv", "sv10.5b"], ["sv", "sv10.5w"],
  ["sv", "svp"], ["sv", "mfb"],
  // Sun & Moon
  ["sm", "sm1"], ["sm", "sm2"], ["sm", "sm3"], ["sm", "sm3.5"],
  ["sm", "sm4"], ["sm", "sm5"], ["sm", "sm6"], ["sm", "sm7"],
  ["sm", "sm7.5"], ["sm", "sm8"], ["sm", "sm9"], ["sm", "sm10"],
  ["sm", "sm11"], ["sm", "sm12"], ["sm", "sm115"], ["sm", "sma"],
  ["sm", "smp"], ["sm", "det1"],
  // Sword & Shield
  ["swsh", "swsh1"], ["swsh", "swsh2"], ["swsh", "swsh3"], ["swsh", "swsh3.5"],
  ["swsh", "swsh4"], ["swsh", "swsh4.5"], ["swsh", "swsh4.5sv"], ["swsh", "swsh5"],
  ["swsh", "swsh6"], ["swsh", "swsh7"], ["swsh", "swsh8"], ["swsh", "swsh9"],
  ["swsh", "swsh9tg"], ["swsh", "swsh10"], ["swsh", "swsh10tg"], ["swsh", "swsh10.5"],
  ["swsh", "swsh11"], ["swsh", "swsh11tg"], ["swsh", "swsh12"], ["swsh", "swsh12tg"],
  ["swsh", "swsh12.5"], ["swsh", "swsh12.5gg"], ["swsh", "swshp"],
  ["swsh", "cel25"], ["swsh", "cel25cc"], ["swsh", "fut2020"],
  // Trainer Kits
  ["tk", "tk-bw-e"], ["tk", "tk-bw-z"],
  ["tk", "tk-dp-l"], ["tk", "tk-dp-m"],
  ["tk", "tk-ex-latia"], ["tk", "tk-ex-latio"], ["tk", "tk-ex-m"], ["tk", "tk-ex-p"],
  ["tk", "tk-hs-g"], ["tk", "tk-hs-r"],
  ["tk", "tk-sm-l"], ["tk", "tk-sm-r"],
  ["tk", "tk-xy-b"], ["tk", "tk-xy-latia"], ["tk", "tk-xy-latio"], ["tk", "tk-xy-n"],
  ["tk", "tk-xy-p"], ["tk", "tk-xy-su"], ["tk", "tk-xy-sy"], ["tk", "tk-xy-w"],
  // XY
  ["xy", "xy0"], ["xy", "xy1"], ["xy", "xy2"], ["xy", "xy3"], ["xy", "xy4"],
  ["xy", "xy5"], ["xy", "xy6"], ["xy", "xy7"], ["xy", "xy8"], ["xy", "xy9"],
  ["xy", "xy10"], ["xy", "xy11"], ["xy", "xy12"], ["xy", "xya"], ["xy", "xyp"],
  ["xy", "dc1"], ["xy", "g1"],
];

// ── Helpers ───────────────────────────────────────────────────────────────────

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; card-garage-set-image-dump/1.0)",
  "Accept": "image/webp,image/png,image/*",
};

async function downloadFile(url: string, dest: string): Promise<"ok" | "skip" | string> {
  try {
    const res = await fetch(url, { headers: FETCH_HEADERS });
    if (res.status === 404 || res.status === 403) return "skip";
    if (!res.ok) return `err:${res.status}`;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100) return "skip"; // ignore empty/stub responses
    fs.writeFileSync(dest, buf);
    return "ok";
  } catch (e: any) {
    return `err:${e?.cause?.code ?? e?.message ?? "unknown"}`;
  }
}

/** Probe a URL and return its status code (for diagnostics). */
async function probe(url: string): Promise<string> {
  try {
    const res = await fetch(url, { method: "HEAD", headers: FETCH_HEADERS });
    return String(res.status);
  } catch (e: any) {
    return `ERR(${e?.cause?.code ?? e?.message})`;
  }
}

async function pool<T>(
  items: T[],
  limit: number,
  fn: (item: T, idx: number) => Promise<void>
): Promise<void> {
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
}

function showProgress(done: number, total: number, ok: number, skip: number, err: number) {
  const pct = Math.round((done / total) * 100);
  process.stdout.write(`\r  ${pct}% (${done}/${total})  ok=${ok} skip=${skip} err=${err}   `);
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`TCGdex set image dump — format=${FORMAT}`);
  console.log(`${SETS.length} sets × 2 (logo + symbol) = ${SETS.length * 2} files`);

  fs.mkdirSync(OUT_DIR, { recursive: true });

  type Job = { url: string; dest: string; setId: string; kind: string };
  const jobs: Job[] = [];
  for (const [serieId, setId] of SETS) {
    jobs.push({
      url: `${LOGO_BASE}/${serieId}/${setId}/logo.${FORMAT}`,
      dest: path.join(OUT_DIR, `${setId}-logo.${FORMAT}`),
      setId, kind: "logo",
    });
    jobs.push({
      url: `${SYMBOL_BASE}/${serieId}/${setId}/symbol.${FORMAT}`,
      dest: path.join(OUT_DIR, `${setId}-symbol.${FORMAT}`),
      setId, kind: "symbol",
    });
  }

  // Probe 3 sample URLs first so a URL/network problem is obvious immediately
  const probeTargets = [
    `${LOGO_BASE}/sv/sv01/logo.${FORMAT}`,
    `${LOGO_BASE}/swsh/swsh1/logo.${FORMAT}`,
    `${SYMBOL_BASE}/sv/sv01/symbol.${FORMAT}`,
  ];
  console.log("Probing sample URLs…");
  for (const u of probeTargets) {
    console.log(`  ${await probe(u)}  ${u}`);
  }

  console.log(`\nDownloading (${CONCURRENCY} parallel)…`);
  let done = 0, ok = 0, skip = 0, err = 0;
  const errorSample: string[] = [];

  await pool(jobs, CONCURRENCY, async (job) => {
    const result = await downloadFile(job.url, job.dest);
    done++;
    if (result === "ok") ok++;
    else if (result === "skip") skip++;
    else {
      err++;
      if (errorSample.length < 5) errorSample.push(`  ${result}  ${job.setId}/${job.kind}`);
    }
    showProgress(done, jobs.length, ok, skip, err);
  });

  console.log(`\nDownload complete: ${ok} saved, ${skip} not found (no image), ${err} errors.`);
  if (errorSample.length) {
    console.log(`First errors (of ${err}):`);
    errorSample.forEach((e) => console.log(e));
  }

  if (ok === 0) {
    console.error("\nNo files downloaded — check the probe output above and your network connection.");
    process.exit(1);
  }

  // Zip the output directory
  if (fs.existsSync(ZIP_PATH)) fs.rmSync(ZIP_PATH);
  console.log(`\nZipping → ${ZIP_PATH}`);
  execSync(`zip -r "${ZIP_PATH}" "tcgdex-set-images"`, {
    cwd: path.resolve(outArg),
    stdio: "inherit",
  });

  const sizeMb = (fs.statSync(ZIP_PATH).size / 1024 / 1024).toFixed(1);
  console.log(`\nZip: ${ZIP_PATH} (${sizeMb} MB)`);

  // Optional: upload individual files to Supabase Storage
  if (uploadBucket) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      console.error("\n[upload] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env — skipping upload.");
      process.exit(1);
    }

    const supabase = createClient(url, key);
    const savedFiles = fs.readdirSync(OUT_DIR).filter((f) => !f.startsWith("."));
    console.log(`\nUploading ${savedFiles.length} files to bucket "${uploadBucket}"…`);

    let upDone = 0, upOk = 0, upErr = 0;
    await pool(savedFiles, CONCURRENCY, async (filename) => {
      const filePath = path.join(OUT_DIR, filename);
      const storagePath = `tcgdex-set-images/${filename}`;
      const buf = fs.readFileSync(filePath);
      const contentType = FORMAT === "webp" ? "image/webp" : "image/png";
      const { error } = await supabase.storage
        .from(uploadBucket)
        .upload(storagePath, buf, { contentType, upsert: true });
      upDone++;
      if (error) {
        upErr++;
        console.log(`\n  [upload err] ${filename}: ${error.message}`);
      } else {
        upOk++;
      }
      process.stdout.write(`\r  ${Math.round((upDone / savedFiles.length) * 100)}% (${upDone}/${savedFiles.length})  ok=${upOk} err=${upErr}   `);
    });

    console.log(`\nUpload complete: ${upOk} uploaded, ${upErr} errors.`);
    if (upOk > 0) {
      console.log(`\nFiles are at: ${url}/storage/v1/object/public/${uploadBucket}/tcgdex-set-images/{setId}-logo.png`);
    }
  } else {
    console.log(`\nTo upload to Supabase Storage, re-run with:`);
    console.log(`  npx tsx cli/dump-tcgdex-set-images.ts --upload <bucket-name>`);
    console.log(`\n(Uses SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from your .env)`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
