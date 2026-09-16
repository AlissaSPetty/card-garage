-- Curated set image for "ME: 30th Celebration" (Pokémon's 30th-anniversary
-- set, released 2026-09-16 -- the same day this migration was written).
--
-- TCGdex has not catalogued this set yet: checked 2026-09-16 against both the
-- full /v2/en/sets list and the `me` (Mega Evolution) series listing, neither
-- of which has an entry for it. So there is no tcgdex_set_id to seed from the
-- way every other row in 20261055000000 was.
--
-- The operator manually sourced a logo and uploaded it to the private
-- `pokemon-sets` bucket as tcgdex-set-images/30th-anniversary.png (outside
-- migrations, same as the original TCGdex image dump). This row wires that
-- path up through the same pokemon_set_images -> useSetImages.ts path every
-- other set's logo uses -- tcgdex_set_id = 'manual' documents the non-TCGdex
-- provenance rather than pointing at a real TCGdex set id. No symbol image
-- was sourced, which is a normal state per useSetImages.ts (a row may carry
-- only a logo).
--
-- If TCGdex later catalogues this set, swap this row's tcgdex_set_id/paths to
-- the real TCGdex asset in a follow-up migration rather than editing this one.
insert into public.pokemon_set_images (card_set, tcgdex_set_id, logo_path, symbol_path)
values ('ME: 30th Celebration', 'manual', 'tcgdex-set-images/30th-anniversary.png', null)
on conflict (card_set) do nothing;
