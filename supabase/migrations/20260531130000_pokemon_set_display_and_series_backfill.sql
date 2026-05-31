-- Phase 2: pokemon_set_display — maps tcgcsv card_set to canonical series_prefix + clean set name.
--
-- Covers all classifiable English mainline sets. Multi-era / ambiguous sets
-- (World Championship Decks, Battle Academy, McDonald's, League & Championship
-- Cards, Miscellaneous Cards & Products, etc.) are left unmapped intentionally —
-- forcing them into a single era would be misleading.
--
-- After populating the table, backfills pokemon_card_images.series to the short
-- code (GYM, BW, XY, SM, etc.) so that the existing grid filter
-- `.eq("series", x)` and list_distinct_pokemon_card_sets_for_series(x) both
-- work correctly without any UI changes.

begin;

-- ---------------------------------------------------------------------------
-- 1. Mapping table
-- ---------------------------------------------------------------------------

create table public.pokemon_set_display (
  tcgcsv_group_name  text primary key,
  series_prefix      text not null,
  set_display        text not null,
  created_at         timestamptz not null default now()
);

comment on table public.pokemon_set_display is
  'Maps tcgcsv card_set (group name) to canonical series_prefix and clean set display name.';
comment on column public.pokemon_set_display.tcgcsv_group_name is
  'Exact pokemon_card_images.card_set value from tcgcsv.';
comment on column public.pokemon_set_display.series_prefix is
  'Canonical series key; joins pokemon_series_display for display name.';
comment on column public.pokemon_set_display.set_display is
  'Clean set name for UI (strips era prefixes like "SM - ", "XY - ").';

create index idx_pokemon_set_display_series_prefix
  on public.pokemon_set_display (series_prefix);

alter table public.pokemon_set_display enable row level security;

create policy "pokemon_set_display_select_authenticated"
  on public.pokemon_set_display for select to authenticated using (true);

grant select on public.pokemon_set_display to authenticated;
grant all    on public.pokemon_set_display to service_role;

-- ---------------------------------------------------------------------------
-- 2. Seed: card_set → (series_prefix, set_display)
-- ---------------------------------------------------------------------------

insert into public.pokemon_set_display (tcgcsv_group_name, series_prefix, set_display) values

  -- Base era
  ('Base Set',                           'BASE', 'Base Set'),
  ('Base Set 2',                         'BASE', 'Base Set 2'),
  ('Base Set (Shadowless)',               'BASE', 'Base Set (Shadowless)'),
  ('Jungle',                             'BASE', 'Jungle'),
  ('Fossil',                             'BASE', 'Fossil'),
  ('Team Rocket',                        'BASE', 'Team Rocket'),
  ('Legendary Collection',               'BASE', 'Legendary Collection'),
  ('Southern Islands',                   'BASE', 'Southern Islands'),
  ('WoTC Promo',                         'BASE', 'WoTC Promo'),
  ('Burger King Promos',                 'BASE', 'Burger King Promos'),
  ('Kids WB Promos',                     'BASE', 'Kids WB Promos'),
  ('Best of Promos',                     'BASE', 'Best of Promos'),

  -- Gym era
  ('Gym Heroes',                         'GYM',  'Gym Heroes'),
  ('Gym Challenge',                      'GYM',  'Gym Challenge'),

  -- Neo era
  ('Neo Genesis',                        'NEO',  'Neo Genesis'),
  ('Neo Discovery',                      'NEO',  'Neo Discovery'),
  ('Neo Revelation',                     'NEO',  'Neo Revelation'),
  ('Neo Destiny',                        'NEO',  'Neo Destiny'),

  -- E-Card era
  ('Expedition',                         'E',    'Expedition'),
  ('Aquapolis',                          'E',    'Aquapolis'),
  ('Skyridge',                           'E',    'Skyridge'),
  ('e-Reader Sample Cards',              'E',    'e-Reader Sample Cards'),

  -- EX era
  ('Ruby and Sapphire',                  'EX',   'Ruby & Sapphire'),
  ('Sandstorm',                          'EX',   'Sandstorm'),
  ('Dragon',                             'EX',   'Dragon'),
  ('Team Magma vs Team Aqua',            'EX',   'Team Magma vs Team Aqua'),
  ('Hidden Legends',                     'EX',   'Hidden Legends'),
  ('FireRed & LeafGreen',                'EX',   'FireRed & LeafGreen'),
  ('Team Rocket Returns',                'EX',   'Team Rocket Returns'),
  ('Deoxys',                             'EX',   'Deoxys'),
  ('Emerald',                            'EX',   'Emerald'),
  ('Unseen Forces',                      'EX',   'Unseen Forces'),
  ('Delta Species',                      'EX',   'Delta Species'),
  ('Legend Maker',                       'EX',   'Legend Maker'),
  ('Holon Phantoms',                     'EX',   'Holon Phantoms'),
  ('Crystal Guardians',                  'EX',   'Crystal Guardians'),
  ('Dragon Frontiers',                   'EX',   'Dragon Frontiers'),
  ('Power Keepers',                      'EX',   'Power Keepers'),
  ('EX Battle Stadium',                  'EX',   'EX Battle Stadium'),
  ('EX Trainer Kit 1: Latias & Latios',  'EX',   'EX Trainer Kit: Latias & Latios'),
  ('EX Trainer Kit 2: Plusle & Minun',   'EX',   'EX Trainer Kit: Plusle & Minun'),

  -- NP (Nintendo Black Star Promos)
  ('Nintendo Promos',                    'NP',   'Nintendo Black Star Promos'),

  -- Diamond & Pearl era
  ('Diamond and Pearl',                  'DP',   'Diamond & Pearl'),
  ('Mysterious Treasures',               'DP',   'Mysterious Treasures'),
  ('Secret Wonders',                     'DP',   'Secret Wonders'),
  ('Great Encounters',                   'DP',   'Great Encounters'),
  ('Majestic Dawn',                      'DP',   'Majestic Dawn'),
  ('Legends Awakened',                   'DP',   'Legends Awakened'),
  ('Stormfront',                         'DP',   'Stormfront'),
  ('Diamond and Pearl Promos',           'DP',   'Diamond & Pearl Promos'),
  ('DP Trainer Kit: Manaphy & Lucario',  'DP',   'DP Trainer Kit: Manaphy & Lucario'),
  ('Rumble',                             'DP',   'Rumble'),

  -- Platinum era
  ('Platinum',                           'PL',   'Platinum'),
  ('Rising Rivals',                      'PL',   'Rising Rivals'),
  ('Supreme Victors',                    'PL',   'Supreme Victors'),
  ('Arceus',                             'PL',   'Arceus'),

  -- POP Series
  ('POP Series 1',                       'POP',  'POP Series 1'),
  ('POP Series 2',                       'POP',  'POP Series 2'),
  ('POP Series 3',                       'POP',  'POP Series 3'),
  ('POP Series 4',                       'POP',  'POP Series 4'),
  ('POP Series 5',                       'POP',  'POP Series 5'),
  ('POP Series 6',                       'POP',  'POP Series 6'),
  ('POP Series 7',                       'POP',  'POP Series 7'),
  ('POP Series 8',                       'POP',  'POP Series 8'),
  ('POP Series 9',                       'POP',  'POP Series 9'),

  -- HeartGold & SoulSilver era
  ('HeartGold SoulSilver',               'HGSS', 'HeartGold & SoulSilver'),
  ('Unleashed',                          'HGSS', 'Unleashed'),
  ('Undaunted',                          'HGSS', 'Undaunted'),
  ('Triumphant',                         'HGSS', 'Triumphant'),
  ('Call of Legends',                    'HGSS', 'Call of Legends'),
  ('HGSS Promos',                        'HGSS', 'HGSS Promos'),
  ('HGSS Trainer Kit: Gyarados & Raichu','HGSS', 'HGSS Trainer Kit: Gyarados & Raichu'),

  -- Black & White era
  ('Black and White',                             'BW', 'Black & White'),
  ('Emerging Powers',                             'BW', 'Emerging Powers'),
  ('Noble Victories',                             'BW', 'Noble Victories'),
  ('Next Destinies',                              'BW', 'Next Destinies'),
  ('Dark Explorers',                              'BW', 'Dark Explorers'),
  ('Dragons Exalted',                             'BW', 'Dragons Exalted'),
  ('Dragon Vault',                                'BW', 'Dragon Vault'),
  ('Boundaries Crossed',                          'BW', 'Boundaries Crossed'),
  ('Plasma Storm',                                'BW', 'Plasma Storm'),
  ('Plasma Freeze',                               'BW', 'Plasma Freeze'),
  ('Plasma Blast',                                'BW', 'Plasma Blast'),
  ('Legendary Treasures',                         'BW', 'Legendary Treasures'),
  ('Legendary Treasures: Radiant Collection',     'BW', 'Legendary Treasures: Radiant Collection'),
  ('Black and White Promos',                      'BW', 'Black & White Promos'),
  ('BW Trainer Kit: Excadrill & Zoroark',         'BW', 'BW Trainer Kit: Excadrill & Zoroark'),
  ('Pikachu World Collection Promos',             'BW', 'Pikachu World Collection Promos'),

  -- XY era
  ('XY Base Set',                                 'XY', 'XY'),
  ('XY - Flashfire',                              'XY', 'Flashfire'),
  ('XY - Furious Fists',                          'XY', 'Furious Fists'),
  ('XY - Phantom Forces',                         'XY', 'Phantom Forces'),
  ('XY - Primal Clash',                           'XY', 'Primal Clash'),
  ('Double Crisis',                               'XY', 'Double Crisis'),
  ('XY - Roaring Skies',                          'XY', 'Roaring Skies'),
  ('XY - Ancient Origins',                        'XY', 'Ancient Origins'),
  ('XY - BREAKthrough',                           'XY', 'BREAKthrough'),
  ('XY - BREAKpoint',                             'XY', 'BREAKpoint'),
  ('Generations',                                 'XY', 'Generations'),
  ('Generations: Radiant Collection',             'XY', 'Generations: Radiant Collection'),
  ('XY - Fates Collide',                          'XY', 'Fates Collide'),
  ('XY - Steam Siege',                            'XY', 'Steam Siege'),
  ('XY - Evolutions',                             'XY', 'Evolutions'),
  ('XY Promos',                                   'XY', 'XY Promos'),
  ('Kalos Starter Set',                           'XY', 'Kalos Starter Set'),
  ('XY Trainer Kit: Bisharp & Wigglytuff',        'XY', 'XY Trainer Kit: Bisharp & Wigglytuff'),
  ('XY Trainer Kit: Latias & Latios',             'XY', 'XY Trainer Kit: Latias & Latios'),
  ('XY Trainer Kit: Pikachu Libre & Suicune',     'XY', 'XY Trainer Kit: Pikachu Libre & Suicune'),
  ('XY Trainer Kit: Sylveon & Noivern',           'XY', 'XY Trainer Kit: Sylveon & Noivern'),
  ('Dragon Majesty',                              'XY', 'Dragon Majesty'),

  -- Sun & Moon era
  ('SM Base Set',                                           'SM', 'Sun & Moon'),
  ('SM - Guardians Rising',                                 'SM', 'Guardians Rising'),
  ('SM - Burning Shadows',                                  'SM', 'Burning Shadows'),
  ('Shining Legends',                                       'SM', 'Shining Legends'),
  ('SM - Crimson Invasion',                                 'SM', 'Crimson Invasion'),
  ('SM - Ultra Prism',                                      'SM', 'Ultra Prism'),
  ('SM - Forbidden Light',                                  'SM', 'Forbidden Light'),
  ('SM - Celestial Storm',                                  'SM', 'Celestial Storm'),
  ('SM - Lost Thunder',                                     'SM', 'Lost Thunder'),
  ('SM - Team Up',                                          'SM', 'Team Up'),
  ('SM - Unbroken Bonds',                                   'SM', 'Unbroken Bonds'),
  ('SM - Unified Minds',                                    'SM', 'Unified Minds'),
  ('SM - Cosmic Eclipse',                                   'SM', 'Cosmic Eclipse'),
  ('Hidden Fates',                                          'SM', 'Hidden Fates'),
  ('Hidden Fates: Shiny Vault',                             'SM', 'Hidden Fates: Shiny Vault'),
  ('SM Promos',                                             'SM', 'SM Promos'),
  ('SM Trainer Kit: Alolan Sandslash & Alolan Ninetales',   'SM', 'SM Trainer Kit: Alolan Sandslash & Alolan Ninetales'),
  ('SM Trainer Kit: Lycanroc & Alolan Raichu',              'SM', 'SM Trainer Kit: Lycanroc & Alolan Raichu'),
  ('Detective Pikachu',                                     'SM', 'Detective Pikachu'),

  -- Sword & Shield era
  ('Champion''s Path',                           'SWSH', 'Champion''s Path'),
  ('Shining Fates',                              'SWSH', 'Shining Fates'),
  ('Shining Fates: Shiny Vault',                 'SWSH', 'Shining Fates: Shiny Vault'),
  ('Celebrations',                               'SWSH', 'Celebrations'),
  ('Celebrations: Classic Collection',           'SWSH', 'Celebrations: Classic Collection'),
  ('Pokemon GO',                                 'SWSH', 'Pokémon GO'),

  -- Mega Evolution (standalone series from tcgcsv, not part of XY era grouping)
  ('MEE: Mega Evolution Energies',               'ME',   'Mega Evolution Energies')

on conflict (tcgcsv_group_name) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Backfill pokemon_card_images.series
--    Only updates rows where the series differs from the mapping.
--    Cards already on short codes (SWSH, SV, ME, etc.) are untouched.
-- ---------------------------------------------------------------------------

update public.pokemon_card_images p
set series = psd.series_prefix
from public.pokemon_set_display psd
where p.card_set = psd.tcgcsv_group_name
  and p.series is distinct from psd.series_prefix;

-- ---------------------------------------------------------------------------
-- 4. Ensure every series_prefix used in pokemon_set_display has a row in
--    pokemon_series_display so the series RPC join never returns null unexpectedly.
-- ---------------------------------------------------------------------------

insert into public.pokemon_series_display (series_prefix)
select distinct series_prefix
from public.pokemon_set_display
on conflict (series_prefix) do nothing;

-- ---------------------------------------------------------------------------
-- 5. Drop orphaned pokemon_series_display rows — full-name prefixes
--    (e.g. "GYM HEROES", "DARK EXPLORERS") that now have zero cards after
--    the backfill. The series RPC groups by p.series so these rows would
--    never be surfaced, but removing them keeps the table clean.
-- ---------------------------------------------------------------------------

delete from public.pokemon_series_display
where series_prefix not in (
  select distinct series
  from public.pokemon_card_images
  where series is not null
);

commit;
