/**
 * The six category ids `public.sealed_product_category()` can return, plus the
 * `null` bucket, mapped to display names.
 *
 * The ids themselves are computed in SQL and read off
 * `pokemon_sealed_products_browse.category`; do NOT re-derive them from product
 * names in TypeScript, which would make this a fourth sync site (cf. the finish
 * tri-sync invariant).
 *
 * The `null` bucket is large and real — Build & Battle boxes, blisters, premium
 * collections.
 */
export const SEALED_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  booster_box: "Booster boxes",
  elite_trainer_box: "Elite Trainer Boxes",
  booster_bundle: "Booster bundles",
  collection_tin: "Tins",
  single_pack: "Single packs",
  retail_stores: "Retail exclusives",
};

/** The label for an uncategorised product. Also the fallback for an unknown id. */
export const SEALED_OTHER_LABEL = "Other";
