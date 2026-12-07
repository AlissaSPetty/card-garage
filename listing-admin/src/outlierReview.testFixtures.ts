import type { OutlierRow } from "./outlierReview";

/** Test fixture: one admin_sold_comp_outliers row. */
export function outlierRow(i: number, source: string, over: Partial<OutlierRow> = {}): OutlierRow {
  return {
    pokemon_card_image_id: `card-${source}-${i}`,
    card_name: `Card ${i}`,
    card_type: "Holo",
    source,
    sample_size: source === "pricecharting" ? null : 30,
    average_price_cents: 100,
    tcgplayer_price_cents: 2000,
    price_ratio: 0.05,
    updated_at: new Date().toISOString(),
    baseline_finish: "Holofoil",
    review_verdict: null,
    card_set: "Base Set",
    side: "low",
    pc_card_number_mismatch: source === "pricecharting" ? false : null,
    pc_console_name_mismatch: source === "pricecharting" ? false : null,
    pc_low_confidence: source === "pricecharting" ? false : null,
    pc_mapping_live: source === "pricecharting" ? true : null,
    corroboration: "uncorroborated",
    price_discovery_phase: null,
    launch_week_included: null,
    price_discovery_day: null,
    likely_cause: null,
    ...over,
  };
}
