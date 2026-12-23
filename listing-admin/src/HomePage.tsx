import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";
import { fetchNewestDefaultGridGroupFilters } from "./newestDefaultFilters";
import { useDomain, type Domain } from "./domainScope";
import { useActiveCollection } from "./activeCollection";
import CollectionQuickViewWidget from "./CollectionQuickViewWidget";
import Top24Carousel from "./Top24Carousel";
import CardImage from "./CardImage";
import { useSetImages } from "./useSetImages";
import DealCard from "./DealCard";
import { useDealFinder, DEFAULT_DEAL_FILTERS } from "./useDealFinder";
import { fetchSealedDashboardGrid, type PokemonCardImageRow } from "./pokemonDashboardGridFetch";
import { stripSetCodePrefix, fmtCents } from "./catalogTile";
import { LatestSetCarousel, type TopSetCard } from "./LatestSetCarousel";
import {
  rankTopSetCards,
  TOP_SET_CARDS_FETCH_LIMIT,
  TOP_SET_CARDS_SELECT,
  type TopSetCardRow,
} from "./topSetCards";
import { priceDiscoveryDay, priceDiscoveryPhase, priceDiscoveryBadge } from "./priceDiscovery";

/**
 * Home dashboard (UI overhaul Phase 3, D1/D4). The browsable grid moved to
 * /sets (Phase 4); this is the landing surface. Domain-aware (Cards vs Sealed
 * via useDomain — the header switch) and binder-scoped (the active collection).
 *
 * Sections, top → bottom:
 *   1. Latest release feature (real newest set, no fixture)
 *   2. Collection snapshot — the full CollectionQuickViewWidget, unchanged
 *   3. Top 24 movers (cards) / notable sealed products by value (sealed)
 *   4. Discovery links into /sets and /search
 *   5. Partner offers — active BIN listings under comp (market_deal_finder)
 *
 * Never a blended card/sealed chart: Cards-Home and Sealed-Home are two
 * variants of this one page driven by the domain switch.
 */

type Props = {
  session: Session | null;
};

function fmtReleaseDate(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

/** Real release status from the set's date — never a fabricated label. */
function releaseStatus(dateStr: string | null | undefined): {
  label: string;
  upcoming: boolean;
} {
  const pretty = fmtReleaseDate(dateStr);
  if (!pretty || !dateStr) return { label: "Release date to be announced", upcoming: false };
  const d = new Date(`${dateStr}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (d.getTime() > today.getTime()) return { label: `Releases ${pretty}`, upcoming: true };
  return { label: `Released ${pretty}`, upcoming: false };
}

// ── 1. Latest release feature ───────────────────────────────────────────────

type LatestFeature = {
  setName: string;
  seriesGroup: string | null;
  seriesKey: string | null;
  imageUrl: string | null;
  repName: string | null;
  releaseDate: string | null;
  topCards: TopSetCard[];
};

function useLatestCardsFeature(enabled: boolean) {
  return useQuery({
    // v2: tiles carry priceBasis + market-first ranking (data-audit PR 3) —
    // bumped so a persisted IDB entry cannot serve the old asking-first order.
    queryKey: ["home-latest-cards-v2"],
    enabled,
    staleTime: 1000 * 60 * 15,
    queryFn: async (): Promise<LatestFeature | null> => {
      // Shared with index.html's early-boot prefetch + Sets/grid (one RPC per
      // page load instead of two — newestDefaultFilters.ts).
      const rpcData = await fetchNewestDefaultGridGroupFilters();
      const row = Array.isArray(rpcData)
        ? (rpcData[0] as { series_group?: unknown; card_set?: unknown } | undefined)
        : undefined;
      const setName = typeof row?.card_set === "string" ? row.card_set.trim() : "";
      const groupKey = typeof row?.series_group === "string" ? row.series_group.trim() : "";
      if (!setName) return null;
      // The display-name lookup and the top-cards read both depend only on the
      // RPC row, so they run in parallel (they were sequential — an extra round
      // trip on the home page's critical path).
      const [seriesGroup, topResult] = await Promise.all([
        // Resolve the human-readable series display name (still needed for the
        // "Set Checklist" CTA's ?series= query param). The RPC returns
        // coalesce(group_key, raw_series), so groupKey may be the slug
        // ("mega-evolution") OR the raw series value ("ME") when unmapped.
        // Match on either column so both cases resolve to the display name.
        (async (): Promise<string | null> => {
          if (!groupKey) return null;
          const { data: gd } = await supabase
            .from("pokemon_series_group")
            .select("group_display_name")
            .or(`group_key.eq.${groupKey},series.eq.${groupKey}`)
            .limit(1)
            .maybeSingle();
          return gd && typeof gd.group_display_name === "string"
            ? gd.group_display_name
            : groupKey;
        })(),
        // Top SINGLES in the set by value — the first is the representative
        // artwork; all feed the latest-release carousel. Exclude sealed SKUs
        // (blank card_number is the app's sealed discriminator, cf.
        // isSealedProduct) so booster-box "cases" don't dominate a cards
        // feature. Fetched wider than the carousel and re-ranked market-backed
        // first (rankTopSetCards): the card-level price falls back to an
        // asking listing.
        supabase
          .from("pokemon_card_images")
          .select(TOP_SET_CARDS_SELECT)
          .eq("card_set", setName)
          // Numbered-only ON PURPOSE (not is_single / setChecklistRows): this is
          // "chase cards from the newest set", and the newest main set always has
          // numbered cards, so the unnumbered-set checklist rule (option a,
          // catalogKind.ts) does not apply; it also keeps unnumbered energies out.
          .not("card_number", "is", null)
          .neq("card_number", "")
          .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
          .limit(TOP_SET_CARDS_FETCH_LIMIT),
      ]);
      const { data, error } = topResult;
      if (error) throw error;
      const cards = rankTopSetCards((data ?? []) as TopSetCardRow[]);
      const rep = cards[0];
      return {
        setName,
        seriesGroup: seriesGroup || null,
        seriesKey: groupKey || null,
        imageUrl: rep?.imageUrl ?? null,
        repName: rep?.name ?? null,
        releaseDate: rep?.setReleaseDate ?? null,
        topCards: cards,
      };
    },
  });
}

function useLatestSealedFeature(enabled: boolean) {
  return useQuery({
    queryKey: ["home-latest-sealed-v3"],
    enabled,
    staleTime: 1000 * 60 * 15,
    queryFn: async (): Promise<LatestFeature | null> => {
      // release_new sorts newest RELEASED first (unreleased pushed to the end).
      const res = await fetchSealedDashboardGrid({
        page: 1,
        pageSize: 1,
        filters: { name: "", category: "all", series: "", card_set: "", sort: "release_new" },
      });
      const rep = res.rows[0];
      if (!rep) return null;
      const setName = rep.card_set ?? rep.name;
      const rawSeries = rep.series ?? null;

      // Resolve the human-readable series display name (e.g. "ME" → "Mega Evolution").
      let seriesGroup: string | null = rawSeries;
      if (rawSeries) {
        const { data: gd } = await supabase
          .from("pokemon_series_group")
          .select("group_display_name")
          .or(`group_key.eq.${rawSeries},series.eq.${rawSeries}`)
          .limit(1)
          .maybeSingle();
        if (gd && typeof (gd as { group_display_name?: unknown }).group_display_name === "string") {
          seriesGroup = (gd as { group_display_name: string }).group_display_name;
        }
      }

      // Top sealed products in the same set by price — feeds the carousel.
      // `category` (Booster Box, Elite Trainer Box, etc.) slots into cardNumber
      // for display since card_number is meaningless for sealed products.
      let topCards: TopSetCard[] = [];
      if (rep.card_set) {
        const { data, error: topErr } = await supabase
          .from("pokemon_sealed_products_browse")
          .select("id, name, image_url, tcgplayer_price_cents, category")
          .eq("card_set", rep.card_set)
          .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
          .limit(12);
        if (topErr) throw topErr;
        topCards = ((data ?? []) as Array<{
          id: string;
          name: string;
          image_url: string | null;
          tcgplayer_price_cents: number | null;
          category: string | null;
        }>).map((p) => ({
          id: p.id,
          name: p.name,
          imageUrl: p.image_url,
          cardNumber: p.category,
          priceCents: p.tcgplayer_price_cents,
          // Sealed is included in the price-discovery chip (45-day window) as
          // of the price-discovery plan PR 1 — no longer suppressed (the
          // 2026-09-22 "sealed measured 1.01×" figure was n=1, measured
          // inside the launch-window price freeze; re-measured 1.5–1.8×).
          isSealed: true,
          setReleaseDate: rep.set_release_date ?? null,
          // Sealed products have no finish concept — quick-add uses "Normal".
          finishes: ["Normal"],
        }));
      }

      return {
        setName,
        seriesGroup,
        seriesKey: rawSeries,
        imageUrl: rep.image_url ?? null,
        repName: rep.name ?? null,
        releaseDate: rep.set_release_date ?? null,
        topCards,
      };
    },
  });
}

function LatestReleaseFeature({
  domain,
  userId = null,
  collectionId = null,
  binderId = null,
}: {
  domain: Domain;
  userId?: string | null;
  collectionId?: string | null;
  binderId?: string | null;
}) {
  const isCards = domain === "cards";
  const cardsQuery = useLatestCardsFeature(isCards);
  const sealedQuery = useLatestSealedFeature(!isCards);
  const query = isCards ? cardsQuery : sealedQuery;
  const feature = query.data;

  const headingId = "cg-home-latest";

  // The set's own logo, when TCGdex has one, reads better as the hero image
  // than a single representative card — it identifies the release at a
  // glance instead of one arbitrary pull. Never falls back to card art: the
  // carousel beside the hero already shows the top cards, and the art (which
  // resolves before the signed logo URL) flashed in ahead of the logo (issue
  // #90). While loading, or for a set with no logo, CardImage renders its
  // set-seeded gradient placeholder instead.
  // useSetImages must run unconditionally (rules of hooks) — ahead of the
  // early returns below, with an empty key list until feature resolves.
  const featureSetName = feature?.setName;
  const featureSetKeys = useMemo(() => (featureSetName ? [featureSetName] : []), [featureSetName]);
  const featureSetImages = useSetImages(featureSetKeys);
  const featureLogoUrl = featureSetName ? featureSetImages.get(featureSetName)?.logoUrl : undefined;

  if (query.isError) {
    return (
      <section className="cg-home-section cg-home-latest" aria-labelledby={headingId}>
        <h2 id={headingId} className="cg-home-h2">Latest release</h2>
        <p className="cg-home-note" role="alert">
          Couldn&apos;t load the latest release right now.
        </p>
      </section>
    );
  }

  if (query.isPending) {
    return (
      <section className="cg-home-section cg-home-latest" aria-labelledby={headingId} aria-busy="true">
        <h2 id={headingId} className="cg-home-h2">Latest release</h2>
        <div className="cg-home-latest-card cg-home-latest-card--skeleton" aria-hidden="true" />
      </section>
    );
  }

  if (!feature) {
    return (
      <section className="cg-home-section cg-home-latest" aria-labelledby={headingId}>
        <h2 id={headingId} className="cg-home-h2">Latest release</h2>
        <p className="cg-home-note">No release information available yet.</p>
      </section>
    );
  }

  const status = releaseStatus(feature.releaseDate);
  const displaySet = stripSetCodePrefix(feature.setName);
  const browseSetHref = `/sets?set=${encodeURIComponent(feature.setName)}${isCards ? "&mode=singles" : "&mode=sealed"}${feature.seriesKey ? `&series=${encodeURIComponent(feature.seriesKey)}` : ""}`;
  // Set-level price-discovery chip, beside the release date — a set is a
  // single release-date fact, so this uses the singles window for Cards and
  // the sealed window for Sealed, matching the domain switch above it.
  const discoveryPhase = priceDiscoveryPhase(feature.releaseDate, !isCards);
  const discoveryDay = priceDiscoveryDay(feature.releaseDate);
  const discoveryBadge = priceDiscoveryBadge(discoveryPhase, discoveryDay);

  return (
    <section className="cg-home-section cg-home-latest" aria-labelledby={headingId}>
      <div className="cg-home-section-head">
        <h2 id={headingId} className="cg-home-h2">Latest release</h2>
        <Link to={isCards ? "/sets?mode=singles" : "/sets?mode=sealed"} className="cg-home-view-all">
          {isCards ? "View all cards" : "View all products"} <span aria-hidden="true">→</span>
        </Link>
      </div>
      <div className="cg-home-latest-card">
        <div className="cg-home-latest-main">
          <Link
            to={browseSetHref}
            className={`cg-home-latest-art${featureLogoUrl ? " cg-home-latest-art--logo" : ""}`}
            aria-label={`Browse ${displaySet}`}
          >
            <CardImage
              imageUrl={featureLogoUrl ?? null}
              name={displaySet}
              alt={featureLogoUrl ? displaySet : undefined}
              seed={feature.setName}
            />
          </Link>
          <div className="cg-home-latest-body">
            <p className="cg-home-latest-date">
              {status.label}
              {discoveryBadge && (
                <span
                  className="sold-source-badge sold-source-badge--neutral"
                  title={discoveryBadge.title}
                >
                  {discoveryBadge.label}
                </span>
              )}
            </p>
            <div className="cg-home-latest-ctas">
              <Link
                className="cg-home-btn cg-home-btn--primary"
                to={browseSetHref}
              >
                Browse Set
              </Link>
              {isCards && (
                <Link
                  className="cg-home-btn"
                  to={`/set?set=${encodeURIComponent(feature.setName)}${
                    feature.seriesGroup ? `&series=${encodeURIComponent(feature.seriesGroup)}` : ""
                  }`}
                >
                  Set Checklist
                </Link>
              )}
            </div>
          </div>
        </div>
        {(feature.topCards?.length ?? 0) > 1 && (
          <LatestSetCarousel
            cards={feature.topCards ?? []}
            setLabel={displaySet}
            label={isCards ? "Top cards" : "Top products"}
            userId={userId}
            collectionId={collectionId}
            binderId={binderId}
          />
        )}
      </div>
    </section>
  );
}

// ── 3b. Sealed highlights (no trustworthy sealed movers source) ──────────────

/**
 * dashboard_hot_movers tracks TCGplayer SINGLES only, and dashboard_hot_sealed_
 * movers is uncategorised with no existing reader (CLAUDE.md flags it
 * unreliable), so there is no trustworthy sealed *movement* ranking to build a
 * Top 24 from. Rather than fabricate one, the sealed domain shows notable
 * products BY VALUE — clearly labelled as value, not movement, and never as
 * sold vs asking. Flagged for an operator decision (see the IC report).
 */
function SealedHighlights() {
  const headingId = "cg-home-sealed-highlights";
  const query = useQuery({
    queryKey: ["home-sealed-highlights-v3"],
    staleTime: 1000 * 60 * 15,
    queryFn: async () => {
      const today = new Date().toISOString().slice(0, 10);
      // Find the 2 most recently released distinct sealed sets (released sets only).
      const { data: probe } = await supabase
        .from("pokemon_sealed_products_browse")
        .select("card_set")
        .lte("set_release_date", today)
        .order("set_release_date", { ascending: false, nullsFirst: false })
        .limit(60);
      const recentSets: string[] = [];
      for (const row of (probe ?? []) as Array<{ card_set: string | null }>) {
        if (row.card_set && !recentSets.includes(row.card_set)) {
          recentSets.push(row.card_set);
          if (recentSets.length === 2) break;
        }
      }
      if (recentSets.length === 0) return [];
      // Top products from those 2 released sets by price.
      const { data, error } = await supabase
        .from("pokemon_sealed_products_browse")
        .select("id, name, image_url, tcgplayer_price_cents")
        .in("card_set", recentSets)
        .lte("set_release_date", today)
        .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
        .limit(12);
      if (error) throw error;
      return (data ?? []) as PokemonCardImageRow[];
    },
  });

  if (query.isError) {
    return (
      <section className="cg-home-section" aria-labelledby={headingId}>
        <h2 id={headingId} className="cg-home-h2">Notable sealed products</h2>
        <p className="cg-home-note" role="alert">Couldn&apos;t load sealed products right now.</p>
      </section>
    );
  }

  const rows = query.data ?? [];

  return (
    <section className="cg-home-section" aria-labelledby={headingId}>
      <div className="cg-home-section-head">
        <h2 id={headingId} className="cg-home-h2">Notable sealed products</h2>
        <p className="cg-home-sub">Top products from the 2 most recent releases, by TCGplayer market value.</p>
      </div>
      {query.isPending ? (
        <ul className="cg-t24-grid">
          {Array.from({ length: 6 }).map((_, i) => (
            <li key={i} className="cg-t24-item cg-t24-item--skeleton" aria-hidden="true" />
          ))}
        </ul>
      ) : rows.length === 0 ? (
        <p className="cg-home-note">No sealed products to feature yet.</p>
      ) : (
        <ul className="cg-t24-grid">
          {rows.map((r) => (
            <li key={r.id} className="cg-t24-item">
              <Link to={`/card/${r.id}`} className="cg-t24-item-link">
                <div className="cg-t24-item-head">
                  <span className="cg-t24-item-name">{r.name}</span>
                </div>
                <div className="cg-t24-art">
                  <CardImage imageUrl={r.image_url} name={r.name} seed={r.id} />
                </div>
                <div className="cg-t24-price-row">
                  <span className="cg-t24-price tabular-nums">
                    {r.tcgplayer_price_cents != null ? fmtCents(r.tcgplayer_price_cents) : "—"}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── 4. Discovery links ───────────────────────────────────────────────────────

// Inline glyphs for the Discover tiles — one per destination so the buttons
// read at a glance. Same idiom as ui/icons.tsx (viewBox 24, currentColor stroke,
// round caps); kept local since these set/promo/box/tag shapes aren't in the
// shared kit.
const DISCO_SVG = {
  // Latest sets — sparkle
  sparkle: "M12 3l1.6 4.9L18.5 9.5l-4.9 1.6L12 16l-1.6-4.9L5.5 9.5l4.9-1.6zM19 15l.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7z",
  // Browse all sets — stacked layers
  layers: "M12 3 2.5 8 12 13l9.5-5zM3 12.5 12 17l9-4.5M3 16.5 12 21l9-4.5",
  // Promos & specials — star
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 17l-5.2 2.6 1-5.8L3.5 9.7l5.9-.9z",
  // Sealed categories — box / package
  box: "M12 3 3.5 7.5v9L12 21l8.5-4.5v-9zM3.5 7.5 12 12l8.5-4.5M12 12v9",
  // Deals — tag
  tag: "M20.6 13.4l-7.2 7.2a1.8 1.8 0 0 1-2.6 0l-7-7A1.8 1.8 0 0 1 3.3 12V4.3A1 1 0 0 1 4.3 3.3H12a1.8 1.8 0 0 1 1.3.5l7.3 7.3a1.8 1.8 0 0 1 0 2.3zM7.8 7.8h.01",
} as const;

function DiscoIcon({ glyph }: { glyph: keyof typeof DISCO_SVG }) {
  return (
    <span className="cg-home-disco-ic" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d={DISCO_SVG[glyph]} />
      </svg>
    </span>
  );
}

function DiscoveryLinks({ domain }: { domain: Domain }) {
  const headingId = "cg-home-discovery";
  const isCards = domain === "cards";
  return (
    <section className="cg-home-section cg-home-discovery" aria-labelledby={headingId}>
      <h2 id={headingId} className="cg-home-h2">Discover</h2>
      <div className="cg-home-disco-grid">
        <Link className="cg-home-disco-link" to="/sets">
          <DiscoIcon glyph="sparkle" />
          <span className="cg-home-disco-text">
            <span className="cg-home-disco-title">Latest sets</span>
            <span className="cg-home-disco-sub">The newest {isCards ? "card" : "sealed"} sets</span>
          </span>
        </Link>
        <Link className="cg-home-disco-link" to="/catalog">
          <DiscoIcon glyph="layers" />
          <span className="cg-home-disco-text">
            <span className="cg-home-disco-title">Browse all cards</span>
            <span className="cg-home-disco-sub">Every card across all sets</span>
          </span>
        </Link>
        {isCards ? (
          <Link className="cg-home-disco-link" to="/search?q=promo">
            <DiscoIcon glyph="star" />
            <span className="cg-home-disco-text">
              <span className="cg-home-disco-title">Promos &amp; specials</span>
              <span className="cg-home-disco-sub">Special collections and promo cards</span>
            </span>
          </Link>
        ) : (
          <Link className="cg-home-disco-link" to="/sets">
            <DiscoIcon glyph="box" />
            <span className="cg-home-disco-text">
              <span className="cg-home-disco-title">Sealed categories</span>
              <span className="cg-home-disco-sub">Booster boxes, ETBs, bundles &amp; more</span>
            </span>
          </Link>
        )}
        <Link className="cg-home-disco-link" to="/deals">
          <DiscoIcon glyph="tag" />
          <span className="cg-home-disco-text">
            <span className="cg-home-disco-title">Deals</span>
            <span className="cg-home-disco-sub">Active listings under comp</span>
          </span>
        </Link>
      </div>
    </section>
  );
}

// ── 5. Partner offers ─────────────────────────────────────────────────────────

const PARTNER_OFFER_LIMIT = 4;

function PartnerOffers({ session }: { session: Session | null }) {
  const headingId = "cg-home-offers";
  const { data, isPending, error } = useDealFinder(DEFAULT_DEAL_FILTERS);
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const deals = (data ?? [])
    .filter((d) => new Date(d.bin_updated_at).getTime() >= cutoff)
    .slice(0, PARTNER_OFFER_LIMIT);

  return (
    <section className="cg-home-section cg-home-offers" aria-labelledby={headingId}>
      <div className="cg-home-section-head">
        <div>
          <h2 id={headingId} className="cg-home-h2">Partner offers</h2>
          <p className="cg-home-sub cg-home-sponsored">
            Sponsored · affiliate links. Active eBay Buy-It-Now listings priced under real sold comps.
          </p>
        </div>
        <Link className="cg-home-btn" to="/deals">See all deals</Link>
      </div>
      {error ? (
        <p className="cg-home-note" role="alert">Couldn&apos;t load offers right now.</p>
      ) : isPending ? (
        <p className="cg-home-note">Loading offers…</p>
      ) : deals.length === 0 ? (
        <p className="cg-home-note">No active listings under comp right now. Check the Deals page for more.</p>
      ) : (
        <ul className="deal-list cg-home-offer-list">
          {deals.map((d) => (
            <DealCard
              key={`${d.pokemon_card_image_id}::${d.card_type}`}
              deal={d}
              session={session}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function HomePage({ session }: Props) {
  const [domain] = useDomain();
  const userId = session?.user?.id;
  const activeCollection = useActiveCollection(userId);
  const catalogMode = domain === "sealed" ? "sealed" : "singles";

  return (
    <div className="app-shell">
      <main className="cg-home">
        <h1 className="cg-home-h1">Today on Card Garage</h1>

        <LatestReleaseFeature
          domain={domain}
          userId={userId}
          collectionId={activeCollection.collectionId}
          binderId={activeCollection.binderId}
        />

        <CollectionQuickViewWidget
          userId={userId}
          catalogMode={catalogMode}
          collectionId={activeCollection.collectionId}
        />

        {domain === "cards" ? (
          <Top24Carousel
            userId={userId}
            collectionId={activeCollection.collectionId}
            binderId={activeCollection.binderId}
          />
        ) : (
          <SealedHighlights />
        )}

        <DiscoveryLinks domain={domain} />

        <PartnerOffers session={session} />

        <footer className="cg-home-footer">
          <a
            className="cg-home-methodology-link"
            href={`${import.meta.env.VITE_PUBLIC_SITE_URL ?? ""}/how-we-calculate-prices`}
            target="_blank"
            rel="noopener noreferrer"
          >
            How we calculate prices →
          </a>
          <span className="cg-home-version">v{__APP_VERSION__}</span>
        </footer>
      </main>
    </div>
  );
}
