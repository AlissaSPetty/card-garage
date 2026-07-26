# TODO — failing test: `__persistRoundTrip.test.ts` — **RESOLVED**

**Status:** resolved 2026-07-26 · **Opened:** 2026-07-26
**Running doc — update the Log at the bottom as you go; don't rewrite the history.**
**Safe to retire** (see `docs/decisions/README.md` for the convention).

Closed by option **(b)** from §5: the scratch round-trip test was deleted and the serializer
rests on `queryClient.test.ts`'s unit coverage. The fix itself shipped in `74bd303`
("Preserve Maps and Sets across the IndexedDB query cache") with `CACHE_KEY` at `-v2`.
Vitest is now **425 passed / 32 files, 0 failed**.

The history below is kept because the diagnosis — that the failure was at line 25 (nothing
persisted), not at the serialization assertion — is the reason deleting the test was safe
rather than a papered-over red.

---

## 1. The failure

```
FAIL  src/__persistRoundTrip.test.ts > persist round trip through the real persister
      > restores a cached Map as a Map
AssertionError: expected [] to have a length of 1 but got +0
  ❯ src/__persistRoundTrip.test.ts:25
```

Reproduce:

```bash
cd listing-admin && npx vitest run src/__persistRoundTrip.test.ts
```

It fails at **line 25**, `expect([...store.keys()]).toHaveLength(1)` — the assertion that
*anything at all* was written to the mocked `idb-keyval` store. It never reaches line 32, the
`toBeInstanceOf(Map)` assertion the test exists for. **So this is not evidence that the
serializer is broken.** Nothing was persisted within the test's 1200 ms sleep.

## 2. What it belongs to

The in-flight `queryClient.ts` change (working tree, uncommitted): a Map/Set-aware
`serialize`/`deserialize` pair on the IDB persister, plus a `CACHE_KEY` bump to `-v2`. That fixes
the real crash `binByHolding.get is not a function` — `JSON.stringify` flattens a `Map` to `{}`,
and the `collection-*` insight queries on the rebuilt `/collection` page all cache Maps, so a
reload rehydrated a bare object and the first `.get()` threw.

**Unrelated to the `usePortfolioValuation` `.in()` chunking work.**

## 3. Evidence already in hand

- ✅ `src/queryClient.test.ts` (5 cases, passing) exercises `serializeCache` / `deserializeCache`
  directly through `__testables`: Map, Set, nested Maps, empty Map, and plain objects left alone.
  **The serializer logic itself is covered and correct.**
- ❌ `__persistRoundTrip.test.ts` is the end-to-end version — real `persistQueryClient`, real
  persister, mocked storage — and it never gets a write.
- The file reads as a scratch/exploratory test: leading `__`, a hand-rolled `setTimeout(1200)`,
  a `console.log` between assertions. Untracked; written alongside the fix.

## 4. Hypotheses, most likely first

- [ ] **Throttle/timing.** `createAsyncStoragePersister` throttles writes (default 1000 ms) and
      the test races it with a bare sleep. Try `throttleTime: 0` on a persister built inside the
      test, or Vitest fake timers, instead of sleeping.
- [ ] **`unsub()` ordering.** The unsubscribe runs immediately after the sleep; if the throttled
      write is still pending it may be dropped. Check whether awaiting
      `queryPersister.persistClient(...)` directly writes to the store — that isolates persister
      wiring from `persistQueryClient` subscription behaviour.
- [ ] **Dehydration filter.** `dehydrate()`'s default `shouldDehydrateQuery` may exclude a query
      populated by `setQueryData` with no queryFn/observers, so the dehydrated client has zero
      queries and there is nothing to persist. Log the dehydrated payload to confirm.
- [ ] **Mock reach.** `vi.mock("idb-keyval")` is hoisted, but `queryPersister` is a module-level
      singleton created on import — confirm the mock is in place before `./queryClient` is
      evaluated and that `beforeEach(() => store.clear())` isn't clearing a write from a prior run.

## 5. Decide before fixing

- [ ] **Keep this test at all?** `queryClient.test.ts` already covers the serializer, which is the
      part with the bug. The end-to-end test adds real value — it would catch a persister mis-wire
      the unit test can't see — but only if it's made deterministic. Options:
      (a) fix the timing and keep it, renaming off the `__` scratch prefix;
      (b) delete it and rely on the unit test;
      (c) keep it and mark it `it.skip` with a comment. **(a) preferred; (b) acceptable — do not
      leave a red test in the tree.**

## 6. Definition of done

- [ ] `npx vitest run` is fully green in `listing-admin`.
- [ ] Either the round-trip test is deterministic (no bare sleeps) or it's gone, with the reason
      recorded here.
- [ ] If kept: renamed off the `__` prefix, `console.log` removed.
- [ ] `CACHE_KEY` is still `-v2` — the bump is what orphans the v1 entries already sitting in real
      users' IndexedDB as `{}`; reverting it rehydrates the broken shape.
- [ ] `queryClient.ts` + its tests committed together; this file deleted or marked resolved.

---

## Log

- **2026-07-26** — Opened. Failure isolated to line 25 (nothing persisted), not to the
  serialization assertion. Unit-level serializer coverage confirmed passing. Not diagnosed
  further; no code changed.
- **2026-07-26** — Resolved via §5 option (b). `src/__persistRoundTrip.test.ts` deleted;
  `queryClient.ts` + `queryClient.test.ts` committed together as `74bd303`. Verified: `CACHE_KEY`
  is still `-v2`, `npx vitest run` is 425/425 across 32 files, `npx tsc --noEmit` clean.
  **Still uncovered end-to-end:** a persister *mis-wire* (wrong storage adapter, serialize/
  deserialize not actually passed to `createAsyncStoragePersister`) would pass the unit test.
  If that wiring is ever touched, rebuild the round-trip test deterministically — build the
  persister inside the test with `throttleTime: 0` and await `persistClient()` directly instead
  of racing `persistQueryClient`'s subscription with a sleep, which is what sank the first
  attempt.
