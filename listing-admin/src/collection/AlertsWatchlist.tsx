import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { AlertSubscription } from "../useAlerts";
import type { PortfolioLine } from "../usePortfolioValuation";
import { formatRelativeAgo } from "../priceFormat";
import {
  CardRowLink,
  EmptyNote,
  HoldingArt,
  LockedPanel,
  RowIdentity,
  Section,
  SkeletonRows,
  ViewAllButton,
} from "./CollectionPrimitives";
import { fmtDollars } from "./collectionMetrics";
import type { WatchedCard } from "./useCollectionInsights";

/**
 * AlertsWatchlist.tsx — module 8 of the Ledger design.
 *
 * One list of cards the user is actively watching, whether or not they own
 * them: an alert on an unowned card and an alert on a holding are the same
 * intent, and splitting them into two modules makes the reader check two
 * places for one question.
 *
 * Both thresholds are shown per row with an explicit dash for the side that is
 * unset — a blank cell reads as "no data", which is the wrong claim.
 *
 * Alerts are paid-only with a cap of 0 on free (server-enforced by the
 * alert_subscriptions cap trigger), so free viewers see the locked state.
 */

const COLLAPSED_ROWS = 5;
const EXPANDED_ROWS = 20;

export type AlertsWatchlistProps = {
  alerts: readonly AlertSubscription[];
  lines: readonly PortfolioLine[];
  watchedById: ReadonlyMap<string, WatchedCard>;
  /** Watchlist card ids, owned or not. */
  watchedCardIds: readonly string[];
  hasAlertsAccess: boolean;
  /** The alert and watchlist reads are still in flight. */
  isLoading?: boolean;
};

type AlertRow = {
  cardId: string;
  name: string;
  imageUrl: string | null;
  subtitle: string;
  priceCents: number | null;
  aboveCents: number | null;
  belowCents: number | null;
  kinds: string[];
  lastTriggeredAt: string | null;
  owned: boolean;
};

export default function AlertsWatchlist({
  alerts,
  lines,
  watchedById,
  watchedCardIds,
  hasAlertsAccess,
  isLoading = false,
}: AlertsWatchlistProps) {
  const [expanded, setExpanded] = useState(false);
  const [ownedOnly, setOwnedOnly] = useState(false);

  const rows = useMemo<AlertRow[]>(() => {
    const lineByCard = new Map<string, PortfolioLine>();
    for (const line of lines) {
      const existing = lineByCard.get(line.cardId);
      if (existing == null || line.lineTotalCents > existing.lineTotalCents) {
        lineByCard.set(line.cardId, line);
      }
    }

    const byCard = new Map<string, AlertRow>();

    const ensure = (cardId: string): AlertRow | null => {
      const existing = byCard.get(cardId);
      if (existing) return existing;
      const line = lineByCard.get(cardId);
      const watched = watchedById.get(cardId);
      if (line == null && watched == null) return null;
      const row: AlertRow = {
        cardId,
        name: line?.name ?? watched!.name,
        imageUrl: line?.imageUrl ?? watched?.imageUrl ?? null,
        subtitle: line
          ? [line.cardNumber, line.cardSet].filter(Boolean).join(" · ")
          : [watched!.cardNumber, watched!.cardSet].filter(Boolean).join(" · ") ||
            "Watchlist · not owned",
        priceCents: line?.unitValueCents ?? watched?.priceCents ?? null,
        aboveCents: null,
        belowCents: null,
        kinds: [],
        lastTriggeredAt: null,
        owned: line != null,
      };
      byCard.set(cardId, row);
      return row;
    };

    for (const alert of alerts) {
      const row = ensure(alert.pokemon_card_image_id);
      if (row == null) continue;
      if (alert.alert_kind.endsWith("_above")) row.aboveCents = alert.threshold_cents;
      if (alert.alert_kind.endsWith("_below")) row.belowCents = alert.threshold_cents;
      const label = alertKindLabel(alert);
      if (!row.kinds.includes(label)) row.kinds.push(label);
      if (
        alert.last_triggered_at != null &&
        (row.lastTriggeredAt == null || alert.last_triggered_at > row.lastTriggeredAt)
      ) {
        row.lastTriggeredAt = alert.last_triggered_at;
      }
    }

    // Watchlist cards with no alert set still belong here — following a card
    // is the same intent, just without a threshold yet.
    for (const cardId of watchedCardIds) ensure(cardId);

    return Array.from(byCard.values()).sort((a, b) => {
      // Recently-fired alerts first: they are the ones that need a decision.
      if (a.lastTriggeredAt !== b.lastTriggeredAt) {
        if (a.lastTriggeredAt == null) return 1;
        if (b.lastTriggeredAt == null) return -1;
        return b.lastTriggeredAt.localeCompare(a.lastTriggeredAt);
      }
      return (b.priceCents ?? 0) - (a.priceCents ?? 0);
    });
  }, [alerts, lines, watchedById, watchedCardIds]);

  const activeAlerts = alerts.length;
  const watchedCount = watchedCardIds.length;
  // This list deliberately spans cards the collector does not own, so it gets
  // the same OWNED ONLY escape hatch as the holdings search. Off by default —
  // an unowned watched card is the whole point of a watchlist.
  const unownedCount = useMemo(() => rows.filter((row) => !row.owned).length, [rows]);
  const shownRows = useMemo(
    () => (ownedOnly ? rows.filter((row) => row.owned) : rows),
    [rows, ownedOnly],
  );
  const visible = expanded
    ? shownRows.slice(0, EXPANDED_ROWS)
    : shownRows.slice(0, COLLAPSED_ROWS);

  return (
    <Section
      title="Alerts & watchlist"
      tone="raised"
      meta={`${activeAlerts} active · ${watchedCount} watched`}
      control={
        unownedCount > 0 ? (
          <button
            type="button"
            className={`cg-cd-chip-btn${ownedOnly ? " is-active" : ""}`}
            aria-pressed={ownedOnly}
            title={`${unownedCount} of these ${
              unownedCount === 1 ? "cards is" : "cards are"
            } watched but not owned`}
            onClick={() => setOwnedOnly((on) => !on)}
          >
            OWNED ONLY
          </button>
        ) : null
      }
      footer={
        <>
          <ViewAllButton
            expanded={expanded}
            hiddenCount={Math.min(shownRows.length, EXPANDED_ROWS) - COLLAPSED_ROWS}
            onToggle={() => setExpanded((open) => !open)}
          />
          <span className="cg-cd-foot-links">
            <span className="cg-cd-foot-note">A dash means no threshold on that side.</span>
            <Link to="/alerts" className="cg-cd-foot-link">
              Manage all →
            </Link>
          </span>
        </>
      }
    >
      {!hasAlertsAccess ? (
        <LockedPanel>
          Price alerts email you when a card you follow crosses a threshold you set. They are a
          Collector Pro feature.
        </LockedPanel>
      ) : isLoading && shownRows.length === 0 ? (
        // Not the empty note: "no alerts or watched cards yet" is a claim, and
        // it must not be made about a list nobody has read yet.
        <SkeletonRows count={4} />
      ) : shownRows.length === 0 ? (
        <EmptyNote>
          {ownedOnly
            ? "Every card you're watching is one you don't own yet. Turn off OWNED ONLY to see them."
            : "No alerts or watched cards yet. Set a threshold from any card's detail page and it will show up here."}
        </EmptyNote>
      ) : (
        <div className="cg-cd-table-scroll">
          <table className="cg-cd-table cg-cd-alert-table">
            <thead>
              <tr>
                <th scope="col" className="cg-cd-th-art">
                  <span className="sr-only">Card art</span>
                </th>
                <th scope="col">Card</th>
                <th scope="col" className="cg-cd-num">
                  Now
                </th>
                <th scope="col" className="cg-cd-num">
                  Alert above
                </th>
                <th scope="col" className="cg-cd-num">
                  Alert below
                </th>
                <th scope="col" className="cg-cd-num">
                  Last fired
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.cardId}>
                  <td className="cg-cd-td-art">
                    <HoldingArt
                      imageUrl={row.imageUrl}
                      name={row.name}
                      cardId={row.cardId}
                      size="xs"
                    />
                  </td>
                  <td>
                    <CardRowLink cardId={row.cardId} className="cg-cd-cell-link">
                      <RowIdentity
                        name={row.name}
                        subtitle={
                          row.kinds.length > 0
                            ? row.kinds.join(" / ")
                            : row.owned
                              ? "Owned · no alert set"
                              : "Watchlist · not owned"
                        }
                      />
                    </CardRowLink>
                  </td>
                  <td className="cg-cd-num cg-cd-figure">{fmtDollars(row.priceCents)}</td>
                  <td className="cg-cd-num">
                    {row.aboveCents == null ? (
                      <span className="cg-cd-unset">—</span>
                    ) : (
                      <span className="cg-cd-threshold-above">{fmtDollars(row.aboveCents)}</span>
                    )}
                  </td>
                  <td className="cg-cd-num">
                    {row.belowCents == null ? (
                      <span className="cg-cd-unset">—</span>
                    ) : (
                      <span className="cg-cd-threshold-below">{fmtDollars(row.belowCents)}</span>
                    )}
                  </td>
                  <td className="cg-cd-num cg-cd-muted">
                    {row.lastTriggeredAt == null ? "Never" : formatRelativeAgo(row.lastTriggeredAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function alertKindLabel(alert: AlertSubscription): string {
  switch (alert.alert_kind) {
    case "sold_above":
      return "Sold above";
    case "sold_below":
      return "Sold below";
    case "hot_mover_enter":
      return "Hot mover";
    case "graded_sold_above":
      return `Graded ${alert.grade ?? ""} above`.replace("  ", " ").trim();
    case "graded_sold_below":
      return `Graded ${alert.grade ?? ""} below`.replace("  ", " ").trim();
  }
}
