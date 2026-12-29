import { Skeleton, SkeletonTiles } from "./ui";

/**
 * The page's shape while the app or a page's code loads. No router needed, so it
 * works above BrowserRouter. `brand` is for when the header isn't up yet.
 */
export default function PageLoading({ brand = false }: { brand?: boolean }) {
  return (
    <main className="cx-page" aria-busy="true">
      <div className={`cx-hero cx-on-block${brand ? " cx-hero--brand" : ""}`}>
        <div className="cx-hero-in">
          {brand && <span className="cx-wordmark">Card Garage</span>}
          <Skeleton height={34} />
        </div>
      </div>
      <div className="cx-body">
        <p className="cx-sr" role="status">
          Loading page…
        </p>
        <SkeletonTiles count={6} />
      </div>
    </main>
  );
}
