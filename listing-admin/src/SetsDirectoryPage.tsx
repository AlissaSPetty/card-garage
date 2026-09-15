import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useQuery } from "@tanstack/react-query";
import type { Theme } from "./theme";
import { supabase } from "./supabaseClient";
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
  const byDateDesc = (a: DirSet, b: DirSet) =>
    (parseSetDate(b.releaseDate) ?? -Infinity) - (parseSetDate(a.releaseDate) ?? -Infinity) ||
    a.card_set.localeCompare(b.card_set);
  const byDateAsc = (a: DirSet, b: DirSet) =>
    (parseSetDate(a.releaseDate) ?? Infinity) - (parseSetDate(b.releaseDate) ?? Infinity) ||
    a.card_set.localeCompare(b.card_set);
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
    return Array.from(byName.values());
  }, [setsQuery.data, rawToGroup]);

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
    queryKey: ["sets-directory-latest", domain],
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
        const rpc = await supabase.rpc("newest_default_grid_group_filters");
        if (rpc.error) throw rpc.error;
        const row = Array.isArray(rpc.data)
          ? (rpc.data[0] as { series_group?: unknown; card_set?: unknown } | undefined)
          : undefined;
        const setName = typeof row?.card_set === "string" ? row.card_set.trim() : "";
        const groupKey = typeof row?.series_group === "string" ? row.series_group.trim() : "";
        if (!setName) return null;
        const [repResult, displayName] = await Promise.all([
          supabase
            .from("pokemon_card_images")
            .select("id, name, image_url, card_number, tcgplayer_price_cents, set_release_date")
            .eq("card_set", setName)
            .not("card_number", "is", null)
            .neq("card_number", "")
            .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
            .limit(20),
          groupKey ? resolveDisplayName(groupKey) : Promise.resolve(null),
        ]);
        if (repResult.error) throw repResult.error;
        const cards = (repResult.data ?? []) as Array<{
          id: string; name: string | null; image_url: string | null;
          card_number: string | null; tcgplayer_price_cents: number | null;
          set_release_date: string | null;
        }>;
        const rep = cards[0];
        return {
          card_set: setName,
          seriesLabel: displayName ?? (groupKey || null),
          seriesGroupKey: groupKey,
          releaseDate: rep?.set_release_date ?? null,
          imageUrl: rep?.image_url ?? null,
          repName: rep?.name ?? null,
          topCards: cards.map((c) => ({
            id: c.id, name: c.name ?? "Card",
            imageUrl: c.image_url, cardNumber: c.card_number,
            priceCents: c.tcgplayer_price_cents,
          })),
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

function LatestFeatureCard({ domain }: { domain: Domain }) {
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
            <p className="cg-home-latest-date">{status ? `Released ${status}` : "Release date to be announced"}</p>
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
  upcoming,
  images,
}: {
  set: DirSet;
  domain: Domain;
  upcoming: boolean;
  /** Resolved from the ONE batched lookup in SetTileGrid; undefined = no image. */
  images?: SetImageUrls;
}) {
  const displaySet = stripSetCodePrefix(set.card_set);
  const date = fmtSetDate(set.releaseDate);
  // Logo first (it carries the set's own wordmark), symbol as the fallback.
  // Neither exists for ~a third of sets, which is what CardImage still covers.
  const art = images?.logoUrl ?? images?.symbolUrl;
  return (
    <li className="cg-sets-tile">
      <Link className="cg-sets-tile-link" to={drillHref(set.card_set, domain, set.seriesGroupKey)}>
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
        <div className="cg-sets-tile-body">
          <span className={`cg-sets-tile-status${upcoming ? " is-upcoming" : ""}`}>
            {upcoming ? "Upcoming" : date ? "Released" : "Undated"}
          </span>
          <span className="cg-sets-tile-name">{displaySet}</span>
          {set.seriesLabel && <span className="cg-sets-tile-series">{set.seriesLabel}</span>}
          <span className="cg-sets-tile-date">{date ?? "Release date to be announced"}</span>
        </div>
      </Link>
    </li>
  );
}

function SetTileGrid({
  sets,
  domain,
  upcoming = false,
  images,
}: {
  sets: DirSet[];
  domain: Domain;
  upcoming?: boolean;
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
          upcoming={upcoming}
          images={images.get(s.card_set)}
        />
      ))}
    </ul>
  );
}

// ── Directory (no set selected) ───────────────────────────────────────────────

function SetsDirectory({ domain }: { domain: Domain }) {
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

  // "Special edition" here means, concretely: no TCGdex logo/symbol — i.e. not
  // a set TCGdex catalogs as a mainline/major release. Checked by default so
  // the directory reads as a curated major-release list, not every promo,
  // starter-deck, or anniversary SKU tcgcsv has ever emitted.
  const [hideSpecial, setHideSpecial] = useState(true);
  const isMajorRelease = (s: DirSet) => setImages.has(s.card_set);

  const filteredSets = useMemo(() => {
    if (!hideSpecial || !imagesResolved) return active.sets;
    return active.sets.filter(isMajorRelease);
  }, [active.sets, setImages, hideSpecial, imagesResolved]);

  const { upcoming, past } = useMemo(
    () => bucketSets(filteredSets, featuredSet),
    [filteredSets, featuredSet],
  );
  // Unfiltered buckets, used only to tell "the filter emptied this section"
  // apart from "this section is just thin" — per section, not page-wide, so
  // Upcoming (empty for its own reasons) never blames a filter that only
  // affected Past.
  const { upcoming: upcomingUnfiltered, past: pastUnfiltered } = useMemo(
    () => bucketSets(active.sets, featuredSet),
    [active.sets, featuredSet],
  );
  const filterActive = hideSpecial && imagesResolved;
  const upcomingFilterHidSomething =
    filterActive && upcoming.length === 0 && upcomingUnfiltered.length > 0;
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

        <label className="cg-sets-filter">
          <input
            type="checkbox"
            checked={hideSpecial}
            onChange={(e) => setHideSpecial(e.target.checked)}
          />
          Hide special edition sets
        </label>

        <LatestFeatureCard domain={domain} />

        <section className="cg-home-section" aria-labelledby="cg-sets-upcoming">
          <h2 id="cg-sets-upcoming" className="cg-home-h2">Upcoming</h2>
          {active.isError ? (
            <p className="cg-home-note" role="alert">Couldn&apos;t load sets right now.</p>
          ) : active.isPending ? (
            <p className="cg-home-note">Loading sets…</p>
          ) : upcoming.length === 0 ? (
            // Data is thin — there is no upcoming-sets feed, only future-dated
            // release dates. Nothing resolvable → say so honestly, never fabricate.
            <p className="cg-home-note">
              {upcomingFilterHidSomething
                ? "No upcoming major-release sets — try unchecking “Hide special edition sets”."
                : "No upcoming sets announced yet."}
            </p>
          ) : (
            <SetTileGrid sets={upcoming} domain={domain} upcoming images={setImages} />
          )}
        </section>

        <section className="cg-home-section" aria-labelledby="cg-sets-past">
          <h2 id="cg-sets-past" className="cg-home-h2">Past sets</h2>
          {active.isError ? (
            <p className="cg-home-note" role="alert">Couldn&apos;t load sets right now.</p>
          ) : active.isPending ? (
            <p className="cg-home-note">Loading sets…</p>
          ) : past.length === 0 ? (
            <p className="cg-home-note">
              {pastFilterHidSomething
                ? "No major-release sets to show — try unchecking “Hide special edition sets”."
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

  return <SetsDirectory domain={domain} />;
}
