import { useId } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import CardImage from "./CardImage";
import SoldTrustMeter from "./SoldTrustMeter";
import { useCollectionQuantities, collectionKey } from "./useCollection";
import { useQuickAdjustLot } from "./useCollectionLots";
import { useSignInPrompt } from "./SignInPrompt";
import CollectionQuantityStepper from "./CollectionQuantityStepper";
import { collectionStepperFinishes } from "./tcgFinishScope";
import { fmtCents, formatRelativeAgo } from "./priceFormat";
import { IconChevronLeft, IconChevronRight } from "./ui/icons";
import { useScrollSnapCarousel } from "./useScrollSnapCarousel";
import {
  SOLD_COMP_SELECT,
  type MarketSoldCompRow,
} from "./catalogTile";
import {
  soldSourceMeta,
  soldTrustFor,
  soldCompFlaggedForFinish,
  soldSampleCountLabel,
  SOLD_COMP_FLAGGED_TITLE,
} from "./soldCompSource";

/** Hot-mover ceiling — dashboard_hot_movers is the top-24 (invariant #5). */
const TOP24_MAX_ITEMS = 24;

/**
 * Home Top 24 carousel (UI overhaul Phase 3, D6). Self-contained: it runs its
 * OWN copies of the dashboard's hot-mover queries (hot ids → card rows →
 * dashboard_hot_movers deltas → sold comps → as-of ingest date) so it does not
 * depend on PokemonDashboard, which Phase 4 owns. Reuses the shared tile helpers
 * (catalogTile / soldCompSource / SoldTrustMeter) for parity with the grid tiles.
 *
 * Layout is a horizontal scroll-snap strip — the SAME carousel as the Home
 * "Latest release" feature (issue #40), via the shared useScrollSnapCarousel
 * hook: native swipe/scroll, arrows + dots + keyboard nav (arrows/Home/End),
 * paging derived from the scroll position. The mover tiles keep their richer
 * content (rank, 24h delta, sold-comp trust receipt, owned copies) — only the
 * carousel mechanism is shared, not the tile design. No auto-rotate;
 * prefers-reduced-motion removes smooth scrolling in CSS.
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
  /** For soldTrustFor's launch-week-aware corroboration (price-discovery PR 6). */
  set_release_date: string | null;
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

type HotMovers = { ids: string[]; deltas: Record<string, HotDelta> };

// One read of dashboard_hot_movers for both the ranked ids and the per-card
// deltas (2026-12-20). These were two separate requests against the same
// 24-row view on every home load.
async function fetchHotMovers(): Promise<HotMovers> {
  const { data, error } = await supabase
    .from("dashboard_hot_movers")
    .select(
      "pokemon_card_image_id, tcgplayer_card_max_abs_price_delta_cents, tcgplayer_card_price_delta_sign",
    )
    .order("rank", { ascending: true });
  if (error) throw error;
  const ids: string[] = [];
  const deltas: Record<string, HotDelta> = {};
  for (const r of (data ?? []) as {
    pokemon_card_image_id?: string | null;
    tcgplayer_card_max_abs_price_delta_cents?: number | null;
    tcgplayer_card_price_delta_sign?: number | null;
  }[]) {
    const id = r.pokemon_card_image_id;
    if (typeof id !== "string") continue;
    ids.push(id);
    deltas[id] = {
      deltaCents: r.tcgplayer_card_max_abs_price_delta_cents ?? null,
      deltaSign: r.tcgplayer_card_price_delta_sign ?? null,
    };
  }
  return { ids, deltas };
}

export default function Top24Carousel({
  userId,
  collectionId = null,
  binderId = null,
}: {
  userId?: string | null;
  collectionId?: string | null;
  /** Active binder id (null = personal collection) — routes quick-add writes. */
  binderId?: string | null;
}) {
  const headingId = useId();

  // v2 key: the cached shape changed from string[] to { ids, deltas } — a new
  // key keeps a persisted IDB entry of the old shape from being read back.
  const hotIdsQuery = useQuery({
    queryKey: ["home-top24-hot-movers-v2"],
    queryFn: fetchHotMovers,
    staleTime: 1000 * 60 * 5,
  });
  const hotIds = (hotIdsQuery.data?.ids ?? []).slice(0, TOP24_MAX_ITEMS);
  const hotDeltas = hotIdsQuery.data?.deltas;
  const hotIdsKey = hotIds.join(",");

  const hotCardsQuery = useQuery({
    queryKey: ["home-top24-cards", hotIdsKey],
    enabled: hotIds.length > 0,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select(
          "id, name, image_url, card_set, series, rarity, card_number, tcgplayer_price_cents, tcgplayer_prices_by_finish, set_release_date",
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
  // Empty cardId — the card is supplied per-mutation, so one hook serves every
  // tile (mirrors PokemonDashboard / SearchPage).
  const quickAdjustLot = useQuickAdjustLot(userId ?? undefined, "", { collectionId, binderId });
  const collectionSignInPrompt = useSignInPrompt("Sign in to track your collection.");
  const stepperRequireAuth = userId ? undefined : collectionSignInPrompt.open;

  const cards = hotCardsQuery.data ?? [];

  const { viewportRef, page, pageCount, goToPage, onKeyDown } =
    useScrollSnapCarousel(cards.length);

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
        {pageCount > 1 && (
          <div className="cg-t24-nav">
            <button
              type="button"
              className="cg-t24-arrow"
              aria-label="Previous movers"
              disabled={page <= 0}
              onClick={() => goToPage(page - 1)}
            >
              <IconChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="cg-t24-arrow"
              aria-label="Next movers"
              disabled={page >= pageCount - 1}
              onClick={() => goToPage(page + 1)}
            >
              <IconChevronRight size={16} />
            </button>
          </div>
        )}
      </div>

      <ul
        ref={viewportRef}
        className="cg-t24-track"
        role="group"
        aria-roledescription="carousel"
        aria-label={`Top price movers, page ${page + 1} of ${pageCount}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
      >
        {cards.map((c, i) => {
          const rank = i + 1;
          const delta = hotDeltas?.[c.id];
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
                      </span>
                      {(trust || sampleLabel) && (
                        <span className="cg-t24-trust-row">
                          {trust && (
                            <SoldTrustMeter assessment={trust.assessment} receipt={trust.receipt} />
                          )}
                          {sampleLabel && (
                            <span className="cg-t24-detail-sub">{sampleLabel}</span>
                          )}
                        </span>
                      )}
                    </dd>
                  </div>
                  {hasSold && (
                    <div className="cg-t24-detail">
                      <dt>Comp fetched</dt>
                      <dd>{formatRelativeAgo(soldComp!.updated_at)}</dd>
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

              {/* Quick add to collection (issue #64) — outside the tile Link so
                  a stepper click never navigates. Adds the card's primary
                  finish; the card detail page handles multi-finish choice. */}
              <div className="cg-t24-quickadd" onClick={(e) => e.stopPropagation()}>
                <CollectionQuantityStepper
                  inlineButtons
                  quantity={quantitiesQuery.data?.[collectionKey(c.id, finishes[0])] ?? 0}
                  finishLabel={`${c.name} ${finishes[0]}`}
                  onAdjust={(delta) =>
                    quickAdjustLot.mutate({ cardId: c.id, cardType: finishes[0], delta })
                  }
                  onRequireAuth={stepperRequireAuth}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {collectionSignInPrompt.element}

      {pageCount > 1 && (
        <div className="cg-t24-dots" role="tablist" aria-label="Choose a page">
          {Array.from({ length: pageCount }).map((_, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === page}
              aria-label={`Page ${i + 1}`}
              className={`cg-t24-dot${i === page ? " is-active" : ""}`}
              onClick={() => goToPage(i)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
