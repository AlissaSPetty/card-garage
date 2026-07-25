# POST-23 — User Weekly Email Digest

| Field | Value |
|-------|-------|
| **Story ID** | POST-23 |
| **Priority** | Post-MVP #23 |
| **Estimate** | **S — 3–5 days** |
| **Difficulty** | 3.5 / 10 |
| **Depends on** | POST-08/POST-10 (portfolio value + snapshots, shipped), POST-04/05 (alert delivery via Resend, shipped) |
| **Displaces** | Collectr's push re-engagement; the reason a user remembers the app exists |

---

## User Story

**As a** signed-up collector or seller who doesn't open the app daily,
**I want** a weekly email summarizing what changed in my portfolio and watchlist,
**So that** I find out my holdings moved without having to remember to check.

---

## Competitive Context

Re-engagement between sessions is where portfolio apps win or churn. Every piece of
plumbing this needs — a scheduled evaluator, a Resend sender, per-user value snapshots —
already exists and runs in production for operator digests and price alerts. This story is
almost entirely composition.

---

## Gating Consideration (read before scheduling)

As of 2026-07-25 production has **5 profiles, 4 users with any collection rows, and 10
alert subscriptions**. A weekly digest to that audience is not a product feature, it is a
cron job emailing the operator.

**Do not schedule the cron until there is an audience.** Two sane triggers: a user count
worth mailing (~50+ with non-empty collections or watchlists), or an explicit decision to
dogfood it. The code can land before then — build it, test it, leave the pg_cron schedule
out of the migration or scheduled and inert. Sending is also the one irreversible part of
this feature: a bad first digest is not something you can un-send.

---

## Existing Repo Assets

| Asset | Reuse |
|-------|-------|
| `supabase/functions/alert-dispatcher/` | The working pattern: pg_cron → Edge Function → Resend, per-user send, mark-only-after-2xx |
| `_shared/listing/alert_email.ts` | Email composer + its Jest tests — extend, don't fork |
| `portfolio_value_snapshots` | Week-over-week portfolio delta, already written daily by `portfolio-snapshot` |
| `watchlist` (`20260828000000`) | Followed cards for the "watched cards moved" section |
| `dashboard_hot_movers` / `dashboard_hot_mover_entries` | Movement data, already computed |
| `market_deal_finder` (`20260920000000`) | Optional "deals on cards you watch" section |
| `run_data_health_digest()` | Reference for digest-shaped SQL, but note this is operator-facing, not user-facing |
| `RESEND_API_KEY` / `ALERT_EMAIL_FROM` | Same secrets; no new env vars if reused |

---

## Scope

**In:** Weekly per-user digest email — portfolio value + week-over-week change, top movers
among owned and watched cards, triggered-alert recap, optional under-comp listings on
watched cards; per-user opt-out; a scheduled evaluator following the `alert-dispatcher`
pattern; skip-empty logic.

**Out:** Daily cadence; SMS/push; marketing/lifecycle email; per-section subscription
preferences (one on/off switch for v1); in-app notification center.

---

## Acceptance Criteria

1. A user with a non-empty collection receives one email per week containing their current
   portfolio value and the week-over-week change in dollars and percent.
2. A user with **nothing to say** (empty collection and watchlist, no alerts fired) receives
   **no email** — silence is the correct output, not an empty template.
3. Opting out stops delivery within one cycle, and every email carries a working
   unsubscribe link.
4. One send per user per week even if the function is invoked repeatedly — re-running the
   job does not double-send.
5. A send failure for one user neither blocks nor duplicates any other user's send.
6. The email renders legibly in Gmail, Apple Mail, and Outlook web, and degrades to
   readable plain text.

---

## Business Rules

1. **Never email a user another user's data.** All queries are user-scoped; the writer runs
   with service role, so RLS is not the backstop here — the query is.
2. Delivery state is marked **per user, only after that user's send returns 2xx** — copy
   `alert-dispatcher`'s contract exactly; never bulk-mark before sending.
3. Unsubscribe is honored unconditionally and immediately, including for transactional-
   looking sections.
4. pg_cron only, per invariant #3 — no GitHub Actions schedule.
5. Stub-mode parity: with `RESEND_API_KEY`/`ALERT_EMAIL_FROM` unset, the function logs and
   marks nothing, exactly like `alert-dispatcher`.
6. No PII in logs.

---

## Technical Notes

- New Edge Function `user-weekly-digest`; needs `verify_jwt = false` in
  `supabase/config.toml` and `x-cron-secret` auth — **this was the exact 2026-07-07
  outage** (`alert-dispatcher` was merged, never deployed, and missing `verify_jwt`,
  so cron POSTed into a 404 silently for days). Confirm with `supabase functions list`
  after deploy, and check `cron_http_errors`.
- Needs a per-user opt-out column plus a last-sent timestamp for AC #4 idempotency —
  `profiles` is the natural home; a dedicated preferences table only if per-section
  toggles arrive later.
- Paginate every read with `.range()` and use skip-and-log per batch, per the
  `portfolio-snapshot` remediation (Phase 9) — do not let one user's oversized collection
  500 the whole run.
- Week-over-week delta compares today's `portfolio_value_snapshots` row against the row
  ~7 days back; **forward-fill** — a missing snapshot means no data, not a 100% drop.
- Add a zero-write sentinel to `run_data_health_digest()` once scheduled, matching
  `portfolio_snapshot_stalled`.

---

## Questions & Follow-ups

1. Send day/time, and does it localize per user or fire once globally in UTC?
2. Default on or off for existing users? (Opt-in default is the safer read of consent, at
   the cost of reach.)
3. Free-tier included, or a paid retention perk? Note the free tier currently has no
   portfolio history — a digest with no week-over-week line is thin.
4. Does the deals section belong here, or does it make the email feel like advertising?

---

## Definition of Done

- [ ] `user-weekly-digest` function + `verify_jwt = false` in `config.toml` + **verified deployed**
- [ ] Composer extends `alert_email.ts`, Jest-tested incl. the empty-digest skip
- [ ] Opt-out column + unsubscribe link, tested end to end
- [ ] pg_cron schedule **left unscheduled until the audience threshold is met** (see Gating)
- [ ] `CLAUDE.md` + `docs/OPERATIONS.md` (cron table, env vars) updated in the same change

---

## Time: 3–5d
