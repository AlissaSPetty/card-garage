/**
 * Operator CLI: force-enqueue every card+finish in a set for sold-comp
 * refresh, at a priority above even Hot 24 (priority 76-99), so a
 * newly-released hot set gets sold data before it would naturally earn a
 * spot in dashboard_hot_movers (which needs a measurable price delta —
 * something a same-day release doesn't have yet).
 *
 * Bypasses the hot-mover gate directly (unlike market_sold_enqueue) and
 * overrides market_sold_force_enqueue's hardcoded priority 50 by writing
 * to market_sold_finish_queue directly with the service role.
 *
 * Auth: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
 *
 * Example:
 *   cd listing-pipeline && npx tsx cli/force-enqueue-set-sold-comps.ts "ME05: Pitch Black"
 */

import { createClient } from "@supabase/supabase-js";
import { loadEnvFromProjectRoot } from "./load-env.ts";

loadEnvFromProjectRoot();

const FRONT_OF_QUEUE_PRIORITY = 200;

async function main() {
  const cardSet = process.argv[2];
  if (!cardSet) {
    console.error("Usage: npx tsx cli/force-enqueue-set-sold-comps.ts \"<card_set>\"");
    process.exit(1);
  }

  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url) throw new Error("Set SUPABASE_URL");
  if (!key) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY");
  const supabase = createClient(url, key);

  const { data: cards, error: cardsError } = await supabase
    .from("pokemon_card_images")
    .select("id, card_number")
    .eq("card_set", cardSet);
  if (cardsError) throw cardsError;
  if (!cards || cards.length === 0) {
    console.error(`No cards found for card_set = ${JSON.stringify(cardSet)}`);
    process.exit(1);
  }

  // Sealed products (null/blank card_number) can never be served by any sold
  // source, so a BEFORE INSERT trigger on market_sold_finish_queue silently
  // drops them (migration 20260919000000). Filtering here too is deliberate
  // duplication of that predicate — without it this CLI would report
  // queueRowsWritten: 14 having written 0, and an operator tool must not lie
  // about what it did. Filtered client-side rather than in the query so the
  // skipped count covers nulls and blanks alike (PostgREST can't express
  // `btrim(...) <> ''` cleanly). Mirrors isSealedProduct() in
  // supabase/functions/_shared/listing/market_comps.ts — not imported, since
  // nothing under listing-pipeline/ reaches into the edge-function tree.
  const servable = cards.filter((c) => (c.card_number ?? "").trim() !== "");
  const sealedSkipped = cards.length - servable.length;
  console.error(
    `Found ${servable.length} card(s) in "${cardSet}"` +
      (sealedSkipped > 0 ? ` (skipped ${sealedSkipped} sealed product(s)).` : "."),
  );
  if (servable.length === 0) {
    console.error("Every matching row is a sealed product — nothing to enqueue.");
    process.exit(1);
  }

  const rows: { pokemon_card_image_id: string; card_type: string; priority: number; enqueued_at: string }[] = [];
  const now = new Date().toISOString();

  for (const card of servable) {
    const { data: finishes, error: finishError } = await supabase.rpc(
      "tcgplayer_active_finishes",
      { p_card_id: card.id },
    );
    if (finishError) throw finishError;
    for (const finish of (finishes as string[]) ?? []) {
      rows.push({
        pokemon_card_image_id: card.id,
        card_type: finish,
        priority: FRONT_OF_QUEUE_PRIORITY,
        enqueued_at: now,
      });
    }
  }

  console.error(`Upserting ${rows.length} card+finish queue row(s) at priority ${FRONT_OF_QUEUE_PRIORITY}…`);

  const batchSize = 500;
  let written = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    const { error } = await supabase
      .from("market_sold_finish_queue")
      .upsert(batch, { onConflict: "pokemon_card_image_id,card_type" });
    if (error) throw error;
    written += batch.length;
  }

  console.log(
    JSON.stringify(
      { ok: true, cards: servable.length, sealedSkipped, queueRowsWritten: written },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
