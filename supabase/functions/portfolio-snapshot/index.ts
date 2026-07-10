/**
 * portfolio-snapshot — POST-10 daily portfolio value history.
 *
 * Invoked once/day by the portfolio-value-snapshot pg_cron schedule.
 * Recomputes every user's current portfolio total (same blend as POST-08's
 * usePortfolioValuation.ts: max(tcg, sold) per owned card+finish, falling
 * back to whichever is present) and upserts one row/user/day into
 * portfolio_value_snapshots. Sole writer of that table (service role,
 * bypasses RLS) — the frontend only ever reads it.
 *
 * combineUnitValueCents() and gradedUnitValueCents() below must stay in
 * sync with the identically named functions in
 * listing-admin/src/usePortfolioValuation.ts.
 *
 * Graded holdings (graded-cards plan Phase 4): user_graded_cards rows are
 * valued at their grade's graded_card_sold_summaries display price
 * (coalesce(smart, median, average)), falling back to the raw blend as a
 * floor estimate; their value lands in graded_value_cents and is included
 * in total_value_cents.
 *
 * Auth: x-cron-secret only, same pattern as alert-dispatcher.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serviceClient } from "../_shared/listing/supabase_admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";
import { primaryPriceCentsForFinish } from "../_shared/listing/tcg_finish_scope.ts";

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

type OwnedRow = {
  user_id: string;
  pokemon_card_image_id: string;
  card_type: string;
  quantity: number;
};

type CardRow = {
  id: string;
  card_number: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
};

type SoldRow = {
  pokemon_card_image_id: string;
  card_type: string;
  average_price_cents: number | null;
};

type OwnedGradedRow = {
  user_id: string;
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

  const { data: ownedData, error: ownedError } = await admin
    .from("user_collection_cards")
    .select("user_id, pokemon_card_image_id, card_type, quantity")
    .gt("quantity", 0);
  if (ownedError) return json({ ok: false, error: ownedError.message }, 500);
  const owned = (ownedData ?? []) as OwnedRow[];

  const { data: gradedOwnedData, error: gradedOwnedError } = await admin
    .from("user_graded_cards")
    .select("user_id, pokemon_card_image_id, grading_company, grade, quantity")
    .gt("quantity", 0);
  if (gradedOwnedError) return json({ ok: false, error: gradedOwnedError.message }, 500);
  const gradedOwned = (gradedOwnedData ?? []) as OwnedGradedRow[];

  if (owned.length === 0 && gradedOwned.length === 0) return json({ ok: true, users: 0 });

  const cardIds = Array.from(
    new Set([...owned, ...gradedOwned].map((r) => r.pokemon_card_image_id)),
  );

  const cardById = new Map<string, CardRow>();
  for (const batch of chunk(cardIds, 300)) {
    const { data, error } = await admin
      .from("pokemon_card_images")
      .select("id, card_number, tcgplayer_price_cents, tcgplayer_prices_by_finish")
      .in("id", batch);
    if (error) return json({ ok: false, error: error.message }, 500);
    for (const c of (data ?? []) as CardRow[]) cardById.set(c.id, c);
  }

  const soldByKey = new Map<string, number | null>();
  for (const batch of chunk(cardIds, 300)) {
    const { data, error } = await admin
      .from("market_sold_comps")
      .select("pokemon_card_image_id, card_type, average_price_cents")
      .in("pokemon_card_image_id", batch);
    if (error) return json({ ok: false, error: error.message }, 500);
    for (const s of (data ?? []) as SoldRow[]) {
      soldByKey.set(`${s.pokemon_card_image_id}::${s.card_type}`, s.average_price_cents);
    }
  }

  const gradedSummaryByKey = new Map<string, GradedSummaryRow>();
  if (gradedOwned.length > 0) {
    const gradedCardIds = Array.from(new Set(gradedOwned.map((r) => r.pokemon_card_image_id)));
    for (const batch of chunk(gradedCardIds, 300)) {
      const { data, error } = await admin
        .from("graded_card_sold_summaries")
        .select(
          "pokemon_card_image_id, grading_company, grade, smart_price_cents, median_price_cents, average_price_cents",
        )
        .in("pokemon_card_image_id", batch);
      if (error) return json({ ok: false, error: error.message }, 500);
      for (const g of (data ?? []) as GradedSummaryRow[]) {
        gradedSummaryByKey.set(
          `${g.pokemon_card_image_id}::${g.grading_company}::${g.grade}`,
          g,
        );
      }
    }
  }

  const totalsByUser = new Map<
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
    const isSealed = !card.card_number || card.card_number.trim() === "";
    const tcgUnitCents = isSealed
      ? card.tcgplayer_price_cents
      : primaryPriceCentsForFinish(card, row.card_type as "Normal" | "Holo" | "Reverse Holo");
    const soldUnitCents =
      soldByKey.get(`${row.pokemon_card_image_id}::${row.card_type}`) ?? null;
    const unitValueCents = combineUnitValueCents(tcgUnitCents, soldUnitCents);
    const lineTotalCents = (unitValueCents ?? 0) * row.quantity;

    const totals = totalsByUser.get(row.user_id) ?? {
      totalValueCents: 0,
      singlesValueCents: 0,
      sealedValueCents: 0,
      gradedValueCents: 0,
    };
    totals.totalValueCents += lineTotalCents;
    if (isSealed) totals.sealedValueCents += lineTotalCents;
    else totals.singlesValueCents += lineTotalCents;
    totalsByUser.set(row.user_id, totals);
  }

  // Graded holdings: summary display price (coalesce(smart, median, average)),
  // raw-blend floor when the grade has no summary. Raw sold fallback uses the
  // card's highest finish sold average — mirrors usePortfolioValuation.ts.
  const maxSoldByCard = new Map<string, number>();
  for (const [key, cents] of soldByKey) {
    if (cents == null) continue;
    const cardId = key.split("::")[0];
    const prev = maxSoldByCard.get(cardId);
    if (prev == null || cents > prev) maxSoldByCard.set(cardId, cents);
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
    const totals = totalsByUser.get(row.user_id) ?? {
      totalValueCents: 0,
      singlesValueCents: 0,
      sealedValueCents: 0,
      gradedValueCents: 0,
    };
    totals.totalValueCents += lineTotalCents;
    totals.gradedValueCents += lineTotalCents;
    totalsByUser.set(row.user_id, totals);
  }

  const snapshotDate = new Date().toISOString().slice(0, 10);
  const rows = Array.from(totalsByUser.entries()).map(([user_id, t]) => ({
    user_id,
    snapshot_date: snapshotDate,
    total_value_cents: Math.round(t.totalValueCents),
    singles_value_cents: Math.round(t.singlesValueCents),
    sealed_value_cents: Math.round(t.sealedValueCents),
    graded_value_cents: Math.round(t.gradedValueCents),
  }));

  for (const batch of chunk(rows, 500)) {
    const { error } = await admin
      .from("portfolio_value_snapshots")
      .upsert(batch, { onConflict: "user_id,snapshot_date" });
    if (error) return json({ ok: false, error: error.message }, 500);
  }

  return json({ ok: true, users: rows.length });
});
