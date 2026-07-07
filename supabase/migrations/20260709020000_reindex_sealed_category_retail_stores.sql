-- The expression indexes over public.sealed_product_category(name) cache
-- computed values at the index's build time. Redefining that IMMUTABLE
-- function in 20260709010000 (to add the retail_stores category) left the
-- on-disk index entries holding stale pre-retail_stores categories, so
-- `.eq('category', 'retail_stores')` queries (which the planner satisfies
-- from these indexes) returned zero rows even though a plain ilike scan
-- showed the function computing 'retail_stores' correctly. Reindex to pick
-- up the new function body.
reindex index public.idx_pokemon_card_images_sealed_category_hot;
reindex index public.idx_pokemon_card_images_sealed_category_release;
