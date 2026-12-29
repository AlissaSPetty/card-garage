import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useAddCard } from "./addCard";
import { useCardRarities } from "./cardRarities";
import { FilterChips, FilterSheet, countFilters, type CatalogFilters, type FilterSection } from "./FilterSheet";
import { readFilters, writeFilters } from "./filterParams";
import { cardNumberPrimaryValue, filterAndSortSetCards } from "./setCardFilter";
import { priceDiscoveryPhase } from "./priceDiscovery";
import { ProductTile } from "./ProductTile";
import { setDisplayName } from "./setKinds";
import { isSecretCard, rarityGroups, setTotal } from "./setProgress";
import { fromSortValue, SORTS, toSortValue, type SortKey } from "./sortOptions";
import {
  BackTrail, Btn, EmptyState, ErrorState, Field, FilterButton, formatMoney, Hero, IconSearch, Meter, Note,
  Page, SectionHead, Segmented, SetLogo, Shelf, Skeleton, SkeletonTiles, SortBar, TileGrid,
} from "./ui";
import { useCatalogRefresh } from "./useCatalogRefresh";
import { useOwnedIds, useSetBoxes, useSetCards } from "./useSetData";
import { useSetImages } from "./useSetImages";
import "./sets.css";

const SORT_KEYS: SortKey[] = ["number", "price", "name", "move"];
/** Most sets fit; the few giant promo lists open the rest on a tap. */
const FIRST_CARDS = 240;

/** One set, cards and boxes together: /set?set=… Build links with setPath(). */
export default function SetCompletionPage({ session }: { session: Session | null }) {
  const [params, setParams] = useSearchParams();
  const cardSet = (params.get("set") ?? "").trim();
  if (!cardSet) {
    return (
      <Page hero={<Hero trail={<BackTrail crumbs={[{ label: "Sets", to: "/sets" }]} />} title="Pick a set" />}>
        <EmptyState title="This link has no set in it" action={<Btn to="/sets">See all sets</Btn>} />
      </Page>
    );
  }
  return <OneSet key={cardSet} cardSet={cardSet} session={session} params={params} setParams={setParams} />;
}

function OneSet({
  cardSet,
  session,
  params,
  setParams,
}: {
  cardSet: string;
  session: Session | null;
  params: URLSearchParams;
  setParams: ReturnType<typeof useSearchParams>[1];
}) {
  const userId = session?.user?.id;
  const cardsQuery = useSetCards(cardSet);
  const boxesQuery = useSetBoxes(useMemo(() => [cardSet], [cardSet]));
  const owned = useOwnedIds(userId);
  const { canAdd } = useAddCard();
  const rarities = useCardRarities().data?.options;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  useCatalogRefresh(["set-cards", "set-boxes"]);

  const name = setDisplayName(cardSet);
  const logo = useSetImages(useMemo(() => [cardSet], [cardSet])).get(cardSet)?.logoUrl ?? null;
  const cards = useMemo(() => cardsQuery.data ?? [], [cardsQuery.data]);
  const boxes = boxesQuery.data ?? [];
  const mine = useMemo(() => new Set(owned.ids), [owned.ids]);
  const has = (id: string) => mine.has(id);
  const signedIn = Boolean(userId);
  const progressReady = signedIn && !owned.isPending && !owned.isError;

  const filters = readFilters(params, "cards");
  const search = params.get("q") ?? "";
  const sort = fromSortValue(params.get("sort"), SORT_KEYS, { key: "number", dir: "asc" });
  // One set never needs the series or set pickers; "Have / Missing" is the tabs above the grid.
  const sections: FilterSection[] = ["rarity", "cardNumber", "trend"];
  const sheetRarities = useMemo(() => {
    const here = new Set(cards.map((c) => c.rarity));
    return (rarities ?? []).filter((r) => here.has(r.rarity));
  }, [cards, rarities]);

  const update = (change: (p: URLSearchParams) => URLSearchParams | void) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        return change(next) ?? next;
      },
      { replace: true, preventScrollReset: true },
    );
  // `set` and `series` in this page's URL say which set it is; they are not filters here.
  const setFilters = (f: CatalogFilters) =>
    update((p) => writeFilters(p, { ...f, cardSet, series: p.get("series") ?? "" }));

  const tab = progressReady ? filters.owned : "all";
  const shown = useMemo(() => {
    let list = filterAndSortSetCards(cards, { search, sort: toSortValue(sort.key, sort.dir) });
    if (filters.rarity.length) list = list.filter((c) => c.rarity != null && filters.rarity.includes(c.rarity));
    if (filters.cardNumber) list = list.filter((c) => matchesNumber(c.card_number, filters.cardNumber));
    if (filters.trend !== "any") {
      const sign = filters.trend === "up" ? 1 : -1;
      list = list.filter((c) => c.tcgplayer_card_price_delta_sign === sign);
    }
    if (tab !== "all") list = list.filter((c) => mine.has(c.id) === (tab === "have"));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `filters` is rebuilt each render; these are its parts.
  }, [cards, search, sort.key, sort.dir, filters.rarity.join("|"), filters.cardNumber, filters.trend, tab, mine]);

  const total = useMemo(() => setTotal(cards), [cards]);
  const count = cards.length;
  const got = cards.filter((c) => has(c.id)).length;
  const gotBoxes = boxes.filter((b) => has(b.id)).length;
  const secrets = cards.filter((c) => isSecretCard(c.card_number));
  const phase = priceDiscoveryPhase(cards[0]?.set_release_date, false);
  const priceNote =
    phase === "presale" ? "Presale prices." : phase === "settled" || phase === "null" ? null : "Prices are still settling.";

  const loading = cardsQuery.isPending;
  const failed = cardsQuery.isError && !cardsQuery.data;
  const nothing = !loading && !failed && count === 0;
  const unknownSet = nothing && !boxesQuery.isPending && !boxesQuery.isError && boxes.length === 0;

  const secretLine = [
    secrets.length > 0 && `${secrets.filter((c) => has(c.id)).length} of ${secrets.length} secret cards`,
    gotBoxes > 0 && `${gotBoxes} sealed`,
  ].filter(Boolean);

  const filtersOn = countFilters(filters, sections);
  const visible = showAll ? shown : shown.slice(0, FIRST_CARDS);

  return (
    <Page
      hero={
        <Hero trail={<BackTrail crumbs={[{ label: "Sets", to: "/sets" }]} />}>
          <h1 className="hs-set-logo">
            <SetLogo cardSet={name} logoUrl={logo} size="lg" />
          </h1>
          {loading ? (
            <div role="status">
              <span className="cx-sr">Loading {name}</span>
              <Skeleton height={34} width={200} className="hs-center" />
              {signedIn && <Skeleton height={52} className="hs-gap" />}
            </div>
          ) : (
            count > 0 && (
              <>
                {total.valueCents != null && (
                  <p className="hs-value">
                    <strong>{formatMoney(total.valueCents)}</strong>
                    <span>
                      estimated for {count === 1 ? "the one card" : `all ${count} cards`}.
                      {priceNote && (
                        <>
                          <br />
                          {priceNote}
                        </>
                      )}
                    </span>
                  </p>
                )}
                {progressReady && (
                  <>
                    <Meter
                      value={got}
                      max={count}
                      label={`${name} collected`}
                      left={`${got} of ${count} collected`}
                      right={got === count ? "Complete" : `${count - got} to go`}
                    />
                    {secretLine.length > 0 && <p className="hs-secret">{secretLine.join(", ")}</p>}
                  </>
                )}
              </>
            )
          )}
        </Hero>
      }
    >
      {signedIn && owned.isError && (
        <Note
          role="alert"
          title="We can’t show what you’ve collected"
          actions={<Btn size="sm" onClick={owned.refetch}>Try again</Btn>}
        >
          Your cards are safe. We’re just having trouble reading them right now.
        </Note>
      )}
      {signedIn && !canAdd && (
        <Note>This binder is archived, so you can look but not add cards.</Note>
      )}

      {unknownSet && (
        <EmptyState title="Nothing here yet" action={<Btn to="/sets">See all sets</Btn>}>
          Cards and boxes show up here as they’re announced.
        </EmptyState>
      )}

      {boxes.length > 0 && (
        <div id="boxes" className="hs-anchor">
          <Shelf title="Boxes and packs" seeAll={{ to: `/sets/boxes?set=${encodeURIComponent(cardSet)}` }}>
            {boxes.slice(0, 12).map((b) => (
              <ProductTile key={b.id} row={b} box square showSettling={priceNote == null} />
            ))}
          </Shelf>
        </div>
      )}

      {progressReady && count > 0 && (
        <section aria-labelledby="hs-rarity">
          <SectionHead id="hs-rarity" title="By rarity" />
          <div className="hs-rarities">
            {rarityGroups(cards, has).map((g) => (
              <Meter
                key={g.label}
                value={g.owned}
                max={g.total}
                label={g.label}
                left={g.label}
                right={`${g.owned} of ${g.total}`}
              />
            ))}
          </div>
        </section>
      )}

      {failed ? (
        <ErrorState title="We can’t load this set" onRetry={() => void cardsQuery.refetch()}>
          This is on us. Your collection is fine.
        </ErrorState>
      ) : (
        !nothing && (
          <section aria-labelledby="hs-cards">
            <SectionHead id="hs-cards" title="Cards" />
            {loading ? (
              <SkeletonTiles count={9} label={`Loading cards from ${name}`} />
            ) : (
              <>
                <div className="hs-bar">
                  <span>{canAdd ? "Tap + to add a card" : `${count} cards`}</span>
                  <FilterButton count={filtersOn} onClick={() => setSheetOpen(true)} />
                </div>
                <FilterChips value={filters} onChange={setFilters} sections={sections} />
                {progressReady && (
                  <div className="hs-tabs">
                    <Segmented
                      label="Which cards"
                      value={tab}
                      onChange={(next) => setFilters({ ...filters, owned: next })}
                      options={[
                        { value: "all", label: `All ${count}` },
                        { value: "have", label: `Collected ${got}` },
                        { value: "missing", label: `Missing ${count - got}` },
                      ]}
                    />
                  </div>
                )}
                <div className="hs-find">
                  <Field
                    label={<span className="cx-sr">Find in this set</span>}
                    type="search"
                    prefix={<IconSearch size={20} />}
                    placeholder="Name or number"
                    value={search}
                    onChange={(e) => {
                      const q = e.target.value;
                      update((p) => (q ? p.set("q", q) : p.delete("q")));
                    }}
                  />
                </div>
                <SortBar
                  sticky
                  options={SORT_KEYS.map((k) => SORTS[k])}
                  value={sort.key}
                  dir={sort.dir}
                  onChange={(key, dir) => update((p) => p.set("sort", toSortValue(key, dir)))}
                />
                {shown.length === 0 ? (
                  <NoMatch
                    tab={tab}
                    filtered={filtersOn > 0 || search.trim() !== ""}
                    onClear={() =>
                      update((p) => {
                        for (const k of ["q", "rarity", "number", "trend", "owned"]) p.delete(k);
                      })
                    }
                  />
                ) : (
                  <TileGrid>
                    {visible.map((c, i) => (
                      <ProductTile
                        key={c.id}
                        row={c}
                        showSettling={false}
                        loading={i < 6 ? "eager" : "lazy"}
                      />
                    ))}
                  </TileGrid>
                )}
                {visible.length < shown.length && (
                  <div className="hs-more">
                    <Btn variant="outline" onClick={() => setShowAll(true)}>
                      Show {shown.length - visible.length} more
                    </Btn>
                  </div>
                )}
              </>
            )}
          </section>
        )
      )}

      <FilterSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        value={filters}
        onChange={setFilters}
        sections={sections}
        options={{ rarities: sheetRarities }}
        count={shown.length}
      />
    </Page>
  );
}

function NoMatch({ tab, filtered, onClear }: { tab: CatalogFilters["owned"]; filtered: boolean; onClear: () => void }) {
  if (!filtered && tab === "missing") {
    return <EmptyState title="You have them all">Every card in this set is in your collection.</EmptyState>;
  }
  if (!filtered && tab === "have") {
    return <EmptyState title="None collected yet">Tap + on a card to add your first one.</EmptyState>;
  }
  return (
    <EmptyState title="No cards match" action={<Btn onClick={onClear}>Clear filters</Btn>}>
      Try fewer filters or another spelling.
    </EmptyState>
  );
}

/** "4" is card 4 (not 14), "102/88" is that exact card, "TG12" matches as text. */
function matchesNumber(printed: string | null, wanted: string): boolean {
  if (/^\d+$/.test(wanted)) return cardNumberPrimaryValue(printed) === Number(wanted);
  const plain = (s: string) => s.toLowerCase().replace(/\s/g, "").replace(/(^|\/)0+(?=\d)/g, "$1");
  return plain(printed ?? "").includes(plain(wanted));
}
