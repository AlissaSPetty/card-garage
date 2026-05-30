/**
 * Operator CLI: call market_sold_enqueue_due() on the database directly.
 *
 * Use this to force an immediate queue population — e.g. right after a tcgcsv
 * catalog ingest repopulates dashboard_hot_movers, without waiting for the
 * 30-minute pg_cron schedule to fire.
 *
 * Auth: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
 *
 * Example:
 *   cd listing-pipeline && npx tsx cli/enqueue-due-sold-comps.ts
 */

import { createClient } from "@supabase/supabase-js";
import { loadEnvFromProjectRoot } from "./load-env.ts";

loadEnvFromProjectRoot();

async function main() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url) throw new Error("Set SUPABASE_URL");
  if (!key) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY");

  const supabase = createClient(url, key);

  console.error("Calling market_sold_enqueue_due()…");
  const { data, error } = await supabase.rpc("market_sold_enqueue_due");
  if (error) {
    console.error("Error:", error.message);
    process.exit(1);
  }

  const enqueued = data as number;
  console.log(
    JSON.stringify({ ok: true, enqueuedRows: enqueued }, null, 2),
  );
  console.error(`Done. ${enqueued} new queue row(s) added.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
