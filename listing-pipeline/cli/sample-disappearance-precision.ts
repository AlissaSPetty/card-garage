/**
 * Measures how often a "disappearance" in market_rss_active_observations
 * corresponds to a listing that actually ended — the precision of the signal
 * behind 99.6% of market_observed_sales.
 *
 * WHY THIS EXISTS (measured on prod 2026-07-29)
 *
 * Reconstructing what market_observed_detect_disappearances() sees — each
 * card's most recent pass against the one before it — 58.7% of listings
 * present in the prior pass were absent from the next and recorded as sales.
 * That is not a plausible sale rate for Pokemon singles over a ~12-day pass
 * interval, so some share of those detections are false.
 *
 * Two candidate explanations were tested against the stored data and neither
 * could be confirmed from it:
 *
 *   - Truncation churn (the crawl keeps only ~25 listings per card, so a
 *     listing falling out of the top-25 reads as a disappearance). Real, but
 *     partial: cards under the cap — where truncation is impossible — still
 *     showed 48.6% disappearance vs 61.3% for capped cards.
 *
 *   - Relisting under a new item id. NOT SUPPORTED. Price-fingerprint
 *     matching inverted against its control: surviving listings had a
 *     same-price newcomer MORE often (25.9%) than disappeared ones (14.0%),
 *     so price carries no relist signal at ~25 listings per card clustered in
 *     a narrow band. The table stores no title, seller or condition, so no
 *     fingerprint survives an item-id change and the question cannot be
 *     settled from retained data at all.
 *
 * Hence this script: ask eBay directly. It samples disappeared listings, calls
 * Browse getItem on each, and reports how many are still live.
 *
 * WHAT IT CAN AND CANNOT TELL YOU — read before trusting the output.
 *
 * Browse getItem returns 404 for any ended listing and does NOT distinguish
 * sold from unsold, cancelled or expired. So this measures
 *
 *      "did the listing actually end?"   NOT   "did it sell?"
 *
 * That is still decisive for the question that matters most. A disappeared
 * listing that is STILL LIVE is an unambiguous false positive — the crawl
 * stopped seeing something that never went anywhere, which can only be
 * ranking/truncation churn. The still-live rate is therefore a hard FLOOR on
 * the false-positive rate of the disappearance method. If it comes back near
 * zero, disappearance ≈ ended and the remaining question narrows to
 * sold-vs-unsold; if it comes back high, the method is over-reporting and the
 * 0.5-0.9 confidence formula is calibrated against a contaminated signal.
 *
 * THE CONTROL IS NOT OPTIONAL. The script also samples listings that SURVIVED
 * into the latest pass and checks them the same way. Survivors should be
 * overwhelmingly live; if they are not, the sampling or the eBay lookup is
 * broken rather than the detector. The relist analysis above inverted against
 * exactly this kind of control, which is the only reason it was caught — do
 * not remove it or read the disappeared number on its own.
 *
 * COST: one eBay getItem call per sampled listing, from the same application
 * quota the market-observed-qty-poll cron spends (it budgets ~400/day via
 * browse_getitem_budget and runs at ~20% utilization). This script does NOT
 * decrement that budget table — it is a manual operator tool, so keep the
 * sample small and do not run it alongside a poll tick. Default 150 per group
 * (300 calls total).
 *
 * Auth: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY + EBAY_APP_ID + EBAY_CERT_ID
 * (or EBAY_CLIENT_SECRET). Honors EBAY_USE_SANDBOX like the Edge functions.
 *
 * Usage:
 *   cd listing-pipeline
 *   npx tsx cli/sample-disappearance-precision.ts              # 150 per group
 *   npx tsx cli/sample-disappearance-precision.ts --limit 50   # smaller sample
 *   npx tsx cli/sample-disappearance-precision.ts --dry-run    # sampling only, no eBay calls
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loadEnvFromProjectRoot } from "./load-env.ts";

loadEnvFromProjectRoot();

// ----- args ----------------------------------------------------------------

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const limitArg = args.indexOf("--limit");
const SAMPLE_PER_GROUP = limitArg >= 0 && args[limitArg + 1]
  ? Math.max(1, Math.min(1000, Number(args[limitArg + 1]) || 150))
  : 150;
/** Spacing between getItem calls; eBay returns errorId 2001 under burst load. */
const CALL_DELAY_MS = 120;
/** PostgREST hard-caps a response at 1000 rows. */
const PAGE = 1000;

// ----- observation read ----------------------------------------------------

type Obs = { card: string; item: string; observedAt: string };

/**
 * Pages the whole observation table by KEYSET on `id`, not `.range()`.
 * Range paging issues OFFSET under the hood, which re-walks every skipped row
 * — past ~70k rows that exceeds PostgREST's statement timeout and the read
 * dies mid-table. Keyset stays flat regardless of depth. `id` is unique, which
 * the cursor requires: without a total order a page boundary silently drops
 * and repeats rows.
 */
async function fetchAllObservations(db: SupabaseClient): Promise<Obs[]> {
  const out: Obs[] = [];
  let cursor: string | null = null;
  for (;;) {
    let q = db
      .from("market_rss_active_observations")
      .select("id, pokemon_card_image_id, ebay_item_id, observed_at")
      .order("id", { ascending: true })
      .limit(PAGE);
    if (cursor) q = q.gt("id", cursor);

    const { data, error } = await q;
    if (error) throw new Error(`observation read failed: ${error.message}`);
    const rows = data ?? [];
    for (const r of rows) {
      out.push({
        card: String(r.pokemon_card_image_id),
        item: String(r.ebay_item_id),
        observedAt: String(r.observed_at),
      });
    }
    if (rows.length < PAGE) break;
    cursor = String(rows[rows.length - 1].id);
    if (out.length % 20000 === 0) console.log(`  ...${out.length} observations`);
  }
  return out;
}

/** Hour bucket — a pass writes all its rows within seconds, and passes are ~12 days apart. */
function passKey(iso: string): string {
  return iso.slice(0, 13);
}

type Split = { disappeared: string[]; survived: string[]; cards: number };

/**
 * Mirrors market_observed_detect_disappearances(): for each card with at least
 * two passes, compare the latest pass against the one before it.
 */
function splitByPass(rows: Obs[]): Split {
  const byCard = new Map<string, Map<string, Set<string>>>();
  for (const r of rows) {
    let passes = byCard.get(r.card);
    if (!passes) byCard.set(r.card, (passes = new Map()));
    const k = passKey(r.observedAt);
    let items = passes.get(k);
    if (!items) passes.set(k, (items = new Set()));
    items.add(r.item);
  }

  const disappeared: string[] = [];
  const survived: string[] = [];
  let cards = 0;
  for (const passes of byCard.values()) {
    const keys = [...passes.keys()].sort();
    if (keys.length < 2) continue;
    cards += 1;
    const cur = passes.get(keys[keys.length - 1])!;
    const prev = passes.get(keys[keys.length - 2])!;
    for (const item of prev) (cur.has(item) ? survived : disappeared).push(item);
  }
  return { disappeared, survived, cards };
}

/** Deterministic-enough sample without pulling in a PRNG dependency. */
function sample<T>(xs: T[], n: number): T[] {
  const copy = [...xs];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

// ----- eBay ----------------------------------------------------------------

function useSandbox(): boolean {
  const raw = process.env.EBAY_USE_SANDBOX ?? process.env.EBAY_SANDBOX;
  if (raw && raw.trim() !== "") {
    const v = raw.trim();
    if (v === "0" || /^false$/i.test(v) || /^no$/i.test(v)) return false;
    if (v === "1" || /^true$/i.test(v) || /^yes$/i.test(v)) return true;
  }
  return (process.env.EBAY_APP_ID ?? process.env.EBAY_CLIENT_ID ?? "").includes("-SBX-");
}

function apiOrigin(): string {
  return useSandbox() ? "https://api.sandbox.ebay.com" : "https://api.ebay.com";
}

async function clientCredentialsToken(): Promise<string> {
  const appId = process.env.EBAY_APP_ID ?? process.env.EBAY_CLIENT_ID ?? "";
  const secret = process.env.EBAY_CERT_ID ?? process.env.EBAY_CLIENT_SECRET ?? "";
  if (!appId || !secret) {
    throw new Error("Missing EBAY_APP_ID and EBAY_CERT_ID (or EBAY_CLIENT_SECRET)");
  }
  const res = await fetch(`${apiOrigin()}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${appId}:${secret}`).toString("base64")}`,
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope: "https://api.ebay.com/oauth/api_scope",
    }),
  });
  if (!res.ok) {
    throw new Error(
      `eBay token error: ${res.status} ${await res.text()} ` +
        `(host ${apiOrigin()}, sandbox=${useSandbox()}; Client ID and secret must come from the same eBay app row)`,
    );
  }
  return (await res.json()).access_token as string;
}

type Verdict = "live" | "ended" | "error";

async function itemStatus(token: string, itemId: string): Promise<Verdict> {
  const res = await fetch(
    `${apiOrigin()}/buy/browse/v1/item/${encodeURIComponent(itemId)}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
      },
    },
  );
  if (res.status === 200) return "live";
  // 404 is the documented response for an ended listing. It does NOT say why
  // it ended — sold, unsold and cancelled are indistinguishable here.
  if (res.status === 404) return "ended";
  return "error";
}

async function checkGroup(
  token: string,
  label: string,
  items: string[],
): Promise<Record<Verdict, number>> {
  const tally: Record<Verdict, number> = { live: 0, ended: 0, error: 0 };
  for (const [i, item] of items.entries()) {
    try {
      tally[await itemStatus(token, item)] += 1;
    } catch {
      tally.error += 1;
    }
    if ((i + 1) % 25 === 0) console.log(`  ${label}: ${i + 1}/${items.length}`);
    await new Promise((r) => setTimeout(r, CALL_DELAY_MS));
  }
  return tally;
}

function pct(n: number, d: number): string {
  return d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}%`;
}

// ----- main ----------------------------------------------------------------

async function main(): Promise<void> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  const db = createClient(url, key, { auth: { persistSession: false } });

  console.log("Reading market_rss_active_observations...");
  const rows = await fetchAllObservations(db);
  const { disappeared, survived, cards } = splitByPass(rows);

  const total = disappeared.length + survived.length;
  console.log(`\nPass reconstruction (mirrors the detector):`);
  console.log(`  observations            ${rows.length}`);
  console.log(`  cards with >= 2 passes  ${cards}`);
  console.log(`  listings in prior pass  ${total}`);
  console.log(`  disappeared             ${disappeared.length}  (${pct(disappeared.length, total)})`);
  console.log(`  survived                ${survived.length}  (${pct(survived.length, total)})`);

  if (dryRun) {
    console.log("\n--dry-run: no eBay calls made.");
    return;
  }
  if (disappeared.length === 0) {
    console.log("\nNothing disappeared — no sample to check.");
    return;
  }

  const dSample = sample(disappeared, SAMPLE_PER_GROUP);
  const sSample = sample(survived, SAMPLE_PER_GROUP);
  console.log(
    `\nChecking ${dSample.length} disappeared + ${sSample.length} survived ` +
      `against eBay getItem (${apiOrigin()})...`,
  );

  const token = await clientCredentialsToken();
  const d = await checkGroup(token, "disappeared", dSample);
  const s = await checkGroup(token, "survived", sSample);

  const dChecked = d.live + d.ended;
  const sChecked = s.live + s.ended;

  console.log(`\n${"group".padEnd(14)}${"n".padEnd(7)}${"live".padEnd(9)}${"ended".padEnd(9)}error`);
  console.log(
    `${"disappeared".padEnd(14)}${String(dChecked).padEnd(7)}` +
      `${pct(d.live, dChecked).padEnd(9)}${pct(d.ended, dChecked).padEnd(9)}${d.error}`,
  );
  console.log(
    `${"survived".padEnd(14)}${String(sChecked).padEnd(7)}` +
      `${pct(s.live, sChecked).padEnd(9)}${pct(s.ended, sChecked).padEnd(9)}${s.error}`,
  );

  console.log(`\nInterpretation:`);
  if (sChecked > 0 && s.live / sChecked < 0.8) {
    console.log(
      `  CONTROL FAILED — only ${pct(s.live, sChecked)} of surviving listings are live.\n` +
        `  Survivors were seen in the LATEST pass, so they should be almost all live.\n` +
        `  Suspect the sampling or the eBay lookup, not the detector. Do not read the\n` +
        `  disappeared number until this is explained.`,
    );
  } else if (dChecked > 0) {
    console.log(
      `  ${pct(d.live, dChecked)} of "disappeared" listings are STILL LIVE — these are\n` +
        `  unambiguous false positives (ranking/truncation churn, not sales), and this is\n` +
        `  a FLOOR on the false-positive rate: the ${pct(d.ended, dChecked)} that ended may\n` +
        `  still include unsold and cancelled listings, which getItem cannot separate.`,
    );
  }
  console.log(
    `\n  Feeds the recalibration the digest's observed_calibration_ready WARN is asking for\n` +
      `  (the 0.5-0.9 formula in 20260610160000 and the 0.60 cutoff).`,
  );
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
