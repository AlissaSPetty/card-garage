-- Sealed dashboard: scope the Set dropdown to the selected Series (one-way).
--
-- Replaces the deliberately-independent posture from 20260821000000: series
-- now filters the set list (like the singles filters), but a chosen set never
-- narrows the series list — the Series dropdown stays the full sealed series
-- list at all times, so the user can always change series out of a dead end.
--
-- Signature change (added p_series), so drop-then-create rather than
-- `create or replace`, which would leave a zero-arg overload behind.

drop function if exists public.list_distinct_sealed_card_sets();

create or replace function public.list_distinct_sealed_card_sets(p_series text default '')
returns table (card_set text, sort_newest date)
language sql
stable
security invoker
set search_path = public
as $$
  select
    b.card_set,
    max(b.set_release_date) as sort_newest
  from public.pokemon_sealed_products_browse b
  where b.card_set is not null
    and btrim(b.card_set) <> ''
    and (btrim(coalesce(p_series, '')) = '' or b.series = btrim(p_series))
  group by b.card_set
  order by max(b.set_release_date) desc nulls last, b.card_set;
$$;

comment on function public.list_distinct_sealed_card_sets(text) is
  'Distinct card_set names among sealed products (pokemon_sealed_products_browse rows), newest release first. Scoped to p_series when given (the sealed Series dropdown filters the Set dropdown); empty/null p_series returns every sealed set. The reverse never happens - the Series list is never scoped by the selected set.';

grant execute on function public.list_distinct_sealed_card_sets(text) to anon, authenticated;
