-- Codify prod schema drift: the pgstattuple extension was enabled directly in
-- prod (ad hoc, during the 2026-07-16 tcgplayer_price_snapshots on-disk size
-- measurement — see SNAPSHOT_RETENTION_DECISION.md) but existed in no
-- migration, so the schema-drift CI tripwire failed on every push since.
-- pgstattuple is a read-only diagnostic extension (tuple-level bloat/size
-- stats); keeping it is useful for the still-open snapshot retention decision.
create extension if not exists "pgstattuple" with schema "public";
