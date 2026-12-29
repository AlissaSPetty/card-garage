import { useState } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import { useActiveCollection } from "./activeCollection";
import { useBinderMembers } from "./useBinder";
import { useCollectionCapabilities } from "./useCollectionCapabilities";
import { collectionWriteGate } from "./collectionWriteGate";
import DowngradeCountdownBanner from "./DowngradeCountdownBanner";
import { usePortfolioValuation } from "./usePortfolioValuation";
import { usePortfolioHistory } from "./usePortfolioHistory";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useIsOperator } from "./useIsOperator";
import { useUserAlerts } from "./useAlerts";
import { useWatchlist } from "./useWatchlist";
import { isPaidTier } from "./tierConfig";
import { useTrialAvailable } from "./alerts/useTrialAvailable";
import { useMovers } from "./useMovers";
import { ProductTile } from "./ProductTile";
import { Btn, ErrorState, Hero, Note, Page, SectionHead, Skeleton, SkeletonList, TileGrid } from "./ui";
import CollectionTeaser from "./collection/CollectionTeaser";
import ValueHero from "./collection/ValueHero";
import {
  AlertsAndWishlist,
  AtAGlance,
  BoxesPaid,
  EasyToSell,
  EverythingPreview,
  HowSure,
  KeptLongest,
  MovedToday,
  PriceChanges,
  RecentlyAdded,
  ValuableSets,
  WhereValueIs,
} from "./collection/CollectionSections";
import { countCopies, countWords, plural, type Kind } from "./collection/collectionView";
import { useCollectionInsights } from "./collection/useCollectionInsights";
import { usePriceChanges } from "./collection/usePriceChanges";
import type { RangeKey } from "./collection/collectionMetrics";
import "./collection/collection.css";

type Props = {
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

/** `/collection`: what it's worth first, then what makes it up. */
export default function CollectionPage({ session }: Props) {
  // Two components, so no account query ever runs for a signed-out visitor.
  return session ? <SignedIn userId={session.user.id} /> : <CollectionTeaser />;
}

function SignedIn({ userId }: { userId: string }) {
  const active = useActiveCollection(userId);
  const { collectionId } = active;
  const { lines, isLoading, error, partialError, refetch } = usePortfolioValuation(userId, collectionId);
  const { tier, tierReady } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const trialAvailable = useTrialAvailable(userId);
  const paid = isPaidTier(tier) || isOperator;
  const history = usePortfolioHistory(paid ? collectionId : null);
  const alerts = useUserAlerts(userId);
  const watchlist = useWatchlist(userId);
  const members = useBinderMembers(active.binderId);

  const caps = useCollectionCapabilities(active.collection, tier, isOperator);
  const importGate = collectionWriteGate(caps, caps.canImport, active.collection?.name);

  const [range, setRange] = useState<RangeKey>("30D");
  const [kind, setKind] = useState<Kind>("all");

  const watchedIds = [...(watchlist.data ?? [])].sort();
  const alertIds = (alerts.data ?? []).map((a) => a.pokemon_card_image_id);
  const insights = useCollectionInsights(lines, {
    watchedCardIds: [...new Set([...watchedIds, ...alertIds])].sort(),
  });
  const moves = usePriceChanges(lines, range, paid);

  const isBinder = active.binderId != null;

  // A failed read also has no lines. Checked before "empty", which would look like lost cards.
  if (error != null && lines.length === 0) {
    return (
      <Page hero={<Hero title="Your collection" />}>
        <ErrorState title="We couldn’t load your collection" onRetry={refetch}>
          Your cards are safe. Check your connection and try again.
        </ErrorState>
      </Page>
    );
  }
  if ((isLoading && lines.length === 0) || !tierReady) return <Loading />;

  const people = members.data?.length ?? 0;
  const info = (
    <>
      {countWords(countCopies(lines))}
      {isBinder && people > 1 && `. ${plural(people, "person", "people")}`}
      {isBinder && (
        <>
          {". "}
          <BinderLink />
        </>
      )}
    </>
  );
  const note = importGate.blocked && importGate.note ? <Note>{importGate.note}</Note> : null;
  const importButton = importGate.blocked ? null : (
    <Btn variant="outline" block to="/collection/import">
      Import a spreadsheet
    </Btn>
  );

  if (lines.length === 0) {
    return (
      <Page
        hero={
          <Hero
            title={isBinder ? "Nothing in this binder yet" : "Your collection starts here"}
            sub={
              isBinder
                ? "Its total, price changes and cards will all show up on this page."
                : "Your total, your price changes and your cards will all show up on this page."
            }
          >
            {!importGate.blocked && (
              <>
                <Btn block to="/search">
                  Find {isBinder ? "a" : "your first"} card
                </Btn>
                <Btn variant="quiet" block to="/collection/import">
                  Import a spreadsheet
                </Btn>
              </>
            )}
            {isBinder && (
              <p className="co-info">
                <BinderLink />
              </p>
            )}
          </Hero>
        }
      >
        {note}
        <DowngradeCountdownBanner userId={userId} />
        <Popular />
        <Btn variant="outline" block to="/collection/wishlist" className="co-gap">
          Your wishlist
        </Btn>
      </Page>
    );
  }

  const state = (q: { isLoading: boolean; error: unknown }) =>
    q.isLoading ? "loading" : q.error ? "failed" : "ready";
  // Until the binder is known the history query is off, which is not "no history".
  const historyState = !collectionId ? "loading" : state(history);

  return (
    <Page
      hero={
        <ValueHero
          lines={lines}
          info={info}
          isBinder={isBinder}
          history={history.data ?? []}
          historyState={historyState}
          onRetryHistory={() => void history.refetch()}
          hasHistory={paid}
          trialAvailable={trialAvailable}
          {...{ kind, range }}
          onKind={setKind}
          onRange={setRange}
        />
      }
    >
      {note}
      <DowngradeCountdownBanner userId={userId} />
      {partialError != null && (
        <Note
          role="alert"
          title="Some prices didn’t load"
          actions={
            <Btn size="sm" onClick={refetch}>
              Try again
            </Btn>
          }
        >
          Your cards are safe, but the total above is too low for now.
        </Note>
      )}
      <div className="co-cols">
        {paid ? (
          <PriceChanges
            lines={lines}
            changes={moves.changes}
            range={range}
            state={state(moves)}
            onRetry={() => void moves.refetch()}
          />
        ) : (
          <MovedToday lines={lines} />
        )}
        <WhereValueIs lines={lines} changes={paid ? moves.changes : undefined} />
      </div>
      <ValuableSets lines={lines} catalogBySet={insights.catalogBySet} />
      <div className="co-cols">
        <AtAGlance lines={lines} collectionId={collectionId} hasHistory={paid} />
        <HowSure lines={lines} />
      </div>
      <AlertsAndWishlist
        lines={lines}
        alerts={alerts.data ?? []}
        watchedIds={watchedIds}
        cardsById={insights.watchedById}
      />
      <EasyToSell lines={lines} salesByCard={insights.salesByCard} listings={insights.binByHolding} />
      <RecentlyAdded lines={lines} />
      <div className="co-cols">
        <BoxesPaid lines={lines} />
        <KeptLongest lines={lines} />
      </div>
      <EverythingPreview lines={lines} changes={moves.changes} hasChange={paid} footer={importButton} />
    </Page>
  );
}

function BinderLink() {
  return (
    <Link to="/collection/binder" className="cx-link">
      Binder settings
    </Link>
  );
}

function Loading() {
  return (
    <Page
      hero={
        <Hero title="Your collection">
          <Skeleton height={54} width={200} className="co-chart-wait" />
          <Skeleton height={240} className="co-chart-wait" />
        </Hero>
      }
    >
      <SkeletonList count={5} label="Loading your collection" />
    </Page>
  );
}

/** Somewhere to start: cards people are watching right now. */
function Popular() {
  const { data } = useMovers("cards");
  const cards = (data ?? []).slice(0, 4);
  if (cards.length === 0) return null;
  return (
    <section>
      <SectionHead title="Popular right now" sub="Have one of these? Tap the plus." />
      <TileGrid phoneCols={2}>
        {cards.map((c) => (
          <ProductTile key={c.id} row={c} />
        ))}
      </TileGrid>
    </section>
  );
}
