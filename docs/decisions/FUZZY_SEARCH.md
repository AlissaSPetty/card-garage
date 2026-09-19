# Fuzzy catalog search — decision record

**Shipped 2026-09-18 in five phases.** Branch `fuzzy-matching`; migrations
`20261064000000_search_token_dictionary.sql`,
`20261065000000_card_search_alias.sql` and
`20261066000000_list_card_rarities.sql`.

History, not a work queue. CLAUDE.md wins on any disagreement.

---

## The complaint

Catalog search was one `ilike '%<the whole query as typed>%'` on `name`. That
makes the catalog's own spelling, punctuation and word order a precondition for
finding anything. Measured against the real 32,828-row catalog, every one of
these returned **zero rows**:

| typed | catalog |
|---|---|
| `mr mime` | "Mr. Mime" — nobody types the period |
| `ho oh` | "Ho-Oh" |
| `type null` | "Type: Null" |
| `porygon z` | "Porygon-Z" |
| `pika vmax` | "Pikachu VMAX" |
| `elite trainer box surging` | "Surging Sparks Elite Trainer Box" — sealed names lead with the set |
| `charizrd`, `blastoice`, `rayquayza`, `gardevior` | plain typos |
| `surging sparks etb` | an abbreviation that appears nowhere in any name |
| `charizard illustration rare` | a rarity — a word that is in the `rarity` COLUMN and in no card name |

Five different failures, and they need five different fixes. That is why this
shipped as five phases and not one clever matcher.

---

## What shipped

A **relaxation ladder**: probe from most precise to least and take the first
tier that returns anything.

| tier | filter | fixes |
|---|---|---|
| 0 | `ilike '%term%'` — the original phrase filter | nothing new; it is the *baseline* |
| 1 | `\ytoken\y` for every token, ANDed | punctuation + word order |
| 2 | "variant B": last token as a prefix, short earlier tokens bounded | half-typed last word |
| 3 | rescue — alias expansion, then **rarity routing**, then typo correction — then re-enter at tier 0 | abbreviations + rarities + misspellings |

**The property that makes it safe: any query that returns rows today resolves
at tier 0, whose filter is byte-identical to the pre-phase-1 one.** Phase 1 on
its own widened working queries (`mew ex` 24→91, `charizard ex` 61→78, because
a prefix match admits every `mewtwo` for a typed `mew`); the ladder gives back
the recall without the trade. Measured, and executable in
`__tests__/integration/searchTierLadder.integration.test.ts`:

```
                             t0 /  t1 /  t2  ->  ladder
mew ex                       24 /  24 /  91  ->  24   (tier 0)
charizard ex                 61 /  75 /  78  ->  61   (tier 0)
mewtwo v                     23 /  18 /  27  ->  23   (tier 0)
chari                       302 /   0 / 302  ->  302  (tier 0)
pikachu vmax                 18 /  18 /  18  ->  18   (tier 0)
mr mime                       0 /  40 /  40  ->  40   (tier 1)
ho oh                         0 /  62 /  62  ->  62   (tier 1)
type null                     0 /   8 /   8  ->  8    (tier 1)
porygon z                     0 /  26 /  26  ->  26   (tier 1)
elite trainer box surging     0 /   7 /   7  ->  7    (tier 1)
pika vmax                     0 /   0 /  18  ->  18   (tier 2)
surging sparks etb            0 /   0 /   0  ->  tier 3
charizard illustration rare    0 /   0 /   0  ->  tier 3 (routed: 4)
```

`chari` is the case that kills a naive implementation: tier 1 is **0** rows and
tier 2 is 302, so the search for a landing tier must climb **past** an empty
middle rung, never stop at it.

---

## Rejected designs

### 1. Whole-row trigram matching (`word_similarity` / `<%`)

The obvious "just make it fuzzy" answer, evaluated in phase 1 and rejected:

- **same recall** as the tokenized word-boundary match, so nothing gained;
- **poor ranking** — six results tied at similarity 1.00 on `mr mime`, with no
  way to break the tie;
- **not expressible in PostgREST.** `<%` ordering needs
  `order by similarity(...) desc`, and PostgREST's `.order()` takes COLUMNS,
  not expressions. Adopting it means rewriting the entire grid query as an
  RPC — filters, sorts, estimated counts, owned-id chunking, the lot.

Phase 2 re-rejected it for the typo case for the same third reason, and instead
matched against a **4,755-row token dictionary** rather than the 32,828-row
table. Correcting a misspelled *word* is a sub-millisecond lookup; the corrected
words then go back through the existing, unchanged grid query.

### 2. Ranking the results (exact phrase > exact word > prefix)

The other obvious answer, and the one phase 3 was originally briefed as.
**It is not implementable here:**

- `.order()` takes columns, not expressions, so
  `order by (name ~* '\ymew\y')::int desc` cannot be expressed; and
- the grids are **server-paginated**, so a client-side re-sort would only
  reorder the page in hand. The codebase already carries this warning in the
  `unreleasedLast` note in `pokemonDashboardGridFetch.ts`.

Successive relaxation is the replacement: **the tier IS the ranking.** It costs
one extra round trip per empty tier — and only on a query that returns nothing
today, where the user is currently getting an empty grid anyway. Each probe
measured 1.4–6.6 ms server-side.

### 3. Deriving the alias vocabulary

Rejected without being tried, and the reasoning should stick: `etb` is not an
edit of, a prefix of, or similar to "elite trainer box" — they share no
trigrams. Nothing in the data connects them. `card_search_alias` is a
hand-curated table for the same reason `pokemon_series_group` is, and the
operator's feed for new rows is the `admin_search_zero_results` view.

---

## Findings worth keeping

### pg_trgm's GUC is superuser-only until the library loads (42501)

`suggest_search_tokens()` needs `pg_trgm.similarity_threshold` set to 0.35 for
the `%` operator to use the GIN index. Writing that as a `SET` clause on the
function **failed to apply**:

```
ERROR: permission denied to set parameter "pg_trgm.similarity_threshold" (SQLSTATE 42501)
```

Until pg_trgm's shared library is loaded into the backend the GUC is an unknown
**placeholder**, and setting a placeholder requires SUPERUSER — which Supabase's
`postgres` role is not (`usesuper = f`). It *appeared* to work under `psql` only
because the `create index … gin_trgm_ops` earlier in the same session had
already loaded the library; that is ordering luck the CLI's apply path does not
reproduce, and it would have failed `supabase db push` on production.

The fix is in the function body: call `extensions.show_limit()` first (its real
job here is loading the library, which turns the GUC into a normal USERSET one),
then `set_config(..., true)` — **SET LOCAL**, so it reverts at transaction end
and no pooled PostgREST connection keeps it.

### GIN `fastupdate = off` and an in-refresh `ANALYZE`

Two separate reasons the planner refused the trigram index, both invisible
except immediately after a rebuild, both found with `EXPLAIN`:

- **No statistics.** A freshly rebuilt table has none until autovacuum notices
  it: 6.7 ms seq scan vs 0.19 ms bitmap index scan. `refresh_card_name_tokens()`
  therefore `ANALYZE`s itself (legal inside a transaction, unlike `VACUUM`).
- **GIN's pending list.** With the default `fastupdate`, new entries buffer in a
  list every index scan must walk linearly, and the planner costs a scan
  accordingly: 5.5 ms seq scan vs 0.13 ms index scan. The table is written once
  a day in bulk and read on every rescue, so the pending list buys nothing.

Both regress silently: autovacuum eventually flushes the list and refreshes the
stats, and the plan "recovers". Re-run `EXPLAIN` **right after** a refresh.

### A bare `DELETE` 21000s through PostgREST

Supabase runs the API roles with `sql_safe_updates` on, so the rebuild's
`delete from …` raised *"DELETE requires a WHERE clause"* the moment the
function was called through the API rather than by pg_cron. It is
`delete … where true`. `TRUNCATE` would dodge it too but takes an ACCESS
EXCLUSIVE lock and would block a concurrent lookup for the length of the
rebuild; `DELETE` lets readers keep going on the old snapshot, which is also
what makes the rebuild atomic under MVCC.

### The anti-loop rule

**This is the thing most likely to be broken by a well-meaning future change.**
Auto-applying a rewrite and deciding from the CURRENT result whether to keep it
is an infinite loop, at two levels:

```
tier:       tier 2 finds rows -> "we have rows, drop back to tier 0" ->
            0 rows -> climb -> rows -> drop back -> ...
correction: 0 rows -> correct -> non-zero -> withdraw the correction ->
            the typed term is empty again -> correct -> ...
```

So both are **latched, keyed and monotone** (`useSearchLadder.ts`):

- the tier never decreases while the key is unchanged, where a key is the
  search name plus every filter that changes the result set but **not** the page
  (so a tier resolved under one set filter cannot leak into another, and paging
  cannot re-resolve);
- `typedExhausted` — "tiers 0–2 all came up empty for the term **as typed**" —
  is set once and never cleared while that key is unchanged, *including* after a
  rescue makes the grid non-empty;
- an applied rescue is never withdrawn because the rescued search is *also*
  empty — withdrawing re-runs the typed term, which is empty, which re-rescues.

Nothing downstream may read the live row count. A test that only counts fetches
**cannot see a tier oscillation** — TanStack serves the cached lower tier
without a request — so the suites sample the rendered state across ticks
instead. Both loops were verified by deliberately introducing them.

### Never rewrite silently

The rescue auto-applies and says so: *Showing results for "X" · Search instead
for "Y"*, where the second is a control that pins the term verbatim and stops
correcting it. Same convention as `describeCardSearch()`'s parse echo — silently
rewriting a query reads as a bug the first time it guesses wrong.

### What the zero-result log now records

`logZeroResultSearch` fires only when the **whole ladder** comes up empty for
the term as typed. A term rescued at tier 1 or 2 is no longer a failed search
and logging it would fill the operator's list with queries that work. It still
fires when tier 3 rescues the query, because the spelling the user chose really
did find nothing, and a typo or a missing alias is exactly what that log exists
to surface.

---

## Phase 5 — rarity routing (2026-09-18)

An earlier version of this record said rarity was **out of scope and unfixable
by any phase of this plan**. That was true of everything above it, and it is no
longer true: phase 5 stops trying to find the word in `name` and moves it to
the column it actually lives in.

`charizard illustration rare` returned **0 at every rung**. Rarity is a closed
set of catalog values (28 on the singles side; `Code Card` and `None` are
sealed-only and excluded), and matching the typed words against those VALUES
gives the intended semantics with **no curation table at all**:

| typed | routed to |
|---|---|
| `illustration rare` | Illustration Rare **+ Special Illustration Rare** |
| `special illustration rare` | Special Illustration Rare |
| `secret rare` / `double rare` | exactly that one |
| `ultra rare` | Ultra Rare + Shiny Ultra Rare |
| `hyper rare` | Hyper Rare + Mega Hyper Rare |
| `ace spec` | ACE SPEC Rare |

The first row is an explicit operator requirement, and "all words present"
(rather than exact value equality) is what delivers it.

**The words are ROUTED, never DROPPED.** Dropping an unmatched word was
explicitly rejected: it turns "no results" into "results for a query I did not
ask for", and leaves the disclosure notice nothing honest to say.

### The single-token guard

A bare `rare` is all-words-present in **23 of the 28** values — a filter that
filters nothing. So a **one-token** span routes only when it equals a COMPLETE
rarity value (`rare` → just `Rare`); **two or more** match by all-words-present.
Predictable beats clever.

### The hazard, and why the ladder is the whole answer

**Rarity words are real card names.** There are **58 "Rare Candy" cards** and
their rarity is `Uncommon`/`None`, so routing `rare` there returns **zero** —
precisely the bug this design has to avoid. Cards are also literally named
`Garchomp (120 Secret Rare)`.

The ladder handles it for free: `rare candy` matches **58 rows at tier 0**, so
rescue never runs and nothing is routed. The pure matcher, asked directly, *does*
route a bare `rare` — that asymmetry is deliberate and is pinned by tests at
both levels. **This is why routing lives at tier 3 and must never be moved
earlier or applied as a pre-pass.**

### Order inside the rescue

alias-expand → rarity-route → typo-correct the remainder.

* Aliases first, so `sir` → `special illustration rare` → routed; an
  abbreviation composes with routing at no extra machinery.
* Correction **last**, and only over tokens neither of the first two consumed —
  `illustration` is a perfectly good English word with real trigram neighbours,
  and letting the dictionary "fix" it would destroy the routing.

### Singles only

Sealed rows carry blank / `Code Card` / `Promo` rarity, so routing in sealed
mode would guarantee zero results. `list_pokemon_card_rarities()` excludes them
in SQL, sealed surfaces pass an empty vocabulary, and no Rarity control renders
there.

### Rarity abbreviations that earned their place — and one that did not

`sir` / `sar` → `special illustration rare`, `acespec` → `ace spec`. Each had
to clear two bars: the expansion must reach real rows, **and** the typed query
must actually come up empty at tiers 0–2, or rescue never runs and the row is
dead weight.

**`alt art` was dropped on the second bar.** It lands at **tier 2 with 82
rows**, because "Alternate Art" / "Alternate Full Art" are real TCGplayer NAME
qualifiers ("Mew VMAX (Alternate Art Secret)"). Those matches are the right
answer. `ir` / `ur` / `hr` were left out as too collision-prone (a bare `ir`
substring-matches 1,638 names), and `gold rare` → `hyper rare` was dropped
because the recall is measurable but the nomenclature equivalence is not.

---

## Out of scope — the next reader should know

Also not done, deliberately: collection quick-add and the CSV importer keep
their own matching. Quick-add is a five-result accelerator, and the importer
already runs a strict-then-tokenized two-rung ladder whose widening could flip a
`matched` row to `ambiguous` — a silent regression in an import.

---

## Where the code lives

| | |
|---|---|
| tokenizer, tiers, spans, alias matching, rarity matching (all pure) | `listing-admin/src/cardNameSearch.ts` |
| ladder + rescue state machine | `listing-admin/src/useSearchLadder.ts` |
| dictionary RPC wrapper + the rescue itself | `listing-admin/src/searchSuggest.ts` |
| alias table read | `listing-admin/src/searchAliases.ts` |
| rarity vocabulary read (dropdown options + routing vocabulary, one fetch) | `listing-admin/src/cardRarities.ts` |
| the Rarity toolbar control | `listing-admin/src/catalogFilters.tsx` |
| the disclosure | `listing-admin/src/SearchSuggestionNotice.tsx` |
| tier applied to the query | `listing-admin/src/pokemonDashboardGridFetch.ts` |
| wired on four surfaces | `PokemonDashboard.tsx` (singles + sealed), `SearchPage.tsx` (both sections) |
| dictionary + RPC + pg_cron | `supabase/migrations/20261064000000_search_token_dictionary.sql` |
| alias table | `supabase/migrations/20261065000000_card_search_alias.sql` |
| rarity vocabulary RPC + rarity aliases | `supabase/migrations/20261066000000_list_card_rarities.sql` |
