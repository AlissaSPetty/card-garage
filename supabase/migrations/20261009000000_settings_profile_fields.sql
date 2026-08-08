-- Settings page (2026-08-08): the profile fields the /settings rebuild edits.
--
-- The profiles table (20260624041814) already carries display_name; the
-- settings page also lets a collector pick a public @username, upload a
-- profile photo, and opt out of specific emails. Rather than a second table,
-- these are columns on the row the user already owns (RLS: read/update own row
-- from 20260624041814 covers them for free).
--
-- Notification prefs default TRUE (opt-out, not opt-in): a new account keeps
-- getting the emails it would get today until it explicitly turns one off. The
-- only sender wired to honor a flag today is alert-dispatcher (price alerts);
-- the digest / news / account-security flags persist ahead of their senders.

alter table public.profiles
  add column if not exists username   text,
  add column if not exists avatar_url text,
  add column if not exists notif_price_alerts     boolean not null default true,
  add column if not exists notif_weekly_digest     boolean not null default true,
  add column if not exists notif_product_news      boolean not null default true,
  add column if not exists notif_account_security  boolean not null default true;

-- Username shape: 3–30 chars, lowercase letters/digits/underscore. Stored as
-- entered (we lowercase on write in the app), but the constraint pins the set
-- so a stray "@" or space can never reach the public @handle surface.
alter table public.profiles
  drop constraint if exists profiles_username_format;
alter table public.profiles
  add constraint profiles_username_format
  check (username is null or username ~ '^[a-z0-9_]{3,30}$');

-- Case-insensitive uniqueness. cardgarage.co/@samo and /@SAMO must not be two
-- accounts; we lowercase on write, and this index is the hard guard.
create unique index if not exists uq_profiles_username_lower
  on public.profiles (lower(username))
  where username is not null;

-- ── avatars storage bucket ───────────────────────────────────────────────
-- Private bucket; the app reads photos through signed URLs (or public URLs if
-- flipped public later). One folder per user keyed by auth uid, so the RLS
-- policies below can scope every object to its owner by the leading path segment.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152, -- 2 MiB; a profile photo has no reason to be larger
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Owner-scoped writes: a user may only touch objects under a top-level folder
-- named for their own uid (avatars/<uid>/<file>). Reads are public because the
-- bucket is public (photos appear on shared collections).
drop policy if exists "Avatar images are publicly readable" on storage.objects;
create policy "Avatar images are publicly readable"
  on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "Users upload own avatar" on storage.objects;
create policy "Users upload own avatar"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users update own avatar" on storage.objects;
create policy "Users update own avatar"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users delete own avatar" on storage.objects;
create policy "Users delete own avatar"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
