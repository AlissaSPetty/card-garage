import { signInPath } from "../authRedirect";
import { purchasesAllowed } from "../nativePlatform";
import { CardFan, ProductTile } from "../ProductTile";
import { useMovers } from "../useMovers";
import { Btn, Delta, Hero, Page, Shelf, SkeletonTiles, Unlock } from "../ui";
import { Link } from "react-router-dom";
import "./collection.css";

/** `/collection` for a signed-out visitor. Reads public prices only. */
export default function CollectionTeaser() {
  const movers = useMovers("cards");
  const cards = movers.data ?? [];
  const signIn = signInPath("/collection");
  return (
    <Page
      hero={
        <Hero
          title="What’s your collection worth?"
          sub="Add your cards and see the total. It’s free."
          className="co-teaser"
        >
          {!movers.error && <CardFan cards={cards} />}
          <Btn block to={signIn} className="co-gap">
            Start your collection
          </Btn>
          <p className="co-have">
            Already have an account?{" "}
            <Link to={signIn} className="cx-link">
              Sign in
            </Link>
          </p>
        </Hero>
      }
    >
      <Unlock nativeNote="Value charts come with a paid plan. Your total stays free." to={signInPath("/settings#set-sec-plan")}>
        See your collection’s value over 30, 60, 90 days or a year, and which cards moved it.
      </Unlock>
      {!purchasesAllowed() && <p className="cx-sub">Your total is always free.</p>}
      {movers.isLoading ? (
        <SkeletonTiles count={3} label="Loading cards on the move" />
      ) : (
        cards.length > 0 && (
          <Shelf
            title="On the move"
            sub="Biggest price changes since the last update"
            seeAll={{ to: "/movers" }}
          >
            {cards.slice(0, 10).map((c) => (
              <ProductTile key={c.id} row={c} extra={<Delta cents={c.deltaCents} />} />
            ))}
          </Shelf>
        )
      )}
    </Page>
  );
}
