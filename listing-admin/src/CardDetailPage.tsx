import { lazy, Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useAddCard } from "./addCard";
import { AlertSheet } from "./alerts/AlertSheet";
import { useTrialAvailable } from "./alerts/useTrialAvailable";
import { signInPath } from "./authRedirect";
import { gradedDisplayPriceCents } from "./gradedSummaries";
import { purchasesAllowed } from "./nativePlatform";
import { supabaseAnonKey, supabaseUrl } from "./supabaseClient";
import {
  BackTrail,
  Btn,
  EmptyState,
  ErrorState,
  Hero,
  IconBell,
  ListRow,
  Page,
  Skeleton,
  SkeletonList,
  Unlock,
} from "./ui";
import { useIsNarrowViewport } from "./useIsNarrowViewport";
import { useWatchlist } from "./useWatchlist";
import {
  BigPrice,
  CardArtBlock,
  EbayButton,
  FoundOrWant,
  GRADED,
  isFoil,
  HeroFrame,
  HeroIcons,
  HeroStepper,
  SoldLine,
  VersionTabs,
  type Grade,
} from "./cardPage/CardHero";
import { CopiesView } from "./cardPage/CopiesView";
import { GradedPrices, sameGrade } from "./cardPage/GradedPrices";
import { ListingsView, OnEbayNow } from "./cardPage/Listings";
import { price } from "./cardPage/model";
import {
  About,
  CouldPull,
  HowFast,
  PriceNotes,
  PriceRange,
  RecentSales,
  SetBoxes,
  YourCopies,
  YourSet,
} from "./cardPage/Sections";
import { TrustSheet } from "./cardPage/TrustSheet";
import { useCardView, type CardView } from "./cardPage/cardView";
import { useCardPageData } from "./cardPage/useCardPageData";
import "./cardPage.css";

// Recharts only loads for people whose plan includes the chart.
const PriceHistoryChart = lazy(() => import("./PriceHistoryChart"));

export type CardDetailPageProps = {
  /** null = logged-out visitor. */
  session: Session | null;
};

/** `/card/:cardId`, plus `?view=copies` and `?view=ebay` for the two full lists. */
export default function CardDetailPage({ session }: CardDetailPageProps) {
  const { cardId } = useParams<{ cardId: string }>();
  if (!supabaseUrl || !supabaseAnonKey) {
    return <p className="error">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for this app.</p>;
  }
  if (!cardId) return <NotFound />;
  return <CardPage key={cardId} cardId={cardId} session={session} />;
}

const SETS = [{ label: "Sets", to: "/sets" }];

function NotFound() {
  return (
    <Page hero={<Hero trail={<BackTrail crumbs={SETS} />} title="Card not found" />}>
      <EmptyState title="We can’t find that card" action={<Btn to="/search">Search for it</Btn>}>
        The link may be old, or the card may have moved.
      </EmptyState>
    </Page>
  );
}

function CardPage({ cardId, session }: { cardId: string; session: Session | null }) {
  const data = useCardPageData(cardId, session?.user?.id);
  const view = useCardView(data, session);
  const [params] = useSearchParams();
  const sub = params.get("view");
  // Shared by the page and its listings, so "See 3 on eBay" opens on the same version.
  const [version, setVersion] = useState<string | null>(null);
  const [listingsTab, setListingsTab] = useState<string | null>(null);

  useEffect(() => {
    if (sub) window.scrollTo(0, 0);
  }, [sub]);

  if (!view) {
    if (data.cardError) {
      return (
        <Page hero={<Hero trail={<BackTrail crumbs={SETS} />} title="Card" />}>
          <ErrorState title="This card didn’t load" onRetry={data.retryCard}>
            Check your connection and try again.
          </ErrorState>
        </Page>
      );
    }
    return data.cardLoading ? <Loading /> : <NotFound />;
  }
  if (sub === "copies" && session) return <CopiesView view={view} />;
  if (sub === "ebay") {
    return <ListingsView view={view} tab={listingsTab ?? version ?? view.finishes[0]} onTab={setListingsTab} />;
  }
  return <Main view={view} version={version} onVersion={setVersion} />;
}

function Main({
  view,
  version,
  onVersion,
}: {
  view: CardView;
  version: string | null;
  onVersion: (v: string) => void;
}) {
  const { card, sealed, finishes, views, graded, ownedGraded, gradedAllowed, historyAllowed, tierReady, session, allListings } =
    view;
  const userId = session?.user?.id;
  const { openGraded } = useAddCard();
  const phone = useIsNarrowViewport(899);
  const wished = useWatchlist(userId).data?.has(card.id) ?? false;
  const trialAvailable = useTrialAvailable(userId);
  const [picked, setPicked] = useState<Grade | null>(null);
  const [trustOpen, setTrustOpen] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [sweep, setSweep] = useState(0);

  const locked = tierReady && !gradedAllowed;
  const hasGraded = !sealed && (locked || graded.length > 0 || ownedGraded.length > 0);
  const tabs = hasGraded ? [...finishes, GRADED] : finishes;
  const tab = version && tabs.includes(version) ? version : finishes[0];
  const onGraded = tab === GRADED;
  const current = views[onGraded ? finishes[0] : tab];
  const mostSold = [...graded].sort((a, b) => b.sale_count - a.sale_count)[0];
  const grade: Grade | null = !onGraded
    ? null
    : (picked ??
      ownedGraded[0] ??
      (mostSold ? { company: mostSold.grading_company, grade: mostSold.grade } : null));
  const gradeRow = graded.find((r) => sameGrade(grade, r));
  const gradeCents = gradeRow ? gradedDisplayPriceCents(gradeRow) : null;

  // Someone who doesn't have it yet, and said so or isn't signed in, gets
  // "I found this one" instead of a stepper at 0.
  const missing = !onGraded && view.owned === 0 && (!session || wished);
  const listings = allListings.filter((l) => l.finish === current.finish);
  const allEbay = "?view=ebay";
  const { sold, tcgCents } = current;
  const soldLeads = tcgCents == null && sold.is === "sold";
  const bigValue = tcgCents != null ? price(tcgCents) : soldLeads ? price(sold.cents) : "No price yet";
  const bigLabel =
    tcgCents != null
      ? current.tcgAsking
        ? "Lowest asking price on TCGplayer"
        : "TCGplayer price"
      : soldLeads
        ? sold.lastSale
          ? "Last eBay sale"
          : "Average eBay sale"
        : "We’ll show one as soon as there is one";

  const pickVersion = (v: string) => {
    onVersion(v);
    if (isFoil(v)) setSweep((n) => n + 1);
  };

  const art = <CardArtBlock view={view} grade={gradedAllowed ? grade : null} icons={phone} foil={!sealed && isFoil(tab)} sweep={sweep} />;
  const ebay = <EbayButton listings={listings} all={allEbay} />;
  const soldLine = <SoldLine sold={sold} loading={view.soldLoading} onWhy={() => setTrustOpen(true)} />;
  const unlockTo = session ? undefined : signInPath(`/card/${card.id}`);

  const hero = (
    <HeroFrame view={view} art={
        phone ? (
          art
        ) : (
          <div className="cp-hero-top">
            <HeroIcons view={view} />
          </div>
        )
      }>
      <VersionTabs options={tabs} value={tab} onChange={pickVersion} />
      {onGraded ? (
        locked ? (
          <div className="cp-big">
            <p>
              <b className="cp-big-words">{purchasesAllowed() ? "Unlock graded prices" : "Graded prices"}</b>
              <span>
                {!purchasesAllowed()
                  ? "Part of a paid plan"
                  : trialAvailable
                    ? "Free for 14 days, then $12 a month"
                    : "$12 a month"}
              </span>
            </p>
          </div>
        ) : (
          grade && (
            <BigPrice
              value={gradeCents != null ? price(gradeCents) : "No price yet"}
              label={`${grade.company} ${grade.grade}${gradeCents != null ? ", recent eBay sales" : ""}`}
              action={session && <HeroStepper view={view} grade={grade} />}
            />
          )
        )
      ) : missing ? (
        <FoundOrWant view={view} finish={finishes.length > 1 ? current.finish : undefined} />
      ) : (
        <>
          <BigPrice value={bigValue} label={bigLabel} action={<HeroStepper view={view} finish={current.finish} />} />
          {!soldLeads && soldLine}
          {ebay}
        </>
      )}
    </HeroFrame>
  );

  const history = !tierReady ? (
    <Skeleton height={260} className="cp-gap" />
  ) : historyAllowed ? (
    <Suspense fallback={<Skeleton height={260} className="cp-gap" />}>
      <PriceHistoryChart
        cardId={card.id}
        finish={onGraded ? undefined : current.finish}
        grade={grade ? `${grade.company} ${grade.grade}` : undefined}
        releaseDate={card.set_release_date}
        isSealed={sealed}
      />
    </Suspense>
  ) : (
    <Unlock nativeNote="Price history comes with a paid plan." trialAvailable={trialAvailable} to={unlockTo}>
      {sealed
        ? "See how this box’s price has moved since release."
        : "See how this card’s price has moved over a full year, and what every graded copy sells for."}
    </Unlock>
  );

  return (
    <div className="cp-shell">
      {!phone && (
        <aside className="cp-aside">
          <div>{art}</div>
        </aside>
      )}
      <Page className="cp-page" hero={hero}>
        {onGraded ? (
          <>
          {locked ? (
              <Unlock nativeNote="Graded prices come with a paid plan." title="See what graded copies sell for" trialAvailable={trialAvailable} to={unlockTo}>
                Prices for PSA, CGC, BGS and SGC, grade by grade, and how they’ve moved.
              </Unlock>
          ) : (
            <>
              <GradedPrices view={view} grade={grade} onGrade={setPicked} />
              {graded.length > 0 && history}
            </>
          )}
          {!view.cardGate.blocked && (
            <Btn variant={locked ? "outline" : "primary"} className="cp-alert" onClick={() => openGraded(card, grade ?? undefined)}>
              Add a graded card
            </Btn>
          )}
          </>
        ) : (
          <>
            {missing && (
              <div className="cp-gap">
                <ListRow title={bigLabel} right={bigValue} />
                {listings[0] && (
                  <ListRow title="Lowest on eBay now" sub="Asking price" right={price(listings[0].price_cents)} />
                )}
                {!soldLeads && <div className="cx-row cp-row-sold">{soldLine}</div>}
                {ebay}
              </div>
            )}
            <PriceNotes view={view} current={current} />
            <div className="cp-pair">
              <About view={view} />
              <YourCopies view={view} onGraded={() => onVersion(GRADED)} />
            </div>
            {!sealed && (
              <>
                <div className="cp-pair">
                  <PriceRange view={view} current={current} />
                  <HowFast view={view} />
                </div>
                <RecentSales view={view} />
              </>
            )}
            {history}
            <Btn variant="outline" icon={<IconBell size={20} />} className="cp-alert" onClick={() => setAlertOpen(true)}>
              Tell me when the price drops
            </Btn>
            <OnEbayNow view={view} finish={current.finish} all={allEbay} />
            {sealed ? (
              <>
                <div className="cp-pair">
                  <PriceRange view={view} current={current} />
                  <HowFast view={view} />
                </div>
                <RecentSales view={view} />
                <SetBoxes view={view} />
                <CouldPull view={view} />
              </>
            ) : (
              <YourSet view={view} />
            )}
          </>
        )}
      </Page>
      <TrustSheet view={view} current={current} open={trustOpen} onClose={() => setTrustOpen(false)} />
      <AlertSheet card={card} open={alertOpen} onClose={() => setAlertOpen(false)} />
    </div>
  );
}

function Loading() {
  return (
    <Page
      hero={
        <Hero trail={<BackTrail crumbs={SETS} />}>
          <h1 className="cx-sr">Loading card</h1>
          <Skeleton className="cp-skel-art" height="auto" />
          <Skeleton height={34} width="60%" className="cp-skel-name" />
          <Skeleton height={50} className="cp-gap" />
        </Hero>
      }
    >
      <SkeletonList count={5} label="Loading card" />
    </Page>
  );
}
