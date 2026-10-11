/**
 * Recompute the two derived match-quality flags on
 * `public.pokemon_card_pricecharting_id` with TODAY's matcher helpers.
 *
 * Why (data-audit PR 4, docs/DATA_AUDIT_FIX_PLAN.md): the mapping table is
 * resolve-once, so a flag is computed at search time and never again. Two
 * helper changes left the stored flags stale:
 *   * console_name_mismatch — the 2026-09-16 era-prefix fix to
 *     consoleNameMatchesCardSet() ("SV08: Surging Sparks" == "Pokemon Surging
 *     Sparks"); rows resolved before it still carry the old, ~83%-noisy flag.
 *   * card_number_mismatch — the column was added 2026-09-10 and defaulted to
 *     false on every row resolved before then; and data-audit PR 8
 *     (2026-10-11) normalized the comparison (cardNumbersEquivalent: leading
 *     zeros, letter suffixes, optional promo prefixes; a digit-less "#XY-P" is
 *     no number), which clears format-only mismatches. Run --apply after the
 *     20261079000000 migration lands: market_deal_finder's PriceCharting
 *     low-side exemption reads this stored flag.
 *
 * It calls the EXPORTED PURE HELPERS from the Edge module (the same import the
 * Jest tests use) — never a SQL re-implementation, which would be a second copy
 * to keep in sync:
 *   console_name_mismatch = !consoleNameMatchesCardSet(console_name, card_set)
 *   card_number_mismatch  = !cardNumberMatchesProductName(matched_name, card_number)
 * exactly as tryPriceChartingSoldFallback() computes them at resolve time.
 *
 * Scope: mapped rows only (pricecharting_id not null). Writes ONLY those two
 * columns of pokemon_card_pricecharting_id (no single-writer invariant on that
 * table); market_sold_comps is never touched. low_confidence is NOT recomputed
 * — it depends on the second search hit, which is not stored.
 *
 * It also REPORTS (never writes) how many mapped rows point at a product whose
 * console-name is not the expected game (priceChartingGameMatches) and how many
 * have no console-name at all — the population the 20261075000000 cleanup and
 * the matcher's wrong-game guard address.
 *
 * Usage (DRY RUN by default — read-only, prints before/after counts):
 *   cd listing-pipeline
 *   npm run recompute-pricecharting-flags
 *   npm run recompute-pricecharting-flags -- --apply
 *
 * Env (nearest .env; real env vars win — set them inline to target the LOCAL
 * stack, since the default .env may point at PROD):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *
 * Idempotent: a second --apply run finds nothing to change. Operator-run, on
 * demand; never a cron (invariant #3).
 */

import { createClient } from "@supabase/supabase-js";
import * as pcNamespace from "../../supabase/functions/_shared/listing/pokemon_price_charting.ts";
import type { PriceChartingGame } from "../../supabase/functions/_shared/listing/pokemon_price_charting.ts";
import { loadEnvFromProjectRoot } from "./load-env.ts";

// The Edge module lives outside this ESM package (no "type": "module" above
// supabase/functions/), so tsx loads it as CommonJS and Node's named-export
// detection does not see its exports. The namespace's `default` is the real
// module.exports in that case; fall back to the namespace itself when it is
// loaded as ESM. Same helpers either way — this is interop, not a copy.
const pc = ((pcNamespace as unknown as { default?: typeof pcNamespace }).default ??
  pcNamespace) as typeof pcNamespace;
const { cardNumberMatchesProductName, consoleNameMatchesCardSet, priceChartingGameMatches } = pc;

loadEnvFromProjectRoot();

const PAGE = 1000;
const UPDATE_CHUNK = 120; // ids per .in() — keeps the PostgREST URL short
const EXPECTED_GAME: PriceChartingGame = "pokemon";

type MapRow = {
  pokemon_card_image_id: string;
  console_name: string | null;
  matched_name: string | null;
  console_name_mismatch: boolean;
  card_number_mismatch: boolean;
  pokemon_card_images: { card_set: string | null; card_number: string | null } | null;
};

export type FlagRecompute = {
  id: string;
  before: { console: boolean; number: boolean };
  after: { console: boolean; number: boolean };
};

/** Pure: today's flags for one mapping row. Exported for reuse/tests. */
export function recomputeFlags(row: {
  console_name: string | null;
  matched_name: string | null;
  card_set: string | null;
  card_number: string | null;
}): { console: boolean; number: boolean } {
  return {
    console: !consoleNameMatchesCardSet(row.console_name, row.card_set),
    number: !cardNumberMatchesProductName(row.matched_name, row.card_number),
  };
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
    process.exit(1);
  }
  console.log(`target: ${new URL(url).host}  mode: ${apply ? "APPLY" : "dry run"}`);

  const admin = createClient(url, key, { auth: { persistSession: false } });

  // ---- read every mapped row, paginated on the PK (a total order) ----------
  const rows: MapRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("pokemon_card_pricecharting_id")
      .select(
        "pokemon_card_image_id, console_name, matched_name, console_name_mismatch, card_number_mismatch, pokemon_card_images(card_set, card_number)",
      )
      .not("pricecharting_id", "is", null)
      .order("pokemon_card_image_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`read failed at offset ${from}: ${error.message}`);
    const page = (data ?? []) as unknown as MapRow[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }

  const results: FlagRecompute[] = rows.map((r) => ({
    id: r.pokemon_card_image_id,
    before: { console: r.console_name_mismatch, number: r.card_number_mismatch },
    after: recomputeFlags({
      console_name: r.console_name,
      matched_name: r.matched_name,
      card_set: r.pokemon_card_images?.card_set ?? null,
      card_number: r.pokemon_card_images?.card_number ?? null,
    }),
  }));

  const count = (pred: (r: FlagRecompute) => boolean) => results.filter(pred).length;
  const changed = results.filter(
    (r) => r.before.console !== r.after.console || r.before.number !== r.after.number,
  );
  const noConsole = rows.filter((r) => !r.console_name?.trim()).length;
  const wrongGame = rows.filter(
    (r) => r.console_name?.trim() && !priceChartingGameMatches(r.console_name, EXPECTED_GAME),
  ).length;

  console.log(`mapped rows:                 ${results.length}`);
  console.log(
    `console_name_mismatch:       before ${count((r) => r.before.console)}  ->  after ${
      count((r) => r.after.console)
    }   (true->false ${count((r) => r.before.console && !r.after.console)}, false->true ${
      count((r) => !r.before.console && r.after.console)
    })`,
  );
  console.log(
    `card_number_mismatch:        before ${count((r) => r.before.number)}  ->  after ${
      count((r) => r.after.number)
    }   (true->false ${count((r) => r.before.number && !r.after.number)}, false->true ${
      count((r) => !r.before.number && r.after.number)
    })`,
  );
  console.log(`rows to update:              ${changed.length}`);
  console.log(`(report only) wrong-game console_name (not ${EXPECTED_GAME}): ${wrongGame}`);
  console.log(`(report only) no console_name stored:                    ${noConsole}`);

  if (!apply) {
    console.log("dry run — nothing written. Re-run with --apply to write.");
    return;
  }

  // ---- write: group by the target flag pair, update in id chunks ----------
  const groups = new Map<string, { console: boolean; number: boolean; ids: string[] }>();
  for (const r of changed) {
    const k = `${r.after.console}|${r.after.number}`;
    const g = groups.get(k) ?? { ...r.after, ids: [] };
    g.ids.push(r.id);
    groups.set(k, g);
  }
  let written = 0;
  for (const g of groups.values()) {
    for (let i = 0; i < g.ids.length; i += UPDATE_CHUNK) {
      const ids = g.ids.slice(i, i + UPDATE_CHUNK);
      const { error } = await admin
        .from("pokemon_card_pricecharting_id")
        .update({ console_name_mismatch: g.console, card_number_mismatch: g.number })
        .in("pokemon_card_image_id", ids);
      if (error) throw new Error(`update failed: ${error.message}`);
      written += ids.length;
    }
  }
  console.log(`updated ${written} rows.`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
