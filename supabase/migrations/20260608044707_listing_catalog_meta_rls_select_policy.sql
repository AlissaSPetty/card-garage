-- listing_catalog_meta had RLS enabled but no policies, so security invoker
-- functions returned empty results for authenticated/anon callers.
create policy "authenticated users can read catalog meta"
  on public.listing_catalog_meta
  for select
  to authenticated
  using (true);
