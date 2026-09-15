import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";
import { useDomain, type Domain } from "./domainScope";
import { useActiveCollection } from "./activeCollection";
import CollectionQuickViewWidget from "./CollectionQuickViewWidget";
import Top24Carousel from "./Top24Carousel";
import CardImage from "./CardImage";
import { IconChevronLeft, IconChevronRight } from "./ui/icons";
import DealCard from "./DealCard";
import { useDealFinder, DEFAULT_DEAL_FILTERS } from "./useDealFinder";
import { fetchSealedDashboardGrid, type PokemonCardImageRow } from "./pokemonDashboardGridFetch";
import { stripSetCodePrefix, stripTrailingCardNumber, fmtCents } from "./catalogTile";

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

export type TopSetCard = {
  id: string;
  name: string;
  imageUrl: string | null;
  cardNumber: string | null;
  priceCents: number | null;
};

type LatestFeature = {
  setName: string;
  seriesGroup: string | null;
  seriesKey: string | null;
  setOrdinal: number | null;
  seriesTotal: number | null;
  imageUrl: string | null;
  repName: string | null;
  releaseDate: string | null;
  topCards: TopSetCard[];
};

function ordinalSuffix(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

function useLatestCardsFeature(enabled: boolean) {
  return useQuery({
    queryKey: ["home-latest-cards"],
    enabled,
    staleTime: 1000 * 60 * 15,
    queryFn: async (): Promise<LatestFeature | null> => {
      const rpc = await supabase.rpc("newest_default_grid_group_filters");
      if (rpc.error) throw rpc.error;
      const row = Array.isArray(rpc.data)
        ? (rpc.data[0] as { series_group?: unknown; card_set?: unknown } | undefined)
        : undefined;
      const setName = typeof row?.card_set === "string" ? row.card_set.trim() : "";
      const groupKey = typeof row?.series_group === "string" ? row.series_group.trim() : "";
      if (!setName) return null;
      // Resolve the human-readable display name and set ordinal for the series.
      let seriesGroup: string | null = groupKey || null;
      let setOrdinal: number | null = null;
      let seriesTotal: number | null = null;
      if (groupKey) {
        // The RPC returns coalesce(group_key, raw_series), so groupKey may be
        // the slug ("mega-evolution") OR the raw series value ("ME") when
        // unmapped. Match on either column so both cases resolve to the
        // human-readable display name.
        const { data: gd } = await supabase
          .from("pokemon_series_group")
          .select("group_display_name")
          .or(`group_key.eq.${groupKey},series.eq.${groupKey}`)
          .limit(1)
          .maybeSingle();
        if (gd && typeof gd.group_display_name === "string") {
          seriesGroup = gd.group_display_name;
        }
        // list_distinct_pokemon_card_sets_for_series_group returns sets newest-first.
        // The current set's 1-based release order position = total − indexInList.
        const { data: sets } = await supabase.rpc(
          "list_distinct_pokemon_card_sets_for_series_group",
          { p_group_key: groupKey }
        );
        if (Array.isArray(sets) && sets.length > 0) {
          const setNames = sets.map((s: { card_set?: unknown }) =>
            typeof s.card_set === "string" ? s.card_set : ""
          );
          const idx = setNames.indexOf(setName);
          seriesTotal = sets.length;
          if (idx >= 0) setOrdinal = sets.length - idx;
        }
      }
      // Top 20 SINGLES in the set by value — the first is the representative
      // artwork; all 20 feed the latest-release carousel. Exclude sealed SKUs
      // (blank card_number is the app's sealed discriminator, cf. isSealedProduct)
      // so booster-box "cases" don't dominate a cards feature.
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select("id, name, image_url, card_number, tcgplayer_price_cents, set_release_date")
        .eq("card_set", setName)
        .not("card_number", "is", null)
        .neq("card_number", "")
        .order("tcgplayer_price_cents", { ascending: false, nullsFirst: false })
        .limit(20);
      if (error) throw error;
      const cards = (data ?? []) as Array<{
        id: string;
        name: string | null;
        image_url: string | null;
        card_number: string | null;
        tcgplayer_price_cents: number | null;
        set_release_date: string | null;
      }>;
      const rep = cards[0];
      return {
        setName,
        seriesGroup: seriesGroup || null,
        seriesKey: groupKey || null,
        setOrdinal,
        seriesTotal,
        imageUrl: rep?.image_url ?? null,
        repName: rep?.name ?? null,
        releaseDate: rep?.set_release_date ?? null,
        topCards: cards.map((c) => ({
          id: c.id,
          name: c.name ?? "Card",
          imageUrl: c.image_url,
          cardNumber: c.card_number,
          priceCents: c.tcgplayer_price_cents,
        })),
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
        }));
      }

      return {
        setName,
        seriesGroup,
        seriesKey: rawSeries,
        setOrdinal: null,
        seriesTotal: null,
        imageUrl: rep.image_url ?? null,
        repName: rep.name ?? null,
        releaseDate: rep.set_release_date ?? null,
        topCards,
      };
    },
  });
}

// Horizontal carousel of the newest set's top cards (by value), shown to the
// right of the release info. A native scroll strip (touch + keyboard) whose
// "pages" are derived from scrollWidth / clientWidth, so prev/next, ArrowLeft/
// Right + Home/End, and the dot indicators all agree on how many pages there
// are and which one is showing — without a fixed items-per-page assumption.
export function LatestSetCarousel({ cards, setLabel, label = "Top cards" }: { cards: TopSetCard[]; setLabel: string; label?: string }) {
  const viewportRef = useRef<HTMLUListElement>(null);
  const [page, setPage] = useState(0);
  const [pageCount, setPageCount] = useState(1);

  const measure = useCallback(() => {
    const el = viewportRef.current;
    if (!el || el.clientWidth === 0) return;
    const pages = Math.max(1, Math.round(el.scrollWidth / el.clientWidth));
    setPageCount(pages);
    setPage(Math.min(pages - 1, Math.round(el.scrollLeft / el.clientWidth)));
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    measure();
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [measure, cards.length]);

  const goToPage = useCallback((p: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(p, pageCount - 1));
    el.scrollTo({ left: clamped * el.clientWidth, behavior: "smooth" });
  }, [pageCount]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") { e.preventDefault(); goToPage(page + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); goToPage(page - 1); }
    else if (e.key === "Home") { e.preventDefault(); goToPage(0); }
    else if (e.key === "End") { e.preventDefault(); goToPage(pageCount - 1); }
  };

  return (
    <div className="cg-home-lsc" role="group" aria-label={`${label} in ${setLabel}`}>
      <div className="cg-home-lsc-head">
        <span className="cg-home-lsc-label">{label}</span>
        <div className="cg-home-lsc-nav">
          <button type="button" className="cg-home-lsc-arrow" aria-label="Previous cards" disabled={page <= 0} onClick={() => goToPage(page - 1)}><IconChevronLeft size={16} /></button>
          <button type="button" className="cg-home-lsc-arrow" aria-label="Next cards" disabled={page >= pageCount - 1} onClick={() => goToPage(page + 1)}><IconChevronRight size={16} /></button>
        </div>
      </div>
      {/* Focusable scroll region: arrow keys bubble here from a focused card
          link too, so ArrowLeft/Right page whether the strip or a tile is focused. */}
      <ul
        className="cg-home-lsc-track"
        ref={viewportRef}
        tabIndex={0}
        aria-label={`${label} in ${setLabel}, page ${page + 1} of ${pageCount}`}
        onKeyDown={onKeyDown}
      >
        {cards.map((c, i) => (
          <li key={c.id} className="cg-home-lsc-item">
            <Link to={`/card/${c.id}`} className="cg-home-lsc-link">
              <span className="cg-home-lsc-rank" aria-hidden="true">#{i + 1}</span>
              <span className="cg-home-lsc-art">
                <CardImage imageUrl={c.imageUrl} name={c.name} seed={c.id} />
              </span>
              <span className="cg-home-lsc-name">{stripTrailingCardNumber(c.name, c.cardNumber)}</span>
              <span className="cg-home-lsc-number">{c.cardNumber ?? "—"}</span>
              <span className="cg-home-lsc-price">{c.priceCents != null ? fmtCents(c.priceCents) : "—"}</span>
            </Link>
          </li>
        ))}
      </ul>
      {pageCount > 1 && (
        <div className="cg-home-lsc-dots" role="group" aria-label="Carousel pages">
          {Array.from({ length: pageCount }).map((_, i) => (
            <button
              key={i}
              type="button"
              className={`cg-home-lsc-dot${i === page ? " is-active" : ""}`}
              aria-label={`Go to page ${i + 1} of ${pageCount}`}
              aria-current={i === page ? "true" : undefined}
              onClick={() => goToPage(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function useSetCompletion(
  setName: string | null | undefined,
  userId: string | undefined,
  collectionId: string | null,
) {
  return useQuery({
    queryKey: ["home-set-completion", setName, userId, collectionId],
    enabled: !!setName && !!userId,
    staleTime: 0,
    queryFn: async () => {
      if (!setName || !userId) return null;
      // Total singles in the set (sealed products have blank card_number).
      const { count: total, error: e1 } = await supabase
        .from("pokemon_card_images")
        .select("id", { count: "exact", head: true })
        .eq("card_set", setName)
        .not("card_number", "is", null)
        .neq("card_number", "");
      if (e1) throw e1;
      // Cards the user owns at least one copy of in this set.
      const { data: cardIds, error: e2 } = await supabase
        .from("pokemon_card_images")
        .select("id")
        .eq("card_set", setName)
        .not("card_number", "is", null)
        .neq("card_number", "");
      if (e2) throw e2;
      const ids = (cardIds ?? []).map((r: { id: string }) => r.id);
      if (ids.length === 0) return { owned: 0, total: total ?? 0 };
      let ownedQuery = supabase
        .from("user_collection_cards")
        .select("pokemon_card_image_id", { count: "exact", head: true })
        .in("pokemon_card_image_id", ids)
        .gt("quantity", 0);
      ownedQuery = collectionId
        ? ownedQuery.eq("collection_id", collectionId)
        : ownedQuery.eq("user_id", userId);
      const { count: owned, error: e3 } = await ownedQuery;
      if (e3) throw e3;
      return { owned: owned ?? 0, total: total ?? 0 };
    },
  });
}

function LatestReleaseFeature({
  domain,
  session,
  collectionId,
}: {
  domain: Domain;
  session: Session | null;
  collectionId: string | null;
}) {
  const isCards = domain === "cards";
  const cardsQuery = useLatestCardsFeature(isCards);
  const sealedQuery = useLatestSealedFeature(!isCards);
  const query = isCards ? cardsQuery : sealedQuery;
  const feature = query.data;
  const userId = session?.user?.id;
  const completionQuery = useSetCompletion(
    isCards ? feature?.setName : null,
    userId,
    collectionId,
  );
  const completion = completionQuery.data;

  const headingId = "cg-home-latest";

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
          <div className="cg-home-latest-art">
            <CardImage imageUrl={feature.imageUrl} name={feature.repName ?? displaySet} seed={feature.setName} />
          </div>
          <div className="cg-home-latest-body">
            <span className={`cg-home-latest-status${status.upcoming ? " is-upcoming" : ""}`}>
              {status.upcoming ? "Upcoming" : "New"}
            </span>
            <h3 className="cg-home-latest-title">{displaySet}</h3>
            {feature.seriesGroup && (
              <p className="cg-home-latest-series">
                {feature.setOrdinal != null
                  ? `${ordinalSuffix(feature.setOrdinal)} release in ${feature.seriesGroup}`
                  : feature.seriesGroup}
              </p>
            )}
            <p className="cg-home-latest-date">{status.label}</p>
            {completion && completion.total > 0 && (() => {
              const pct = Math.round((completion.owned / completion.total) * 100);
              return (
                <p className="cg-home-latest-completion">
                  <span className="cg-home-latest-completion-bar">
                    <span
                      className="cg-home-latest-completion-fill"
                      style={{ width: `${pct}%` }}
                    >
                      {pct > 0 && <span className="cg-home-latest-completion-thumb" aria-hidden="true" />}
                    </span>
                  </span>
                  <span className="cg-home-latest-completion-label">
                    {pct}% complete
                    <span className="cg-home-latest-completion-count"> ({completion.owned}/{completion.total})</span>
                  </span>
                </p>
              );
            })()}
            <div className="cg-home-latest-ctas">
              <Link
                className="cg-home-btn cg-home-btn--primary"
                to={`/sets?set=${encodeURIComponent(feature.setName)}${isCards ? "&mode=singles" : "&mode=sealed"}${feature.seriesKey ? `&series=${encodeURIComponent(feature.seriesKey)}` : ""}`}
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
        <Link className="cg-home-disco-link" to="/sets">
          <DiscoIcon glyph="layers" />
          <span className="cg-home-disco-text">
            <span className="cg-home-disco-title">Browse all sets</span>
            <span className="cg-home-disco-sub">Every set, newest to oldest</span>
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
          session={session}
          collectionId={activeCollection.collectionId}
        />

        <CollectionQuickViewWidget
          userId={userId}
          catalogMode={catalogMode}
          collectionId={activeCollection.collectionId}
        />

        {domain === "cards" ? (
          <Top24Carousel userId={userId} collectionId={activeCollection.collectionId} />
        ) : (
          <SealedHighlights />
        )}

        <DiscoveryLinks domain={domain} />

        <PartnerOffers session={session} />

        <footer className="cg-home-footer">
          <span className="cg-home-version">v{__APP_VERSION__}</span>
        </footer>
      </main>
    </div>
  );
}
