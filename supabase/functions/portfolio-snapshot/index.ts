/**
 * portfolio-snapshot — POST-10 daily portfolio value history.
 *
 * Invoked once/day by the portfolio-value-snapshot pg_cron schedule.
 * Recomputes every COLLECTION's current portfolio total (same blend as
 * POST-08's usePortfolioValuation.ts: max(tcg, sold) per owned card+finish,
 * falling back to whichever is present, EXCEPT an asking-sourced comp
 * (`browse_estimate`) or a cheap-inflated PPT comp is capped at TCG so it
 * can't inflate the total) and
 * upserts one row/collection/day into portfolio_value_snapshots. Sole writer of
 * that table (service role, bypasses RLS) — the frontend only ever reads it.
 *
 * **Collection-scoped since 20261040000000 (collaborative binders).** The table
 * was keyed (user_id, snapshot_date) when a user had exactly one collection;
 * it is now (collection_id, snapshot_date), so a user with a personal
 * collection and three binders gets four rows/day instead of one blended one,
 * and a binder's history follows it through an ownership transfer. The item
 * tables have carried a NOT NULL collection_id since 20260611090000 /
 * 20260726000000, so this is a change of GROUPING KEY only — the reads below
 * still make one paginated pass over all owned rows and bucket them in memory
 * rather than issuing a query per collection (which would be an N+1 over a
 * population that only grows).
 *
 * Consequence, unchanged in kind from the per-user behaviour it replaces: a
 * collection holding nothing produces no row for the day, so an emptied binder's
 * chart ends rather than plotting a zero. Same as an emptied account before.
 *
 * combineUnitValueCents(), blendUnitValueCents() and gradedUnitValueCents()
 * below must stay in sync with the identically named functions in
 * listing-admin/src/usePortfolioValuation.ts; the cap predicate
 * (soldCompCappedAtTcg → isAskingSource) is imported from
 * _shared/listing/sold_comp_cap.ts, the parity-tested copy of the ones in
 * listing-admin/src/soldCompSource.ts. If the live blend and this one diverge,
 * the value-history chart stops describing the total above it.
 *
 * Graded holdings (graded-cards plan Phase 4): user_graded_cards rows are
 * valued at their grade's graded_card_sold_summaries display price
 * (coalesce(smart, median, average)), falling back to the raw blend as a
 * floor estimate; their value lands in graded_value_cents and is included
 * in total_value_cents.
 *
 * **Pagination (remediation Phase 9, 2026-07-14):** every read here —
 * including every `.in(cardIds)` batch lookup — now pages with `.range()` at
 * PAGE_SIZE, ordered by `id` for a stable cursor. PostgREST caps any single
 * response at its `max_rows` setting (1,000); this table IS the permanent
 * portfolio-value history, so a silent truncation here corrupts data that
 * can never be recomputed after the fact. A query that errors mid-page logs
 * to `errors` and stops paging *that* query rather than 500-ing the whole
 * run (skip-and-log) — one bad page shouldn't sacrifice every other
 * collection's snapshot; pg_cron won't retry until tomorrow. The response
 * reports `{ ok, collections, rowsRead, written, errors }`; only a 500 when
 * NOTHING could be written despite errors (see the end of the handler).
 *
 * Auth: x-cron-secret only, same pattern as alert-dispatcher.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";
import { primaryPriceCentsForFinish } from "../_shared/listing/tcg_finish_scope.ts";
import { soldCompCappedAtTcg } from "../_shared/listing/sold_comp_cap.ts";
import { isSingleCard } from "../_shared/listing/catalog_kind.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function authOk(req: Request): boolean {
  const cron = Deno.env.get("LISTING_CRON_SECRET");
  if (!cron) return false;
  if (req.headers.get("x-cron-secret") === cron) return true;
  const auth = req.headers.get("Authorization");
  return (auth?.startsWith("Bearer ") && auth.slice(7) === cron) || false;
}

/** max(tcg, sold) with fallback to whichever is present; null when both missing. */
function combineUnitValueCents(
  tcgCents: number | null,
  soldCents: number | null,
): number | null {
  if (tcgCents == null) return soldCents;
  if (soldCents == null) return tcgCents;
  return Math.max(tcgCents, soldCents);
}

/**
 * Portfolio blend — sync copy of blendUnitValueCents() in
 * listing-admin/src/usePortfolioValuation.ts: the higher of TCG and sold,
 * except an asking-sourced (browse_estimate) comp is capped at TCG so it
 * can't inflate the total. Keeps the daily snapshot equal to the live hero total.
 */
function blendUnitValueCents(
  tcgCents: number | null,
  soldCents: number | null,
  soldSource: string | null,
): number | null {
  const combined = combineUnitValueCents(tcgCents, soldCents);
  if (combined == null) return null;
  if (soldCents != null && tcgCents != null && soldCompCappedAtTcg(soldSource, soldCents, tcgCents)) {
    return Math.min(combined, tcgCents);
  }
  return combined;
}

/**
 * Graded unit value — sync copy of gradedUnitValueCents() in
 * listing-admin/src/usePortfolioValuation.ts (same contract as the
 * combineUnitValueCents duplication above).
 */
function gradedUnitValueCents(
  summaryDisplayCents: number | null,
  rawTcgCents: number | null,
  rawSoldCents: number | null,
): number | null {
  if (summaryDisplayCents != null) return summaryDisplayCents;
  return combineUnitValueCents(rawTcgCents, rawSoldCents);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const PAGE_SIZE = 1000;

type PagedFetcher<T> = (
  from: number,
  to: number,
) => Promise<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Pages a query with `.range()` until a short page, ordered by `id` for a
 * stable cursor (same pattern as listing-admin/src/useCollection.ts's
 * fetchUserCollection). On a page error, logs to `errors` and stops paging
 * this query — whatever rows were already collected are kept (skip-and-log,
 * not abort-the-run).
 */
async function fetchAllPaged<T>(
  label: string,
  errors: string[],
  runPage: PagedFetcher<T>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await runPage(from, to);
    if (error) {
      errors.push(`${label} range(${from},${to}): ${error.message}`);
      break;
    }
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

type OwnedRow = {
  collection_id: string;
  pokemon_card_image_id: string;
  card_type: string;
  quantity: number;
};

type CardRow = {
  id: string;
  card_number: string | null;
  /** rarity + name drive isSingleCard() (20261116000000) — must be selected. */
  rarity: string | null;
  name: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
};

type SoldRow = {
  pokemon_card_image_id: string;
  card_type: string;
  average_price_cents: number | null;
  source: string | null;
};

type OwnedGradedRow = {
  collection_id: string;
  pokemon_card_image_id: string;
  grading_company: string;
  grade: string;
  quantity: number;
};

type GradedSummaryRow = {
  pokemon_card_image_id: string;
  grading_company: string;
  grade: string;
  smart_price_cents: number | null;
  median_price_cents: number | null;
  average_price_cents: number | null;
};

Deno.serve(async (req) => {
  const maintenance = maintenanceGate(req, cors);
  if (maintenance) return maintenance;
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!authOk(req)) return json({ error: "Unauthorized" }, 401);

  const admin = serviceClient();
  const errors: string[] = [];

  const owned = await fetchAllPaged<OwnedRow>(
    "user_collection_cards",
    errors,
    (from, to) =>
      admin
        .from("user_collection_cards")
        .select("collection_id, pokemon_card_image_id, card_type, quantity")
        .gt("quantity", 0)
        .order("id", { ascending: true })
        .range(from, to),
  );

  const gradedOwned = await fetchAllPaged<OwnedGradedRow>(
    "user_graded_cards",
    errors,
    (from, to) =>
      admin
        .from("user_graded_cards")
        .select("collection_id, pokemon_card_image_id, grading_company, grade, quantity")
        .gt("quantity", 0)
        .order("id", { ascending: true })
        .range(from, to),
  );

  if (owned.length === 0 && gradedOwned.length === 0) {
    if (errors.length > 0) {
      return json({ ok: false, collections: 0, rowsRead: 0, written: 0, errors }, 500);
    }
    return json({ ok: true, collections: 0, rowsRead: 0, written: 0, errors: [] });
  }

  const cardIds = Array.from(
    new Set([...owned, ...gradedOwned].map((r) => r.pokemon_card_image_id)),
  );

  const cardById = new Map<string, CardRow>();
  let cardRowsRead = 0;
  for (const batch of chunk(cardIds, 300)) {
    const rows = await fetchAllPaged<CardRow>(
      "pokemon_card_images",
      errors,
      (from, to) =>
        admin
          .from("pokemon_card_images")
          .select("id, card_number, rarity, name, tcgplayer_price_cents, tcgplayer_prices_by_finish")
          .in("id", batch)
          .order("id", { ascending: true })
          .range(from, to),
    );
    cardRowsRead += rows.length;
    for (const c of rows) cardById.set(c.id, c);
  }

  const soldByKey = new Map<string, { cents: number | null; source: string | null }>();
  let soldRowsRead = 0;
  for (const batch of chunk(cardIds, 300)) {
    const rows = await fetchAllPaged<SoldRow>(
      "market_sold_comps",
      errors,
      (from, to) =>
        admin
          .from("market_sold_comps")
          .select("pokemon_card_image_id, card_type, average_price_cents, source")
          .in("pokemon_card_image_id", batch)
          .order("id", { ascending: true })
          .range(from, to),
    );
    soldRowsRead += rows.length;
    for (const s of rows) {
      soldByKey.set(`${s.pokemon_card_image_id}::${s.card_type}`, {
        cents: s.average_price_cents,
        source: s.source,
      });
    }
  }

  const gradedSummaryByKey = new Map<string, GradedSummaryRow>();
  let gradedSummaryRowsRead = 0;
  if (gradedOwned.length > 0) {
    const gradedCardIds = Array.from(new Set(gradedOwned.map((r) => r.pokemon_card_image_id)));
    for (const batch of chunk(gradedCardIds, 300)) {
      const rows = await fetchAllPaged<GradedSummaryRow>(
        "graded_card_sold_summaries",
        errors,
        (from, to) =>
          admin
            .from("graded_card_sold_summaries")
            .select(
              "pokemon_card_image_id, grading_company, grade, smart_price_cents, median_price_cents, average_price_cents",
            )
            .in("pokemon_card_image_id", batch)
            .order("id", { ascending: true })
            .range(from, to),
      );
      gradedSummaryRowsRead += rows.length;
      for (const g of rows) {
        gradedSummaryByKey.set(
          `${g.pokemon_card_image_id}::${g.grading_company}::${g.grade}`,
          g,
        );
      }
    }
  }

  // Keyed by collection_id (20261040000000). Both item tables carry a NOT NULL
  // collection_id whose composite FK guarantees it names a real collection, so
  // every row buckets — there is no "unattributed" case to handle.
  const totalsByCollection = new Map<
    string,
    {
      totalValueCents: number;
      singlesValueCents: number;
      sealedValueCents: number;
      gradedValueCents: number;
    }
  >();
  for (const row of owned) {
    const card = cardById.get(row.pokemon_card_image_id);
    if (!card) continue;
    // Not "blank card_number": an unnumbered single (Victory Medal, Jumbo
    // promo) is a card, valued per finish and bucketed as a single — same as
    // usePortfolioValuation.ts (`!isSingleCard(card)`, catalog_kind.ts).
    const isSealed = !isSingleCard(card);
    const tcgUnitCents = isSealed
      ? card.tcgplayer_price_cents
      : primaryPriceCentsForFinish(card, row.card_type as "Normal" | "Holo" | "Reverse Holo");
    const sold = soldByKey.get(`${row.pokemon_card_image_id}::${row.card_type}`);
    const soldUnitCents = sold?.cents ?? null;
    const unitValueCents = blendUnitValueCents(tcgUnitCents, soldUnitCents, sold?.source ?? null);
    const lineTotalCents = (unitValueCents ?? 0) * row.quantity;

    const totals = totalsByCollection.get(row.collection_id) ?? {
      totalValueCents: 0,
      singlesValueCents: 0,
      sealedValueCents: 0,
      gradedValueCents: 0,
    };
    totals.totalValueCents += lineTotalCents;
    if (isSealed) totals.sealedValueCents += lineTotalCents;
    else totals.singlesValueCents += lineTotalCents;
    totalsByCollection.set(row.collection_id, totals);
  }

  // Graded holdings: summary display price (coalesce(smart, median, average)),
  // raw-blend floor when the grade has no summary. Raw sold fallback uses the
  // card's highest finish sold average — mirrors usePortfolioValuation.ts.
  const maxSoldByCard = new Map<string, number>();
  for (const [key, val] of soldByKey) {
    if (val.cents == null) continue;
    const cardId = key.split("::")[0];
    const prev = maxSoldByCard.get(cardId);
    if (prev == null || val.cents > prev) maxSoldByCard.set(cardId, val.cents);
  }
  for (const row of gradedOwned) {
    const card = cardById.get(row.pokemon_card_image_id);
    if (!card) continue;
    const summary = gradedSummaryByKey.get(
      `${row.pokemon_card_image_id}::${row.grading_company}::${row.grade}`,
    );
    const displayCents = summary
      ? summary.smart_price_cents ?? summary.median_price_cents ?? summary.average_price_cents
      : null;
    const unitValueCents = gradedUnitValueCents(
      displayCents,
      card.tcgplayer_price_cents,
      maxSoldByCard.get(row.pokemon_card_image_id) ?? null,
    );
    const lineTotalCents = (unitValueCents ?? 0) * row.quantity;
    const totals = totalsByCollection.get(row.collection_id) ?? {
      totalValueCents: 0,
      singlesValueCents: 0,
      sealedValueCents: 0,
      gradedValueCents: 0,
    };
    totals.totalValueCents += lineTotalCents;
    totals.gradedValueCents += lineTotalCents;
    totalsByCollection.set(row.collection_id, totals);
  }

  const snapshotDate = new Date().toISOString().slice(0, 10);
  const rows = Array.from(totalsByCollection.entries()).map(([collection_id, t]) => ({
    collection_id,
    snapshot_date: snapshotDate,
    total_value_cents: Math.round(t.totalValueCents),
    singles_value_cents: Math.round(t.singlesValueCents),
    sealed_value_cents: Math.round(t.sealedValueCents),
    graded_value_cents: Math.round(t.gradedValueCents),
  }));

  let written = 0;
  for (const batch of chunk(rows, 500)) {
    const { error } = await admin
      .from("portfolio_value_snapshots")
      .upsert(batch, { onConflict: "collection_id,snapshot_date" });
    if (error) {
      errors.push(`portfolio_value_snapshots upsert (batch of ${batch.length}): ${error.message}`);
      continue;
    }
    written += batch.length;
  }

  const rowsRead =
    owned.length + gradedOwned.length + cardRowsRead + soldRowsRead + gradedSummaryRowsRead;

  // Only 500 when literally nothing was written despite having work to do —
  // an upstream read/write error should skip-and-log, not sacrifice every
  // other collection's snapshot for the day. pg_cron won't retry until tomorrow.
  if (written === 0 && errors.length > 0) {
    return json({ ok: false, collections: 0, rowsRead, written: 0, errors }, 500);
  }

  return json({ ok: true, collections: written, rowsRead, written, errors });
});
