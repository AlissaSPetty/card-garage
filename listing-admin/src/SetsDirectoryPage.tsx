import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useQuery } from "@tanstack/react-query";
import type { Theme } from "./theme";
import { supabase } from "./supabaseClient";
import { fetchNewestDefaultGridGroupFilters } from "./newestDefaultFilters";
import { useDomain, type Domain } from "./domainScope";
import { fetchSeriesGroups, type SeriesGroup } from "./seriesGroups";
import { fetchSealedDashboardGrid } from "./pokemonDashboardGridFetch";
import { stripSetCodePrefix } from "./catalogTile";
import CardImage from "./CardImage";
import {
  useSetImages,
  useSetImagesQuery,
  EMPTY_SET_IMAGES,
  type SetImageMap,
  type SetImageUrls,
} from "./useSetImages";
import { LatestSetCarousel, type TopSetCard } from "./LatestSetCarousel";
import PokemonDashboard, { type InitialCardSet } from "./PokemonDashboard";
import { useActiveCollection } from "./activeCollection";
import {
  rankTopSetCards,
  TOP_SET_CARDS_FETCH_LIMIT,
  TOP_SET_CARDS_SELECT,
  type TopSetCardRow,
} from "./topSetCards";
import { priceDiscoveryDay, priceDiscoveryPhase, priceDiscoveryBadge } from "./priceDiscovery";

/**
 * Sets directory (UI overhaul Phase 4, D5). Domain-aware (Cards vs Sealed via
 * the header switch, useDomain): shows a set-tile directory grouped
 * Latest / Upcoming / Past, and a drill-in that REUSES the full PokemonDashboard
 * browse experience (filter toolbar + CatalogGrid) scoped to one set — no grid
 * is duplicated. Public/logged-out capable, matching the catalog's free posture.
 *
 * URL scheme:
 *   /sets                                       → directory (domain from header)
 *   /sets?set=<card_set>&mode=singles|sealed[&series=<group_key>]  → drill-in
 * so the drill-in is shareable and back-navigable. The checklist stays at
 * /set?series=&set= (SetCompletionPage, unchanged).
 */

type Props = {
  session: Session | null;
  theme: Theme;
  setTheme: Dispatch<SetStateAction<Theme>>;
  onSignOut: () => void | Promise<void>;
};

type DirSet = {
  card_set: string;
  /** raw pokemon_card_images.series (cards) or null (sealed). */
  series: string | null;
  /** series group display name (cards) — used as the tile subtitle. */
  seriesLabel: string | null;
  /** series GROUP key (cards) — "" when unknown; scopes the drill-in toolbar. */
  seriesGroupKey: string;
  releaseDate: string | null;
  /**
   * false for an announced Cards-domain set that has no singles rows yet (only
   * sealed pre-order listings, e.g. a set two months out) — there is nothing
   * for the drill-in to show, so the tile renders without a link rather than
   * linking to an empty grid. Undefined/true everywhere else.
   */
  clickable?: boolean;
};

function parseSetDate(s: string | null | undefined): number | null {
  if (!s) return null;
  const t = new Date(`${s}T00:00:00`).getTime();
  return Number.isNaN(t) ? null : t;
}

function fmtSetDate(s: string | null | undefined): string | null {
  const t = parseSetDate(s);
  if (t == null) return null;
  return new Date(t).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// Hoisted so the Past-sets sort toggle (newest/oldest first) can reuse the
// same comparators bucketSets sorts each bucket with by default.
const byDateDesc = (a: DirSet, b: DirSet) =>
  (parseSetDate(b.releaseDate) ?? -Infinity) - (parseSetDate(a.releaseDate) ?? -Infinity) ||
  a.card_set.localeCompare(b.card_set);
const byDateAsc = (a: DirSet, b: DirSet) =>
  (parseSetDate(a.releaseDate) ?? Infinity) - (parseSetDate(b.releaseDate) ?? Infinity) ||
  a.card_set.localeCompare(b.card_set);

/**
 * Split sets into future-dated (Upcoming) and released/undated (Past), newest
 * first. `excludeName` drops the separately-featured "Latest" set so it isn't
 * listed twice (the featured tile is the main-tier newest via RPC, which may
 * differ from the newest-by-date when a rolling-dated promo sneaks in).
 */
function bucketSets(
  sets: DirSet[],
  excludeName: string | null,
): { upcoming: DirSet[]; past: DirSet[] } {
  const today = startOfToday();
  const upcoming: DirSet[] = [];
  const past: DirSet[] = [];
  for (const s of sets) {
    if (excludeName && s.card_set === excludeName) continue;
    const t = parseSetDate(s.releaseDate);
    if (t != null && t > today) upcoming.push(s);
    else past.push(s);
  }
  past.sort(byDateDesc);
  upcoming.sort(byDateAsc);
  return { upcoming, past };
}

function drillHref(cardSet: string, mode: Domain, seriesGroupKey?: string): string {
  const p = new URLSearchParams();
  p.set("set", cardSet);
  p.set("mode", mode === "sealed" ? "sealed" : "singles");
  if (mode === "cards" && seriesGroupKey) p.set("series", seriesGroupKey);
  return `/sets?${p.toString()}`;
}

// ── Cards directory data ─────────────────────────────────────────────────────

function useCardsDirectory(enabled: boolean) {
  const groupsQuery = useQuery({
    queryKey: ["pokemon-dashboard-series-groups"],
    staleTime: 1000 * 60 * 30,
    enabled,
    queryFn: fetchSeriesGroups,
  });
  const setsQuery = useQuery({
    queryKey: ["sets-directory-cards"],
    enabled,
    staleTime: 1000 * 60 * 15,
    queryFn: async () => {
      // pokemon_card_set_summary is anon-readable (20260825000000) and already
      // carries (series, card_set, sort_newest) — one query, no full scan.
      const { data, error } = await supabase
        .from("pokemon_card_set_summary")
        .select("series, card_set, sort_newest");
      if (error) throw error;
      return (data ?? []) as {
        series: string | null;
        card_set: string;
        sort_newest: string | null;
      }[];
    },
  });

  // pokemon_card_set_summary (above) only carries sets with at least one
  // singles row (20260825000000's card_number filter), so an announced set
  // whose tcgcsv listing is still sealed-pre-order-only (no card numbers
  // published yet, e.g. a set ~2 months from release) never appears there —
  // it's simply missing from Upcoming rather than showing with no drill-in.
  // This is a small, separate query straight against pokemon_card_images
  // (public product data, anon-readable) filtered to future release dates —
  // that's at most a handful of not-yet-released sets, so scanning for just
  // those rows is cheap even without a set_release_date index.
  const futureAnyQuery = useQuery({
    queryKey: ["sets-directory-cards-future-any"],
    enabled,
    staleTime: 1000 * 60 * 15,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select("series, card_set, set_release_date")
        .gt("set_release_date", new Date(startOfToday()).toISOString().slice(0, 10));
      if (error) throw error;
      return (data ?? []) as {
        series: string | null;
        card_set: string;
        set_release_date: string | null;
      }[];
    },
  });

  const groups = useMemo<SeriesGroup[]>(() => groupsQuery.data ?? [], [groupsQuery.data]);
  const rawToGroup = useMemo(() => {
    const m = new Map<string, SeriesGroup>();
    for (const g of groups) for (const raw of g.seriesValues) m.set(raw, g);
    return m;
  }, [groups]);

  const sets = useMemo<DirSet[]>(() => {
    const rows = setsQuery.data ?? [];
    // The summary has one row per (series, card_set); collapse to one per set,
    // keeping the max release date and a resolved series group when available.
    const byName = new Map<string, DirSet>();
    for (const r of rows) {
      const grp = r.series ? rawToGroup.get(r.series) : undefined;
      const existing = byName.get(r.card_set);
      if (!existing) {
        byName.set(r.card_set, {
          card_set: r.card_set,
          series: r.series,
          seriesLabel: grp?.displayName ?? r.series,
          seriesGroupKey: grp?.groupKey ?? "",
          releaseDate: r.sort_newest,
        });
        continue;
      }
      const te = parseSetDate(existing.releaseDate);
      const t = parseSetDate(r.sort_newest);
      if (t != null && (te == null || t > te)) existing.releaseDate = r.sort_newest;
      if (!existing.seriesGroupKey && grp) {
        existing.seriesGroupKey = grp.groupKey;
        existing.seriesLabel = grp.displayName;
        existing.series = r.series;
      }
    }

    // Fold in announced-but-no-singles-yet sets (see futureAnyQuery above) —
    // only for card_set names not already covered by the singles summary,
    // and marked non-clickable since there is no grid to drill into. Built in
    // a separate map first: `byName.has()` would always be true for a second
    // row of the same not-yet-covered set, so checking it inline would drop
    // the max-release-date merge below to dead code.
    const futureOnly = new Map<string, DirSet>();
    for (const r of futureAnyQuery.data ?? []) {
      if (byName.has(r.card_set)) continue;
      const grp = r.series ? rawToGroup.get(r.series) : undefined;
      const existing = futureOnly.get(r.card_set);
      if (!existing) {
        futureOnly.set(r.card_set, {
          card_set: r.card_set,
          series: r.series,
          seriesLabel: grp?.displayName ?? r.series,
          seriesGroupKey: grp?.groupKey ?? "",
          releaseDate: r.set_release_date,
          clickable: false,
        });
        continue;
      }
      const te = parseSetDate(existing.releaseDate);
      const t = parseSetDate(r.set_release_date);
      if (t != null && (te == null || t > te)) existing.releaseDate = r.set_release_date;
    }
    for (const v of futureOnly.values()) byName.set(v.card_set, v);
    return Array.from(byName.values());
  }, [setsQuery.data, futureAnyQuery.data, rawToGroup]);

  return {
    sets,
    isPending: setsQuery.isPending || groupsQuery.isPending,
    isError: setsQuery.isError || groupsQuery.isError,
  };
}

// ── Sealed directory data ────────────────────────────────────────────────────

function useSealedDirectory(enabled: boolean) {
  const setsQuery = useQuery({
    queryKey: ["sets-directory-sealed"],
    enabled,
    staleTime: 1000 * 60 * 15,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_distinct_sealed_card_sets", {
        p_series: "",
      } as never);
      if (error) throw error;
      const rows = Array.isArray(data) ? data : [];
      const out: DirSet[] = [];
      for (const item of rows) {
        if (!item || typeof item !== "object") continue;
        const o = item as Record<string, unknown>;
        const name = typeof o.card_set === "string" ? o.card_set.trim() : "";
        if (!name) continue;
        out.push({
          card_set: name,
          series: null,
          seriesLabel: null,
          seriesGroupKey: "",
          releaseDate: o.sort_newest == null ? null : String(o.sort_newest),
        });
      }
      return out;
    },
  });
  return { sets: setsQuery.data ?? [], isPending: setsQuery.isPending, isError: setsQuery.isError };
}

// ── Featured "Latest" tile (carries representative artwork) ───────────────────

type FeaturedLatest = {
  card_set: string;
  seriesLabel: string | null;
  seriesGroupKey: string;
  releaseDate: string | null;
  imageUrl: string | null;
  repName: string | null;
  topCards: TopSetCard[];
};

function useLatestFeature(domain: Domain) {
  const isCards = domain === "cards";
  return useQuery({
    // v2: tiles carry priceBasis + market-first ranking (data-audit PR 3) —
    // bumped so a persisted IDB entry cannot serve the old asking-first order.
    queryKey: ["sets-directory-latest-v2", domain],
    staleTime: 1000 * 60 * 15,
    queryFn: async (): Promise<FeaturedLatest | null> => {
      // Shared helper: resolve group_display_name from pokemon_series_group.
      const resolveDisplayName = async (rawKey: string): Promise<string | null> => {
        const { data } = await supabase
          .from("pokemon_series_group")
          .select("group_display_name")
          .or(`group_key.eq.${rawKey},series.eq.${rawKey}`)
          .limit(1)
          .maybeSingle();
        return data && typeof (data as { group_display_name?: unknown }).group_display_name === "string"
          ? (data as { group_display_name: string }).group_display_name
          : null;
      };

      if (isCards) {
        // Main-tier newest (never a rolling-dated promo), matching Home.
        // Shared with Home + index.html's prefetch (newestDefaultFilters.ts).
        const rpcData = await fetchNewestDefaultGridGroupFilters();
        const row = Array.isArray(rpcData)
          ? (rpcData[0] as { series_group?: unknown; card_set?: unknown } | undefined)
          : undefined;
        const setName = typeof row?.card_set === "string" ? row.card_set.trim() : "";
        const groupKey = typeof row?.series_group === "string" ? row.series_group.trim() : "";
        if (!setName) return null;
        const [repResult, displayName] = await Promise.all([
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
            // Wider than the carousel: re-ranked market-backed first below.
            .limit(TOP_SET_CARDS_FETCH_LIMIT),
          groupKey ? resolveDisplayName(groupKey) : Promise.resolve(null),
        ]);
        if (repResult.error) throw repResult.error;
        const cards = rankTopSetCards((repResult.data ?? []) as TopSetCardRow[]);
        const rep = cards[0];
        return {
          card_set: setName,
          seriesLabel: displayName ?? (groupKey || null),
          seriesGroupKey: groupKey,
          releaseDate: rep?.setReleaseDate ?? null,
          imageUrl: rep?.imageUrl ?? null,
          repName: rep?.name ?? null,
          topCards: cards,
        };
      }
      const res = await fetchSealedDashboardGrid({
        page: 1,
        pageSize: 1,
        filters: { name: "", category: "all", series: "", card_set: "", sort: "release_new" },
      });
      const rep = res.rows[0];
      if (!rep) return null;
      const rawSeries = rep.series ?? null;
      const cardSet = rep.card_set ?? null;
      const today = new Date().toISOString().slice(0, 10);
      const [displayName, topResult] = await Promise.all([
        rawSeries ? resolveDisplayName(rawSeries) : Promise.resolve(null),
        cardSet
          ? supabase
              .from("pokemon_sealed_products_browse")
              .select("id, name, image_url, tcgplayer_price_cents, category")
              .eq("card_set", cardSet)
              .lte("set_release_date", today)
              .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
              .limit(12)
          : Promise.resolve({ data: null, error: null }),
      ]);
      const topCards = ((topResult.data ?? []) as Array<{
        id: string; name: string; image_url: string | null;
        tcgplayer_price_cents: number | null; category: string | null;
      }>).map((p) => ({
        id: p.id, name: p.name, imageUrl: p.image_url,
        cardNumber: p.category, priceCents: p.tcgplayer_price_cents,
        // Sealed is included in the price-discovery chip (45-day window) as
        // of the price-discovery plan PR 1 — no longer suppressed (the
        // 2026-09-22 "sealed measured 1.01×" figure was n=1, measured inside
        // the launch-window price freeze; re-measured 1.5–1.8×).
        isSealed: true,
        setReleaseDate: rep.set_release_date ?? null,
        // Sealed products have no finish concept — quick-add uses "Normal".
        finishes: ["Normal"],
      }));
      return {
        card_set: cardSet ?? rep.name,
        seriesLabel: displayName ?? rawSeries,
        seriesGroupKey: rawSeries ?? "",
        releaseDate: rep.set_release_date ?? null,
        imageUrl: rep.image_url ?? null,
        repName: rep.name ?? null,
        topCards,
      };
    },
  });
}

function LatestFeatureCard({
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
  const query = useLatestFeature(domain);
  const headingId = "cg-sets-latest";
  // useSetImages itself must run unconditionally on every render (rules of
  // hooks) — the key list is just empty (and the hook a no-op) until
  // query.data resolves. Same pattern as CardDetailPage.tsx's
  // setImageKeys/setImages.
  const featureCardSet = query.data?.card_set;
  const featureSetKeys = useMemo(() => (featureCardSet ? [featureCardSet] : []), [featureCardSet]);
  const featureSetImages = useSetImages(featureSetKeys);
  const featureLogoUrl = featureCardSet ? featureSetImages.get(featureCardSet)?.logoUrl : undefined;

  if (query.isError) {
    return (
      <section className="cg-home-section" aria-labelledby={headingId}>
        <h2 id={headingId} className="cg-home-h2">Latest</h2>
        <p className="cg-home-note" role="alert">Couldn&apos;t load the latest set right now.</p>
      </section>
    );
  }
  if (query.isPending) {
    return (
      <section className="cg-home-section" aria-labelledby={headingId} aria-busy="true">
        <h2 id={headingId} className="cg-home-h2">Latest</h2>
        <div className="cg-home-latest-card cg-home-latest-card--skeleton" aria-hidden="true" />
      </section>
    );
  }
  const f = query.data;
  if (!f) {
    return (
      <section className="cg-home-section" aria-labelledby={headingId}>
        <h2 id={headingId} className="cg-home-h2">Latest</h2>
        <p className="cg-home-note">No release information available yet.</p>
      </section>
    );
  }
  const status = fmtSetDate(f.releaseDate);
  const displaySet = stripSetCodePrefix(f.card_set);
  // Set-level price-discovery chip, beside the release date (A.1): singles
  // window for Cards, sealed window for Sealed — matching the domain switch.
  const discoveryPhase = priceDiscoveryPhase(f.releaseDate, !isCards);
  const discoveryDay = priceDiscoveryDay(f.releaseDate);
  const discoveryBadge = priceDiscoveryBadge(discoveryPhase, discoveryDay);
  return (
    <section className="cg-home-section" aria-labelledby={headingId}>
      <div className="cg-home-section-head">
        <h2 id={headingId} className="cg-home-h2">Latest</h2>
        <Link to={isCards ? "/sets?mode=singles" : "/sets?mode=sealed"} className="cg-home-view-all">
          {isCards ? "View all cards" : "View all products"} <span aria-hidden="true">→</span>
        </Link>
      </div>
      <div className="cg-home-latest-card">
        <div className="cg-home-latest-main">
          <div className={`cg-home-latest-art${featureLogoUrl ? " cg-home-latest-art--logo" : ""}`}>
            <CardImage
              imageUrl={featureLogoUrl ?? f.imageUrl}
              name={f.repName ?? displaySet}
              alt={featureLogoUrl ? displaySet : undefined}
              seed={f.card_set}
            />
          </div>
          <div className="cg-home-latest-body">
            <p className="cg-home-latest-date">
              {status ? `Released ${status}` : "Release date to be announced"}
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
                to={drillHref(f.card_set, domain, f.seriesGroupKey)}
              >
                Browse Set
              </Link>
              {isCards && (
                <Link
                  className="cg-home-btn"
                  to={`/set?set=${encodeURIComponent(f.card_set)}${
                    f.seriesLabel ? `&series=${encodeURIComponent(f.seriesLabel)}` : ""
                  }`}
                >
                  Set Checklist
                </Link>
              )}
            </div>
          </div>
        </div>
        {(f.topCards?.length ?? 0) > 1 && (
          <LatestSetCarousel
            cards={f.topCards}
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

// ── Set tiles (Upcoming / Past) ───────────────────────────────────────────────

function SetTile({
  set,
  domain,
  images,
}: {
  set: DirSet;
  domain: Domain;
  /** Resolved from the ONE batched lookup in SetTileGrid; undefined = no image. */
  images?: SetImageUrls;
}) {
  const displaySet = stripSetCodePrefix(set.card_set);
  const date = fmtSetDate(set.releaseDate);
  // Logo first (it carries the set's own wordmark), symbol as the fallback.
  // Neither exists for ~a third of sets, which is what CardImage still covers.
  const art = images?.logoUrl ?? images?.symbolUrl;
  const clickable = set.clickable !== false;
  // Price-discovery chip: "Presale" for an Upcoming (future-dated) tile,
  // "Price discovery · day N" for a Past tile still inside its window —
  // one predicate covers both buckets, since SetTile renders either.
  const discoveryPhase = priceDiscoveryPhase(set.releaseDate, domain === "sealed");
  const discoveryDay = priceDiscoveryDay(set.releaseDate);
  const discoveryBadge = priceDiscoveryBadge(discoveryPhase, discoveryDay);

  const artNode = (
    <div className="cg-sets-tile-art">
      {art ? (
        // Decorative: the set name is printed in the tile body below, so
        // the link's accessible name is unchanged by this image.
        <img
          src={art}
          alt=""
          aria-hidden
          loading="lazy"
          className={`cg-sets-tile-logo${images?.logoUrl ? "" : " cg-sets-tile-logo--symbol"}`}
        />
      ) : (
        <CardImage imageUrl={null} name={displaySet} seed={set.card_set} showName={false} />
      )}
    </div>
  );
  const body = (
    <div className="cg-sets-tile-body">
      <span className="cg-sets-tile-name">{displaySet}</span>
      {set.seriesLabel && <span className="cg-sets-tile-series">{set.seriesLabel}</span>}
      <span className="cg-sets-tile-date">
        {date ?? "Release date to be announced"}
        {discoveryBadge && (
          <span
            className="tcg-basis-badge tcg-basis-badge--sm tcg-basis-badge--neutral"
            title={discoveryBadge.title}
            aria-label={discoveryBadge.label}
          >
            {discoveryBadge.shortLabel ?? discoveryBadge.label}
          </span>
        )}
      </span>
      {!clickable && <span className="cg-sets-tile-soon">Cards not catalogued yet</span>}
    </div>
  );

  return (
    <li className="cg-sets-tile">
      {clickable ? (
        <Link className="cg-sets-tile-link" to={drillHref(set.card_set, domain, set.seriesGroupKey)}>
          {artNode}
          {body}
        </Link>
      ) : (
        // No drill-in exists yet (announced set, no singles rows) — render the
        // identical layout as an inert div rather than a Link to nowhere.
        <div className="cg-sets-tile-link cg-sets-tile-link--static" aria-disabled="true">
          {artNode}
          {body}
        </div>
      )}
    </li>
  );
}

function SetTileGrid({
  sets,
  domain,
  images,
}: {
  sets: DirSet[];
  domain: Domain;
  /** Resolved once, for every set in the directory, by SetsDirectory. */
  images: SetImageMap;
}) {
  return (
    <ul className="cg-sets-grid">
      {sets.map((s) => (
        <SetTile
          key={s.card_set}
          set={s}
          domain={domain}
          images={images.get(s.card_set)}
        />
      ))}
    </ul>
  );
}

// ── Directory (no set selected) ───────────────────────────────────────────────

function SetsDirectory({ domain, session }: { domain: Domain; session: Session | null }) {
  const userId = session?.user?.id;
  const activeCollection = useActiveCollection(userId);
  const cards = useCardsDirectory(domain === "cards");
  const sealed = useSealedDirectory(domain === "sealed");
  const active = domain === "cards" ? cards : sealed;
  // Same query key as LatestFeatureCard → React Query dedups to one fetch; we
  // only read the featured set name here to exclude it from the lists below.
  const latestFeature = useLatestFeature(domain);
  const featuredSet = latestFeature.data?.card_set ?? null;

  // ONE batched lookup for every set in the directory — shared by the tile
  // grids below AND the "hide special edition sets" filter, so there is
  // exactly one images fetch for the whole page rather than one per grid.
  const allCardSets = useMemo(() => active.sets.map((s) => s.card_set), [active.sets]);
  const imagesQuery = useSetImagesQuery(allCardSets);
  const setImages: SetImageMap = imagesQuery.data ?? EMPTY_SET_IMAGES;
  // Distinct from "the map is empty" (a real, resolved answer of "no images")
  // — this is "we don't know yet". Filtering on an unresolved map would hide
  // every set for a moment before the real answer pops in.
  const imagesResolved = imagesQuery.data != null;

  const { upcoming, past: pastUnfiltered } = useMemo(
    () => bucketSets(active.sets, featuredSet),
    [active.sets, featuredSet],
  );

  // "Special edition" here means, concretely: no TCGdex logo/symbol — i.e. not
  // a set TCGdex catalogs as a mainline/major release. Checked by default so
  // Past sets reads as a curated major-release list, not every promo,
  // starter-deck, or anniversary SKU tcgcsv has ever emitted. Upcoming is
  // deliberately NEVER filtered — an announced set with no image yet is still
  // real news, and there are so few upcoming sets that hiding any is a loss.
  const [hideSpecial, setHideSpecial] = useState(true);
  const isMajorRelease = (s: DirSet) => setImages.has(s.card_set);
  const filterActive = hideSpecial && imagesResolved;

  // Past sets default to newest-first (bucketSets already sorts that way);
  // this just lets the reader flip to oldest-first without re-sorting the
  // filtered result themselves.
  const [pastNewestFirst, setPastNewestFirst] = useState(true);

  const past = useMemo(() => {
    const base = filterActive ? pastUnfiltered.filter(isMajorRelease) : pastUnfiltered;
    return pastNewestFirst ? base : [...base].sort(byDateAsc);
  }, [pastUnfiltered, setImages, filterActive, pastNewestFirst]);
  const pastFilterHidSomething = filterActive && past.length === 0 && pastUnfiltered.length > 0;

  return (
    <div className="app-shell">
      <main className="cg-sets">
        <div className="cg-sets-head">
          <h1 className="cg-home-h1">{domain === "sealed" ? "Sealed sets" : "Card sets"}</h1>
          <p className="cg-home-sub">
            Browse every {domain === "sealed" ? "sealed" : "card"} set — newest first. Pick a set to
            see its full grid and checklist.
          </p>
        </div>

        <LatestFeatureCard
          domain={domain}
          userId={userId}
          collectionId={activeCollection.collectionId}
          binderId={activeCollection.binderId}
        />

        <section className="cg-home-section" aria-labelledby="cg-sets-upcoming">
          <h2 id="cg-sets-upcoming" className="cg-home-h2">Upcoming</h2>
          {active.isError ? (
            <p className="cg-home-note" role="alert">Couldn&apos;t load sets right now.</p>
          ) : active.isPending ? (
            <p className="cg-home-note">Loading sets…</p>
          ) : upcoming.length === 0 ? (
            // Data is thin — there is no upcoming-sets feed, only future-dated
            // release dates. Nothing resolvable → say so honestly, never fabricate.
            <p className="cg-home-note">No upcoming sets announced yet.</p>
          ) : (
            <SetTileGrid sets={upcoming} domain={domain} images={setImages} />
          )}
        </section>

        <section className="cg-home-section" aria-labelledby="cg-sets-past">
          <div className="cg-sets-section-head">
            <h2 id="cg-sets-past" className="cg-home-h2">Past sets</h2>
            <div className="cg-sets-controls">
              <div className="cg-sets-sort" role="group" aria-label="Sort past sets by release date">
                <button
                  type="button"
                  className={`cg-sets-sort-btn${pastNewestFirst ? " is-active" : ""}`}
                  aria-pressed={pastNewestFirst}
                  onClick={() => setPastNewestFirst(true)}
                >
                  Newest first
                </button>
                <button
                  type="button"
                  className={`cg-sets-sort-btn${!pastNewestFirst ? " is-active" : ""}`}
                  aria-pressed={!pastNewestFirst}
                  onClick={() => setPastNewestFirst(false)}
                >
                  Oldest first
                </button>
              </div>
              <label className="cg-sets-filter">
                <input
                  type="checkbox"
                  checked={hideSpecial}
                  onChange={(e) => setHideSpecial(e.target.checked)}
                />
                Hide Special Edition Sets
              </label>
            </div>
          </div>
          {active.isError ? (
            <p className="cg-home-note" role="alert">Couldn&apos;t load sets right now.</p>
          ) : active.isPending ? (
            <p className="cg-home-note">Loading sets…</p>
          ) : past.length === 0 ? (
            <p className="cg-home-note">
              {pastFilterHidSomething
                ? "No major-release sets to show — try unchecking “Hide Special Edition Sets”."
                : "No sets to show yet."}
            </p>
          ) : (
            <SetTileGrid sets={past} domain={domain} images={setImages} />
          )}
        </section>
      </main>
    </div>
  );
}

// ── Drill-in (a chosen set) ───────────────────────────────────────────────────

function SetDrillIn({
  session,
  theme,
  setTheme,
  onSignOut,
  cardSet,
  mode,
  seriesGroupKey,
}: Props & { cardSet: string; mode: "singles" | "sealed"; seriesGroupKey: string }) {
  const initial: InitialCardSet = { series: seriesGroupKey, card_set: cardSet, mode };
  const displaySet = stripSetCodePrefix(cardSet);
  return (
    <>
      <div className="app-shell">
        <nav className="cg-sets-drill-bar" aria-label="Set navigation">
          <Link className="cg-sets-drill-back" to="/sets">
            ← All sets
          </Link>
          <span className="cg-sets-drill-title">{displaySet}</span>
          {mode === "singles" && (
            <Link className="cg-sets-drill-checklist" to={`/set?set=${encodeURIComponent(cardSet)}`}>
              View checklist
            </Link>
          )}
        </nav>
      </div>
      {/* Reuse the ENTIRE PokemonDashboard browse experience (filter toolbar +
          CatalogGrid), scoped to this set — no grid is duplicated. Home-only
          surfaces are switched off via the additive display props. */}
      <PokemonDashboard
        session={session}
        theme={theme}
        setTheme={setTheme}
        onSignOut={onSignOut}
        showHot24={false}
        showCollectionQuickView={false}
        showIntro={false}
        initialCardSet={initial}
      />
    </>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function SetsDirectoryPage(props: Props) {
  const [domain] = useDomain();
  const [searchParams] = useSearchParams();

  const setParam = (searchParams.get("set") ?? "").trim();
  const mode: "singles" | "sealed" = searchParams.get("mode") === "sealed" ? "sealed" : "singles";
  const seriesParam = (searchParams.get("series") ?? "").trim();

  if (setParam) {
    return (
      <SetDrillIn
        {...props}
        cardSet={setParam}
        mode={mode}
        seriesGroupKey={seriesParam}
      />
    );
  }

  return <SetsDirectory domain={domain} session={props.session} />;
}
