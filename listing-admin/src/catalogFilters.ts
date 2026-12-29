/** The kinds of sealed product, from the catalog's own categories (sealed_product_category()). */
export type SealedHotCategory =
  | "single_pack"
  | "booster_bundle"
  | "elite_trainer_box"
  | "booster_box"
  | "collection_tin"
  | "retail_stores";

export const SEALED_CATEGORY_CHIPS: { key: SealedHotCategory; title: string }[] = [
  { key: "single_pack", title: "Single packs" },
  { key: "booster_bundle", title: "Booster bundles" },
  { key: "elite_trainer_box", title: "Elite trainer boxes" },
  { key: "booster_box", title: "Booster boxes" },
  { key: "collection_tin", title: "Collection boxes and tins" },
  { key: "retail_stores", title: "Retail stores" },
];

export type SealedHotTab = "all" | SealedHotCategory;

export const SEALED_CATEGORY_TABS: { key: SealedHotTab; title: string }[] = [
  { key: "all", title: "All" },
  ...SEALED_CATEGORY_CHIPS,
];
