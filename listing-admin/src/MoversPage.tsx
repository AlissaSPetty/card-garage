import type { Session } from "@supabase/supabase-js";
import { ProductTile } from "./ProductTile";
import { BackTrail, Delta, EmptyState, ErrorState, Hero, Page, SectionHead, SkeletonTiles, TileGrid } from "./ui";
import { useMovers } from "./useMovers";
import { useOwnedStepper } from "./useOwnedStepper";

export default function MoversPage({ session }: { session: Session | null }) {
  const cards = useMovers("cards");
  const boxes = useMovers("boxes");
  const stepper = useOwnedStepper(session?.user?.id);
  return (
    <Page
      hero={
        <Hero
          trail={<BackTrail crumbs={[{ label: "Home", to: "/" }]} />}
          title="24 biggest card movers"
          sub="Biggest price changes since the last update. We check TCGplayer every night."
        />
      }
    >
      {cards.isPending ? (
        <SkeletonTiles count={8} phoneCols={2} label="Loading the biggest movers" />
      ) : cards.isError && !cards.data ? (
        <ErrorState title="We can’t load the movers" onRetry={() => void cards.refetch()}>
          This is on us. Your collection is fine.
        </ErrorState>
      ) : cards.data.length === 0 ? (
        <EmptyState title="No price changes yet">Check back after tonight’s update.</EmptyState>
      ) : (
        <TileGrid phoneCols={2}>
          {cards.data.map((m, i) => (
            <ProductTile
              key={m.id}
              row={m}
              rank={i + 1}
              extra={<Delta cents={m.deltaCents} />}
              action={stepper(m)}
              loading={i < 4 ? "eager" : "lazy"}
            />
          ))}
        </TileGrid>
      )}
      {(boxes.data?.length ?? 0) > 0 && (
        <section aria-labelledby="hs-box-movers">
          <SectionHead id="hs-box-movers" title="Boxes and packs" />
          <TileGrid phoneCols={2}>
            {boxes.data!.map((m) => (
              <ProductTile
                key={m.id}
                row={m}
                box
                square
                extra={<Delta cents={m.deltaCents} />}
                action={stepper(m)}
              />
            ))}
          </TileGrid>
        </section>
      )}
    </Page>
  );
}
