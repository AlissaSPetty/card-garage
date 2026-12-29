import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useAddCard } from "../addCard";
import { useActiveCollection } from "../activeCollection";
import { collectionWriteGate } from "../collectionWriteGate";
import { ProductTile } from "../ProductTile";
import { setDisplayName } from "../setKinds";
import { isPaidTier } from "../tierConfig";
import { useCollectionAdjust } from "../useCollection";
import { useCollectionCapabilities } from "../useCollectionCapabilities";
import { useGradedCollectionAdjust } from "../useGradedCollection";
import { useIsOperator } from "../useIsOperator";
import { usePortfolioValuation, type PortfolioLine } from "../usePortfolioValuation";
import { useSubscriptionTier } from "../useSubscriptionTier";
import {
  BackTrail,
  Btn,
  Checkbox,
  Chip,
  ChipRow,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  FilterButton,
  Hero,
  IconClose,
  IconSearch,
  Note,
  Page,
  SectionHead,
  Segmented,
  Sheet,
  SkeletonTiles,
  Stepper,
  TileGrid,
  formatMoney,
  type SortDir,
} from "../ui";
import {
  groupHoldings,
  holdingKey,
  isGraded,
  matchesQuery,
  type HoldingsGrouping,
} from "./collectionMetrics";
import { countCopies, countSentence, countWords, lineName, lineVersion, plural } from "./collectionView";
import { sortLines, sortOptions, type HoldingSort } from "./CollectionSections";
import HoldingTile from "./HoldingTile";
import { usePriceChanges } from "./usePriceChanges";
import { useQuickAddSearch } from "./useQuickAddSearch";
import "./collection.css";

type Show = "all" | "raw" | "graded";
type Type = "all" | "cards" | "boxes";
type Filters = {
  show: Show;
  type: Type;
  group: HoldingsGrouping;
  sort: HoldingSort;
  dir: SortDir;
  hideCheap: boolean;
};
const DEFAULTS: Filters = { show: "all", type: "all", group: "set", sort: "value", dir: "desc", hideCheap: false };

/** Tiles drawn at a time, so a collection of thousands stays quick. */
const PAGE_SIZE = 120;

const cheap = (l: PortfolioLine) => l.unitValueCents != null && l.unitValueCents < 100;

export function applyFilters(lines: readonly PortfolioLine[], f: Filters, query = ""): PortfolioLine[] {
  return lines.filter(
    (l) =>
      (f.show === "all" || isGraded(l) === (f.show === "graded")) &&
      (f.type === "all" || l.isSealed === (f.type === "boxes")) &&
      (!f.hideCheap || !cheap(l)) &&
      matchesQuery(l, query),
  );
}

export default function EverythingPage({ session }: { session: Session }) {
  const userId = session.user.id;
  const active = useActiveCollection(userId);
  const { lines, isLoading, error, partialError, refetch } = usePortfolioValuation(userId, active.collectionId);
  const { tier } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const paid = isPaidTier(tier) || isOperator;
  const caps = useCollectionCapabilities(active.collection, tier, isOperator);
  const gate = collectionWriteGate(caps, caps.canWriteCards, active.collection?.name);
  const importGate = collectionWriteGate(caps, caps.canImport, active.collection?.name);

  const [params] = useSearchParams();
  const [filters, setFilters] = useState<Filters>(() =>
    params.get("sort") === "added" ? { ...DEFAULTS, sort: "added", group: "none" } : DEFAULTS,
  );
  const [query, setQuery] = useState("");
  const [sheet, setSheet] = useState(false);
  const [editing, setEditing] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);

  const set = (next: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...next }));
    setLimit(PAGE_SIZE);
  };
  const { changes } = usePriceChanges(lines, "30D", paid && filters.sort === "change");
  const shown = useMemo(
    () => sortLines(applyFilters(lines, filters, query), filters.sort, filters.dir, changes),
    [lines, filters, query, changes],
  );
  const groups = useMemo(() => {
    let left = limit;
    return groupHoldings(shown, filters.group).flatMap((g) => {
      const some = g.lines.slice(0, left);
      left -= some.length;
      return some.length > 0 ? [{ ...g, lines: some }] : [];
    });
  }, [shown, filters.group, limit]);

  const on =
    (filters.show !== "all" ? 1 : 0) + (filters.type !== "all" ? 1 : 0) + (filters.hideCheap ? 1 : 0);
  const worth = shown.reduce((s, l) => s + l.lineTotalCents, 0);
  const canEdit = !gate.blocked;
  const edit = useQuantityEdit(userId, active);
  const loading = isLoading && lines.length === 0;
  const failed = error != null && lines.length === 0;
  const typed = query.trim();

  return (
    <Page
      hero={
        <Hero
          trail={<BackTrail crumbs={[{ label: "Collection", to: "/collection" }]} />}
          title="Everything you have"
          sub={loading || failed ? undefined : countWords(countCopies(lines))}
        >
          <label className="co-find">
            <IconSearch size={22} />
            <input
              type="search"
              aria-label="Find one of yours"
              placeholder="Find one of yours"
              value={query}
              autoComplete="off"
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE_SIZE);
              }}
            />
            {query && (
              <button type="button" aria-label="Clear search" onClick={() => setQuery("")}>
                <IconClose size={20} />
              </button>
            )}
          </label>
        </Hero>
      }
    >
      {gate.blocked && gate.note && <Note>{gate.note}</Note>}
      {partialError != null && (
        <Note
          role="alert"
          actions={
            <Btn size="sm" onClick={refetch}>
              Try again
            </Btn>
          }
        >
          Some prices didn’t load, so the total is too low for now.
        </Note>
      )}
      {loading ? (
        <SkeletonTiles count={9} label="Loading your collection" />
      ) : failed ? (
        <ErrorState title="We couldn’t load your collection" onRetry={refetch}>
          Your cards are safe. Check your connection and try again.
        </ErrorState>
      ) : lines.length === 0 ? (
        <EmptyState
          title="Nothing here yet"
          action={
            canEdit ? (
              <>
                <Btn to="/search">Find a card</Btn>
                <Btn variant="outline" to="/collection/import">
                  Import a spreadsheet
                </Btn>
              </>
            ) : undefined
          }
        >
          Cards and boxes you add show up on this page.
        </EmptyState>
      ) : (
        <>
          <div className="co-tools">
            <b role="status">
              {typed || on > 0 ? `${countWords(countCopies(shown))}, ` : ""}
              {typed || on > 0 ? "worth" : "Worth"} {formatMoney(worth)}
            </b>
            <span className="co-tools-btns">
              {canEdit && (
                <Btn size="sm" variant="outline" aria-pressed={editing} onClick={() => setEditing(!editing)}>
                  {editing ? "Done" : "Edit"}
                </Btn>
              )}
              <FilterButton count={on} onClick={() => setSheet(true)} />
            </span>
          </div>
          <Segmented<"set" | "none">
            label="Grouping"
            options={[
              { value: "set", label: "Group by set" },
              { value: "none", label: "Don’t group" },
            ]}
            value={filters.group as "set" | "none"}
            onChange={(group) => set({ group })}
          />
          {edit.error && (
            <p className="cx-error" role="alert">
              {edit.error}
            </p>
          )}
          {shown.length === 0 && (
            <EmptyState
              title={typed ? `You don’t have “${typed}”` : "Nothing matches"}
              action={
                on > 0 ? (
                  <Btn variant="outline" onClick={() => set({ show: "all", type: "all", hideCheap: false })}>
                    Clear filters
                  </Btn>
                ) : undefined
              }
            >
              {on > 0 ? "Your filters may be hiding it." : "Check the spelling, or add it below."}
            </EmptyState>
          )}
          {groups.map((g) => (
            <section key={g.key}>
              {filters.group !== "none" && (
                <SectionHead
                  title={filters.group === "set" ? setDisplayName(g.name) : g.name}
                  right={formatMoney(g.totalCents)}
                />
              )}
              <TileGrid phoneCols={editing ? 2 : 3}>
                {g.lines.map((line) => (
                  <HoldingTile
                    key={holdingKey(line)}
                    line={line}
                    showSet={filters.group !== "set"}
                    inSet={filters.group === "set"}
                    change={filters.sort === "change" ? changes.get(holdingKey(line)) : null}
                    action={
                      editing && canEdit ? (
                        <Stepper
                          label={[lineName(line), lineVersion(line)].filter(Boolean).join(", ")}
                          value={line.quantity}
                          onChange={(next) => edit.change(line, next - line.quantity)}
                        />
                      ) : undefined
                    }
                  />
                ))}
              </TileGrid>
            </section>
          ))}
          {shown.length > limit && (
            <Btn variant="outline" block className="co-gap" onClick={() => setLimit(limit + PAGE_SIZE)}>
              Show more
            </Btn>
          )}
          <NotYours query={query} lines={lines} />
          <div className="co-links co-gap">
            {!importGate.blocked && (
              <Btn variant="outline" to="/collection/import">
                Import a spreadsheet
              </Btn>
            )}
          </div>
        </>
      )}
      <FilterSheet
        open={sheet}
        onClose={() => setSheet(false)}
        lines={lines}
        filters={filters}
        set={set}
        query={query}
        hasChange={paid}
        count={on}
      />
      <ConfirmSheet
        open={edit.asking != null}
        title={`Remove ${edit.asking ? lineName(edit.asking) : ""}?`}
        body="This is your last copy, so it leaves your collection."
        confirmLabel="Remove it"
        cancelLabel="Keep it"
        danger
        onConfirm={edit.confirm}
        onClose={edit.cancel}
      />
    </Page>
  );
}

/** Every copy has a price saved, so taking one away already asks. */
function allPriced({ lots = [], quantity }: PortfolioLine): boolean {
  return lots.every((l) => l.priceCents != null) && lots.reduce((n, l) => n + l.quantity, 0) >= quantity;
}

/** Plus and minus on a tile. Taking away the last copy asks first. */
function useQuantityEdit(userId: string, target: ReturnType<typeof useActiveCollection>) {
  const { removeOne } = useAddCard();
  const raw = useCollectionAdjust(userId, target);
  const graded = useGradedCollectionAdjust(userId, target);
  const [asking, setAsking] = useState<PortfolioLine | null>(null);
  const [error, setError] = useState<string | null>(null);

  const write = (line: PortfolioLine, delta: number) => {
    setError(null);
    if (delta < 0 && target.isPersonal) {
      // Also takes out the saved row behind the copy, and asks if it has a price.
      removeOne(
        { id: line.cardId, name: line.name, card_number: line.cardNumber },
        line.gradingCompany != null && line.grade != null
          ? { company: line.gradingCompany, grade: line.grade }
          : { finish: line.cardType },
      );
      return;
    }
    const onError = () => setError(`We couldn’t change ${lineName(line)}. Try again.`);
    if (line.gradingCompany != null && line.grade != null) {
      graded.mutate(
        { cardId: line.cardId, company: line.gradingCompany, grade: line.grade, delta },
        { onError },
      );
    } else {
      raw.mutate({ cardId: line.cardId, cardType: line.cardType, delta }, { onError });
    }
  };
  return {
    asking,
    error,
    change: (line: PortfolioLine, delta: number) =>
      line.quantity + delta <= 0 && !(target.isPersonal && allPriced(line)) ? setAsking(line) : write(line, delta),
    confirm: () => {
      if (asking) write(asking, -asking.quantity);
      setAsking(null);
    },
    cancel: () => setAsking(null),
  };
}

function NotYours({ query, lines }: { query: string; lines: readonly PortfolioLine[] }) {
  const { canAdd } = useAddCard();
  const owned = useMemo(() => new Set(lines.map((l) => l.cardId)), [lines]);
  const { candidates } = useQuickAddSearch(canAdd ? query : "", owned);
  if (candidates.length === 0) return null;
  return (
    <section>
      <SectionHead
        title="Not in your collection yet"
        link={{ to: `/search?q=${encodeURIComponent(query.trim())}`, label: "Search all" }}
      />
      <TileGrid>
        {candidates.map((c) => (
          <ProductTile key={c.id} row={c.card} box={c.isSealed} sub={c.cardSet ? setDisplayName(c.cardSet) : undefined} />
        ))}
      </TileGrid>
    </section>
  );
}

function FilterSheet({
  open,
  onClose,
  lines,
  filters,
  set,
  query,
  hasChange,
  count,
}: {
  open: boolean;
  onClose: () => void;
  lines: readonly PortfolioLine[];
  filters: Filters;
  set: (next: Partial<Filters>) => void;
  query: string;
  hasChange: boolean;
  count: number;
}) {
  const cheapCopies = applyFilters(lines, { ...filters, hideCheap: false }, query)
    .filter(cheap)
    .reduce((s, l) => s + l.quantity, 0);
  const found = countCopies(applyFilters(lines, filters, query));
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Filters"
      right={
        count > 0 ? (
          <button
            type="button"
            className="cx-link"
            onClick={() => set({ show: "all", type: "all", hideCheap: false })}
          >
            Clear all
          </button>
        ) : undefined
      }
    >
      <h3 className="co-sheet-label">Show</h3>
      <Segmented<Show>
        label="Show"
        options={[
          { value: "all", label: "All" },
          { value: "raw", label: "Not graded" },
          { value: "graded", label: "Graded" },
        ]}
        value={filters.show}
        onChange={(show) => set({ show })}
      />
      <h3 className="co-sheet-label">Type</h3>
      <Segmented<Type>
        label="Type"
        options={[
          { value: "all", label: "Everything" },
          { value: "cards", label: "Cards" },
          { value: "boxes", label: "Boxes" },
        ]}
        value={filters.type}
        onChange={(type) => set({ type })}
      />
      <h3 className="co-sheet-label">Group by</h3>
      <Segmented<HoldingsGrouping>
        label="Group by"
        options={[
          { value: "set", label: "Set" },
          { value: "series", label: "Series" },
          { value: "none", label: "Don’t group" },
        ]}
        value={filters.group}
        onChange={(group) => set({ group })}
      />
      <h3 className="co-sheet-label">Sort by</h3>
      <ChipRow label="Sort by">
        {[...sortOptions(hasChange), { value: "added" as const, label: "Newest", defaultDir: "desc" as const }].map(
          (o) => {
            const active = o.value === filters.sort;
            return (
              <Chip
                key={o.value}
                pressed={active}
                onClick={() =>
                  set({ sort: o.value, dir: active ? (filters.dir === "asc" ? "desc" : "asc") : o.defaultDir })
                }
              >
                {o.label}
                {active && (
                  <>
                    <span aria-hidden="true"> {filters.dir === "asc" ? "↑" : "↓"}</span>
                    <span className="cx-sr"> {filters.dir === "asc" ? "ascending" : "descending"}</span>
                  </>
                )}
              </Chip>
            );
          },
        )}
      </ChipRow>
      {cheapCopies > 0 && (
        <Checkbox checked={filters.hideCheap} onChange={(hideCheap) => set({ hideCheap })}>
          Hide cards worth under $1 ({plural(cheapCopies, "copy", "copies")})
        </Checkbox>
      )}
      <Btn block onClick={onClose}>
        Show {countSentence(found)}
      </Btn>
    </Sheet>
  );
}
