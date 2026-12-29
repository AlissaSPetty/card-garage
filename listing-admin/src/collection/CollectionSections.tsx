import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { PRICE_METHODOLOGY_URL } from "../SoldTrustMeter";
import { tilePrice } from "../ProductTile";
import { setPath } from "../setPath";
import { setDisplayName } from "../setKinds";
import { stripTrailingCardNumber } from "../catalogTile";
import { isSingleCard } from "../catalogKind";
import type { AlertSubscription } from "../useAlerts";
import { alertPrice, alertSide } from "../alerts/alertsModel";
import { useSetImages } from "../useSetImages";
import type { PortfolioLine } from "../usePortfolioValuation";
import {
  BoxArt,
  BoxTile,
  Btn,
  CardArt,
  CardTile,
  Delta,
  ListRow,
  Meter,
  Note,
  SectionHead,
  Segmented,
  SetLogo,
  Shelf,
  SkeletonList,
  SortBar,
  TileGrid,
  formatMoney,
  type SortDir,
} from "../ui";
import {
  holdingGrowthPct,
  holdingKey,
  isGraded,
  launchWeekCaption,
  launchWeekUncountedCards,
  setCompletion,
  topMovers,
  type RangeKey,
} from "./collectionMetrics";
import {
  RANGE_LABEL,
  SURE_LABEL,
  addedLabel,
  boxesPaid,
  countCopies,
  countWords,
  daysKept,
  dayLabel,
  easyToSell,
  keptWords,
  lineName,
  lineVersion,
  percentWords,
  plural,
  recentlyAdded,
  sureRows,
  sureSummary,
  valueBands,
  valueBySet,
  type HoldingChange,
} from "./collectionView";
import HoldingTile from "./HoldingTile";
import {
  LIQUID_SALES_30D,
  ownedCardNumbersBySet,
  type BinQuote,
  type SetCatalogEntry,
  type WatchedCard,
} from "./useCollectionInsights";

type Lines = readonly PortfolioLine[];
type Changes = ReadonlyMap<string, HoldingChange>;

export function LineArt({ line }: { line: PortfolioLine }) {
  const Art = line.isSealed ? BoxArt : CardArt;
  return <Art imageUrl={line.imageUrl} name={lineName(line)} seed={line.cardId} />;
}

const named = (line: PortfolioLine) =>
  line.quantity > 1 ? `${lineName(line)} ×${line.quantity}` : lineName(line);

/** "Holo, you have 3", capital first. */
function sentence(parts: readonly (string | null)[]): string {
  const s = parts.filter(Boolean).join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const pct = (n: number | null) => (n == null ? null : `${Math.abs(n).toFixed(Math.abs(n) < 10 ? 1 : 0)}%`);

// --- Price changes ----------------------------------------------------------

type Mode = "biggest" | "up" | "down";

function MiniLine({ values }: { values: readonly number[] }) {
  const step = Math.max(1, Math.ceil(values.length / 24));
  const v = values.filter((_, i) => i % step === 0 || i === values.length - 1);
  if (v.length < 2) return <span />;
  const lo = Math.min(...v);
  const span = Math.max(...v) - lo || 1;
  const d = v.map((y, i) => `${((i / (v.length - 1)) * 60).toFixed(1)} ${(27 - ((y - lo) / span) * 24).toFixed(1)}`);
  return (
    <svg viewBox="0 0 60 30" className="co-mini" aria-hidden="true">
      <path d={`M${d.join("L")}`} />
    </svg>
  );
}

export function PriceChanges({
  lines,
  changes,
  range,
  state,
  onRetry,
}: {
  lines: Lines;
  changes: Changes;
  range: RangeKey;
  state: "loading" | "failed" | "ready";
  onRetry: () => void;
}) {
  const [mode, setMode] = useState<Mode>("biggest");
  const rows = useMemo(
    () =>
      lines
        .flatMap((line) => {
          const change = changes.get(holdingKey(line));
          return change && change.cents !== 0 ? [{ line, change }] : [];
        })
        .filter(({ change }) => mode === "biggest" || change.cents > 0 === (mode === "up"))
        .sort((a, b) => Math.abs(b.change.cents) - Math.abs(a.change.cents))
        .slice(0, 5),
    [lines, changes, mode],
  );
  return (
    <section>
      <SectionHead title="Price changes" sub={`Past ${RANGE_LABEL[range]}, or since you added it`} />
      <Segmented<Mode>
        label="Show"
        options={[
          { value: "biggest", label: "Biggest" },
          { value: "up", label: "Went up" },
          { value: "down", label: "Went down" },
        ]}
        value={mode}
        onChange={setMode}
      />
      {state === "loading" ? (
        <SkeletonList count={5} label="Loading price changes" />
      ) : state === "failed" ? (
        <Note
          role="alert"
          actions={
            <Btn size="sm" onClick={onRetry}>
              Try again
            </Btn>
          }
        >
          We couldn’t load your price changes.
        </Note>
      ) : rows.length === 0 ? (
        <p className="cx-sub">
          {mode === "up" ? "Nothing went up" : mode === "down" ? "Nothing went down" : "No price changes"} in this time.
        </p>
      ) : (
        <div className="co-changes">
          {rows.map(({ line, change }) => (
            <ListRow
              key={holdingKey(line)}
              to={`/card/${line.cardId}`}
              media={<LineArt line={line} />}
              title={
                <span className="co-change-name">
                  <span>{lineName(line)}</span>
                  <MiniLine values={change.values} />
                </span>
              }
              sub={sentence([
                lineVersion(line),
                line.quantity > 1 ? `you have ${line.quantity}` : null,
                change.since ? `${change.since.added ? "added" : "since"} ${dayLabel(change.since.at)}` : null,
              ])}
              right={tilePrice(line.lineTotalCents)}
              rightSub={
                <>
                  <Delta cents={change.cents} short />
                  {change.percent != null && (
                    <span className={change.cents > 0 ? "co-line co-up" : "co-line"}>
                      {change.cents > 0 ? "up" : "down"} {pct(change.percent)}
                    </span>
                  )}
                </>
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** Free accounts: what TCGplayer's last update moved. */
export function MovedToday({ lines }: { lines: Lines }) {
  const movers = useMemo(() => topMovers(lines.filter((l) => !isGraded(l)), 3), [lines]);
  const caption = launchWeekCaption(launchWeekUncountedCards(lines));
  if (movers.length === 0) return null;
  return (
    <section>
      <SectionHead title="Moved today" sub="The change in the TCGplayer price of one copy" />
      {movers.map((m) => (
        <ListRow
          key={m.line.cardId}
          to={`/card/${m.line.cardId}`}
          media={<LineArt line={m.line} />}
          title={lineName(m.line)}
          sub={m.line.cardSet ? setDisplayName(m.line.cardSet) : undefined}
          right={m.line.tcgUnitCents == null ? undefined : tilePrice(m.line.tcgUnitCents)}
          rightSub={<Delta cents={m.deltaCents} />}
        />
      ))}
      {caption && <p className="co-foot">{caption}</p>}
    </section>
  );
}

// --- Where the value is -----------------------------------------------------

export function WhereValueIs({ lines, changes }: { lines: Lines; changes?: Changes }) {
  const bands = useMemo(
    () => valueBands(lines, changes ? (l) => changes.get(holdingKey(l)) : undefined),
    [lines, changes],
  );
  if (bands.length < 2) return null;
  const top = bands[0]!.cents;
  return (
    <section>
      <SectionHead title="Where the value is" />
      {bands.map((b) => (
        <div key={b.key} className="co-band">
          <div className="co-band-head">
            <b>{b.name}</b>
            <b>{formatMoney(b.cents)}</b>
          </div>
          <span className="co-bar" aria-hidden="true">
            <i style={{ width: `${(b.cents / top) * 100}%` }} />
          </span>
          <span className="cx-row-sub">
            {percentWords(b.percent)} of the total
            {b.changeCents != null && b.changeCents !== 0 && (
              <>
                , <Delta cents={b.changeCents} />
              </>
            )}
          </span>
        </div>
      ))}
    </section>
  );
}

// --- Sets -------------------------------------------------------------------

export function ValuableSets({
  lines,
  catalogBySet,
}: {
  lines: Lines;
  catalogBySet: ReadonlyMap<string, SetCatalogEntry[]>;
}) {
  const sets = useMemo(() => valueBySet(lines), [lines]);
  const top = sets.slice(0, 6);
  const owned = useMemo(() => ownedCardNumbersBySet(lines), [lines]);
  const images = useSetImages(top.map((s) => s.cardSet));
  if (top.length === 0) return null;
  return (
    <section>
      <SectionHead
        title="Your most valuable sets"
        link={{ to: "/collection/all", label: "See all", srLabel: "See all your sets" }}
      />
      <div className="co-sets">
        {top.map((s) => {
          const list = catalogBySet.get(s.cardSet);
          const done = list && s.cards > 0 ? setCompletion(s.cardSet, list, owned.get(s.cardSet) ?? new Set(), "art") : null;
          const boxes = s.boxes > 0 ? plural(s.boxes, "box or pack", "boxes and packs") : null;
          const words = [
            done && done.total > 0
              ? `${done.owned} of ${plural(done.total, "card")}`
              : s.cards > 0
                ? plural(s.cards, "card")
                : null,
            boxes,
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <SetCard key={s.cardSet} to={setPath(s.cardSet, s.series)}>
              <SetLogo cardSet={s.cardSet} logoUrl={images.get(s.cardSet)?.logoUrl ?? null} />
              <b className="co-set-value">{formatMoney(s.cents)}</b>
              <span className="cx-row-sub">{words}</span>
              {done && done.total > 0 && (
                <Meter value={done.owned} max={done.total} label={`Cards you have from ${setDisplayName(s.cardSet)}`} />
              )}
            </SetCard>
          );
        })}
      </div>
    </section>
  );
}

function SetCard({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="co-set">
      {children}
    </Link>
  );
}

// --- At a glance ------------------------------------------------------------

type Peak = { cents: number; day: string } | null;

/** The best saved day ever, not only this year's. */
function usePeak(collectionId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["portfolio-history", collectionId ?? "none", "peak"],
    enabled: enabled && Boolean(collectionId),
    queryFn: async (): Promise<Peak> => {
      const { data, error } = await supabase
        .from("portfolio_value_snapshots")
        .select("snapshot_date, total_value_cents")
        .eq("collection_id", collectionId as string)
        .order("total_value_cents", { ascending: false })
        .limit(1);
      if (error) throw new Error(error.message);
      const row = (data ?? [])[0] as { snapshot_date: string; total_value_cents: number } | undefined;
      return row ? { cents: row.total_value_cents, day: row.snapshot_date } : null;
    },
  });
}

export function AtAGlance({
  lines,
  collectionId,
  hasHistory,
}: {
  lines: Lines;
  collectionId: string | null;
  hasHistory: boolean;
}) {
  const { data: peak } = usePeak(collectionId, hasHistory);
  const total = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  const groups = [
    { name: "Not graded", mine: lines.filter((l) => !l.isSealed && !isGraded(l)) },
    { name: "Graded", mine: lines.filter(isGraded) },
    { name: "Boxes and packs", mine: lines.filter((l) => l.isSealed) },
  ].filter((g) => g.mine.length > 0);
  if (!(hasHistory && peak) && groups.length < 2) return null;
  return (
    <section>
      <SectionHead title="At a glance" />
      {hasHistory && peak && (
        <ListRow
          title="Highest ever"
          sub={total >= peak.cents ? "Today is your best day yet" : dayLabel(peak.day)}
          right={formatMoney(Math.max(total, peak.cents))}
        />
      )}
      {groups.length > 1 &&
        groups.map((g) => (
          <ListRow
            key={g.name}
            title={g.name}
            sub={countWords(countCopies(g.mine))}
            right={formatMoney(g.mine.reduce((s, l) => s + l.lineTotalCents, 0))}
          />
        ))}
    </section>
  );
}

// --- How sure is this total? ------------------------------------------------

export function HowSure({ lines }: { lines: Lines }) {
  const rows = useMemo(() => sureRows(lines), [lines]);
  const noPrice = lines.filter((l) => l.unitValueCents == null).reduce((s, l) => s + l.quantity, 0);
  if (rows.length === 0) return null;
  return (
    <section>
      <SectionHead title="How sure is this total?" sub={sureSummary(rows)} />
      <div className="co-stack" aria-hidden="true">
        {rows.map((r) => (
          <i key={r.key} className={`co-sure--${r.key}`} style={{ flexGrow: r.cents }} />
        ))}
      </div>
      <ul className="co-legend">
        {rows.map((r) => (
          <li key={r.key}>
            <i className={`co-sure--${r.key}`} aria-hidden="true" />
            <span>
              {SURE_LABEL[r.key]} <span className="co-quiet">{percentWords(r.percent)}</span>
            </span>
            <b>{formatMoney(r.cents)}</b>
          </li>
        ))}
      </ul>
      {noPrice > 0 && (
        <p className="co-foot">
          {plural(noPrice, "copy has", "copies have")} no price yet and {noPrice === 1 ? "counts" : "count"} as $0.
        </p>
      )}
      <details className="co-more">
        <summary>What do these mean?</summary>
        <dl>
          <dt>Real sales</dt>
          <dd>Recent sales of the same card and version, checked in the last two weeks.</dd>
          <dt>TCGplayer price</dt>
          <dd>TCGplayer’s average of recent sales on its site.</dd>
          <dt>Asking price only</dt>
          <dd>What sellers want. Nobody has paid it yet, so it often runs high.</dd>
          <dt>Rough estimate</dt>
          <dd>Too few sales to be sure, or a graded card we only have an ungraded price for.</dd>
          <dt>Still settling</dt>
          <dd>A new release. Prices move a lot in the first weeks.</dd>
          <dt>Older price</dt>
          <dd>We haven’t been able to check it for two weeks.</dd>
        </dl>
        <p>
          <a className="cx-link" href={PRICE_METHODOLOGY_URL} target="_blank" rel="noreferrer">
            How we work out prices
          </a>
        </p>
      </details>
    </section>
  );
}

// --- Alerts and wishlist ----------------------------------------------------

export function AlertsAndWishlist({
  lines,
  alerts,
  watchedIds,
  cardsById,
}: {
  lines: Lines;
  alerts: readonly AlertSubscription[];
  watchedIds: readonly string[];
  cardsById: ReadonlyMap<string, WatchedCard>;
}) {
  const items = useMemo(() => {
    const lineByCard = new Map<string, PortfolioLine>();
    for (const l of lines) if (!isGraded(l)) lineByCard.set(l.cardId, lineByCard.get(l.cardId) ?? l);
    const card = (id: string) => {
      const l = lineByCard.get(id);
      const w = cardsById.get(id);
      if (!l && !w) return null;
      return {
        id,
        name: l ? lineName(l) : stripTrailingCardNumber(w!.name, w!.cardNumber),
        imageUrl: l?.imageUrl ?? w?.imageUrl ?? null,
        box: l ? l.isSealed : !isSingleCard({ card_number: w!.cardNumber, rarity: w!.rarity, name: w!.name }),
        now: w?.priceCents ?? l?.tcgUnitCents ?? null,
      };
    };
    const withAlert = new Set<string>();
    const sorted = [...alerts].sort((a, b) =>
      (b.last_triggered_at ?? "").localeCompare(a.last_triggered_at ?? ""),
    );
    const out: { key: string; card: NonNullable<ReturnType<typeof card>>; line1: string; line2: string | null }[] = [];
    for (const a of sorted) {
      const c = card(a.pokemon_card_image_id);
      if (!c) continue;
      withAlert.add(c.id);
      const graded = a.grading_company != null ? `${a.grading_company} ${a.grade} ` : "";
      out.push({
        key: a.id,
        card: c,
        line1:
          a.alert_kind === "hot_mover_enter" || a.threshold_cents == null
            ? "Alert: biggest movers"
            : `Alert: ${graded}${alertSide(a.alert_kind) === "down" ? "under" : "over"} ${alertPrice(a.threshold_cents)}`,
        line2: a.last_triggered_at
          ? `Hit ${dayLabel(a.last_triggered_at)}`
          : !graded && c.now != null
            ? `Now ${tilePrice(c.now)}`
            : null,
      });
    }
    for (const id of watchedIds) {
      const c = withAlert.has(id) ? null : card(id);
      if (c) out.push({ key: id, card: c, line1: "Wishlist", line2: c.now == null ? null : `Now ${tilePrice(c.now)}` });
    }
    return out.slice(0, 12);
  }, [lines, alerts, watchedIds, cardsById]);

  return (
    <section className="cx-shelf" aria-label="Alerts and wishlist">
      <SectionHead title="Alerts and wishlist" />
      {items.length > 0 ? (
        <div className="cx-shelf-row">
          {items.map((it) => {
            const Tile = it.card.box ? BoxTile : CardTile;
            return (
              <Tile
                key={it.key}
                name={it.card.name}
                imageUrl={it.card.imageUrl}
                seed={it.card.id}
                to={`/card/${it.card.id}`}
                sub={it.line1}
                extra={it.line2}
              />
            );
          })}
        </div>
      ) : (
        <p className="cx-sub">Tap the star on a card you’re after and it shows up here.</p>
      )}
      <div className="co-links">
        <Btn size="sm" variant="outline" to="/collection/wishlist">
          Your wishlist
        </Btn>
        <Btn size="sm" variant="outline" to="/alerts">
          Your alerts
        </Btn>
      </div>
    </section>
  );
}

// --- Easy to sell right now -------------------------------------------------

export function EasyToSell({
  lines,
  salesByCard,
  listings,
}: {
  lines: Lines;
  salesByCard: ReadonlyMap<string, number>;
  listings: ReadonlyMap<string, BinQuote>;
}) {
  const [all, setAll] = useState(false);
  const rows = useMemo(() => easyToSell(lines, salesByCard, LIQUID_SALES_30D), [lines, salesByCard]);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, 3);
  return (
    <section>
      <SectionHead
        title="Easy to sell right now"
        sub="Ungraded copies that sold at least 5 times in 30 days"
        right={
          rows.length > 3 ? (
            <button type="button" className="cx-link" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show less" : `See all ${rows.length}`}
            </button>
          ) : undefined
        }
      />
      {shown.map(({ line, sales }) => {
        const listing = listings.get(holdingKey(line));
        return (
          <ListRow
            key={holdingKey(line)}
            to={`/card/${line.cardId}`}
            media={<LineArt line={line} />}
            title={lineName(line)}
            sub={
              <>
                <span className="co-line">{plural(sales, "sale")} in 30 days</span>
                {listing && (
                  <span className="co-line">One is on eBay for {tilePrice(listing.priceCents)}, asking price</span>
                )}
              </>
            }
          />
        );
      })}
    </section>
  );
}

// --- Recently added ---------------------------------------------------------

export function RecentlyAdded({ lines }: { lines: Lines }) {
  const rows = useMemo(() => recentlyAdded(lines, 10), [lines]);
  if (rows.length === 0) return null;
  return (
    <Shelf title="Recently added" seeAll={{ to: "/collection/all?sort=added" }}>
      {rows.map(({ line, day }) => (
        <HoldingTile key={holdingKey(line)} line={line} showVersion={false} showPrice={false} sub={addedLabel(day)} />
      ))}
    </Shelf>
  );
}

// --- Boxes ------------------------------------------------------------------

export function BoxesPaid({ lines }: { lines: Lines }) {
  const paid = useMemo(() => boxesPaid(lines), [lines]);
  if (!paid) return null;
  const up = paid.worthCents - paid.paidCents;
  // Past 1000% it is nearly always a typo in the price paid, and reads as noise.
  const gain = paid.paidCents > 0 ? (up / paid.paidCents) * 100 : null;
  return (
    <section>
      <SectionHead title="What you paid for boxes" />
      <ListRow
        title="You paid"
        sub={
          paid.counted < paid.owned
            ? `${paid.counted} of ${paid.owned} boxes and packs have a price saved`
            : countWords({ cards: 0, boxes: paid.counted })
        }
        right={formatMoney(paid.paidCents)}
      />
      <ListRow
        title="Worth now"
        sub={paid.keptDays == null ? undefined : `Kept ${keptWords(paid.keptDays)} on average`}
        right={formatMoney(paid.worthCents)}
        rightSub={<Delta cents={up} percent={gain != null && gain < 1000 ? gain : null} />}
      />
    </section>
  );
}

export function KeptLongest({ lines }: { lines: Lines }) {
  const rows = useMemo(
    () =>
      lines
        .flatMap((line) => {
          const days = line.isSealed ? daysKept(line.acquiredAt) : null;
          return days == null ? [] : [{ line, days }];
        })
        .sort((a, b) => b.days - a.days)
        .slice(0, 3),
    [lines],
  );
  if (rows.length < 2) return null;
  return (
    <section>
      <SectionHead title="Boxes you’ve kept the longest" />
      {rows.map(({ line, days }) => {
        const grown = holdingGrowthPct(line);
        return (
          <ListRow
            key={holdingKey(line)}
            to={`/card/${line.cardId}`}
            media={<LineArt line={line} />}
            title={named(line)}
            sub={`Kept ${keptWords(days)}`}
            right={tilePrice(line.lineTotalCents)}
            rightSub={
              grown == null ? undefined : (
                <span className={grown > 0 ? "co-up" : undefined}>
                  {grown === 0 ? "no change" : `${grown > 0 ? "▲ up" : "▼ down"} ${pct(grown)}`}
                </span>
              )
            }
          />
        );
      })}
    </section>
  );
}

// --- Everything -------------------------------------------------------------

export type HoldingSort = "value" | "change" | "name" | "quantity" | "added";

export function sortLines(lines: Lines, by: HoldingSort, dir: SortDir, changes?: Changes): PortfolioLine[] {
  if (by === "added") {
    const day = new Map(recentlyAdded(lines).map((r) => [holdingKey(r.line), r.sort]));
    return byKnown(lines, (l) => day.get(holdingKey(l)) ?? null, dir);
  }
  if (by === "name") return byKnown(lines, (l) => lineName(l).toLowerCase(), dir);
  if (by === "quantity") return byKnown(lines, (l) => l.quantity, dir);
  if (by === "change") return byKnown(lines, (l) => changes?.get(holdingKey(l))?.cents ?? null, dir);
  return byKnown(lines, (l) => (l.unitValueCents == null ? null : l.lineTotalCents), dir);
}

/** Unknown values stay at the end whichever way the list runs. */
function byKnown<T extends string | number>(
  lines: Lines,
  key: (l: PortfolioLine) => T | null,
  dir: SortDir,
): PortfolioLine[] {
  const sign = dir === "asc" ? 1 : -1;
  return lines
    .map((line) => ({ line, k: key(line) }))
    .sort((a, b) => {
      if (a.k == null || b.k == null) return (a.k == null ? 1 : 0) - (b.k == null ? 1 : 0);
      const d = typeof a.k === "string" ? a.k.localeCompare(b.k as string) : (a.k as number) - (b.k as number);
      return d * sign || b.line.lineTotalCents - a.line.lineTotalCents;
    })
    .map((x) => x.line);
}

export function sortOptions(hasChange: boolean) {
  return [
    { value: "value" as const, label: "Value", defaultDir: "desc" as const },
    ...(hasChange ? [{ value: "change" as const, label: "Change", defaultDir: "desc" as const }] : []),
    { value: "name" as const, label: "Name", defaultDir: "asc" as const },
    { value: "quantity" as const, label: "Quantity", defaultDir: "desc" as const },
  ];
}

const PREVIEW = 12;

export function EverythingPreview({
  lines,
  changes,
  hasChange,
  footer,
}: {
  lines: Lines;
  changes: Changes;
  hasChange: boolean;
  footer?: ReactNode;
}) {
  const [sort, setSort] = useState<{ by: HoldingSort; dir: SortDir }>({ by: "value", dir: "desc" });
  const sorted = useMemo(() => sortLines(lines, sort.by, sort.dir, changes), [lines, sort, changes]);
  const shown = sorted.slice(0, PREVIEW);
  const rest = sorted.slice(PREVIEW);
  const copies = countCopies(lines);
  const restCopies = countCopies(rest);
  return (
    <section>
      <SectionHead
        title="Everything you have"
        link={{
          to: "/collection/all",
          label: lines.length > 1 ? `See all ${(copies.cards + copies.boxes).toLocaleString("en-US")}` : "See all",
          srLabel: "See everything you have",
        }}
      />
      {lines.length > 1 && (
        <SortBar
          options={sortOptions(hasChange)}
          value={sort.by}
          dir={sort.dir}
          onChange={(by, dir) => setSort({ by, dir })}
        />
      )}
      <TileGrid>
        {shown.map((line) => (
          <HoldingTile
            key={holdingKey(line)}
            line={line}
            showVersion={false}
            change={hasChange ? changes.get(holdingKey(line)) : null}
          />
        ))}
      </TileGrid>
      {rest.length > 0 && (
        <p className="co-foot">
          Plus {countWords(restCopies)} worth {formatMoney(rest.reduce((s, l) => s + l.lineTotalCents, 0))} together
        </p>
      )}
      {footer}
    </section>
  );
}

