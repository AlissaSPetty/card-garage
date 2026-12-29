import { useMemo, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { useQuery } from "@tanstack/react-query";
import { useActiveCollection } from "./activeCollection";
import { signInPath } from "./authRedirect";
import { isSingleCard } from "./catalogKind";
import { stripTrailingCardNumber } from "./catalogTile";
import { netTodayCents } from "./collection/collectionMetrics";
import { dealNeedsVerification } from "./DealCard";
import DowngradeCountdownBanner from "./DowngradeCountdownBanner";
import { EBAY_DISCLOSURE } from "./ebayDisclosure";
import { inPriceDiscoveryWindow, priceDiscoveryPhase } from "./priceDiscovery";
import { CardFan, ProductTile, tilePrice } from "./ProductTile";
import { setPath } from "./setPath";
import { PRICE_METHODOLOGY_URL } from "./SoldTrustMeter";
import { supabase } from "./supabaseClient";
import TopItems from "./TopItems";
import {
  BoxArt, Btn, CardArt, Delta, formatMoney, Hero, Note, Page, SectionHead, SetLogo, Shelf, Skeleton,
  StillStuck,
} from "./ui";
import { DEFAULT_DEAL_FILTERS, useDealFinder, type DealRow } from "./useDealFinder";
import { useMovers } from "./useMovers";
import { usePortfolioValuation } from "./usePortfolioValuation";
import { useNewestSetName, useOwnedIds, useSetBoxes, useSetCards } from "./useSetData";
import "./collection/collection.css";
import "./home.css";

/** `/`: one page for visitors, one for a new account, one for someone with cards. */
export default function HomePage({ session }: { session: Session | null }) {
  const userId = session?.user?.id;
  const owned = useOwnedIds(userId);
  if (!userId) return <SignedOutHome />;
  if (owned.isPending) return <LoadingHome />;
  if (owned.isError) return <BrokenHome onRetry={owned.refetch} />;
  return owned.ids.length === 0 ? <NewAccountHome userId={userId} /> : <CollectorHome userId={userId} />;
}

/* ── Signed out ──────────────────────────────────────────────────────────── */

/** Charizard, Lugia and Mewtwo, by TCGplayer product: cards anyone knows, always in the catalog. */
const FAN_PRODUCTS = [84196, 86905, 87419];

function SignedOutHome() {
  const fan = useQuery({
    queryKey: ["home-fan"],
    staleTime: 1000 * 60 * 60 * 24,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select("id, name, image_url, tcgplayer_product_id")
        .in("tcgplayer_product_id", FAN_PRODUCTS);
      if (error) throw error;
      const rows = (data ?? []) as { id: string; name: string; image_url: string | null; tcgplayer_product_id: number }[];
      return FAN_PRODUCTS.flatMap((id) => rows.find((r) => r.tcgplayer_product_id === id) ?? []);
    },
  });
  return (
    <Page
      hero={
        <Hero title="Skip the estimate. See the trade." sub="Tuned for accuracy, not hype.">
          {(fan.isPending || fan.data?.length === 3) && <CardFan cards={fan.data ?? []} />}
          <div className="hs-mid">
            <Btn variant="hero" to={signInPath("/")}>
              Start your collection
            </Btn>
          </div>
        </Hero>
      }
    >
      <MoversShelf title="On the move" sub="Biggest price changes since the last update" ranked={false} />
      <Footer />
    </Page>
  );
}

/* ── Signed in, nothing added yet ────────────────────────────────────────── */

function NewAccountHome({ userId }: { userId: string }) {
  const newest = useNewestSetName().data ?? null;
  const cards = useSetCards(newest);
  const fan = useMemo(
    () =>
      [...(cards.data ?? [])]
        .filter((c) => c.image_url)
        .sort((a, b) => (b.tcgplayer_price_cents ?? 0) - (a.tcgplayer_price_cents ?? 0))
        .slice(0, 3),
    [cards.data],
  );
  return (
    <Page
      hero={
        <Hero
          trail={<DowngradeCountdownBanner userId={userId} />}
          title="Let’s start your collection"
          sub="Add one card and see what it’s worth."
        >
          {(cards.isPending || fan.length === 3) && <CardFan cards={fan} />}
          <div className="hs-mid">
            <Btn variant="hero" to="/search">
              Find your first card
            </Btn>
            <Btn variant="quiet" to="/collection/import">
              Import a spreadsheet
            </Btn>
          </div>
        </Hero>
      }
    >
      {newest && (
        <section aria-labelledby="hs-start">
          <SectionHead
            id="hs-start"
            title="Or start with a set"
            link={{ to: "/sets", label: "See all", srLabel: "See all sets" }}
          />
          <Note>
            <div className="hs-start">
              <SetLogo cardSet={newest} />
              <p>
                {cards.data && cards.data.length > 0 && (
                  <>
                    <strong>0 of {cards.data.length} collected</strong>.{" "}
                  </>
                )}
                The newest set.
              </p>
              <Btn size="sm" to={setPath(newest)}>
                Open the set
              </Btn>
            </div>
          </Note>
        </section>
      )}
      <MoversShelf />
      <Footer />
    </Page>
  );
}

/* ── Signed in with cards ────────────────────────────────────────────────── */

function CollectorHome({ userId }: { userId: string }) {
  const newest = useNewestSetName();
  return (
    <Page hero={<WorthHero userId={userId} />}>
      <MoversShelf />
      <BoxesShelf cardSet={newest.data ?? null} />
      <DealsShelf />
      <Footer />
    </Page>
  );
}

const TOP_ITEMS = 25;

/** What the open binder is worth, and the 25 things in it worth the most: cards, slabs or boxes. */
function WorthHero({ userId }: { userId: string }) {
  const active = useActiveCollection(userId);
  const value = usePortfolioValuation(userId, active.collectionId);
  const today = useMemo(() => netTodayCents(value.lines), [value.lines]);
  // `lines` comes most valuable first, counting every copy.
  const top = useMemo(() => value.lines.filter((l) => l.lineTotalCents > 0).slice(0, TOP_ITEMS), [value.lines]);
  const isBinder = active.binderId != null;
  const binderName = active.collection?.name.trim() || "This binder";
  const trail = <DowngradeCountdownBanner userId={userId} />;
  const open = (
    <Btn variant="hero" to="/collection">
      {isBinder ? "See the whole binder" : "See your whole collection"}
    </Btn>
  );

  if (value.isLoading) return <HeroSkeleton />;
  // The binder itself failed, or its prices did: an amount or a ranking here would be wrong.
  if (value.error || value.partialError) {
    return (
      <Hero
        trail={trail}
        title="We can’t work out the value right now"
        sub="Your cards are safe. Try again in a moment."
      >
        {open}
      </Hero>
    );
  }
  if (top.length === 0) {
    return (
      <Hero
        trail={trail}
        title={isBinder ? binderName : "Your collection"}
        sub="We don’t have prices for these yet."
      >
        {open}
      </Hero>
    );
  }
  return (
    <Hero trail={trail}>
      <h1 className="co-value-title">
        {isBinder ? `${binderName} is worth` : "Your collection is worth"}{" "}
        <span className="co-total">{formatMoney(value.totals.totalValueCents)}</span>
      </h1>
      {today != null && (
        <p className="co-change">
          <Delta cents={today} after="today" />
        </p>
      )}
      <TopItems
        // A different binder starts back at its first item.
        key={active.collectionId ?? "personal"}
        title={isBinder ? `Most valuable in ${binderName}` : "Your most valuable items"}
        lines={top}
      />
      {open}
    </Hero>
  );
}

/* ── Shelves ─────────────────────────────────────────────────────────────── */

function MoversShelf({
  title = "24 biggest card movers",
  sub,
  ranked = true,
}: {
  title?: string;
  sub?: string;
  ranked?: boolean;
}) {
  const { data, isPending } = useMovers("cards");
  const seeAll = ranked ? { to: "/movers", label: "See all 24" } : { to: "/movers" };
  if (isPending) {
    return (
      <Shelf title={title} sub={sub} seeAll={seeAll}>
        <ShelfSkeleton />
      </Shelf>
    );
  }
  if (!data || data.length === 0) return null;
  return (
    <Shelf title={title} sub={sub} seeAll={seeAll}>
      {data.map((m, i) => (
        <ProductTile
          key={m.id}
          row={m}
          rank={ranked ? i + 1 : undefined}
          extra={<Delta cents={m.deltaCents} />}
          loading={i < 3 ? "eager" : "lazy"}
        />
      ))}
    </Shelf>
  );
}

function BoxesShelf({ cardSet }: { cardSet: string | null }) {
  const { data } = useSetBoxes(useMemo(() => (cardSet ? [cardSet] : []), [cardSet]));
  const boxes = (data ?? []).filter((b) => b.tcgplayer_price_cents != null).slice(0, 12);
  if (boxes.length === 0) return null;
  return (
    <Shelf title="Boxes worth a look" seeAll={{ to: "/sets/boxes" }}>
      {boxes.map((b) => (
        <ProductTile key={b.id} row={b} box square />
      ))}
    </Shelf>
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

function DealsShelf() {
  const { data } = useDealFinder(DEFAULT_DEAL_FILTERS);
  const deals = useMemo(
    () =>
      (data ?? [])
        // A listing not seen for a day may be gone; one that needs a warning belongs on /deals, which has room for it.
        .filter((d) => Date.now() - Date.parse(d.bin_updated_at) <= DAY_MS && !dealNeedsVerification(d))
        .slice(0, 12),
    [data],
  );
  if (deals.length === 0) return null;
  return (
    <Shelf title="Deals on eBay" sub={EBAY_DISCLOSURE} seeAll={{ to: "/deals" }}>
      {deals.map((d) => (
        <DealTile key={`${d.pokemon_card_image_id}-${d.card_type}`} deal={d} />
      ))}
    </Shelf>
  );
}

function DealTile({ deal }: { deal: DealRow }) {
  const box = !isSingleCard(deal);
  const Art = box ? BoxArt : CardArt;
  const settling = inPriceDiscoveryWindow(priceDiscoveryPhase(deal.set_release_date, box));
  return (
    <div className="cx-tile">
      <Art imageUrl={deal.image_url} name={deal.name} seed={deal.pokemon_card_image_id} />
      <div className="cx-tile-text">
        <a
          className="cx-tile-link"
          href={deal.bin_listing_url}
          target="_blank"
          rel="noopener noreferrer nofollow sponsored"
        >
          {stripTrailingCardNumber(deal.name, deal.card_number)}
          <span className="cx-sr"> on eBay, opens in a new tab</span>
        </a>
        <span className="cx-tile-price">{tilePrice(deal.bin_price_cents)} asking</span>
        <span className="hs-save">Save {formatMoney(deal.headline_savings_cents)}</span>
        {settling && <span className="hs-quiet">Still settling</span>}
      </div>
    </div>
  );
}

function ShelfSkeleton() {
  return Array.from({ length: 6 }, (_, i) => (
    <div key={i} aria-hidden="true">
      <span className="cx-skel cx-skel--card" />
      <span className="cx-skel cx-skel--line" />
    </div>
  ));
}

/* ── Loading, broken, footer ─────────────────────────────────────────────── */

function HeroSkeleton() {
  return (
    <Hero title="Your collection">
      <div role="status">
        <span className="cx-sr">Loading your collection</span>
        <Skeleton height={52} className="hs-gap-sm" />
      </div>
      <div className="cx-shelf hs-top">
        <div className="cx-shelf-row">
          <ShelfSkeleton />
        </div>
      </div>
    </Hero>
  );
}

function LoadingHome(): ReactNode {
  return (
    <Page hero={<HeroSkeleton />}>
      <MoversShelf />
    </Page>
  );
}

function BrokenHome({ onRetry }: { onRetry: () => void }) {
  return (
    <Page
      hero={
        <Hero
          title="We can’t load your collection"
          sub="Your cards are safe. We’re just having trouble reading them right now."
        >
          <Btn variant="hero" onClick={onRetry}>
            Try again
          </Btn>
        </Hero>
      }
    >
      <StillStuck />
    </Page>
  );
}

function Footer() {
  return (
    <footer className="hs-foot">
      <a href={PRICE_METHODOLOGY_URL} target="_blank" rel="noopener noreferrer" className="cx-link">
        How we work out prices
      </a>
      <span>v{__APP_VERSION__}</span>
    </footer>
  );
}
