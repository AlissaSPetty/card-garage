# POST-04 — Sold Threshold Price Alerts

| Field | Value |
|-------|-------|
| **Story ID** | POST-04 |
| **Priority** | Post-MVP #4 (P3) |
| **Estimate** | **M — 2–3 engineering weeks** |
| **Difficulty** | 4.2 / 10 |
| **Depends on** | MVP-02 (Collector Pro or Seller Pro tier), POST-02 optional UX |
| **Displaces** | **TCGDex**, **Card Hedge** (listed-price alerts) |

---

## User Story

**As a** Collector Pro user holding a Umbreon VMAX Alt Art Reverse Holo,  
**I want** an email when the eBay **sold average** crosses above $400,  
**So that** I'm alerted on proven sale shifts, not TCGplayer ask changes that may not close.

**As a** seller watching a competitor card,  
**I want** to pin a card+finish with threshold alerts without adding to collection,  
**So that** I can react to market moves for inventory I don't own yet.

---

## Existing Repo Assets

- `market_sold_comp_snapshots` — trigger source on new rows
- Queue worker inserts snapshots on value change — alert evaluator runs after snapshot insert OR via cron comparing latest
- Supabase Auth email (basic) — prefer **Resend/Postmark** edge function

---

## Scope

**In:** `alert_subscriptions` table; CRUD UI on card detail; types: `sold_above`, `sold_below`, optional `tcgplayer_delta` secondary; email delivery; debounce (no more than 1 email per card/finish/24h); pg_cron or trigger-invoked `alert-dispatcher` edge function; tier gate: Collector Pro+.

**Out:** Web push; SMS; Whatnot prices; push to mobile app.

---

## Acceptance Criteria

1. User creates alert: card_id + finish + threshold_cents + direction — persisted with RLS.
2. When new snapshot crosses threshold, email sent within 15 min (cron granularity).
3. Flapping prices: debounce prevents >1 alert per 24h unless threshold crossed again after revert (document behavior).
4. User deletes alert — no further emails.
5. Free tier cannot create alerts — upgrade CTA.

---

## Business Rules

1. Alerts evaluate **sold snapshot values**, not every `updated_at` bump without value change.
2. Max alerts per tier: Free 0, Collector Pro 25, Seller Pro 25, Shop 100.
3. Email must include: card name, finish, old avg → new avg, sample_size, link to card detail.
4. Opt-out link required (CAN-SPAM).
5. Alert dispatcher uses service role; never exposes user emails in logs.

---

## Technical Notes

```sql
create table public.alert_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pokemon_card_image_id uuid not null references pokemon_card_images(id),
  card_type public.market_rss_card_type not null,
  alert_kind text not null check (alert_kind in ('sold_above', 'sold_below')),
  threshold_cents int not null,
  last_triggered_at timestamptz,
  created_at timestamptz default now(),
  unique (user_id, pokemon_card_image_id, card_type, alert_kind, threshold_cents)
);
```

Dispatcher: pg_cron every 5 min → edge `alert-dispatcher` OR pure SQL function with `pg_net` + Resend API.

Hook point: AFTER INSERT on `market_sold_comp_snapshots` → `pg_notify` optional; cron is simpler for MVP alerts.

---

## Questions & Follow-ups

1. **Watchlist without collection** — same table or separate `watchlist_items`?
2. **Alert on Hot 24 entry** — see POST-05.
3. **In-app notification center** before email?

---

## Time: 10–15d (2–3w)
