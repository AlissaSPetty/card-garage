# POST-07 — Collector Portfolio: Core Collection (C1)

| Field | Value |
|-------|-------|
| **Story ID** | POST-07 |
| **Priority** | Post-MVP #7 (P2 phase C1) |
| **Estimate** | **M — 3–4 engineering weeks** |
| **Difficulty** | 5.8 / 10 |
| **Depends on** | MVP-01, MVP-02 (Collector Pro tier optional at launch) |
| **Displaces** | **Collectr**, **Dex TCG**, **Pokellector** (collection without sold truth) |

---

## User Story

**As a** collector,  
**I want to** search the ~32,500 catalog, pick a finish, set quantity, and save cards to my personal collection,  
**So that** I track what I own in one place linked to the same catalog IDs the pricing pipeline uses.

**As a** seller-collector,  
**I want** separate collection entries per finish (RH ≠ Normal),  
**So that** my inventory matches how eBay listings and sold comps are structured.

---

## Existing Repo Assets

- `pokemon_card_images` search (dashboard grid fetch patterns)
- `tcgplayerActiveFinishes()` for finish picker
- `market_rss_card_type` enum
- Auth + RLS patterns from MVP-01

---

## Scope

**In:** `user_collection_items` table; add/remove/edit quantity; condition enum optional (Raw, PSA 10, etc.); purchase_price_cents optional; collection list page `/collection`; search-add modal reusing catalog search; RLS strict `user_id`; sealed products — **phase C1b** if catalog sealed SKUs ready.

**Out:** Valuation (POST-08); movers (POST-09); CSV import (POST-12); scanner (POST-16).

---

## Acceptance Criteria

1. CRUD collection items scoped to `auth.uid()` — cross-user read impossible.
2. Unique constraint `(user_id, pokemon_card_image_id, card_type, condition)` or allow duplicate rows with merge on add — **pick one** (recommend unique per finish+condition).
3. Add flow: search → select card → choose finish from active finishes → qty ≥1 → save.
4. List view: sort by name, set, date added; filter by set.
5. Free tier: unlimited tracked items; collection management is fully accessible regardless of tier. Price history and portfolio value-over-time chart require Collector Pro (POST-10).

---

## Business Rules

1. `card_type` must be valid for card via `tcgplayer_active_finishes()` — reject invalid finishes server-side.
2. Deleting catalog card cascades or soft-handles collection rows (FK `on delete restrict` + UI "unknown card").
3. Collection data **never** affects global sold comps writes directly.
4. Quantity integer ≥1; max 9999 per line sanity cap.

---

## Technical Notes

```sql
create table public.user_collection_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pokemon_card_image_id uuid not null references pokemon_card_images(id),
  card_type public.market_rss_card_type not null,
  quantity int not null default 1 check (quantity between 1 and 9999),
  condition text default 'raw',
  purchase_price_cents int,
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (user_id, pokemon_card_image_id, card_type, condition)
);

alter table public.user_collection_items enable row level security;
create policy "own collection" on public.user_collection_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

UI: `CollectionPage.tsx`, `AddToCollectionModal.tsx`, nav link in header.

---

## Questions

1. Sealed SKUs in C1 or separate story?
2. Graded condition affects pricing later — store as metadata only for now?
3. Duplicate scan increment (POST-16) — design quantity bump API now?

---

## Time: 15–20d (3–4w)
