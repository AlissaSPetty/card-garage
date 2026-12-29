import type { ReactNode } from "react";
import { useAddCard } from "../addCard";
import { ebaySoldSearchUrl } from "../ebaySoldSearchUrl";
import { openFeedback } from "../feedback";
import { gradedDisplayPriceCents } from "../gradedSummaries";
import { msrpComparison, msrpDisplay } from "../msrpComparison";
import { purchasesAllowed } from "../nativePlatform";
import { ProductTile } from "../ProductTile";
import { setPath } from "../setPath";
import { isSecretCard } from "../setProgress";
import { soldRangeLabel } from "../soldRange";
import {
  Btn,
  ConfidenceBars,
  cx,
  Delta,
  ListRow,
  Meter,
  Note,
  SectionHead,
  Shelf,
  Skeleton,
  TileGrid,
} from "../ui";
import { useSetBoxes } from "../useSetData";
import type { CardView, FinishView } from "./cardView";
import {
  checkedLabel,
  dayLabel,
  ordinal,
  paidSummary,
  price,
  saleTag,
  settlingNote,
  sinceRelease,
} from "./model";

/** "▲ up 47%". Kit Delta always leads with an amount; some lines only have a share. */
export function Percent({ value }: { value: number }) {
  const n = Math.round(value);
  if (n === 0) return <span className="cx-delta cx-delta--down">no change</span>;
  return (
    <span className={cx("cx-delta", n > 0 ? "cx-delta--up" : "cx-delta--down")}>
      <span aria-hidden="true">{n > 0 ? "▲" : "▼"} </span>
      {n > 0 ? "up" : "down"} {Math.abs(n)}%
    </span>
  );
}

function Section({ title, link, children, className }: {
  title: string;
  link?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className} aria-label={title}>
      <SectionHead title={title} right={link} />
      {children}
    </section>
  );
}

/** What to know before trusting the price: new release, looks off, no sales. */
export function PriceNotes({ view, current }: { view: CardView; current: FinishView }) {
  const { card, sealed, releaseReference, soldLoading } = view;
  const { sold, tcgCents } = current;
  const settling = settlingNote(card.set_release_date, sealed);
  const since = sinceRelease(releaseReference?.[current.finish], tcgCents, card.set_release_date);
  return (
    <div className="cp-notes">
      {settling && (
        <>
          <Note title={settling.title}>{settling.body}</Note>
          {since && (
            <ListRow title={since.label} sub={since.words} rightSub={<Percent value={since.percent} />} />
          )}
        </>
      )}
      {!soldLoading && sold.is === "sold" && sold.off && (
        <>
          <Note
            title="We’re checking this one"
            actions={
              <Btn size="sm" onClick={openFeedback}>
                Tell us what you know
              </Btn>
            }
          >
            The eBay price is far {sold.below ? "below" : "above"} TCGplayer’s, so we lead with TCGplayer. It could be{" "}
            {sold.below ? "a worn copy" : "a graded copy"} or a different version. It won’t set off your price alerts.
          </Note>
          <ListRow
            title="eBay sales"
            sub={sold.count ? `From ${sold.count} sale${sold.count === 1 ? "" : "s"}` : undefined}
            right={price(sold.averageCents)}
            rightSub={<ConfidenceBars level={1} />}
          />
          <ListRow title="Last checked" right={checkedLabel(sold.checkedAt)} />
        </>
      )}
      {!soldLoading && (sold.is === "none" || sold.is === "asking") && (
        <>
          <Note title="No eBay sales yet">
            We looked and didn’t find any
            {tcgCents != null ? ", so this is TCGplayer’s price" : ""}. We’ll add sales here when they come in.
          </Note>
          {sold.is === "asking" && (
            <ListRow
              title="Sellers are asking"
              sub={
                <>
                  <span className="cp-pill">Asking price</span> Not a sale
                </>
              }
              right={price(sold.cents)}
            />
          )}
          {sold.checkedAt && <ListRow title="Last checked" right={checkedLabel(sold.checkedAt)} />}
        </>
      )}
    </div>
  );
}

const RANK_MIN_CENTS = 100;

export function About({ view }: { view: CardView }) {
  const { card, sealed, setName, setRows, views } = view;
  const released = card.set_release_date ? (
    <ListRow title={new Date(card.set_release_date) > new Date() ? "Comes out" : "Released"} right={dayLabel(card.set_release_date)} />
  ) : null;
  if (sealed) {
    const store = msrpComparison(card.retail_price_cents, views.Normal?.tcgCents ?? card.tcgplayer_price_cents);
    const estimate = msrpDisplay(card.retail_price_source).isEstimate;
    if (!store && !released && !setName) return null;
    return (
      <Section title="About this box">
        {store && (
          <ListRow
            title="Price in stores"
            sub={estimate ? "The usual price for this kind of box" : "What it sold for when it was new"}
            right={`${estimate ? "About " : ""}${price(store.msrpCents)}`}
            rightSub={store.changePercent != null && <Percent value={store.changePercent} />}
          />
        )}
        {released}
        {setName && <ListRow title="Set" right={setName} />}
      </Section>
    );
  }
  // Under a dollar the order is noise.
  const at = (card.tcgplayer_price_cents ?? 0) >= RANK_MIN_CENTS ? (setRows ?? []).findIndex((r) => r.id === card.id) : -1;
  if (at < 0 && !card.rarity && !card.artist && !released) return null;
  return (
    <Section title="About this card">
      {at >= 0 && (
        <ListRow
          title="Price rank"
          sub={`Most valuable in ${setName}`}
          right={`${ordinal(at + 1)} of ${setRows!.length}`}
        />
      )}
      {card.rarity && <ListRow title="Rarity" right={card.rarity} />}
      {card.artist && <ListRow title="Artist" right={card.artist} />}
      {released}
    </Section>
  );
}

export function YourCopies({ view, onGraded }: { view: CardView; onGraded: () => void }) {
  const { card, sealed, finishes, owned, ownedRaw, ownedGraded, unitCents, lots, active, graded, cardGate } = view;
  const { openDetails, openGraded } = useAddCard();
  if (!view.session) return null;
  const locked = view.tierReady && !view.gradedAllowed;
  const paid = active.isPersonal ? paidSummary(lots, unitCents) : null;
  const best = [...graded].sort((a, b) => b.sale_count - a.sale_count)[0];
  const bestCents = best ? gradedDisplayPriceCents(best) : null;
  const things = sealed ? "box" : "copy";
  const plural = sealed ? "boxes" : "copies";
  const seeAll = owned > 0 && (
    <Btn variant="quiet" to="?view=copies">
      {owned === 1 ? `See your ${things}` : `See all ${owned} ${plural}`}
    </Btn>
  );
  return (
    <Section
      title="Your copies"
      link={
        !cardGate.blocked && (
          <button type="button" className="cx-link cx-head-link" onClick={() => openDetails(card)}>
            Add details
          </button>
        )
      }
    >
      {cardGate.blocked && cardGate.note && <p className="cx-sub">{cardGate.note}</p>}
      {(!sealed || !paid) &&
        finishes.map((finish) => {
          const each = unitCents({ finish });
          const n = ownedRaw(finish);
          return (
            <ListRow
              key={finish}
              title={sealed ? "In your collection" : finish}
              sub={each != null ? `${price(each)} each` : "No price yet"}
              right={n > 0 ? `×${n}` : "None yet"}
            />
          );
        })}
      {ownedGraded.map((g) => {
        const each = unitCents(g);
        return (
          <ListRow
            key={`${g.company} ${g.grade}`}
            title={<span className="cp-grade">{g.company} {g.grade}</span>}
            sub={each != null ? `${price(each)} each` : undefined}
            right={`×${g.quantity}`}
          />
        );
      })}
      {!sealed && locked && (
        <div className="cx-row">
          <span className="cx-row-main">
            <span className="cx-row-title">Graded</span>
            <span className="cx-row-sub">See what graded copies sell for</span>
          </span>
          {purchasesAllowed() ? (
            <button type="button" className="cx-link cp-tap" onClick={onGraded}>
              Unlock
            </button>
          ) : (
            <b>Paid plan</b>
          )}
        </div>
      )}
      {!sealed && !locked && ownedGraded.length === 0 && (
        <ListRow
          title="Graded"
          sub={
            best && bestCents != null
              ? `${best.grading_company} ${best.grade} sells for about ${price(bestCents)}`
              : "PSA, CGC, BGS or SGC"
          }
          right="None yet"
        />
      )}
      {paid && (
        <ListRow
          title="What you paid"
          sub={
            paid.eachCents != null && paid.copies > 1
              ? `${paid.copies} ${plural} at ${price(paid.eachCents)} each`
              : paid.copies < owned
                ? `For ${paid.copies} of your ${owned} ${plural}`
                : undefined
          }
          right={price(paid.paidCents)}
        />
      )}
      {paid?.worthCents != null && (
        <ListRow
          title="Worth now"
          sub={
            paid.copies < owned
              ? paid.copies === 1
                ? `That same ${things}`
                : `Those same ${plural}`
              : paid.copies > 1 && paid.worthCents % paid.copies === 0
                ? `${price(paid.worthCents / paid.copies)} each`
                : undefined
          }
          right={price(paid.worthCents)}
          rightSub={
            <Delta
              cents={paid.worthCents - paid.paidCents}
              percent={paid.paidCents > 0 ? ((paid.worthCents - paid.paidCents) / paid.paidCents) * 100 : null}
            />
          }
        />
      )}
      <div className="cp-links">
        {seeAll}
        {!sealed && !cardGate.blocked && (
          <Btn variant="quiet" onClick={() => openGraded(card)}>
            Add a graded one
          </Btn>
        )}
      </div>
    </Section>
  );
}

export function PriceRange({ view, current }: { view: CardView; current: FinishView }) {
  const { card, soldByFinish } = view;
  const { tcg, sold } = current;
  const row = soldByFinish[current.finish];
  const isSold = sold.is === "sold";
  const range =
    isSold && soldRangeLabel(row.min_price_cents, row.max_price_cents, row.sample_size) != null
      ? `${price(row.min_price_cents!)} to ${price(row.max_price_cents!)}`
      : null;
  const url = ebaySoldSearchUrl(card);
  const tcgRange = tcg?.low_cents != null && tcg.high_cents != null;
  if (!tcgRange && !isSold && !url) return null;
  return (
    <Section title="Price range">
      {tcgRange && (
        <ListRow
          title="TCGplayer"
          sub="Lowest and highest asking price"
          right={`${price(tcg.low_cents!)} to ${price(tcg.high_cents!)}`}
        />
      )}
      {range && (
        <ListRow
          title="eBay sales"
          sub={row.sample_size ? `Lowest and highest of ${row.sample_size} sales` : "Lowest and highest"}
          right={range}
        />
      )}
      {isSold && (
        <ListRow
          title="Average eBay sale"
          sub={row.launch_week_included === true ? "Includes release week, when prices often run high" : undefined}
          right={price(sold.averageCents)}
        />
      )}
      {url && (
        <a className="cx-link cp-tap" href={url} target="_blank" rel="noopener noreferrer">
          See sold listings on eBay
        </a>
      )}
      <p className="cx-sub cp-fine">TCGplayer prices update every night, last on {dayLabel(card.updated_at)}.</p>
    </Section>
  );
}

const EASY_TO_SELL = 5;

export function HowFast({ view }: { view: CardView }) {
  const { velocity } = view;
  if (!velocity) return null;
  return (
    <Section title="How fast it sells">
      {velocity.d90 === 0 ? (
        <p className="cx-sub">We haven’t seen one sell on eBay in the last 90 days.</p>
      ) : (
        <>
          <dl className="cp-stats">
            {([["7", velocity.d7], ["30", velocity.d30], ["90", velocity.d90]] as const).map(([days, n]) => (
              <div key={days}>
                <dt>sold in {days} days</dt>
                <dd>{n}</dd>
              </div>
            ))}
          </dl>
          {velocity.d30 >= EASY_TO_SELL && (
            <p className="cx-sub">
              <span className="cp-pill">Easy to sell</span> At least 5 sales in the last 30 days.
            </p>
          )}
        </>
      )}
    </Section>
  );
}

export function RecentSales({ view }: { view: CardView }) {
  const { recentSales, card, sealed } = view;
  if (recentSales.length === 0) return null;
  return (
    <Section title="Recent eBay sales">
      {recentSales.map((s, i) => (
        <ListRow
          key={`${s.observed_at}-${i}`}
          title={`Sold ${dayLabel(localDay(s.observed_at))}`}
          sub={[sealed ? null : s.card_type, saleTag(s.observed_at, card.set_release_date)].filter(Boolean).join(", ") || undefined}
          right={price(s.price_cents!)}
        />
      ))}
    </Section>
  );
}

/** A sale is a moment, so it reads in the viewer's day, unlike a release date. */
function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function YourSet({ view }: { view: CardView }) {
  const { card, setName, setRows, session } = view;
  const { quantityOf } = useAddCard();
  if (!card.card_set || !setName || !setRows?.length) return null;
  const have = setRows.filter((r) => quantityOf(r.id) > 0).length;
  return (
    <section>
      <SectionHead
        title={session ? `Your ${setName.replace(/ set$/i, "")} set` : `More from ${setName}`}
        link={{ to: setPath(card.card_set, card.series), label: "See the set" }}
      />
      {session && (
        <Meter
          value={have}
          max={setRows.length}
          label={`${setName} progress`}
          left={`${have} of ${setRows.length} collected`}
          right={have >= setRows.length ? "Complete" : `${setRows.length - have} to go`}
        />
      )}
      <p className="cx-sub cp-top-label">Most valuable in this set</p>
      <TileGrid>
        {setRows.slice(0, 6).map((r) => (
          <ProductTile key={r.id} row={{ ...r, card_set: card.card_set }} action={<></>} />
        ))}
      </TileGrid>
    </section>
  );
}

export function SetBoxes({ view }: { view: CardView }) {
  const { card } = view;
  const boxes = useSetBoxes(card.card_set ? [card.card_set] : []);
  if (boxes.isPending && card.card_set) return <Skeleton height={190} className="cp-gap" />;
  if (!boxes.data || boxes.data.length < 2) return null;
  return (
    <Shelf title="Boxes and packs from this set">
      {boxes.data.slice(0, 12).map((r) => (
        <ProductTile key={r.id} row={r} box action={<></>} showSettling={false} square />
      ))}
    </Shelf>
  );
}

export function CouldPull({ view }: { view: CardView }) {
  const { card, setRows, session } = view;
  const { quantityOf } = useAddCard();
  if (!card.card_set || !setRows?.length) return null;
  const secret = setRows.filter((r) => isSecretCard(r.card_number) && quantityOf(r.id) === 0).length;
  return (
    <section>
      <SectionHead
        title="What you could pull"
        sub={
          secret > 0
            ? `${secret} secret card${secret === 1 ? "" : "s"}${session ? " you don’t have yet" : ""}`
            : "The most valuable cards in this set"
        }
        link={{ to: setPath(card.card_set, card.series), label: "See the set" }}
      />
      <TileGrid>
        {setRows.slice(0, 6).map((r) => (
          <ProductTile key={r.id} row={{ ...r, card_set: card.card_set }} showPrice={false} />
        ))}
      </TileGrid>
    </section>
  );
}
