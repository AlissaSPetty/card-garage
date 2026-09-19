-- Add the ME06: Delta Reign set logo to pokemon_set_images.
--
-- Delta Reign is an upcoming set (set_release_date 2026-11-06) and is not yet
-- on TCGdex, so there is no entry for it in the 149-row seed from
-- 20261055000000 (sourced from listing-pipeline/tcgdex-set-image-map.tsv).
-- The official logo was uploaded directly to the private `pokemon-sets`
-- bucket at tcgdex-set-images/delta-reign-logo.png (same folder convention
-- as the TCGdex-sourced images, just not TCGdex-sourced itself). No symbol
-- is available yet.
--
-- The only place this set currently renders in the app is the Upcoming
-- section of /sets (SetsDirectoryPage), which is fed by future-dated
-- pokemon_card_images.set_release_date rows -- not by this table. This row
-- makes the set tile there (and any other card_set = 'ME06: Delta Reign'
-- surface) show the real logo instead of the gradient placeholder.

insert into public.pokemon_set_images (card_set, tcgdex_set_id, logo_path, symbol_path)
values ('ME06: Delta Reign', 'me06', 'tcgdex-set-images/delta-reign-logo.png', null)
on conflict (card_set) do update
set logo_path = excluded.logo_path,
    tcgdex_set_id = excluded.tcgdex_set_id,
    updated_at = now();
