import { useCallback, useMemo, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useCardRarities } from "./cardRarities";
import { priceDiscoveryDay, priceDiscoveryPhase } from "./priceDiscovery";
import { CardFan } from "./ProductTile";
import { setDisplayName, type SetKind } from "./setKinds";
import { setPath } from "./setPath";
import { ownedCount, setTotal, type OwnedInSet, type SetTotal } from "./setProgress";
import { fromSortValue, toSortValue } from "./sortOptions";
import {
  Btn, EmptyState, ErrorState, Field, formatMoney, Hero, IconSearch, ListRow, Meter, Page,
  SectionHead, Segmented, Select, SetLogo, Skeleton, SkeletonList, SortBar,
} from "./ui";
import { useNewestSetName, useOwnedBySet, useSetCards } from "./useSetData";
import { useSetTotals } from "./setTotals";
import { useSetImagesQuery } from "./useSetImages";
import { useSetsDirectory, type DirectorySet } from "./useSetsDirectory";
import "./sets.css";

const KIND_SUB: Record<SetKind, string> = {
  main: "Estimated value for one of every card",
  special: "Smaller sets sold in special boxes, with the estimated value for one of every card",
  promos: "Cards given away at stores, events and in boxes, with the estimated value for one of each",
};

/** /sets?show=special|promos&series=&q=&sort= */
export default function SetsDirectoryPage({ session }: { session: Session | null }) {
  const [params, setParams] = useSearchParams();
  // Links from before each set had one page.
  if ((params.get("set") ?? "").trim() || params.get("mode") === "sealed") {
    return <Navigate to={oldLinkTarget(params)} replace />;
  }
  return <Directory session={session} params={params} setParams={setParams} />;
}

/** /sets?set=X&mode=sealed was a set's boxes; /sets?mode=sealed was every box. */
export function oldLinkTarget(params: URLSearchParams): string {
  const next = new URLSearchParams(params);
  const boxes = next.get("mode") === "sealed";
  next.delete("mode");
  if ((next.get("set") ?? "").trim()) return `/set?${next}${boxes ? "#boxes" : ""}`;
  return `/sets/boxes${next.size ? `?${next}` : ""}`;
}

function Directory({
  session,
  params,
  setParams,
}: {
  session: Session | null;
  params: URLSearchParams;
  setParams: ReturnType<typeof useSearchParams>[1];
}) {
  const { sets, groups, isPending, isError, refetch } = useSetsDirectory();
  const owned = useOwnedBySet(session?.user?.id);
  const signedIn = Boolean(session);
  const newestName = useNewestSetName().data ?? null;
  const newestCards = useSetCards(newestName);

  const show = params.get("show");
  const kind: SetKind = show === "special" || show === "promos" ? show : "main";
  const query = (params.get("q") ?? "").trim();
  const seriesKey = params.get("series") ?? "";
  const put = (name: string, value: string) =>
    setParams(
      (p) => {
        if (value) p.set(name, value);
        else p.delete(name);
        return p;
      },
      { replace: true, preventScrollReset: true },
    );

  const today = new Date().toISOString().slice(0, 10);
  const comingUp = useMemo(
    () => sets.filter((s) => s.releaseDate != null && s.releaseDate > today).reverse(),
    [sets, today],
  );
  const past = useMemo(() => sets.filter((s) => s.releaseDate == null || s.releaseDate <= today), [sets, today]);

  const inTab = query ? past : past.filter((s) => s.kind === kind);
  const seriesHere = groups.filter((g) => inTab.some((s) => s.seriesKey === g.groupKey));
  const series = seriesHere.some((g) => g.groupKey === seriesKey) ? seriesKey : "";
  const canSortByValue = inTab.some((s) => s.hasCards);
  const sort = fromSortValue(params.get("sort"), canSortByValue ? ["release", "price"] : ["release"], {
    key: "release",
    dir: "desc",
  });

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = inTab.filter(
    (s) =>
      (!series || s.seriesKey === series) &&
      // The newest set already tops the page.
      !(kind === "main" && !query && !series && s.cardSet === newestName) &&
      words.every((w) => `${s.cardSet} ${s.seriesName}`.toLowerCase().includes(w)),
  );
  // Values load as rows come near the screen. Sorting by value needs every one of them first.
  const byValue = sort.key === "price";
  const { near, watch } = useNearScreen();
  const wanted = rows.filter((s) => s.hasCards && (byValue || near.has(s.cardSet))).map((s) => s.cardSet);
  const wantedKey = wanted.join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `wanted` is a new array each render.
  const totals = useSetTotals(useMemo(() => wanted, [wantedKey]));
  const adding = byValue && totals.isPending;
  // `sets` is newest first already, and the list stays that way until every value is in.
  if (byValue && !adding) {
    const sign = sort.dir === "asc" ? 1 : -1;
    const value = (s: DirectorySet) => totals.data[s.cardSet]?.valueCents ?? null;
    rows.sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return (x - y) * sign;
    });
  } else if (!byValue && sort.dir === "asc") {
    rows.sort((a, b) => dateKey(a).localeCompare(dateKey(b)));
  }
  const logosQuery = useSetImagesQuery(useMemo(() => sets.map((s) => s.cardSet), [sets]));
  const logos = logosQuery.data;
  // With no logo at all to show (they failed to load), names alone read better than 200 name tiles.
  const showTiles = !logos || [...logos.values()].some((l) => l.logoUrl);
  const tilesGone = logosQuery.isError && !logos;
  const cardCount = (useCardRarities().data?.options ?? []).reduce((n, o) => n + o.cardCount, 0);

  const top = kind === "main" && !query;
  const cards = newestCards.data ?? [];
  const fan = useMemo(
    () =>
      [...(newestCards.data ?? [])]
        .filter((c) => c.image_url)
        .sort((a, b) => (b.tcgplayer_price_cents ?? 0) - (a.tcgplayer_price_cents ?? 0))
        .slice(0, 3),
    [newestCards.data],
  );
  const phase = priceDiscoveryPhase(cards[0]?.set_release_date, false);
  const newestValue = cards.length ? setTotal(cards).valueCents : null;

  return (
    <Page
      hero={
        <Hero title="Sets">
          {top && newestName && (
            <>
              {(fan.length === 3 || newestCards.isPending) && <CardFan cards={fan} />}
              <div className="hs-hero-logo">
                <SetLogo cardSet={newestName} logoUrl={logos?.get(newestName)?.logoUrl ?? null} />
              </div>
              <p className="hs-hero-line">
                {newestValue != null ? (
                  <>
                    <strong>About {formatMoney(newestValue)}</strong> for one of every card.
                    {phase === "presale"
                      ? " Presale prices."
                      : phase !== "settled" && phase !== "null" && " Prices are still settling."}
                  </>
                ) : (
                  "The newest set."
                )}
              </p>
              <div className="hs-mid">
                <Btn variant="hero" to={setPath(newestName)}>
                  Open the set
                </Btn>
              </div>
            </>
          )}
        </Hero>
      }
    >
      {top && comingUp.length > 0 && (
        <section aria-labelledby="hs-coming">
          <SectionHead id="hs-coming" title="Coming up" />
          <div className="hs-coming">
            {comingUp.slice(0, 4).map((s) => (
              <ComingUp key={s.cardSet} set={s} />
            ))}
          </div>
        </section>
      )}
      {top && (
        <section aria-labelledby="hs-browse">
          <SectionHead id="hs-browse" title="Browse" />
          <ListRow
            title="Every card"
            sub={
              cardCount >= 1000
                ? `More than ${(Math.floor(cardCount / 1000) * 1000).toLocaleString("en-US")}, newest first`
                : "Newest first"
            }
            to="/catalog"
          />
          <ListRow title="Every box and pack" to="/sets/boxes" />
        </section>
      )}

      <section aria-labelledby="hs-past">
        <SectionHead id="hs-past" title="Past sets" sub={query ? "Matches from every kind of set" : KIND_SUB[kind]} />
        <SetSearch value={params.get("q") ?? ""} onChange={(q) => put("q", q)} />
        {!query && (
          <div className="hs-tabs">
            <Segmented
              label="Kind of set"
              value={kind}
              onChange={(k) => put("show", k === "main" ? "" : k)}
              options={[
                { value: "main", label: "Main" },
                { value: "special", label: "Special" },
                { value: "promos", label: "Promos" },
              ]}
            />
          </div>
        )}
        <div className="hs-bar hs-bar--wrap">
          <SortBar
            options={[
              { value: "release", label: "Release", defaultDir: "desc" as const },
              ...(canSortByValue ? [{ value: "price" as const, label: "Value", defaultDir: "desc" as const }] : []),
            ]}
            value={sort.key === "price" ? "price" : "release"}
            dir={sort.dir}
            onChange={(k, dir) => put("sort", toSortValue(k, dir))}
          />
          {seriesHere.length > 1 && (
            <Select
              className="hs-series"
              aria-label="Series"
              value={series}
              onChange={(e) => put("series", e.target.value)}
            >
              <option value="">Every series</option>
              {seriesHere.map((g) => (
                <option key={g.groupKey} value={g.groupKey}>
                  {g.displayName}
                </option>
              ))}
            </Select>
          )}
        </div>

        {adding && (
          <p className="hs-adding" role="status">
            Adding up {totals.done} of {wanted.length} sets. They’ll sort when it’s done.
          </p>
        )}
        {isPending ? (
          <SkeletonList count={8} label="Loading sets" />
        ) : isError && sets.length === 0 ? (
          <ErrorState title="We can’t load the sets" onRetry={refetch}>
            This is on us. Your collection is fine.
          </ErrorState>
        ) : rows.length === 0 ? (
          <EmptyState
            title="No sets match"
            action={
              <Btn
                onClick={() =>
                  setParams(
                    (p) => {
                      p.delete("q");
                      p.delete("series");
                      return p;
                    },
                    { replace: true },
                  )
                }
              >
                See all sets
              </Btn>
            }
          >
            Try a shorter name.
          </EmptyState>
        ) : (
          <ul className="hs-sets">
            {rows.map((s) => (
              <SetRow
                key={s.cardSet}
                set={s}
                owned={owned.bySet.get(s.cardSet)}
                countOwned={signedIn && !owned.isError}
                loading={(s.hasCards && !totals.data[s.cardSet] && !totals.failed.has(s.cardSet)) || (signedIn && owned.isPending)}
                total={totals.data[s.cardSet]}
                logo={!showTiles || tilesGone ? undefined : logos ? (logos.get(s.cardSet)?.logoUrl ?? null) : "loading"}
                watch={watch}
              />
            ))}
          </ul>
        )}
      </section>
    </Page>
  );
}

/** Sets with no date go last, whichever way the list runs. */
const dateKey = (s: DirectorySet) => s.releaseDate ?? "9999";

function ComingUp({ set }: { set: DirectorySet }) {
  const days = -(priceDiscoveryDay(set.releaseDate) ?? 0);
  const date = new Date(`${set.releaseDate!.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
    ...(days > 300 ? { year: "numeric" } : {}),
  });
  return (
    <Link to={setPath(set.cardSet)} className="hs-soon">
      <span className="hs-soon-top">
        <span className="hs-soon-name">{setDisplayName(set.cardSet)}</span>
        <strong>{date}</strong>
      </span>
      <span className="hs-soon-sub">
        {days} {days === 1 ? "day" : "days"} to go.{" "}
        {set.hasCards ? "Some cards are already here." : "Cards appear here as they’re announced."}
      </span>
    </Link>
  );
}

/** Names of the rows that have come within a screen of being visible. */
function useNearScreen() {
  const [near, setNear] = useState<ReadonlySet<string>>(new Set());
  const observer = useRef<IntersectionObserver | null>(null);
  const watch = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    observer.current ??= new IntersectionObserver(
      (entries) => {
        const names = entries.filter((e) => e.isIntersecting).map((e) => (e.target as HTMLElement).dataset.set!);
        for (const e of entries) if (e.isIntersecting) observer.current?.unobserve(e.target);
        if (names.length > 0) setNear((old) => new Set([...old, ...names]));
      },
      { rootMargin: "100% 0px" },
    );
    const io = observer.current;
    io.observe(el);
    return () => io.unobserve(el);
  }, []);
  return { near, watch };
}

function SetRow({
  set,
  owned,
  countOwned,
  total,
  loading,
  logo,
  watch,
}: {
  set: DirectorySet;
  owned: OwnedInSet | undefined;
  /** False for visitors, who have no collection to count. */
  countOwned: boolean;
  total: SetTotal | undefined;
  loading: boolean;
  /** null: no logo, so the tile shows the name. undefined: no tiles on this page. */
  logo: string | null | undefined;
  watch: (el: HTMLElement | null) => void;
}) {
  const name = setDisplayName(set.cardSet);
  const size = total?.total ?? 0;
  const got = total ? ownedCount(owned, total) : 0;
  const sealed = owned?.boxes.size ?? 0;
  const facts = [
    size > 0 && `${countOwned ? `${got} of ` : ""}${size} ${size === 1 ? "card" : "cards"}`,
    sealed > 0 && `${sealed} sealed`,
  ].filter(Boolean);
  return (
    <li ref={watch} data-set={set.cardSet}>
      <Link to={setPath(set.cardSet)} className="hs-set">
        {logo !== undefined && (
          <span className="hs-set-tile" aria-hidden="true">
            {logo === "loading" ? <Skeleton height={64} /> : <SetLogo cardSet={name} logoUrl={logo} size="tile" />}
          </span>
        )}
        <span className="hs-set-main">
          <span className="hs-set-top">
            <span className="hs-set-name">{name}</span>
            {loading ? (
              <Skeleton height={20} width={56} />
            ) : (
              total?.valueCents != null && <span className="hs-set-value">{formatMoney(total.valueCents)}</span>
            )}
          </span>
          {loading ? (
            <Skeleton height={16} width={120} className="hs-set-wait" />
          ) : (
            <span className="cx-row-sub">{facts.length > 0 ? facts.join(", ") : about(set, name)}</span>
          )}
          {countOwned && set.hasCards && (
            <span className="hs-set-meter">
              {!loading && size > 0 && <Meter value={got} max={size} label={`${name} collected`} />}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

/** "Scarlet & Violet, 2025", or "Since 2023" for promos, which keep growing. */
export function about(set: DirectorySet, name: string): string {
  const year = set.releaseDate?.slice(0, 4);
  if (set.kind === "promos") {
    const inName = /\b(19|20)\d\d\b/.exec(name)?.[0];
    return inName ?? (year ? `Since ${year}` : "Promos");
  }
  return [set.seriesName, year].filter(Boolean).join(", ") || "Boxes only";
}

function SetSearch({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  // Kept here too: the router can answer a beat late and drop fast typing.
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value.trim() !== text.trim()) setText(value);
  }
  return (
    <div className="hs-find">
      <Field
        label={<span className="cx-sr">Find a set</span>}
        type="search"
        prefix={<IconSearch size={20} />}
        placeholder="Find a set"
        autoComplete="off"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value);
        }}
      />
    </div>
  );
}
