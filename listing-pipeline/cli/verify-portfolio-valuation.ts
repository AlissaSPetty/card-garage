/**
 * POST-08 end-to-end smoke test: seeds a temp user + collection + sold comp
 * against a real Supabase instance, then reads everything back exactly the
 * way `listing-admin/src/usePortfolioValuation.ts` does (signed-in client,
 * RLS-scoped queries — not the service role) and asserts the blended
 * valuation math. Cleans up after itself either way.
 *
 * Unlike the Jest DB-integration test (`__tests__/integration/portfolioValuation.integration.test.ts`),
 * this is a standalone runnable script — no test framework, just asserts and
 * a process exit code. Use it for a quick manual "did I break this" check
 * against local or a scratch Supabase project.
 *
 * Auth: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY + SUPABASE_ANON_KEY
 *
 * Example (local Supabase):
 *   cd listing-pipeline && npx tsx cli/verify-portfolio-valuation.ts
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loadEnvFromProjectRoot } from "./load-env.ts";

loadEnvFromProjectRoot();

/** Local copy of usePortfolioValuation.ts's combineUnitValueCents(). */
function combineUnitValueCents(tcgCents: number | null, soldCents: number | null): number | null {
  if (tcgCents == null) return soldCents;
  if (soldCents == null) return tcgCents;
  return Math.max(tcgCents, soldCents);
}

/** Local copy of usePortfolioValuation.ts's gradedUnitValueCents() (cents only). */
function gradedUnitValueCents(
  summaryDisplayCents: number | null,
  rawTcgCents: number | null,
  rawSoldCents: number | null,
): number | null {
  if (summaryDisplayCents != null) return summaryDisplayCents;
  return combineUnitValueCents(rawTcgCents, rawSoldCents);
}

let failures = 0;
function check(label: string, condition: boolean): void {
  if (condition) {
    console.log(`  ok — ${label}`);
  } else {
    failures += 1;
    console.error(`  FAIL — ${label}`);
  }
}

async function main() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url) throw new Error("Set SUPABASE_URL");
  if (!serviceRoleKey) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY");
  if (!anonKey) throw new Error("Set SUPABASE_ANON_KEY");

  const admin = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const email = `portfolio-val-smoke-${Date.now()}@example.com`;
  const password = "smoke-test-password-not-used";
  let userId: string | null = null;
  let singleCardId: string | null = null;
  let sealedProductId: string | null = null;

  try {
    console.log("Seeding test user + catalog rows…");
    const { data: userData, error: userErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (userErr) throw userErr;
    userId = userData.user!.id;

    const { data: cardRow, error: cardErr } = await admin
      .from("pokemon_card_images")
      .insert({
        name: "Portfolio Valuation Smoke Card",
        card_number: "SMK-001",
        series: "Smoke Test Series",
        card_set: "Smoke Test Set",
        tcgplayer_product_id: 930000000 + Math.floor(Math.random() * 1000000),
        tcgplayer_price_cents: 1000,
        tcgplayer_prices_by_finish: {
          Holofoil: { market_cents: 3000, low_cents: 2500, high_cents: 3500, direct_cents: null },
        },
      })
      .select("id")
      .single();
    if (cardErr) throw cardErr;
    singleCardId = cardRow!.id;

    const { data: sealedRow, error: sealedErr } = await admin
      .from("pokemon_card_images")
      .insert({
        name: "Portfolio Valuation Smoke Booster Box",
        card_number: null,
        series: "Smoke Test Series",
        card_set: "Smoke Test Set",
        tcgplayer_product_id: 940000000 + Math.floor(Math.random() * 1000000),
        tcgplayer_price_cents: 9000,
      })
      .select("id")
      .single();
    if (sealedErr) throw sealedErr;
    sealedProductId = sealedRow!.id;

    const { data: collection, error: collectionErr } = await admin
      .from("user_collections")
      .insert({ user_id: userId })
      .select("id")
      .single();
    if (collectionErr) throw collectionErr;

    const { error: singleQtyErr } = await admin.from("user_collection_cards").insert({
      collection_id: collection!.id,
      user_id: userId,
      pokemon_card_image_id: singleCardId,
      card_type: "Holo",
      quantity: 2,
    });
    if (singleQtyErr) throw singleQtyErr;

    const { error: sealedQtyErr } = await admin.from("user_collection_cards").insert({
      collection_id: collection!.id,
      user_id: userId,
      pokemon_card_image_id: sealedProductId,
      card_type: "Normal",
      quantity: 1,
    });
    if (sealedQtyErr) throw sealedQtyErr;

    console.log("Reading back as the signed-in owner (RLS-scoped, same path the frontend uses)…");
    const owner: SupabaseClient = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: signInErr } = await owner.auth.signInWithPassword({ email, password });
    if (signInErr) throw signInErr;

    const { data: quantities, error: qtyErr } = await owner
      .from("user_collection_cards")
      .select("pokemon_card_image_id, card_type, quantity");
    if (qtyErr) throw qtyErr;
    check("owner sees exactly 2 collection rows", (quantities ?? []).length === 2);

    const ownedIds = [singleCardId, sealedProductId];
    const { data: cards, error: cardsErr } = await owner
      .from("pokemon_card_images")
      .select("id, card_number, tcgplayer_price_cents, tcgplayer_prices_by_finish")
      .in("id", ownedIds);
    if (cardsErr) throw cardsErr;
    const single = (cards ?? []).find((c) => c.id === singleCardId);
    const sealed = (cards ?? []).find((c) => c.id === sealedProductId);
    check("both owned cards are readable", Boolean(single) && Boolean(sealed));

    const holoTcgCents =
      (single?.tcgplayer_prices_by_finish as Record<string, { market_cents: number }> | null)?.Holofoil
        ?.market_cents ?? null;
    check("Holo finish resolves to its own market price (3000), not the Normal fallback (1000)", holoTcgCents === 3000);

    console.log("Case 1: no sold comp yet — unit value falls back to TCG market price.");
    const beforeSold = combineUnitValueCents(holoTcgCents, null);
    check("Holo unit value == 3000 (TCG-only)", beforeSold === 3000);
    check("sealed unit value == 9000 (TCG-only)", combineUnitValueCents(sealed?.tcgplayer_price_cents ?? null, null) === 9000);

    console.log("Writing a market_sold_comps row above TCG price, then re-reading as the owner…");
    const { error: soldInsertErr } = await admin.from("market_sold_comps").insert({
      pokemon_card_image_id: singleCardId,
      card_type: "Holo",
      rss_title: "Portfolio Valuation Smoke Card - Holo",
      average_price_cents: 4200,
      sample_size: 6,
      source: "observed",
    });
    if (soldInsertErr) throw soldInsertErr;

    const { data: soldRows, error: soldReadErr } = await owner
      .from("market_sold_comps")
      .select("pokemon_card_image_id, card_type, average_price_cents")
      .in("pokemon_card_image_id", ownedIds);
    if (soldReadErr) throw soldReadErr;
    check("owner can read the sold comp for their card", (soldRows ?? []).length === 1);

    const soldCents = soldRows?.[0]?.average_price_cents ?? null;
    console.log("Case 2: sold average (4200) beats TCG market price (3000) — blend takes the higher value.");
    const afterSold = combineUnitValueCents(holoTcgCents, soldCents);
    check("Holo unit value == 4200 (sold wins)", afterSold === 4200);
    check("line total for qty 2 == 8400", (afterSold ?? 0) * 2 === 8400);

    console.log("Case 3 (graded-cards Phase 4): a PSA 10 holding valued at its summary smart price.");
    const { error: gradedSumErr } = await admin.from("graded_card_sold_summaries").insert({
      pokemon_card_image_id: singleCardId,
      grading_company: "PSA",
      grade: "10",
      sale_count: 12,
      average_price_cents: 47000,
      median_price_cents: 46800,
      smart_price_cents: 64000,
      smart_price_confidence: "high",
    });
    if (gradedSumErr) throw gradedSumErr;

    const { data: gradedQty, error: gradedAdjErr } = await owner.rpc(
      "graded_collection_adjust_quantity",
      { p_card_id: singleCardId, p_company: "PSA", p_grade: "10", p_delta: 1 },
    );
    if (gradedAdjErr) throw gradedAdjErr;
    check("graded_collection_adjust_quantity returns 1 on first increment", gradedQty === 1);

    const { data: gradedSummaries, error: gradedReadErr } = await owner
      .from("graded_card_sold_summaries")
      .select("grading_company, grade, smart_price_cents, median_price_cents, average_price_cents")
      .eq("pokemon_card_image_id", singleCardId);
    if (gradedReadErr) throw gradedReadErr;
    const psa10 = (gradedSummaries ?? []).find((g) => g.grading_company === "PSA" && g.grade === "10");
    const gradedDisplay = psa10
      ? psa10.smart_price_cents ?? psa10.median_price_cents ?? psa10.average_price_cents
      : null;
    check(
      "PSA 10 holding values at the summary smart price (64000), not the raw blend (4200)",
      gradedUnitValueCents(gradedDisplay, holoTcgCents, soldCents) === 64000,
    );
    check(
      "a grade with no summary falls back to the raw blend (4200)",
      gradedUnitValueCents(null, holoTcgCents, soldCents) === 4200,
    );

    const { data: otherUserRows, error: rlsErr } = await createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
      .from("user_collection_cards")
      .select("id")
      .eq("user_id", userId);
    check("anonymous (unauthenticated) client cannot read the owner's collection", (otherUserRows ?? []).length === 0 && rlsErr == null);
  } finally {
    console.log("Cleaning up…");
    if (userId) {
      await admin.from("user_collection_cards").delete().eq("user_id", userId);
      await admin.from("user_graded_cards").delete().eq("user_id", userId);
      await admin.from("user_collections").delete().eq("user_id", userId);
    }
    if (singleCardId) {
      await admin.from("market_sold_comps").delete().eq("pokemon_card_image_id", singleCardId);
      await admin.from("graded_card_sold_summaries").delete().eq("pokemon_card_image_id", singleCardId);
      await admin.from("pokemon_card_images").delete().eq("id", singleCardId);
    }
    if (sealedProductId) await admin.from("pokemon_card_images").delete().eq("id", sealedProductId);
    if (userId) await admin.auth.admin.deleteUser(userId);
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) FAILED.`);
    process.exit(1);
  }
  console.log("\nAll checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
