-- Disk-space reclaim: tcgplayer_price_snapshots.id was a uuid surrogate key
-- with zero external dependents (no FKs, no view/app code reads it — verified
-- against prod schema, all migrations, card_price_history's view definition,
-- and insert_tcgplayer_snapshots_if_changed(), which never references it).
-- Replacing it with a bigint identity shrinks the pkey index (~32MB -> ~16MB)
-- and the table's per-row width (16-byte uuid -> 8-byte bigint), reclaiming
-- ~15-20MB on this table with no data loss and no application code changes.

alter table public.tcgplayer_price_snapshots
  drop constraint tcgplayer_price_snapshots_pkey;

alter table public.tcgplayer_price_snapshots
  drop column id;

alter table public.tcgplayer_price_snapshots
  add column id bigint generated always as identity;

alter table public.tcgplayer_price_snapshots
  add constraint tcgplayer_price_snapshots_pkey primary key (id);
