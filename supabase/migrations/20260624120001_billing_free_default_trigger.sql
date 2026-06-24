-- Extend handle_new_user() to also provision a free billing_subscriptions row.
-- Any user created via the app starts on the free tier; Stripe webhooks upgrade them.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, agreed_to_terms_at)
  values (new.id, new.email, now());

  insert into public.billing_subscriptions (user_id)
  values (new.id);

  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
