import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import CardImage from "./CardImage";
import SoldTrustMeter from "./SoldTrustMeter";
import { useCollectionQuantities, collectionKey } from "./useCollection";
import { collectionStepperFinishes } from "./tcgFinishScope";
import { fmtCents } from "./priceFormat";
import {
  SOLD_COMP_SELECT,
  type MarketSoldCompRow,
} from "./catalogTile";
import {
  soldSourceMeta,
  soldStaleness,
  soldTrustFor,
  soldCompFlaggedForFinish,
  soldSampleCountLabel,
  SOLD_COMP_FLAGGED_TITLE,
} from "./soldCompSource";
import {
  TOP24_MAX_ITEMS,
  slideCount,
  clampSlideIndex,
  slideItems,
  canGoPrev,
  canGoNext,
  nextSlideForKey,
  swipeTarget,
} from "./top24Slides";

/**
 * Home Top 24 carousel (UI overhaul Phase 3, D6). Self-contained: it runs its
 * OWN copies of the dashboard's hot-mover queries (hot ids → card rows →
 * dashboard_hot_movers deltas → sold comps → as-of ingest date) so it does not
 * depend on PokemonDashboard, which Phase 4 owns. Reuses the shared tile helpers
 * (catalogTile / soldCompSource / SoldTrustMeter) for parity with the grid tiles.
 *
 * Layout is 4 slides × 6 items, six per slide at every breakpoint (the grid
 * wraps 6 → 3×2 → 2×3; the count never changes). Dots + prev/next (disabled at
 * the ends) + keyboard (arrows/Home/End) + touch swipe; no auto-rotate;
 * prefers-reduced-motion is honored in CSS (the track transition is removed).
 *
 * Cards domain only — dashboard_hot_movers tracks TCGplayer singles. HomePage
 * renders a different sealed-highlights block for the sealed domain.
 */

type HotCardRow = {
  id: string;
  name: string;
  image_url: string | null;
  card_set: string | null;
  series: string | null;
  rarity: string | null;
  card_number: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
};

type HotDelta = { deltaCents: number | null; deltaSign: number | null };

function formatIngestDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

async function fetchHotIds(): Promise<string[]> {
  const { data, error } = await supabase
    .from("dashboard_hot_movers")
    .select("pokemon_card_image_id")
    .order("rank", { ascending: true });
  if (error) throw error;
  return (data ?? [])
    .map((r) => (r as { pokemon_card_image_id?: string }).pokemon_card_image_id)
    .filter((id): id is string => typeof id === "string");
}

export default function Top24Carousel({
  userId,
  collectionId = null,
}: {
  userId?: string | null;
  collectionId?: string | null;
}) {
  const headingId = useId();

  const hotIdsQuery = useQuery({
    queryKey: ["home-top24-hot-ids"],
    queryFn: fetchHotIds,
    staleTime: 1000 * 60 * 5,
  });
  const hotIds = (hotIdsQuery.data ?? []).slice(0, TOP24_MAX_ITEMS);
  const hotIdsKey = hotIds.join(",");

  const hotCardsQuery = useQuery({
    queryKey: ["home-top24-cards", hotIdsKey],
    enabled: hotIds.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select(
          "id, name, image_url, card_set, series, rarity, card_number, tcgplayer_price_cents, tcgplayer_prices_by_finish",
        )
        .in("id", hotIds);
      if (error) throw error;
      const rows = (data ?? []) as HotCardRow[];
      const rank = new Map(hotIds.map((id, i) => [id, i]));
      return rows
        .slice()
        .sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
    },
  });

  const hotDeltasQuery = useQuery({
    queryKey: ["home-top24-deltas"],
    enabled: hotIds.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("dashboard_hot_movers")
        .select(
          "pokemon_card_image_id, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign",
        );
      if (error) throw error;
      const map: Record<string, HotDelta> = {};
      for (const r of (data ?? []) as {
        pokemon_card_image_id: string;
        tcgplayer_card_max_abs_price_delta_cents: number | null;
        tcgplayer_card_price_delta_sign: number | null;
      }[]) {
        map[r.pokemon_card_image_id] = {
          deltaCents: r.tcgplayer_card_max_abs_price_delta_cents,
          deltaSign: r.tcgplayer_card_price_delta_sign,
        };
      }
      return map;
    },
  });

  const hotSoldCompsQuery = useQuery({
    queryKey: ["home-top24-sold-comps", hotIdsKey],
    enabled: hotIds.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("market_sold_comps")
        .select(SOLD_COMP_SELECT)
        .in("pokemon_card_image_id", hotIds);
      if (error) throw error;
      const best: Record<string, MarketSoldCompRow> = {};
      for (const row of (data ?? []) as MarketSoldCompRow[]) {
        const pid = row.pokemon_card_image_id;
        if (!pid) continue;
        const prev = best[pid];
        if (!prev || (row.average_price_cents ?? 0) > (prev.average_price_cents ?? 0)) {
          best[pid] = row;
        }
      }
      return best;
    },
  });

  const ingestDatesQuery = useQuery({
    queryKey: ["home-top24-ingest-dates"],
    staleTime: 1000 * 60 * 30,
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        "list_recent_tcgplayer_ingest_dates" as never,
      );
      if (error) return null;
      const rows = data as { ingest_time: string }[];
      return { latest: rows[0]?.ingest_time ?? null };
    },
  });

  const quantitiesQuery = useCollectionQuantities(userId ?? undefined, collectionId);

  const cards = hotCardsQuery.data ?? [];
  const count = slideCount(cards.length);

  const [slide, setSlide] = useState(0);
  const viewportRef = useRef<HTMLDivElement>(null);
  const touchStartX = useRef<number | null>(null);

  // Clamp the active slide whenever the slide count shrinks (fewer movers than
  // last render, e.g. after the domain toggled Home back to Cards). Pure clamp
  // is unit-tested in top24Slides.test.ts.
  useEffect(() => {
    setSlide((s) => clampSlideIndex(s, count));
  }, [count]);

  const goTo = (target: number) => setSlide(clampSlideIndex(target, count));

  const onKeyDown = (e: React.KeyboardEvent) => {
    const next = nextSlideForKey(e.key, slide, count);
    if (next == null) return;
    e.preventDefault();
    setSlide(clampSlideIndex(next, count));
  };

  const onTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current == null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    setSlide((s) => swipeTarget(endX - touchStartX.current!, s, count));
    touchStartX.current = null;
  };

  // ── States ──────────────────────────────────────────────────────────────
  if (hotIdsQuery.isError || hotCardsQuery.isError) {
    return (
      <section className="cg-home-section cg-t24" aria-labelledby={headingId}>
        <h2 id={headingId} className="cg-home-h2">Top 24 movers</h2>
        <p className="cg-home-note" role="alert">
          Couldn&apos;t load the top movers right now. Please try again shortly.
        </p>
      </section>
    );
  }

  if (hotIdsQuery.isPending || (hotIds.length > 0 && hotCardsQuery.isPending)) {
    return (
      <section className="cg-home-section cg-t24" aria-labelledby={headingId} aria-busy="true">
        <h2 id={headingId} className="cg-home-h2">Top 24 movers</h2>
        <div className="cg-t24-grid">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="cg-t24-item cg-t24-item--skeleton" aria-hidden="true" />
          ))}
        </div>
      </section>
    );
  }

  if (cards.length === 0) {
    return (
      <section className="cg-home-section cg-t24" aria-labelledby={headingId}>
        <h2 id={headingId} className="cg-home-h2">Top 24 movers</h2>
        <p className="cg-home-note">
          No price movers to show yet. Check back after the next nightly price sync.
        </p>
      </section>
    );
  }

  const asOf = ingestDatesQuery.data?.latest;

  return (
    <section className="cg-home-section cg-t24" aria-labelledby={headingId}>
      <div className="cg-home-section-head cg-t24-head">
        <div>
          <h2 id={headingId} className="cg-home-h2">Top 24 movers</h2>
          <p className="cg-home-sub">
            Largest change between each card&apos;s two most recent TCGplayer updates
            {asOf ? ` · as of ${formatIngestDate(asOf)}` : ""}
          </p>
        </div>
        {count > 1 && (
          <div className="cg-t24-nav">
            <button
              type="button"
              className="cg-t24-arrow"
              aria-label="Previous movers"
              disabled={!canGoPrev(slide)}
              onClick={() => goTo(slide - 1)}
            >
              <span aria-hidden="true">‹</span>
            </button>
            <button
              type="button"
              className="cg-t24-arrow"
              aria-label="Next movers"
              disabled={!canGoNext(slide, count)}
              onClick={() => goTo(slide + 1)}
            >
              <span aria-hidden="true">›</span>
            </button>
          </div>
        )}
      </div>

      <div
        ref={viewportRef}
        className="cg-t24-viewport"
        role="group"
        aria-roledescription="carousel"
        aria-label="Top price movers"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <div
          className="cg-t24-track"
          style={{ transform: `translateX(-${slide * 100}%)` }}
        >
          {Array.from({ length: count }).map((_, si) => (
            <div
              key={si}
              className="cg-t24-slide"
              role="group"
              aria-roledescription="slide"
              aria-label={`Slide ${si + 1} of ${count}`}
              // inert (React 19) drops off-screen slides out of the tab order
              // AND hides them from assistive tech — cleaner than aria-hidden,
              // which would leave the card links focusable while hidden.
              inert={si !== slide}
            >
              <ul className="cg-t24-grid">
                {slideItems(cards, si).map((c, i) => {
                  const rank = si * 6 + i + 1;
                  const delta = hotDeltasQuery.data?.[c.id];
                  const deltaSign = delta?.deltaSign ?? 0;
                  const deltaCents = delta?.deltaCents ?? null;
                  const prevCents =
                    c.tcgplayer_price_cents != null && deltaCents != null
                      ? c.tcgplayer_price_cents - deltaSign * deltaCents
                      : null;
                  const soldComp = hotSoldCompsQuery.data?.[c.id];
                  const hasSold = Boolean(soldComp?.average_price_cents);
                  const meta = hasSold
                    ? soldSourceMeta(soldComp!.source, soldComp!.source_confidence)
                    : null;
                  const staleness = hasSold ? soldStaleness(soldComp!.updated_at) : null;
                  const flagged = hasSold
                    ? soldCompFlaggedForFinish(
                        soldComp!.average_price_cents!,
                        soldComp!.card_type,
                        c,
                        { source: soldComp!.source, sampleSize: soldComp!.sample_size },
                      )
                    : false;
                  const trust = hasSold ? soldTrustFor(soldComp!, soldComp!.card_type, c) : null;
                  const sampleLabel = hasSold
                    ? soldSampleCountLabel(soldComp!.source, soldComp!.sample_size)
                    : null;

                  const finishes = collectionStepperFinishes(c);
                  const owned = finishes
                    .map((f) => ({
                      f,
                      qty: quantitiesQuery.data?.[collectionKey(c.id, f)] ?? 0,
                    }))
                    .filter((r) => r.qty > 0);

                  return (
                    <li
                      key={c.id}
                      className={`cg-t24-item${
                        deltaSign > 0
                          ? " cg-t24-item--up"
                          : deltaSign < 0
                            ? " cg-t24-item--down"
                            : ""
                      }`}
                    >
                      <Link to={`/card/${c.id}`} className="cg-t24-item-link">
                        <div className="cg-t24-item-head">
                          <span className="cg-t24-rank tabular-nums" aria-label={`Rank ${rank}`}>
                            #{rank}
                          </span>
                          <span className="cg-t24-item-name">{c.name}</span>
                        </div>
                        <div className="cg-t24-art">
                          <CardImage imageUrl={c.image_url} name={c.name} seed={c.id} />
                        </div>
                        <div className="cg-t24-price-row">
                          <span className="cg-t24-price tabular-nums">
                            {c.tcgplayer_price_cents != null ? fmtCents(c.tcgplayer_price_cents) : "—"}
                          </span>
                          <span
                            className={`cg-t24-delta tabular-nums${
                              deltaSign > 0
                                ? " cg-t24-delta--up"
                                : deltaSign < 0
                                  ? " cg-t24-delta--down"
                                  : ""
                            }`}
                          >
                            {deltaSign > 0 ? "▲" : deltaSign < 0 ? "▼" : ""}{" "}
                            {deltaCents != null ? fmtCents(deltaCents) : "—"}
                          </span>
                        </div>
                      </Link>

                      <details className="cg-t24-details">
                        <summary className="cg-t24-details-summary">Details</summary>
                        <dl className="cg-t24-details-body">
                          <div className="cg-t24-detail">
                            <dt>Previous</dt>
                            <dd className="tabular-nums">
                              {prevCents != null ? fmtCents(prevCents) : "—"}
                            </dd>
                          </div>
                          <div className="cg-t24-detail">
                            <dt>{meta ? meta.label : "Sold evidence"}</dt>
                            <dd>
                              <span
                                className={`cg-t24-sold tabular-nums${
                                  flagged ? " cg-t24-sold--flagged" : ""
                                }`}
                                title={flagged ? SOLD_COMP_FLAGGED_TITLE : undefined}
                              >
                                {hasSold ? fmtCents(soldComp!.average_price_cents) : "No sold data yet"}
                                {trust && (
                                  <SoldTrustMeter assessment={trust.assessment} receipt={trust.receipt} />
                                )}
                              </span>
                              {sampleLabel && (
                                <span className="cg-t24-detail-sub"> · {sampleLabel}</span>
                              )}
                            </dd>
                          </div>
                          {hasSold && staleness && (
                            <div className="cg-t24-detail">
                              <dt>Freshness</dt>
                              <dd>
                                {staleness === "fresh"
                                  ? "Recent"
                                  : staleness === "aging"
                                    ? "7–21 days old"
                                    : "Over 21 days old"}
                              </dd>
                            </div>
                          )}
                          {owned.length > 0 && (
                            <div className="cg-t24-detail">
                              <dt>Your copies</dt>
                              <dd>
                                {owned.map((r) => `${r.f} ×${r.qty}`).join(" · ")}
                              </dd>
                            </div>
                          )}
                        </dl>
                      </details>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>

      {count > 1 && (
        <div className="cg-t24-dots" role="tablist" aria-label="Choose a slide">
          {Array.from({ length: count }).map((_, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === slide}
              aria-label={`Slide ${i + 1}`}
              className={`cg-t24-dot${i === slide ? " is-active" : ""}`}
              onClick={() => goTo(i)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
