/**
 * Backfill `public.pokemon_set_images` logos from press.pokemon.com.
 *
 * The TCGdex pass (listing-pipeline/cli/dump-tcgdex-set-images.ts ->
 * tcgdex-set-image-map.tsv -> migration 20261055000000) covers 149 of the
 * catalog's 217 `card_set` values. This script fills GAPS ONLY using the
 * official set logos published on The Pokemon Company's press portal.
 *
 * ⚠️ OPERATOR-ACCEPTED LEGAL RISK (recorded, not a script-author judgment call):
 * `press.pokemon.com/Assets-Use-Terms` states the Content is licensed "solely
 * for editorial or informational purposes... In no event are you authorized to
 * commercialize the Content... The license... is limited strictly to
 * non-commercial uses." Card Garage is a commercial product (Seller Pro
 * subscriptions, eBay Partner Network affiliate links). The operator explicitly
 * reviewed this and instructed us to proceed anyway, assuming the risk
 * (2026-09-19). Do not silently drop this caveat.
 *
 * Usage (DRY RUN by default -- no downloads, no Storage upload, no DB write):
 *   cd listing-pipeline
 *   npx tsx cli/scrape-pokemon-press-set-images.ts
 *   npx tsx cli/scrape-pokemon-press-set-images.ts --apply
 *
 * Flags:
 *   --apply                actually download, upload to Storage and upsert rows
 *                          (without it the script only resolves matches + writes
 *                          the audit TSV)
 *   --reprocess            ALSO re-fetch and re-upload sets whose logo is
 *                          already a press asset (`logo_path` under
 *                          press-set-images/), e.g. to re-run them through a
 *                          changed downscale step. Never touches a
 *                          TCGdex-provenance logo_path.
 *   --limit <n>            process at most n gap sets (smoke testing)
 *   --only <card_set>      process just this one card_set (repeatable)
 *   --types <n>            press schedule item-type filter (default 3 = TCG;
 *                          empty string = every item type)
 *   --no-product-shots     do not fall back to the "Product Shots" tab when a
 *                          product has no "logos" tab
 *   --tsv <path>           audit TSV path (default: ../pokemon-press-set-image-map.tsv
 *                          relative to this file, i.e. listing-pipeline/)
 *   --delay <ms>           delay between press.pokemon.com requests (default 900)
 *
 * Env (read from the nearest .env, but real env vars win -- set them inline to
 * target the LOCAL stack instead of prod):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *
 * Re-runnable and idempotent: a set that already has a non-null `logo_path`
 * (TCGdex, a curated migration, or a previous run of this script) is reported as
 * `skipped_has_image` and never touched.
 *
 * NOT a pg_cron job and must never become one (invariant #3, and this scrapes a
 * third party's markup rather than a documented API). Operator-run, on demand.
 *
 * Downscaling (2026-09-21): press assets are press-kit originals -- real set
 * logos are 95-720kB but a "Product Shots" fallback ran 6-14MB (Trick or Trade
 * 2022: 5048x3647, 14MB) against ~10-50kB for a TCGdex webp, and the app renders
 * these tiny (`.cg-sets-tile-logo` caps at 80%/60% of a grid tile;
 * `.cd-set-logo` is a 24px header logo). Every asset is therefore re-encoded
 * through `shrinkForDisplay()` before upload: longest side capped at
 * MAX_IMAGE_EDGE px, aspect ratio preserved, alpha preserved (PNG in -> PNG
 * out), and NEVER upscaled -- an asset already inside the cap is uploaded
 * byte-for-byte untouched, so a legitimate small transparent logo cannot be
 * degraded by a recompression pass.
 *
 * Known limitation: a product with no set-specific LOGO collection falls back to
 * a product PHOTO (packaging shot), which is set art but not a wordmark. Those
 * rows are marked `asset_tab=product_shots` in the audit TSV and say so in `note`.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loadEnvFromProjectRoot } from "./load-env.ts";

loadEnvFromProjectRoot();

// ── Config ────────────────────────────────────────────────────────────────────

const PRESS_BASE = "https://press.pokemon.com";
const SCHEDULE_PATH = "/en/Items/_SchedulePage/Pokemon-Trading-Card-Game";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const BUCKET = "pokemon-sets";
/** Distinct from `tcgdex-set-images/` so provenance is visible from the path alone. */
const STORAGE_PREFIX = "press-set-images";

/**
 * `pokemon_set_images.tcgdex_set_id` is NOT NULL, and a press-sourced set has no
 * TCGdex id. Migration 20261059000000 ("ME: 30th Celebration") already
 * established the sentinel convention for exactly this case with 'manual'; this
 * uses 'press' so the provenance is legible in the row as well as in the path.
 * Only ever used for a row this script INSERTS -- an existing row keeps its own id.
 */
const PRESS_PROVENANCE_ID = "press";

/**
 * Longest-side cap for a stored asset. Generous headroom over the largest place
 * the app renders a set image (a grid tile's 80%-wide logo) including retina --
 * nothing in styles.css asks for more.
 */
const MAX_IMAGE_EDGE = 800;
const PNG_COMPRESSION_LEVEL = 9;
const JPEG_QUALITY = 85;

const FILE_COLLECTION_LOGOS = 4;
const FILE_COLLECTION_PRODUCT_SHOTS = 3;
const MAX_SCHEDULE_PAGES = 20;
const MAX_TAB_PAGES = 5;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_TSV = path.resolve(HERE, "..", "pokemon-press-set-image-map.tsv");
const OVERRIDES_TSV = path.resolve(HERE, "..", "pokemon-press-set-name-overrides.tsv");

// ── Args ──────────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
function flag(name: string): boolean {
  return argv.includes(`--${name}`);
}
function opt(name: string): string | null {
  const i = argv.indexOf(`--${name}`);
  return i !== -1 && i + 1 < argv.length ? argv[i + 1] : null;
}
function optAll(name: string): string[] {
  const out: string[] = [];
  argv.forEach((a, i) => {
    if (a === `--${name}` && i + 1 < argv.length) out.push(argv[i + 1]);
  });
  return out;
}

const APPLY = flag("apply");
const REPROCESS = flag("reprocess");
const LIMIT = Number(opt("limit") ?? "0") || 0;
const ONLY = new Set(optAll("only"));
const TYPES = opt("types") ?? "3";
const ALLOW_PRODUCT_SHOTS = !flag("no-product-shots");
const TSV_PATH = opt("tsv") ?? DEFAULT_TSV;
const DELAY_MS = Number(opt("delay") ?? "900") || 900;

// ── Tiny HTML helpers (no deps -- this is a CLI, not app code) ────────────────

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  eacute: "é", Eacute: "É", rsquo: "’", lsquo: "‘",
  ldquo: "“", rdquo: "”", mdash: "—", ndash: "–",
  hellip: "…", reg: "®", trade: "™", copy: "©",
};

function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-zA-Z]+);/g, (m, name) => NAMED_ENTITIES[name] ?? m);
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`${name}="([^"]*)"`));
  return m ? decodeEntities(m[1]) : null;
}

// ── Polite fetch with a cookie jar ────────────────────────────────────────────

const cookies = new Map<string, string>();

function cookieHeader(): string {
  return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function rememberCookies(res: Response): void {
  const raw: string[] =
    // getSetCookie exists on Node 20's undici Headers
    (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ??
    (res.headers.get("set-cookie") ? [res.headers.get("set-cookie") as string] : []);
  for (const c of raw) {
    const [pair] = c.split(";");
    const eq = pair.indexOf("=");
    if (eq > 0) cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let lastRequestAt = 0;
async function pressFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const since = Date.now() - lastRequestAt;
  if (since < DELAY_MS) await sleep(DELAY_MS - since);
  lastRequestAt = Date.now();
  const headers: Record<string, string> = {
    "User-Agent": UA,
    Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (cookies.size) headers.Cookie = cookieHeader();
  const res = await fetch(url, { ...init, headers, redirect: "follow" });
  rememberCookies(res);
  return res;
}

// ── Name normalization + matching ─────────────────────────────────────────────

/**
 * Press names ("Pokémon TCG: Scarlet & Violet—Temporal Forces") and tcgcsv group
 * names ("SV05: Temporal Forces") describe the same product in different
 * vocabularies, so both sides are reduced to a bag of lowercase alphanumeric
 * words with the franchise boilerplate removed.
 */
export function normalizeSetName(raw: string): string {
  return raw
    .replace(/[‐-―−]/g, " ") // every dash variant -> space
    .replace(/[‘’“”]/g, "'")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\btrading card game\b/g, " ")
    .replace(/\btcg\b/g, " ")
    .replace(/\bpok[eé]mon\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** `SV05: Temporal Forces` -> `Temporal Forces`; `XY - Evolutions` -> `Evolutions`. */
function stripCatalogCodePrefix(cardSet: string): string {
  return cardSet
    .replace(/^[A-Z][A-Za-z0-9&]{0,7}\d*\s*:\s*/, "")
    .replace(/^(XY|SM|SWSH|SV|ME)\s+-\s+/i, "")
    .trim();
}

/** Keys a catalog set can be matched on. */
function catalogKeys(cardSet: string): string[] {
  const keys = [normalizeSetName(cardSet), normalizeSetName(stripCatalogCodePrefix(cardSet))];
  return [...new Set(keys.filter(Boolean))];
}

/**
 * Keys a press product name can be matched on, most specific first. The
 * post-dash suffix exists because the press portal writes the era into every
 * name ("Scarlet & Violet—Temporal Forces") while tcgcsv writes it as a code
 * ("SV05: Temporal Forces").
 */
function pressKeys(pressName: string): string[] {
  const keys = [normalizeSetName(pressName)];
  const dashSplit = pressName.split(/[‐-―−]/);
  if (dashSplit.length > 1) keys.push(normalizeSetName(dashSplit[dashSplit.length - 1]));
  const colonSplit = pressName.split(":");
  if (colonSplit.length > 1) keys.push(normalizeSetName(colonSplit.slice(1).join(":")));
  return [...new Set(keys.filter((k) => k.length >= 3))];
}

// ── Press portal scraping ─────────────────────────────────────────────────────

type PressProduct = { name: string; url: string; releaseDate: string };

async function fetchSchedule(): Promise<PressProduct[]> {
  // One plain GET first so the portal hands us its session cookies.
  await pressFetch(`${PRESS_BASE}/en/`);

  const out: PressProduct[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= MAX_SCHEDULE_PAGES; page++) {
    const query = new URLSearchParams({
      Period: "All", Subjects: "", Types: TYPES, Genres: "", Cats: "",
      Brand: "", Dates: "", InitialLetter: "", SortBy: "Date", SortAsc: "False",
      page: String(page),
    });
    const res = await pressFetch(`${PRESS_BASE}${SCHEDULE_PATH}?${query}`);
    if (!res.ok) throw new Error(`schedule page ${page}: HTTP ${res.status}`);
    const html = await res.text();

    let found = 0;
    for (const row of html.split(/<tr\b/i).slice(1)) {
      const link = row.match(/<a class="prod-name" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!link) continue;
      const date = row.match(/<td class="td-date">([\s\S]*?)<\/td>/i);
      const url = link[1].startsWith("http") ? link[1] : `${PRESS_BASE}${link[1]}`;
      if (seen.has(url)) continue;
      seen.add(url);
      found++;
      out.push({
        name: decodeEntities(link[2].replace(/<[^>]*>/g, "")).trim(),
        url,
        releaseDate: date ? decodeEntities(date[1].replace(/<[^>]*>/g, "")).trim() : "",
      });
    }
    if (found === 0 || html.includes("<!-- EOF -->")) break;
  }
  return out;
}

async function fetchProductId(productUrl: string): Promise<number | null> {
  const res = await pressFetch(productUrl);
  if (!res.ok) return null;
  const html = await res.text();
  const m = html.match(/FetchTabContent\?productId=(\d+)/);
  return m ? Number(m[1]) : null;
}

type FileCollection = { id: string; dataX: string; description: string };

async function fetchFileCollections(
  productId: number,
  typeId: number
): Promise<FileCollection[]> {
  const out: FileCollection[] = [];
  let offset = 0;
  for (let page = 0; page < MAX_TAB_PAGES; page++) {
    const res = await pressFetch(
      `${PRESS_BASE}/en/Items/FetchTabContent?productId=${productId}&companyId=1&isCompanyPage=False`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          assetType: "FileCollection",
          offset: String(offset),
          fileCollectionTypeId: String(typeId),
          editorialType: "",
          focusOnFileCollectionId: "",
        }).toString(),
      }
    );
    if (!res.ok) break;
    const json = (await res.json()) as { html?: string; eof?: boolean; offset?: number };
    const html = json.html ?? "";
    for (const block of html.split(/<article\b/i).slice(1)) {
      const dx = block.match(/data-x="([^"]*)"/);
      if (!dx) continue;
      const dataX = decodeEntities(dx[1]);
      const id = dataX.match(/Id=(\d+)/)?.[1] ?? "";
      const desc = block.match(/class="assetDescription[^"]*"[^>]*>([\s\S]*?)</i);
      out.push({
        id,
        dataX,
        description: desc ? decodeEntities(desc[1].replace(/<[^>]*>/g, "")).trim() : "",
      });
    }
    if (json.eof !== false) break;
    offset = json.offset ?? offset + 10;
  }
  return out;
}

type PressFile = {
  filename: string;
  info: string;
  width: number;
  height: number;
  /** Original file (PNG, usually with transparency) -- preferred. */
  originalUrl: string | null;
  /** Signed, time-limited Azure blob URL; a flattened JPEG copy. Fallback. */
  previewUrl: string | null;
};

async function fetchCollectionFiles(dataX: string): Promise<PressFile[]> {
  const res = await pressFetch(`${PRESS_BASE}/en/Files/AjaxThumbnailFetch?${dataX}`);
  if (!res.ok) return [];
  const html = await res.text();
  const out: PressFile[] = [];
  // Each thumbnail is an <a href="/Files/File?url=..."> wrapping its <img>.
  for (const anchor of html.split(/<a\b/i).slice(1)) {
    const img = anchor.match(/<img\b[^>]*>/i);
    if (!img) continue;
    const tag = img[0];
    const filename = attr(tag, "alt") ?? "";
    const preview = attr(tag, "data-preview");
    const href = anchor.match(/href="(\/Files\/File\?url=[^"]*)"/i);
    out.push({
      filename,
      info: attr(tag, "data-info") ?? "",
      width: Number(attr(tag, "data-origw") ?? "0") || 0,
      height: Number(attr(tag, "data-origh") ?? "0") || 0,
      originalUrl: href ? `${PRESS_BASE}${decodeEntities(href[1])}` : null,
      previewUrl: preview,
    });
  }
  return out;
}

// ── Asset picking ─────────────────────────────────────────────────────────────

function wordOverlap(a: string, b: string): number {
  const bw = new Set(b.split(" ").filter(Boolean));
  const aw = a.split(" ").filter(Boolean);
  if (!aw.length) return 0;
  return aw.filter((w) => bw.has(w)).length / aw.length;
}

/**
 * A product's "logos" tab usually carries the generic "Pokémon Trading Card Game
 * Logo" collection alongside the set-specific one, so pick by name overlap with
 * the press product name rather than taking the first.
 *
 * Returns null when NOTHING shares a word with the set name -- i.e. the portal
 * only published the franchise logo for this product. Storing that as the set's
 * logo would be worse than the gradient placeholder the app already falls back
 * to, so the caller treats it as "no asset" rather than taking `collections[0]`.
 */
/**
 * Collections that are never a usable stand-in for a set logo: individual card
 * scans / artwork, not the product or its wordmark.
 */
const NON_PRODUCT_COLLECTION = /card image|card art|artwork|key art|screenshot|wallpaper/i;

function pickCollection(
  collections: FileCollection[],
  pressName: string,
  { excludeCardArt = false }: { excludeCardArt?: boolean } = {}
): FileCollection | null {
  if (!collections.length) return null;
  const target = normalizeSetName(pressName);
  let best: FileCollection | null = null;
  let bestScore = 0;
  for (const c of collections) {
    if (excludeCardArt && NON_PRODUCT_COLLECTION.test(c.description)) continue;
    const score = wordOverlap(target, normalizeSetName(c.description));
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

function pickFile(files: PressFile[], pressName: string): PressFile | null {
  if (!files.length) return null;
  const target = normalizeSetName(pressName);
  const scored = files.map((f) => {
    const name = normalizeSetName(f.filename);
    let score = wordOverlap(target, name) * 10;
    if (/logo/i.test(f.filename)) score += 5;
    score += Math.min(f.width * f.height, 20_000_000) / 20_000_000; // prefer bigger
    return { f, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0].f;
}

function extensionFor(file: PressFile, usedOriginal: boolean): string {
  if (usedOriginal) {
    const ext = file.filename.split(".").pop()?.toLowerCase();
    if (ext && /^(png|jpg|jpeg|webp|gif)$/.test(ext)) return ext === "jpeg" ? "jpg" : ext;
    return "png";
  }
  return "jpg"; // data-preview is always the flattened jpg copy
}

type Shrunk = {
  buf: Buffer;
  /** Human-readable "3117x1617 -> 800x415, 361kB -> 44kB" / "…, already ≤800px". */
  summary: string;
};

/**
 * Cap the longest side at MAX_IMAGE_EDGE and re-encode.
 *
 * `withoutEnlargement` is belt-and-braces on top of the explicit
 * already-small short circuit: an asset inside the cap is returned BYTE-FOR-BYTE
 * so a legitimate small logo can never be degraded by a recompression pass (and
 * a jpg preview can never be double-lossy).
 */
async function shrinkForDisplay(buf: Buffer, ext: string): Promise<Shrunk> {
  const before = await sharp(buf).metadata();
  const w = before.width ?? 0;
  const h = before.height ?? 0;
  const kb = (b: number) => `${Math.round(b / 1024)}kB`;

  if (!w || !h) {
    return { buf, summary: `unreadable dimensions, left untouched (${kb(buf.length)})` };
  }
  if (Math.max(w, h) <= MAX_IMAGE_EDGE) {
    return {
      buf,
      summary: `${w}x${h}, already ≤${MAX_IMAGE_EDGE}px — uploaded untouched (${kb(buf.length)})`,
    };
  }

  let pipeline = sharp(buf).resize({
    width: w >= h ? MAX_IMAGE_EDGE : undefined,
    height: h > w ? MAX_IMAGE_EDGE : undefined,
    fit: "inside",
    withoutEnlargement: true,
  });
  // PNG in -> PNG out keeps the alpha channel these logos rely on.
  pipeline =
    ext === "png"
      ? pipeline.png({ compressionLevel: PNG_COMPRESSION_LEVEL })
      : ext === "webp"
        ? pipeline.webp()
        : pipeline.jpeg({ quality: JPEG_QUALITY });

  const out = await pipeline.toBuffer();
  const after = await sharp(out).metadata();
  return {
    buf: out,
    summary:
      `${w}x${h} -> ${after.width}x${after.height}, ` +
      `${kb(buf.length)} -> ${kb(out.length)}`,
  };
}

function contentTypeFor(ext: string): string {
  return ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
}

function slugify(cardSet: string): string {
  return cardSet
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// ── Audit TSV ─────────────────────────────────────────────────────────────────

type Status =
  | "matched"
  | "uploaded"
  | "reprocessed"
  | "skipped_has_image"
  | "no_catalog_row_yet"
  | "ambiguous"
  | "no_press_product"
  | "failed";

type AuditRow = {
  press_name: string;
  press_url: string;
  press_release_date: string;
  card_set: string;
  status: Status;
  match_kind: string;
  asset_tab: string;
  asset_description: string;
  source_filename: string;
  source_dimensions: string;
  logo_path: string;
  note: string;
};

const TSV_COLUMNS: (keyof AuditRow)[] = [
  "press_name", "press_url", "press_release_date", "card_set", "status",
  "match_kind", "asset_tab", "asset_description", "source_filename",
  "source_dimensions", "logo_path", "note",
];

function writeTsv(rows: AuditRow[]): void {
  const order: Status[] = [
    "uploaded", "reprocessed", "matched", "failed", "ambiguous",
    "no_press_product", "skipped_has_image", "no_catalog_row_yet",
  ];
  const sorted = [...rows].sort(
    (a, b) =>
      order.indexOf(a.status) - order.indexOf(b.status) ||
      a.press_name.localeCompare(b.press_name)
  );
  const lines = [TSV_COLUMNS.join("\t")];
  for (const r of sorted) {
    lines.push(
      TSV_COLUMNS.map((c) => String(r[c] ?? "").replace(/[\t\r\n]+/g, " ")).join("\t")
    );
  }
  fs.writeFileSync(TSV_PATH, lines.join("\n") + "\n");
}

/** Optional hand-curated `press name -> card_set` overrides (blank card_set = skip). */
function loadOverrides(): Map<string, string> {
  const map = new Map<string, string>();
  if (!fs.existsSync(OVERRIDES_TSV)) return map;
  for (const line of fs.readFileSync(OVERRIDES_TSV, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [pressName, cardSet] = line.split("\t");
    if (!pressName || pressName === "press_name") continue;
    map.set(normalizeSetName(pressName), (cardSet ?? "").trim());
  }
  return map;
}

// ── Supabase reads ────────────────────────────────────────────────────────────

async function fetchCatalogSets(db: SupabaseClient): Promise<string[]> {
  const sets = new Set<string>();
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("pokemon_card_images")
      .select("card_set")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`pokemon_card_images read: ${error.message}`);
    if (!data?.length) break;
    for (const row of data as { card_set: string | null }[]) {
      if (row.card_set?.trim()) sets.add(row.card_set);
    }
    if (data.length < PAGE) break;
  }
  return [...sets];
}

type SetImageRow = { card_set: string; tcgdex_set_id: string; logo_path: string | null; symbol_path: string | null };

async function fetchSetImages(db: SupabaseClient): Promise<Map<string, SetImageRow>> {
  const { data, error } = await db
    .from("pokemon_set_images")
    .select("card_set,tcgdex_set_id,logo_path,symbol_path");
  if (error) throw new Error(`pokemon_set_images read: ${error.message}`);
  return new Map((data as SetImageRow[]).map((r) => [r.card_set, r]));
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (see .env).");
    process.exit(1);
  }
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  console.log("press.pokemon.com set-logo backfill");
  console.log(`  target    : ${supabaseUrl}`);
  console.log(`  mode      : ${APPLY ? "APPLY (writes Storage + DB)" : "DRY RUN (no writes)"}`);
  console.log(`  bucket    : ${BUCKET}/${STORAGE_PREFIX}/`);
  console.log(`  resize    : longest side ≤ ${MAX_IMAGE_EDGE}px (never upscaled)`);
  if (REPROCESS) console.log("  reprocess : ON — existing press-set-images/ rows will be re-fetched");
  console.log(`  audit tsv : ${TSV_PATH}`);
  console.log(
    "  NOTE: press.pokemon.com assets are licensed for non-commercial editorial use only;\n" +
      "        using them here is an operator-accepted risk (see the header of this file)."
  );

  const [catalogSets, setImages] = await Promise.all([
    fetchCatalogSets(db),
    fetchSetImages(db),
  ]);
  console.log(`\nCatalog: ${catalogSets.length} card_set values, ${setImages.size} pokemon_set_images rows.`);

  // card_set lookup keyed on every normalized form the set can be reached by.
  const byKey = new Map<string, string[]>();
  for (const cardSet of catalogSets) {
    for (const key of catalogKeys(cardSet)) {
      const list = byKey.get(key) ?? [];
      if (!list.includes(cardSet)) list.push(cardSet);
      byKey.set(key, list);
    }
  }

  const overrides = loadOverrides();
  console.log(`Overrides file: ${overrides.size} row(s) (${OVERRIDES_TSV}).`);

  console.log("\nFetching press schedule…");
  const products = await fetchSchedule();
  console.log(`  ${products.length} press products (types=${TYPES || "all"}).`);

  const rows: AuditRow[] = [];
  const work: {
    product: PressProduct;
    cardSet: string;
    matchKind: string;
    /** true = this set already has a press logo and we are re-running it. */
    reprocess: boolean;
  }[] = [];

  for (const product of products) {
    const base: AuditRow = {
      press_name: product.name,
      press_url: product.url,
      press_release_date: product.releaseDate,
      card_set: "",
      status: "no_catalog_row_yet",
      match_kind: "",
      asset_tab: "",
      asset_description: "",
      source_filename: "",
      source_dimensions: "",
      logo_path: "",
      note: "",
    };

    const overrideKey = normalizeSetName(product.name);
    let cardSet: string | null = null;
    let matchKind = "";

    if (overrides.has(overrideKey)) {
      const target = overrides.get(overrideKey)!;
      if (!target) {
        rows.push({ ...base, status: "ambiguous", match_kind: "override_skip", note: "explicitly skipped in overrides TSV" });
        continue;
      }
      if (!catalogSets.includes(target)) {
        rows.push({ ...base, card_set: target, status: "no_catalog_row_yet", match_kind: "override", note: "override target not in pokemon_card_images" });
        continue;
      }
      cardSet = target;
      matchKind = "override";
    } else {
      for (const key of pressKeys(product.name)) {
        const hits = byKey.get(key);
        if (!hits?.length) continue;
        if (hits.length > 1) {
          rows.push({ ...base, status: "ambiguous", match_kind: `key:${key}`, note: `matches ${hits.length} card_sets: ${hits.join(" | ")}` });
          cardSet = null;
          matchKind = "AMBIGUOUS";
          break;
        }
        cardSet = hits[0];
        matchKind = key === normalizeSetName(product.name) ? "exact" : "suffix";
        break;
      }
      if (matchKind === "AMBIGUOUS") continue;
    }

    if (!cardSet) {
      rows.push({ ...base, note: "no card_set matched (unreleased, or press name needs an override row)" });
      continue;
    }

    const existing = setImages.get(cardSet);
    // `--reprocess` may re-run a set whose logo is ALREADY a press asset (to put
    // it through a changed downscale step). It is scoped by the stored path, not
    // by the provenance sentinel, so a TCGdex logo_path can never be selected --
    // only this script ever writes under STORAGE_PREFIX.
    const isPressLogo = existing?.logo_path?.startsWith(`${STORAGE_PREFIX}/`) ?? false;
    if (existing?.logo_path && !(REPROCESS && isPressLogo)) {
      rows.push({ ...base, card_set: cardSet, status: "skipped_has_image", match_kind: matchKind, logo_path: existing.logo_path, note: "already has a logo — backfill never overwrites" });
      continue;
    }
    if (ONLY.size && !ONLY.has(cardSet)) continue;

    work.push({ product, cardSet, matchKind, reprocess: Boolean(existing?.logo_path) });
  }

  const gapWork = LIMIT ? work.slice(0, LIMIT) : work;
  const gapCount = work.filter((w) => !w.reprocess).length;
  const reprocessCount = work.length - gapCount;
  console.log(
    `\nGaps to fill: ${gapCount}` +
      (reprocessCount ? ` (+ ${reprocessCount} press rows to reprocess)` : "") +
      (LIMIT ? ` — processing ${gapWork.length} due to --limit` : "") +
      "."
  );

  let uploaded = 0;
  let reprocessed = 0;
  let failed = 0;

  for (const [i, item] of gapWork.entries()) {
    const { product, cardSet, matchKind } = item;
    const existing = setImages.get(cardSet);
    const row: AuditRow = {
      press_name: product.name,
      press_url: product.url,
      press_release_date: product.releaseDate,
      card_set: cardSet,
      status: "matched",
      match_kind: matchKind,
      asset_tab: "",
      asset_description: "",
      source_filename: "",
      source_dimensions: "",
      logo_path: "",
      note: APPLY ? "" : "dry run — nothing downloaded or written",
    };
    console.log(`\n[${i + 1}/${gapWork.length}] ${cardSet}  ←  ${product.name}`);

    try {
      const productId = await fetchProductId(product.url);
      if (!productId) throw new Error("no productId on the product page");

      let tab = "logos";
      const logoCollections = await fetchFileCollections(productId, FILE_COLLECTION_LOGOS);
      let collection = pickCollection(logoCollections, product.name);
      let seen = logoCollections.map((c) => c.description);
      // Fall back to Product Shots only when the logos tab has nothing
      // set-specific (it often carries just the generic franchise logo).
      if (!collection && ALLOW_PRODUCT_SHOTS) {
        const shots = await fetchFileCollections(productId, FILE_COLLECTION_PRODUCT_SHOTS);
        collection = pickCollection(shots, product.name, { excludeCardArt: true });
        seen = seen.concat(shots.map((c) => c.description));
        if (collection) tab = "product_shots";
      }
      if (!collection) {
        throw new Error(
          seen.length
            ? `no set-specific asset (collections offered: ${seen.join(" | ")})`
            : "no logo or product-shot file collections"
        );
      }
      row.asset_tab = tab;
      row.asset_description = collection.description;

      const files = await fetchCollectionFiles(collection.dataX);
      const file = pickFile(files, product.name);
      if (!file) throw new Error("file collection returned no images");
      row.source_filename = file.filename;
      row.source_dimensions = file.width && file.height ? `${file.width}x${file.height}` : file.info;

      const useOriginal = Boolean(file.originalUrl);
      const ext = extensionFor(file, useOriginal);
      const storagePath = `${STORAGE_PREFIX}/${slugify(cardSet)}-logo.${ext}`;
      row.logo_path = storagePath;
      console.log(`    tab=${tab} asset="${collection.description}" file=${file.filename} ${row.source_dimensions} -> ${storagePath}`);

      if (!APPLY) {
        rows.push(row);
        continue;
      }

      const downloadUrl = (useOriginal ? file.originalUrl : file.previewUrl)!;
      const res = await pressFetch(downloadUrl);
      if (!res.ok) throw new Error(`download: HTTP ${res.status}`);
      const raw = Buffer.from(await res.arrayBuffer());
      if (raw.length < 1000) throw new Error(`download too small (${raw.length} bytes)`);

      // Downscale BEFORE upload: the app renders these tiny, and a press-kit
      // original can be 14MB.
      const { buf, summary: sizeSummary } = await shrinkForDisplay(raw, ext);

      const { error: upErr } = await db.storage
        .from(BUCKET)
        .upload(storagePath, buf, { contentType: contentTypeFor(ext), upsert: true });
      if (upErr) throw new Error(`storage upload: ${upErr.message}`);

      if (existing) {
        const update = db
          .from("pokemon_set_images")
          .update({ logo_path: storagePath, updated_at: new Date().toISOString() })
          .eq("card_set", cardSet);
        // Gap fill: never clobber a logo that landed meanwhile. Reprocess: the
        // row already points at a press object, and only a press path may be
        // rewritten -- a TCGdex logo_path is unreachable either way.
        const { error } = await (item.reprocess
          ? update.like("logo_path", `${STORAGE_PREFIX}/%`)
          : update.is("logo_path", null));
        if (error) throw new Error(`update: ${error.message}`);
      } else {
        const { error } = await db.from("pokemon_set_images").insert({
          card_set: cardSet,
          tcgdex_set_id: PRESS_PROVENANCE_ID,
          logo_path: storagePath,
          symbol_path: null,
        });
        if (error) throw new Error(`insert: ${error.message}`);
      }

      row.status = item.reprocess ? "reprocessed" : "uploaded";
      // The reported size is the FINAL stored size, not the raw download.
      row.note =
        `${sizeSummary}, ${useOriginal ? "original" : "preview jpg copy"}` +
        (tab === "product_shots"
          ? " — FALLBACK: no set-specific logo asset, this is a product photo"
          : "");
      if (item.reprocess) reprocessed++;
      else uploaded++;
      console.log(`    ✓ ${row.status} (${row.note})`);
    } catch (e: unknown) {
      row.status = "failed";
      row.note = e instanceof Error ? e.message : String(e);
      failed++;
      console.log(`    ✗ ${row.note}`);
    }
    rows.push(row);
  }

  // Gaps skipped by --limit/--only still belong in the audit trail.
  for (const item of work.slice(gapWork.length)) {
    rows.push({
      press_name: item.product.name,
      press_url: item.product.url,
      press_release_date: item.product.releaseDate,
      card_set: item.cardSet,
      status: "matched",
      match_kind: item.matchKind,
      asset_tab: "", asset_description: "", source_filename: "",
      source_dimensions: "", logo_path: "",
      note: "not processed this run (--limit/--only)",
    });
  }

  // Catalog-side view of the same question: which gaps did the press portal not
  // reach at all? (Pre-2017 sets, promo/subset rows, energies — press publishes
  // none of these.) Recorded so the audit TSV answers "what is still missing".
  const reached = new Set(rows.map((r) => r.card_set).filter(Boolean));
  for (const cardSet of catalogSets) {
    if (reached.has(cardSet)) continue;
    if (setImages.get(cardSet)?.logo_path) continue;
    rows.push({
      press_name: "", press_url: "", press_release_date: "",
      card_set: cardSet, status: "no_press_product", match_kind: "",
      asset_tab: "", asset_description: "", source_filename: "",
      source_dimensions: "", logo_path: "",
      note: "still has no logo: no press.pokemon.com product matched this card_set",
    });
  }

  writeTsv(rows);

  const count = (s: Status) => rows.filter((r) => r.status === s).length;
  console.log("\n── Summary ──────────────────────────────────────────────");
  console.log(`  uploaded           : ${uploaded}`);
  console.log(`  reprocessed        : ${reprocessed}  (existing press rows re-downscaled)`);
  console.log(`  matched (pending)  : ${count("matched")}`);
  console.log(`  failed             : ${failed}`);
  console.log(`  ambiguous          : ${count("ambiguous")}`);
  console.log(`  no_press_product   : ${count("no_press_product")}  (catalog gaps press does not cover)`);
  console.log(`  skipped_has_image  : ${count("skipped_has_image")}`);
  console.log(`  no_catalog_row_yet : ${count("no_catalog_row_yet")}`);
  console.log(`  audit TSV          : ${TSV_PATH}`);
  if (!APPLY) console.log("\n  DRY RUN — re-run with --apply to download, upload and upsert.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
