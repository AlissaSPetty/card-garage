-- Graded comp dedup — fix double-counting (DATA_CONFIDENCE_PLAN item 3).
--
-- processSoldFinish() blind-inserted graded items on every refresh, so a card
-- refreshed N times accumulated N copies of the same graded sale. This adds an
-- ebay_item_id column + a unique index so the worker can upsert with
-- ignoreDuplicates, mirroring uq_market_observed_sales_disappearance.

alter table public.graded_card_sold_comps
  add column if not exists ebay_item_id text;

-- Collapse existing duplicates before adding the constraint. Pre-existing rows
-- have a null ebay_item_id, so we cannot dedup by it; instead keep the earliest
-- row (min(id)) per logical sale. ctid is the physical row identifier — id is a
-- uuid here so we compare ctid against the minimum within each logical group.
delete from public.graded_card_sold_comps g
using (
  select
    min(ctid) as keep_ctid,
    pokemon_card_image_id,
    card_type,
    grading_company,
    grade,
    price_cents,
    sold_at
  from public.graded_card_sold_comps
  group by
    pokemon_card_image_id,
    card_type,
    grading_company,
    grade,
    price_cents,
    sold_at
) d
where g.pokemon_card_image_id = d.pokemon_card_image_id
  and g.card_type = d.card_type
  and g.grading_company = d.grading_company
  and g.grade = d.grade
  and g.price_cents = d.price_cents
  and g.sold_at is not distinct from d.sold_at
  and g.ctid <> d.keep_ctid;

-- Dedup future inserts keyed on the eBay listing id. Partial index so legacy
-- rows with null ebay_item_id don't collide (a single null index entry would
-- otherwise reject all but one null-id row).
create unique index if not exists uq_graded_card_sold_comps_item
  on public.graded_card_sold_comps (ebay_item_id)
  where ebay_item_id is not null;
