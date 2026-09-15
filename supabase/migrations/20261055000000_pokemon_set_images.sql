-- Curated set logo/symbol image map: card_set (tcgcsv group name) -> TCGdex
-- set image Storage paths in the private `pokemon-sets` bucket.
--
-- A "set" in this catalog is the distinct pokemon_card_images.card_set TEXT value
-- (the tcgcsv group name, e.g. 'Base Set', 'SV08: Surging Sparks'); it is unique
-- catalog-wide and is the set identity -- there is no separate sets table. This
-- table keys on that value and stores the Storage PATH (not a URL) for each set's
-- logo and symbol image. Both are nullable: a set may have only a logo or only a
-- symbol. The bucket is currently PRIVATE, so the frontend resolves the path to a
-- (signed/public) URL at read time -- that display work is a SEPARATE follow-up.
--
-- Images were dumped from TCGdex and uploaded to Storage by
-- listing-pipeline/cli/dump-tcgdex-set-images.ts; the card_set -> TCGdex id ->
-- path map is listing-pipeline/tcgdex-set-image-map.tsv (149 rows), the seed
-- source below.
--
-- This is PUBLIC PRODUCT DATA (set logos are shown to anonymous visitors, matching
-- the app's public-browse posture), so RLS grants anon + authenticated SELECT --
-- mirroring pokemon_set_display / pokemon_series_group, NOT the operator-only
-- posture of set_release_date_override. This is a standalone read-side lookup:
-- no trigger, and pokemon_card_images is not touched.

-- 1) Table -------------------------------------------------------------------
create table public.pokemon_set_images (
  card_set      text primary key,
  tcgdex_set_id text not null,
  logo_path     text,
  symbol_path   text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.pokemon_set_images is
  'Maps card_set (tcgcsv group name from pokemon_card_images) to TCGdex set image Storage paths (logo/symbol) in the private pokemon-sets bucket. Paths, not URLs -- the frontend resolves them at read time. logo_path/symbol_path are nullable (a set may have only one). Seeded from TCGdex on 2026-09-15 via listing-pipeline/tcgdex-set-image-map.tsv. Public product data.';

-- 2) RLS: public product data (anon + authenticated read) --------------------
alter table public.pokemon_set_images enable row level security;

create policy "anyone can read set images"
  on public.pokemon_set_images for select
  to anon, authenticated
  using (true);

grant select on public.pokemon_set_images to anon, authenticated;
grant all    on public.pokemon_set_images to service_role;
-- No INSERT/UPDATE/DELETE policy: writes are migration/service_role only (both
-- bypass RLS).

-- 3) Seed (149 rows from tcgdex-set-image-map.tsv) ---------------------------
insert into public.pokemon_set_images (card_set, tcgdex_set_id, logo_path, symbol_path) values
  ('Aquapolis', 'ecard2', 'tcgdex-set-images/ecard2-logo.webp', 'tcgdex-set-images/ecard2-symbol.webp'),
  ('Arceus', 'pl4', 'tcgdex-set-images/pl4-logo.webp', null),
  ('Base Set', 'base1', 'tcgdex-set-images/base1-logo.webp', null),
  ('Base Set (Shadowless)', 'base1', 'tcgdex-set-images/base1-logo.webp', null),
  ('Base Set 2', 'base4', 'tcgdex-set-images/base4-logo.webp', 'tcgdex-set-images/base4-symbol.webp'),
  ('Black and White', 'bw1', 'tcgdex-set-images/bw1-logo.webp', 'tcgdex-set-images/bw1-symbol.webp'),
  ('Black and White Promos', 'bwp', 'tcgdex-set-images/bwp-logo.webp', 'tcgdex-set-images/bwp-symbol.webp'),
  ('Boundaries Crossed', 'bw7', 'tcgdex-set-images/bw7-logo.webp', 'tcgdex-set-images/bw7-symbol.webp'),
  ('Call of Legends', 'col1', 'tcgdex-set-images/col1-logo.webp', 'tcgdex-set-images/col1-symbol.webp'),
  ('Celebrations', 'cel25', 'tcgdex-set-images/cel25-logo.webp', 'tcgdex-set-images/cel25-symbol.webp'),
  ('Champion''s Path', 'swsh3.5', 'tcgdex-set-images/swsh3.5-logo.webp', 'tcgdex-set-images/swsh3.5-symbol.webp'),
  ('Dark Explorers', 'bw5', 'tcgdex-set-images/bw5-logo.webp', null),
  ('Detective Pikachu', 'det1', 'tcgdex-set-images/det1-logo.webp', 'tcgdex-set-images/det1-symbol.webp'),
  ('Diamond and Pearl', 'dp1', 'tcgdex-set-images/dp1-logo.webp', 'tcgdex-set-images/dp1-symbol.webp'),
  ('Diamond and Pearl Promos', 'dpp', 'tcgdex-set-images/dpp-logo.webp', 'tcgdex-set-images/dpp-symbol.webp'),
  ('Double Crisis', 'dc1', 'tcgdex-set-images/dc1-logo.webp', 'tcgdex-set-images/dc1-symbol.webp'),
  ('Dragon Vault', 'dv1', 'tcgdex-set-images/dv1-logo.webp', 'tcgdex-set-images/dv1-symbol.webp'),
  ('Dragons Exalted', 'bw6', 'tcgdex-set-images/bw6-logo.webp', 'tcgdex-set-images/bw6-symbol.webp'),
  ('Emerging Powers', 'bw2', 'tcgdex-set-images/bw2-logo.webp', null),
  ('EX Crystal Guardians', 'ex14', 'tcgdex-set-images/ex14-logo.webp', 'tcgdex-set-images/ex14-symbol.webp'),
  ('EX Delta Species', 'ex11', 'tcgdex-set-images/ex11-logo.webp', 'tcgdex-set-images/ex11-symbol.webp'),
  ('EX Deoxys', 'ex8', 'tcgdex-set-images/ex8-logo.webp', 'tcgdex-set-images/ex8-symbol.webp'),
  ('EX Dragon', 'ex3', 'tcgdex-set-images/ex3-logo.webp', 'tcgdex-set-images/ex3-symbol.webp'),
  ('EX Dragon Frontiers', 'ex15', 'tcgdex-set-images/ex15-logo.webp', 'tcgdex-set-images/ex15-symbol.webp'),
  ('EX Emerald', 'ex9', 'tcgdex-set-images/ex9-logo.webp', 'tcgdex-set-images/ex9-symbol.webp'),
  ('EX FireRed & LeafGreen', 'ex6', 'tcgdex-set-images/ex6-logo.webp', 'tcgdex-set-images/ex6-symbol.webp'),
  ('EX Hidden Legends', 'ex5', 'tcgdex-set-images/ex5-logo.webp', 'tcgdex-set-images/ex5-symbol.webp'),
  ('EX Holon Phantoms', 'ex13', 'tcgdex-set-images/ex13-logo.webp', 'tcgdex-set-images/ex13-symbol.webp'),
  ('EX Legend Maker', 'ex12', 'tcgdex-set-images/ex12-logo.webp', 'tcgdex-set-images/ex12-symbol.webp'),
  ('EX Power Keepers', 'ex16', 'tcgdex-set-images/ex16-logo.webp', 'tcgdex-set-images/ex16-symbol.webp'),
  ('EX Ruby and Sapphire', 'ex1', 'tcgdex-set-images/ex1-logo.webp', 'tcgdex-set-images/ex1-symbol.webp'),
  ('EX Sandstorm', 'ex2', 'tcgdex-set-images/ex2-logo.webp', 'tcgdex-set-images/ex2-symbol.webp'),
  ('EX Team Magma vs Team Aqua', 'ex4', 'tcgdex-set-images/ex4-logo.webp', 'tcgdex-set-images/ex4-symbol.webp'),
  ('EX Team Rocket Returns', 'ex7', 'tcgdex-set-images/ex7-logo.webp', 'tcgdex-set-images/ex7-symbol.webp'),
  ('EX Unseen Forces', 'ex10', 'tcgdex-set-images/ex10-logo.webp', 'tcgdex-set-images/ex10-symbol.webp'),
  ('Expedition', 'ecard1', 'tcgdex-set-images/ecard1-logo.webp', 'tcgdex-set-images/ecard1-symbol.webp'),
  ('Fossil', 'base3', 'tcgdex-set-images/base3-logo.webp', 'tcgdex-set-images/base3-symbol.webp'),
  ('Generations', 'g1', 'tcgdex-set-images/g1-logo.webp', null),
  ('Great Encounters', 'dp4', 'tcgdex-set-images/dp4-logo.webp', 'tcgdex-set-images/dp4-symbol.webp'),
  ('Gym Challenge', 'gym2', 'tcgdex-set-images/gym2-logo.webp', 'tcgdex-set-images/gym2-symbol.webp'),
  ('Gym Heroes', 'gym1', 'tcgdex-set-images/gym1-logo.webp', 'tcgdex-set-images/gym1-symbol.webp'),
  ('HeartGold SoulSilver', 'hgss1', 'tcgdex-set-images/hgss1-logo.webp', 'tcgdex-set-images/hgss1-symbol.webp'),
  ('HGSS Promos', 'hgssp', 'tcgdex-set-images/hgssp-logo.webp', 'tcgdex-set-images/hgssp-symbol.webp'),
  ('Hidden Fates', 'sm115', 'tcgdex-set-images/sm115-logo.webp', 'tcgdex-set-images/sm115-symbol.webp'),
  ('Hidden Fates: Shiny Vault', 'sma', null, 'tcgdex-set-images/sma-symbol.webp'),
  ('Jungle', 'base2', 'tcgdex-set-images/base2-logo.webp', null),
  ('Kalos Starter Set', 'xy0', 'tcgdex-set-images/xy0-logo.webp', 'tcgdex-set-images/xy0-symbol.webp'),
  ('Legendary Collection', 'lc', 'tcgdex-set-images/lc-logo.webp', 'tcgdex-set-images/lc-symbol.webp'),
  ('Legendary Treasures', 'bw11', 'tcgdex-set-images/bw11-logo.webp', 'tcgdex-set-images/bw11-symbol.webp'),
  ('Legends Awakened', 'dp6', 'tcgdex-set-images/dp6-logo.webp', null),
  ('Majestic Dawn', 'dp5', 'tcgdex-set-images/dp5-logo.webp', 'tcgdex-set-images/dp5-symbol.webp'),
  ('ME: Ascended Heroes', 'me02.5', 'tcgdex-set-images/me02.5-logo.webp', 'tcgdex-set-images/me02.5-symbol.webp'),
  ('ME: Mega Evolution Promo', 'mep', null, 'tcgdex-set-images/mep-symbol.webp'),
  ('ME01: Mega Evolution', 'me01', 'tcgdex-set-images/me01-logo.webp', 'tcgdex-set-images/me01-symbol.webp'),
  ('ME02: Phantasmal Flames', 'me02', 'tcgdex-set-images/me02-logo.webp', 'tcgdex-set-images/me02-symbol.webp'),
  ('ME03: Perfect Order', 'me03', 'tcgdex-set-images/me03-logo.webp', null),
  ('ME04: Chaos Rising', 'me04', 'tcgdex-set-images/me04-logo.webp', 'tcgdex-set-images/me04-symbol.webp'),
  ('ME05: Pitch Black', 'me05', 'tcgdex-set-images/me05-logo.webp', null),
  ('Mysterious Treasures', 'dp2', 'tcgdex-set-images/dp2-logo.webp', null),
  ('Neo Destiny', 'neo4', 'tcgdex-set-images/neo4-logo.webp', 'tcgdex-set-images/neo4-symbol.webp'),
  ('Neo Discovery', 'neo2', 'tcgdex-set-images/neo2-logo.webp', 'tcgdex-set-images/neo2-symbol.webp'),
  ('Neo Genesis', 'neo1', 'tcgdex-set-images/neo1-logo.webp', 'tcgdex-set-images/neo1-symbol.webp'),
  ('Neo Revelation', 'neo3', 'tcgdex-set-images/neo3-logo.webp', 'tcgdex-set-images/neo3-symbol.webp'),
  ('Next Destinies', 'bw4', 'tcgdex-set-images/bw4-logo.webp', 'tcgdex-set-images/bw4-symbol.webp'),
  ('Nintendo Promos', 'np', 'tcgdex-set-images/np-logo.webp', null),
  ('Noble Victories', 'bw3', 'tcgdex-set-images/bw3-logo.webp', 'tcgdex-set-images/bw3-symbol.webp'),
  ('Plasma Blast', 'bw10', 'tcgdex-set-images/bw10-logo.webp', 'tcgdex-set-images/bw10-symbol.webp'),
  ('Plasma Freeze', 'bw9', 'tcgdex-set-images/bw9-logo.webp', null),
  ('Plasma Storm', 'bw8', 'tcgdex-set-images/bw8-logo.webp', 'tcgdex-set-images/bw8-symbol.webp'),
  ('Platinum', 'pl1', 'tcgdex-set-images/pl1-logo.webp', null),
  ('Pokemon GO', 'swsh10.5', 'tcgdex-set-images/swsh10.5-logo.webp', 'tcgdex-set-images/swsh10.5-symbol.webp'),
  ('POP Series 1', 'pop1', 'tcgdex-set-images/pop1-logo.webp', 'tcgdex-set-images/pop1-symbol.webp'),
  ('POP Series 2', 'pop2', 'tcgdex-set-images/pop2-logo.webp', 'tcgdex-set-images/pop2-symbol.webp'),
  ('POP Series 3', 'pop3', 'tcgdex-set-images/pop3-logo.webp', 'tcgdex-set-images/pop3-symbol.webp'),
  ('POP Series 4', 'pop4', 'tcgdex-set-images/pop4-logo.webp', 'tcgdex-set-images/pop4-symbol.webp'),
  ('POP Series 5', 'pop5', 'tcgdex-set-images/pop5-logo.webp', 'tcgdex-set-images/pop5-symbol.webp'),
  ('POP Series 6', 'pop6', 'tcgdex-set-images/pop6-logo.webp', 'tcgdex-set-images/pop6-symbol.webp'),
  ('POP Series 7', 'pop7', 'tcgdex-set-images/pop7-logo.webp', 'tcgdex-set-images/pop7-symbol.webp'),
  ('POP Series 8', 'pop8', 'tcgdex-set-images/pop8-logo.webp', 'tcgdex-set-images/pop8-symbol.webp'),
  ('POP Series 9', 'pop9', 'tcgdex-set-images/pop9-logo.webp', 'tcgdex-set-images/pop9-symbol.webp'),
  ('Rising Rivals', 'pl2', 'tcgdex-set-images/pl2-logo.webp', null),
  ('Rumble', 'ru1', 'tcgdex-set-images/ru1-logo.webp', 'tcgdex-set-images/ru1-symbol.webp'),
  ('Secret Wonders', 'dp3', 'tcgdex-set-images/dp3-logo.webp', 'tcgdex-set-images/dp3-symbol.webp'),
  ('Shining Fates', 'swsh4.5', 'tcgdex-set-images/swsh4.5-logo.webp', 'tcgdex-set-images/swsh4.5-symbol.webp'),
  ('Skyridge', 'ecard3', 'tcgdex-set-images/ecard3-logo.webp', 'tcgdex-set-images/ecard3-symbol.webp'),
  ('SM - Burning Shadows', 'sm3', 'tcgdex-set-images/sm3-logo.webp', 'tcgdex-set-images/sm3-symbol.webp'),
  ('SM - Celestial Storm', 'sm7', 'tcgdex-set-images/sm7-logo.webp', 'tcgdex-set-images/sm7-symbol.webp'),
  ('SM - Cosmic Eclipse', 'sm12', 'tcgdex-set-images/sm12-logo.webp', 'tcgdex-set-images/sm12-symbol.webp'),
  ('SM - Crimson Invasion', 'sm4', 'tcgdex-set-images/sm4-logo.webp', 'tcgdex-set-images/sm4-symbol.webp'),
  ('SM - Forbidden Light', 'sm6', 'tcgdex-set-images/sm6-logo.webp', 'tcgdex-set-images/sm6-symbol.webp'),
  ('SM - Guardians Rising', 'sm2', 'tcgdex-set-images/sm2-logo.webp', 'tcgdex-set-images/sm2-symbol.webp'),
  ('SM - Lost Thunder', 'sm8', 'tcgdex-set-images/sm8-logo.webp', 'tcgdex-set-images/sm8-symbol.webp'),
  ('SM - Team Up', 'sm9', 'tcgdex-set-images/sm9-logo.webp', 'tcgdex-set-images/sm9-symbol.webp'),
  ('SM - Ultra Prism', 'sm5', 'tcgdex-set-images/sm5-logo.webp', 'tcgdex-set-images/sm5-symbol.webp'),
  ('SM - Unbroken Bonds', 'sm10', 'tcgdex-set-images/sm10-logo.webp', 'tcgdex-set-images/sm10-symbol.webp'),
  ('SM - Unified Minds', 'sm11', 'tcgdex-set-images/sm11-logo.webp', null),
  ('SM Base Set', 'sm1', 'tcgdex-set-images/sm1-logo.webp', 'tcgdex-set-images/sm1-symbol.webp'),
  ('SM Promos', 'smp', 'tcgdex-set-images/smp-logo.webp', 'tcgdex-set-images/smp-symbol.webp'),
  ('Southern Islands', 'si1', 'tcgdex-set-images/si1-logo.webp', 'tcgdex-set-images/si1-symbol.webp'),
  ('Stormfront', 'dp7', 'tcgdex-set-images/dp7-logo.webp', 'tcgdex-set-images/dp7-symbol.webp'),
  ('Supreme Victors', 'pl3', 'tcgdex-set-images/pl3-logo.webp', 'tcgdex-set-images/pl3-symbol.webp'),
  ('SV: Black Bolt', 'sv10.5b', 'tcgdex-set-images/sv10.5b-logo.webp', 'tcgdex-set-images/sv10.5b-symbol.webp'),
  ('SV: Paldean Fates', 'sv04.5', 'tcgdex-set-images/sv04.5-logo.webp', null),
  ('SV: Prismatic Evolutions', 'sv08.5', 'tcgdex-set-images/sv08.5-logo.webp', null),
  ('SV: Scarlet & Violet 151', 'sv03.5', 'tcgdex-set-images/sv03.5-logo.webp', 'tcgdex-set-images/sv03.5-symbol.webp'),
  ('SV: Shrouded Fable', 'sv06.5', 'tcgdex-set-images/sv06.5-logo.webp', 'tcgdex-set-images/sv06.5-symbol.webp'),
  ('SV: White Flare', 'sv10.5w', 'tcgdex-set-images/sv10.5w-logo.webp', 'tcgdex-set-images/sv10.5w-symbol.webp'),
  ('SV01: Scarlet & Violet Base Set', 'sv01', 'tcgdex-set-images/sv01-logo.webp', 'tcgdex-set-images/sv01-symbol.webp'),
  ('SV02: Paldea Evolved', 'sv02', 'tcgdex-set-images/sv02-logo.webp', 'tcgdex-set-images/sv02-symbol.webp'),
  ('SV03: Obsidian Flames', 'sv03', 'tcgdex-set-images/sv03-logo.webp', 'tcgdex-set-images/sv03-symbol.webp'),
  ('SV04: Paradox Rift', 'sv04', 'tcgdex-set-images/sv04-logo.webp', 'tcgdex-set-images/sv04-symbol.webp'),
  ('SV05: Temporal Forces', 'sv05', null, 'tcgdex-set-images/sv05-symbol.webp'),
  ('SV06: Twilight Masquerade', 'sv06', 'tcgdex-set-images/sv06-logo.webp', 'tcgdex-set-images/sv06-symbol.webp'),
  ('SV07: Stellar Crown', 'sv07', 'tcgdex-set-images/sv07-logo.webp', null),
  ('SV08: Surging Sparks', 'sv08', 'tcgdex-set-images/sv08-logo.webp', null),
  ('SV09: Journey Together', 'sv09', 'tcgdex-set-images/sv09-logo.webp', null),
  ('SV10: Destined Rivals', 'sv10', 'tcgdex-set-images/sv10-logo.webp', 'tcgdex-set-images/sv10-symbol.webp'),
  ('SWSH: Crown Zenith', 'swsh12.5', 'tcgdex-set-images/swsh12.5-logo.webp', 'tcgdex-set-images/swsh12.5-symbol.webp'),
  ('SWSH: Sword & Shield Promo Cards', 'swshp', 'tcgdex-set-images/swshp-logo.webp', 'tcgdex-set-images/swshp-symbol.webp'),
  ('SWSH01: Sword & Shield Base Set', 'swsh1', 'tcgdex-set-images/swsh1-logo.webp', 'tcgdex-set-images/swsh1-symbol.webp'),
  ('SWSH02: Rebel Clash', 'swsh2', 'tcgdex-set-images/swsh2-logo.webp', 'tcgdex-set-images/swsh2-symbol.webp'),
  ('SWSH03: Darkness Ablaze', 'swsh3', 'tcgdex-set-images/swsh3-logo.webp', 'tcgdex-set-images/swsh3-symbol.webp'),
  ('SWSH04: Vivid Voltage', 'swsh4', 'tcgdex-set-images/swsh4-logo.webp', null),
  ('SWSH05: Battle Styles', 'swsh5', 'tcgdex-set-images/swsh5-logo.webp', 'tcgdex-set-images/swsh5-symbol.webp'),
  ('SWSH06: Chilling Reign', 'swsh6', 'tcgdex-set-images/swsh6-logo.webp', 'tcgdex-set-images/swsh6-symbol.webp'),
  ('SWSH07: Evolving Skies', 'swsh7', 'tcgdex-set-images/swsh7-logo.webp', 'tcgdex-set-images/swsh7-symbol.webp'),
  ('SWSH08: Fusion Strike', 'swsh8', 'tcgdex-set-images/swsh8-logo.webp', 'tcgdex-set-images/swsh8-symbol.webp'),
  ('SWSH09: Brilliant Stars', 'swsh9', 'tcgdex-set-images/swsh9-logo.webp', 'tcgdex-set-images/swsh9-symbol.webp'),
  ('SWSH10: Astral Radiance', 'swsh10', 'tcgdex-set-images/swsh10-logo.webp', 'tcgdex-set-images/swsh10-symbol.webp'),
  ('SWSH11: Lost Origin', 'swsh11', 'tcgdex-set-images/swsh11-logo.webp', null),
  ('SWSH12: Silver Tempest', 'swsh12', 'tcgdex-set-images/swsh12-logo.webp', 'tcgdex-set-images/swsh12-symbol.webp'),
  ('Team Rocket', 'base5', 'tcgdex-set-images/base5-logo.webp', null),
  ('Triumphant', 'hgss4', 'tcgdex-set-images/hgss4-logo.webp', 'tcgdex-set-images/hgss4-symbol.webp'),
  ('Undaunted', 'hgss3', null, 'tcgdex-set-images/hgss3-symbol.webp'),
  ('Unleashed', 'hgss2', 'tcgdex-set-images/hgss2-logo.webp', 'tcgdex-set-images/hgss2-symbol.webp'),
  ('WoTC Promo', 'basep', null, 'tcgdex-set-images/basep-symbol.webp'),
  ('XY - Ancient Origins', 'xy7', 'tcgdex-set-images/xy7-logo.webp', 'tcgdex-set-images/xy7-symbol.webp'),
  ('XY - BREAKpoint', 'xy9', 'tcgdex-set-images/xy9-logo.webp', 'tcgdex-set-images/xy9-symbol.webp'),
  ('XY - BREAKthrough', 'xy8', 'tcgdex-set-images/xy8-logo.webp', null),
  ('XY - Evolutions', 'xy12', 'tcgdex-set-images/xy12-logo.webp', 'tcgdex-set-images/xy12-symbol.webp'),
  ('XY - Fates Collide', 'xy10', 'tcgdex-set-images/xy10-logo.webp', 'tcgdex-set-images/xy10-symbol.webp'),
  ('XY - Flashfire', 'xy2', 'tcgdex-set-images/xy2-logo.webp', 'tcgdex-set-images/xy2-symbol.webp'),
  ('XY - Furious Fists', 'xy3', null, 'tcgdex-set-images/xy3-symbol.webp'),
  ('XY - Phantom Forces', 'xy4', 'tcgdex-set-images/xy4-logo.webp', 'tcgdex-set-images/xy4-symbol.webp'),
  ('XY - Primal Clash', 'xy5', 'tcgdex-set-images/xy5-logo.webp', 'tcgdex-set-images/xy5-symbol.webp'),
  ('XY - Roaring Skies', 'xy6', 'tcgdex-set-images/xy6-logo.webp', 'tcgdex-set-images/xy6-symbol.webp'),
  ('XY - Steam Siege', 'xy11', 'tcgdex-set-images/xy11-logo.webp', 'tcgdex-set-images/xy11-symbol.webp'),
  ('XY Base Set', 'xy1', 'tcgdex-set-images/xy1-logo.webp', null),
  ('XY Promos', 'xyp', 'tcgdex-set-images/xyp-logo.webp', null)
on conflict (card_set) do update
  set tcgdex_set_id = excluded.tcgdex_set_id,
      logo_path     = excluded.logo_path,
      symbol_path   = excluded.symbol_path,
      updated_at    = now();
