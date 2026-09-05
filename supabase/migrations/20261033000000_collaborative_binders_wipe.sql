-- ---------------------------------------------------------------------------
-- Collaborative Binders — pre-M1 DESTRUCTIVE WIPE of all user-owned data.
-- ---------------------------------------------------------------------------
--
-- ⚠️  THIS DELETES EVERY USER'S COLLECTION, LOTS, GRADED HOLDINGS, ALERTS,
--     WATCHLIST AND PORTFOLIO HISTORY. It is deliberate and pre-launch:
--     the Collaborative Binders work re-keys the collection tables from
--     "one owner" to "one collection with N members", changes
--     portfolio_value_snapshots' primary key from (user, date) to
--     (collection, date), and adds NOT NULL collection_id to
--     user_collection_card_lots. Migrating the handful of pre-launch rows
--     through those shape changes costs more than it is worth, and a
--     half-migrated collection is worse than an empty one.
--
--     DO NOT replay this migration against a database that holds real user
--     data you intend to keep. It is safe to apply exactly once, before the
--     feature launches.
--
-- Catalog/market data (pokemon_card_images, market_sold_comps, the BIN
-- crawl, snapshots, the queue) is NOT touched — only user-owned rows.
--
-- After the wipe every existing auth user is re-seeded with exactly one
-- personal collection (is_default = true, 'My Collection'), which is the
-- shape M1 (20261034000000) expects. collection_members does not exist yet;
-- M1 creates it and seeds one 'owner' row per collection.
-- ---------------------------------------------------------------------------

begin;

-- Order note: TRUNCATE ... CASCADE would pull these in anyway (the item
-- tables reference user_collections), but listing them explicitly documents
-- the blast radius and keeps the statement from silently growing if a new
-- child table is added later. One statement so no FK is ever transiently
-- violated.
truncate table
  public.user_collection_card_lots,
  public.user_collection_cards,
  public.user_graded_cards,
  public.portfolio_value_snapshots,
  public.alert_subscriptions,
  public.watchlist,
  public.user_collections
cascade;

-- Re-seed one personal collection per existing auth user.
--
-- Deliberately driven off auth.users rather than profiles: profiles is
-- populated by the on_auth_user_created trigger, and a user created before
-- that trigger existed (or by a direct admin insert) would otherwise silently
-- lose their personal collection. `is_default` defaults to true and `name`
-- defaults to 'My Collection'; both are written explicitly so this row's
-- shape does not depend on a future default change.
--
-- The user_collections_one_default_per_user partial unique index makes this
-- idempotent-by-construction on re-run (one default per user); the ON
-- CONFLICT clause is unreachable after the truncate above but documents that.
insert into public.user_collections (user_id, name, is_default)
select u.id, 'My Collection', true
  from auth.users u
on conflict do nothing;

commit;
