/**
 * Backfill market_observed_sales.listing_mismatch_reason for PAST sales
 * (sold-listing-identity, plan G2; column added by 20261110000000).
 *
 * The qty poll judges getItem titles live since 20261110000000; every sale
 * recorded before that is unflagged (NULL = "passed or not judged"). This
 * operator tool judges the last N days (default 90 — the summary window) of
 * unflagged sales in two passes:
 *
 *   (a) FREE — judge with today's rule, zero eBay calls, using the sale's OWN
 *       stored market_observed_sales.listing_title when present (the qty poll
 *       stores it since 20261111000000 — sealed-unit-identity), else the
 *       market_rss_cards.listing_title joined on ebay_item_id (re-judged, not
 *       the stored reason: the rule has changed since some titles were stored).
 *   (b) getItem — the remaining distinct item ids (not judged by (a), not in
 *       market_listing_qty_ended, not handled by an earlier run) are fetched
 *       one by one THROUGH consume_browse_getitem_call(1), the qty poll's own
 *       800/day budget, so the backfill can never starve the poll beyond what
 *       the budget allows. It stops as soon as the budget refuses, or at
 *       --max-calls (default 200) so the pass is spread over >= 2 days.
 *       404/410 → left UNFLAGGED (ended; no title to judge) and remembered.
 *       A fetched title is also stored in market_observed_sales.listing_title
 *       (only where still NULL), so the next re-judge needs no call.
 *
 * Flag = set listing_mismatch_reason on the sale. Nothing is deleted. A sale
 * that passes stays NULL. market_sold_comps is never touched (invariant #1) —
 * observed comps pick the exclusion up on the worker's next pass.
 *
 * Usage (DRY RUN by default: reads + reports only, NO eBay calls, NO budget
 * consumed, NO writes):
 *   cd listing-pipeline
 *   npm run backfill-observed-identity                         # dry run, (a) + plan for (b)
 *   npx tsx cli/backfill-observed-identity.ts --apply --free-only
 *   npx tsx cli/backfill-observed-identity.ts --apply --max-calls 200
 *   npx tsx cli/backfill-observed-identity.ts --sealed-only        # sealed-unit-identity G5
 * Options: --days N (default 90), --max-calls N (default 200),
 *          --sealed-only (only sales on TIGHT-sealed products: blank number,
 *          blank rarity, not a code card — the products the sealed unit /
 *          accessory rules re-judge; ~200 items, operator-gated),
 *          --state <path> (default ./.backfill-observed-identity.state.json —
 *          item ids already judged or 404'd, so later runs skip them).
 *
 * Env (nearest .env; real env vars win — set them inline to target the LOCAL
 * stack, since the default .env may point at PROD):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY; for (b) also EBAY_APP_ID (or
 *   EBAY_CLIENT_ID) + EBAY_CERT_ID. Production eBay hosts only.
 *
 * Operator-gated, on demand; never a cron (invariant #3). Idempotent.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  getItemOutcome,
  getItemTitle,
  itemsNeedingGetItem,
  judgeSalesByTitle,
  mergeTitleSources,
  salesNeedingTitle,
  sealedOnlySales,
  storedSaleTitles,
  type BackfillCard,
  type BackfillSale,
  type SaleFlag,
} from "./observed-identity-backfill-core.ts";
import { loadEnvFromProjectRoot } from "./load-env.ts";

loadEnvFromProjectRoot();

const PAGE = 1000;
const IN_CHUNK = 120; // ids per .in() — keeps the PostgREST URL short
const EBAY_API = "https://api.ebay.com";

function argValue(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

function chunks<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

async function readSales(admin: SupabaseClient, days: number): Promise<BackfillSale[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows: BackfillSale[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("market_observed_sales")
      .select("id, pokemon_card_image_id, ebay_item_id, listing_title")
      .gte("observed_at", since)
      .is("listing_mismatch_reason", null)
      .not("ebay_item_id", "is", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`sales read at ${from}: ${error.message}`);
    rows.push(...((data ?? []) as BackfillSale[]));
    if ((data ?? []).length < PAGE) break;
  }
  return rows;
}

async function readCards(admin: SupabaseClient, ids: string[]): Promise<Map<string, BackfillCard>> {
  const out = new Map<string, BackfillCard>();
  for (const chunk of chunks(ids, IN_CHUNK)) {
    const { data, error } = await admin
      .from("pokemon_card_images")
      .select("id, name, card_set, card_number, rarity")
      .in("id", chunk);
    if (error) throw new Error(`cards read: ${error.message}`);
    for (const c of (data ?? []) as BackfillCard[]) out.set(c.id, c);
  }
  return out;
}

async function readStoredTitles(admin: SupabaseClient, itemIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const chunk of chunks(itemIds, IN_CHUNK)) {
    const { data, error } = await admin
      .from("market_rss_cards")
      .select("ebay_item_id, listing_title")
      .in("ebay_item_id", chunk)
      .not("listing_title", "is", null);
    if (error) throw new Error(`market_rss_cards read: ${error.message}`);
    for (const r of (data ?? []) as { ebay_item_id: string; listing_title: string }[]) {
      out.set(r.ebay_item_id, r.listing_title);
    }
  }
  return out;
}

async function readEnded(admin: SupabaseClient, itemIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const chunk of chunks(itemIds, IN_CHUNK)) {
    const { data, error } = await admin
      .from("market_listing_qty_ended")
      .select("ebay_item_id")
      .in("ebay_item_id", chunk);
    if (error) throw new Error(`market_listing_qty_ended read: ${error.message}`);
    for (const r of (data ?? []) as { ebay_item_id: string }[]) out.add(r.ebay_item_id);
  }
  return out;
}

async function writeFlags(admin: SupabaseClient, flags: SaleFlag[]): Promise<number> {
  // One update per reason value, ids chunked; the is-null guard keeps it
  // idempotent and never overwrites a reason the live poll already set.
  let n = 0;
  const byReason = new Map<string, string[]>();
  for (const f of flags) byReason.set(f.reason, [...(byReason.get(f.reason) ?? []), f.saleId]);
  for (const [reason, ids] of byReason) {
    for (const chunk of chunks(ids, IN_CHUNK)) {
      const { data, error } = await admin
        .from("market_observed_sales")
        .update({ listing_mismatch_reason: reason })
        .in("id", chunk)
        .is("listing_mismatch_reason", null)
        .select("id");
      if (error) throw new Error(`flag update (${reason}): ${error.message}`);
      n += (data ?? []).length;
    }
  }
  return n;
}

async function writeTitle(admin: SupabaseClient, saleIds: string[], title: string): Promise<void> {
  // Store the fetched title on sales that have none (never overwrite the
  // qty poll's own reading).
  for (const chunk of chunks(saleIds, IN_CHUNK)) {
    const { error } = await admin
      .from("market_observed_sales")
      .update({ listing_title: title })
      .in("id", chunk)
      .is("listing_title", null);
    if (error) throw new Error(`listing_title update: ${error.message}`);
  }
}

function histogram(flags: SaleFlag[]): Record<string, number> {
  const h: Record<string, number> = {};
  for (const f of flags) h[f.reason] = (h[f.reason] ?? 0) + 1;
  return h;
}

type State = { done: string[] };

function loadState(path: string): Set<string> {
  if (!existsSync(path)) return new Set();
  const s = JSON.parse(readFileSync(path, "utf8")) as State;
  return new Set(s.done ?? []);
}

function saveState(path: string, done: Set<string>): void {
  writeFileSync(path, JSON.stringify({ done: [...done].sort() }, null, 0) + "\n");
}

async function ebayToken(appId: string, certId: string): Promise<string> {
  const res = await fetch(`${EBAY_API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${appId}:${certId}`).toString("base64")}`,
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope: "https://api.ebay.com/oauth/api_scope",
    }),
  });
  if (!res.ok) throw new Error(`eBay token error: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const freeOnly = process.argv.includes("--free-only");
  const sealedOnly = process.argv.includes("--sealed-only");
  const days = Number(argValue("--days") ?? "90");
  const maxCalls = Number(argValue("--max-calls") ?? "200");
  const statePath = argValue("--state") ?? "./.backfill-observed-identity.state.json";
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
    process.exit(1);
  }
  if (!Number.isFinite(days) || days <= 0 || !Number.isFinite(maxCalls) || maxCalls < 0) {
    console.error("--days must be > 0 and --max-calls >= 0.");
    process.exit(1);
  }
  console.log(
    `target: ${new URL(url).host}  mode: ${apply ? "APPLY" : "dry run"}  window: ${days} d${sealedOnly ? "  scope: tight-sealed only" : ""}`,
  );
  const admin = createClient(url, key, { auth: { persistSession: false } });

  const allSales = await readSales(admin, days);
  const cards = await readCards(admin, [...new Set(allSales.map((s) => s.pokemon_card_image_id))]);
  const sales = sealedOnly ? sealedOnlySales(allSales, cards) : allSales;
  const itemIds = [...new Set(sales.map((s) => s.ebay_item_id!).filter(Boolean))];
  console.log(`unflagged sales: ${sales.length}${sealedOnly ? ` (of ${allSales.length})` : ""}  distinct items: ${itemIds.length}`);

  // ---- (a) free: the sale's own listing_title, else market_rss_cards ---------
  const own = storedSaleTitles(sales);
  const stored = mergeTitleSources(own, await readStoredTitles(admin, itemIds));
  const a = judgeSalesByTitle(sales, stored, cards);
  console.log(
    `(a) free: ${a.judgedItems.size} items have a stored title (${own.size} from the sale itself) → ${a.flags.length} sales fail`,
    JSON.stringify(histogram(a.flags)),
  );
  if (apply) console.log(`(a) flagged ${await writeFlags(admin, a.flags)} sales`);

  // ---- (b) getItem through the shared budget ---------------------------------
  const done = loadState(statePath);
  const ended = await readEnded(admin, itemIds);
  const remaining = itemsNeedingGetItem(sales, a.judgedItems, ended, done);
  console.log(
    `(b) remaining items needing getItem: ${remaining.length} (skipped: ${ended.size} known-ended, ${done.size} from earlier runs)`,
  );
  if (!apply || freeOnly) {
    console.log(apply ? "(b) skipped (--free-only)." : "(b) dry run: no eBay calls made, no budget consumed.");
    return;
  }

  const appId = (process.env.EBAY_APP_ID ?? process.env.EBAY_CLIENT_ID ?? "").trim();
  const certId = (process.env.EBAY_CERT_ID ?? "").trim();
  if (!appId || !certId) {
    console.error("(b) needs EBAY_APP_ID (or EBAY_CLIENT_ID) + EBAY_CERT_ID.");
    process.exit(1);
  }
  const token = await ebayToken(appId, certId);
  const salesByItem = new Map<string, BackfillSale[]>();
  for (const s of sales) salesByItem.set(s.ebay_item_id!, [...(salesByItem.get(s.ebay_item_id!) ?? []), s]);

  let calls = 0, gone = 0, unjudgeable = 0, judged = 0, flaggedSales = 0;
  const bFlags: SaleFlag[] = [];
  try {
    for (const itemId of remaining) {
      if (calls >= maxCalls) {
        console.log(`(b) stopping at --max-calls ${maxCalls}`);
        break;
      }
      const { data: ok, error: budgetErr } = await admin.rpc("consume_browse_getitem_call", { p_n: 1 });
      if (budgetErr) throw new Error(`budget: ${budgetErr.message}`);
      if (ok === false) {
        console.log("(b) stopping: browse_getitem_budget refused (daily cap reached) — rerun tomorrow");
        break;
      }
      calls++;
      const res = await fetch(`${EBAY_API}/buy/browse/v1/item/${encodeURIComponent(itemId)}`, {
        headers: { Authorization: `Bearer ${token}`, "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" },
      });
      const title = res.ok ? getItemTitle(await res.json().catch(() => null)) : null;
      if (!res.ok) await res.body?.cancel();
      const outcome = getItemOutcome(res.status, title);
      if (outcome === "retry") {
        console.warn(`(b) ${itemId}: http_${res.status} — left for a later run`);
        continue;
      }
      if (outcome !== "judge" || !title) {
        // 404/410 (ended) or a 200 with no title: nothing to judge — left
        // unflagged and marked done so no later run re-spends a call on it.
        if (outcome === "gone") gone++;
        else unjudgeable++;
        done.add(itemId);
        continue;
      }
      const r = judgeSalesByTitle(salesByItem.get(itemId) ?? [], new Map([[itemId, title]]), cards);
      bFlags.push(...r.flags);
      await writeTitle(admin, salesNeedingTitle(sales, itemId), title);
      judged++;
      done.add(itemId);
      await new Promise((r) => setTimeout(r, 500));
    }
  } finally {
    if (bFlags.length > 0) flaggedSales = await writeFlags(admin, bFlags);
    saveState(statePath, done);
  }
  console.log(
    `(b) getItem calls: ${calls}  ended (unflagged): ${gone}  no title (unflagged): ${unjudgeable}  judged: ${judged}  flagged sales: ${flaggedSales}`,
    JSON.stringify(histogram(bFlags)),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
