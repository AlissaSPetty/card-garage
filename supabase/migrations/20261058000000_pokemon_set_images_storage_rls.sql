-- Storage read policy for the private `pokemon-sets` bucket (set logos/symbols).
--
-- 20261055000000 landed `public.pokemon_set_images` (card_set -> Storage PATHS)
-- and deliberately left display as a follow-up. This is the read side of that
-- follow-up: the bucket STAYS PRIVATE (operator decision 2026-09-15 -- the images
-- are only ever served through the site), so the frontend mints SIGNED URLs via
-- storage.createSignedUrls() rather than building public ones.
--
-- Signing is not a service-role operation: Storage evaluates a SELECT on
-- storage.objects as the CALLING role before it will issue a signature, so
-- without a policy every createSignedUrls() call fails and no set image renders.
-- Logged-out browsing is live and the catalog is public (20260810000000), so the
-- policy must cover anon as well as authenticated -- exactly the posture of the
-- `pokemon_set_images` table itself, which is public product data.
--
-- Scope is the bucket and nothing else: read-only, no INSERT/UPDATE/DELETE policy
-- (uploads stay a service_role/CLI operation, as with the original image dump),
-- and `bucket_id = 'pokemon-sets'` keeps it from widening any other bucket --
-- notably `avatars`, whose owner-scoped write policies live in 20261009000000.
--
-- Not a SECURITY DEFINER function, so invariant #9's `revoke execute` does not
-- apply. The bucket row itself was created outside migrations (manual upload run),
-- so this migration deliberately does NOT insert into storage.buckets -- a policy
-- referencing a bucket id is valid whether or not the bucket exists yet.

drop policy if exists "Set images are readable" on storage.objects;
create policy "Set images are readable"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'pokemon-sets');
