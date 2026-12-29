import { useMemo, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import { fmtCents } from "./priceFormat";
import { stripTrailingCardNumber } from "./catalogTile";
import { useDeleteAlert, type AlertSubscription } from "./useAlerts";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useIsOperator } from "./useIsOperator";
import { tierAllowsAlerts, alertCapForTier } from "./tierConfig";
import { useProfile } from "./settings/useAccountSettings";
import { purchasesAllowed } from "./nativePlatform";
import { useQuickAddSearch, QUICK_ADD_MIN_CHARS } from "./collection/useQuickAddSearch";
import { SOLD_COMP_FLAGGED_TITLE, isRealSoldSource, soldCompFlaggedForFinish } from "./soldCompSource";
import {
  BackTrail,
  BoxArt,
  BoxTile,
  Btn,
  CardArt,
  CardTile,
  Chip,
  ConfirmSheet,
  Delta,
  EmptyState,
  ErrorState,
  Field,
  Hero,
  ListRow,
  Note,
  Page,
  Shelf,
  Sheet,
  SkeletonList,
  Unlock,
} from "./ui";
import { AlertSheet, type AlertSheetCard } from "./alerts/AlertSheet";
import AlertSparkline from "./alerts/AlertSparkline";
import { gradedKey, useAlertsData } from "./alerts/useAlertsData";
import { useWishlistData } from "./alerts/useWishlistData";
import { useTrialAvailable } from "./alerts/useTrialAvailable";
import { alertLabel, type AlertRow } from "./alerts/alertsModel";
import "./alerts.css";

type Props = {
  session: Session;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

/** Below this many rows a search box is just noise. */
const SEARCH_FROM = 9;

/** Tabs the old page had; their content now has pages of its own. */
const OLD_TABS: Record<string, string> = { wishlist: "/collection/wishlist", deals: "/deals" };

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export default function AlertsPage({ session }: Props) {
  const [params] = useSearchParams();
  const moved = OLD_TABS[params.get("tab") ?? ""];
  if (moved) return <Navigate to={moved} replace />;
  return <Alerts session={session} />;
}

function Alerts({ session }: { session: Session }) {
  const userId = session.user.id;
  const data = useAlertsData(userId);
  const deleteAlert = useDeleteAlert(userId);
  const { tier, tierReady } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const allowed = tierAllowsAlerts(tier) || isOperator;
  const locked = tierReady && !allowed;
  const cap = isOperator ? null : alertCapForTier(tier);
  const trial = useTrialAvailable(userId);
  const profile = useProfile(userId);

  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState(false);
  const [sheetCard, setSheetCard] = useState<{ card: AlertSheetCard; picked: boolean } | null>(null);
  const [lastAlert, setLastAlert] = useState<{ alert: AlertSubscription; row: AlertRow } | null>(null);

  const byId = useMemo(() => new Map(data.alerts.map((a) => [a.id, a])), [data.alerts]);
  // Recently hit first across both kinds: those are the ones to act on.
  const rows = useMemo(
    () =>
      [...data.singles, ...data.sealed].sort(
        (a, b) => (b.lastTriggeredAt ?? "").localeCompare(a.lastTriggeredAt ?? ""),
      ),
    [data.singles, data.sealed],
  );
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((r) => `${r.name} ${r.subtitle}`.toLowerCase().includes(q)) : rows;

  const count = data.alerts.length;
  const atCap = cap != null && count >= cap;
  const emailOff = profile.data?.notif_price_alerts === false;

  const remove = (row: AlertRow, alert: AlertSubscription) => {
    if (row.chips.length === 1) setLastAlert({ alert, row });
    else deleteAlert.mutate({ alertId: alert.id });
  };

  return (
    <Page
      hero={
        <Hero
          trail={<BackTrail crumbs={[{ label: "Home", to: "/" }]} />}
          title="Price alerts"
          sub={
            locked
              ? "Know the moment a card hits your price"
              : data.isLoading || !tierReady
                ? undefined
                : cap != null
                  ? `${count} of ${cap} used`
                  : `${count} ${count === 1 ? "alert" : "alerts"}`
          }
        >
          {locked ? (
            <Unlock nativeNote="Price alerts come with a paid plan." title="Never miss a price" trialAvailable={trial}>
              {purchasesAllowed()
                ? "Pick a card and a price. We’ll email you as soon as it gets there, up to 25 alerts at once."
                : undefined}
            </Unlock>
          ) : (
            tierReady && (
              <>
                <Btn variant="hero" disabled={atCap} onClick={() => setPicking(true)}>
                  New alert
                </Btn>
                {atCap && <p className="cx-hero-sub">Remove one to add another.</p>}
              </>
            )
          )}
        </Hero>
      }
    >
      {allowed && (
        <Note>
          {emailOff ? (
            <>
              Email alerts are turned off.{" "}
              <Link to="/settings" className="cx-link">
                Turn on
              </Link>
            </>
          ) : (
            <>
              We email <strong className="sd-wrap">{session.user.email ?? "your account address"}</strong>.{" "}
              <Link to="/settings" className="cx-link">
                Change
              </Link>
              <br />
              One email when a price is hit, then a 24-hour rest.
            </>
          )}
        </Note>
      )}

      {data.error ? (
        <ErrorState title="Your alerts didn’t load" onRetry={data.retry} />
      ) : data.isLoading ? (
        <SkeletonList count={4} />
      ) : rows.length === 0 ? (
        locked ? null : (
          <EmptyState title="No alerts yet">
            Pick a card or box and a price. We’ll email you when it gets there.
          </EmptyState>
        )
      ) : (
        <>
          {rows.length >= SEARCH_FROM && (
            <Field label="Search your alerts" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          )}
          <ul className="sd-alerts">
            {shown.map((row) => (
              <AlertItem
                key={row.cardId}
                row={row}
                alerts={byId}
                gradedCents={data.gradedCents}
                canAdd={allowed && !atCap}
                onAdd={() =>
                  setSheetCard({ card: { id: row.cardId, name: row.name, image_url: row.imageUrl }, picked: false })
                }
                onRemove={(a) => remove(row, a)}
              />
            ))}
          </ul>
          {shown.length === 0 && <p className="cx-sub">No alerts match “{query.trim()}”.</p>}
        </>
      )}

      {locked && <WishlistShelf userId={userId} />}

      <CardPicker
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(card) => {
          setPicking(false);
          setSheetCard({ card, picked: true });
        }}
      />
      {sheetCard && (
        <AlertSheet
          card={sheetCard.card}
          open
          onClose={() => setSheetCard(null)}
          onChangeCard={
            sheetCard.picked
              ? () => {
                  setSheetCard(null);
                  setPicking(true);
                }
              : undefined
          }
        />
      )}
      <ConfirmSheet
        open={lastAlert != null}
        title={`Remove your last alert on this ${lastAlert?.row.isSealed ? "box" : "card"}?`}
        body={
          lastAlert && (
            <>
              {lastAlert.row.name}: {alertLabel(lastAlert.alert)}. It leaves this list. You can add a new one any time.
            </>
          )
        }
        confirmLabel="Remove alert"
        cancelLabel="Keep it"
        busy={deleteAlert.isPending}
        onConfirm={() =>
          deleteAlert.mutate({ alertId: lastAlert!.alert.id }, { onSettled: () => setLastAlert(null) })
        }
        onClose={() => setLastAlert(null)}
      />
    </Page>
  );
}

function AlertItem({
  row,
  alerts,
  gradedCents,
  canAdd,
  onAdd,
  onRemove,
}: {
  row: AlertRow;
  alerts: ReadonlyMap<string, AlertSubscription>;
  gradedCents: ReadonlyMap<string, number>;
  canAdd: boolean;
  onAdd: () => void;
  onRemove: (alert: AlertSubscription) => void;
}) {
  const mine = row.chips.map((c) => alerts.get(c.id)).filter((a): a is AlertSubscription => a != null);
  const priced = mine.filter((a) => a.alert_kind !== "hot_mover_enter");
  const versions = new Set(priced.map((a) => (a.grading_company ? `${a.grading_company} ${a.grade}` : a.card_type)));
  const only = versions.size === 1 ? [...versions][0] : null;
  const graded = priced.length > 0 && only != null && priced[0].grading_company != null;
  const priceCents = graded
    ? (gradedCents.get(gradedKey(row.cardId, priced[0].grading_company!, priced[0].grade!)) ?? null)
    : row.currentPriceCents;
  const sub = row.isSealed
    ? row.subtitle
    : graded
      ? `Graded, ${only}`
      : (only ?? row.subtitle);

  // Sources are explained on the card page. Here only an estimate says so (an
  // asking figure must never read as sold), and a figure that looks wrong.
  const comp = !graded && row.source != null && row.sampleSize !== 0;
  const flagged =
    comp &&
    soldCompFlaggedForFinish(
      row.currentPriceCents,
      row.primaryFinish,
      { tcgplayer_price_cents: row.tcgBaselineCents },
      { source: row.source, sampleSize: row.sampleSize },
    );
  const note = flagged ? "Looks off" : comp && !isRealSoldSource(row.source) ? "Estimate" : null;

  const thresholds = graded ? [] : priced.map((a) => a.threshold_cents).filter((t): t is number => t != null);
  const Art = row.isSealed ? BoxArt : CardArt;
  const hits = mine.filter((a) => a.last_triggered_at != null);

  return (
    <li className="sd-alert">
      <Link to={`/card/${row.cardId}`} className="sd-alert-art" tabIndex={-1} aria-hidden="true">
        <Art imageUrl={row.imageUrl} name={row.name} seed={row.cardId} />
      </Link>
      <div className="sd-alert-main">
        <div className="sd-alert-top">
          <div className="sd-alert-id">
            <Link to={`/card/${row.cardId}`} className="sd-alert-name">
              {row.name}
            </Link>
            <span className="cx-row-sub">{sub}</span>
          </div>
          <div className="sd-alert-price">
            <span className="cx-row-title">{priceCents != null ? fmtCents(priceCents) : "No price yet"}</span>
            {note && (
              <span className="cx-row-sub" title={flagged ? SOLD_COMP_FLAGGED_TITLE : undefined}>
                {note}
              </span>
            )}
            {!graded && <Delta cents={row.deltaCents || null} short />}
          </div>
        </div>
        <div className="sd-alert-mid">
          {!graded && <AlertSparkline values={row.seriesValues} thresholds={thresholds} width={120} height={34} />}
          {canAdd && (
            <button type="button" className="cx-link sd-tap sd-alert-add" aria-label={`Add an alert for ${row.name}`} onClick={onAdd}>
              Add
            </button>
          )}
        </div>
        <div className="cx-chips">
          {mine.map((a) => {
            const label =
              versions.size > 1 && a.alert_kind !== "hot_mover_enter" && a.grading_company == null
                ? `${a.card_type}: ${alertLabel(a)}`
                : alertLabel(a);
            return (
              <Chip key={a.id} onRemove={() => onRemove(a)} removeLabel={`Remove alert: ${label}`}>
                {label}
              </Chip>
            );
          })}
        </div>
        {hits.map((a) => (
          <p key={a.id} className="sd-hit">
            {a.threshold_cents != null ? `Hit ${fmtCents(a.threshold_cents)}` : "Joined the 24 biggest card movers"}{" "}
            on {shortDate(a.last_triggered_at!)}
          </p>
        ))}
      </div>
    </li>
  );
}

/** Search the whole catalog, owned or not, to choose what the alert is for. */
function CardPicker({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (card: AlertSheetCard) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="New alert" sub="Which card or box?">
      <PickerBody onPick={onPick} />
    </Sheet>
  );
}

const NOTHING_OWNED: ReadonlySet<string> = new Set();

function PickerBody({ onPick }: { onPick: (card: AlertSheetCard) => void }) {
  const [query, setQuery] = useState("");
  const { candidates, isSearching } = useQuickAddSearch(query, NOTHING_OWNED, false);
  return (
    <>
      <Field
        label="Search cards and boxes"
        type="search"
        autoComplete="off"
        data-autofocus=""
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {query.trim().length < QUICK_ADD_MIN_CHARS ? (
        <p className="cx-hint">Type at least {QUICK_ADD_MIN_CHARS} letters.</p>
      ) : candidates.length === 0 ? (
        <p className="cx-hint" role="status">
          {isSearching ? "Searching…" : "No match for that one."}
        </p>
      ) : (
        candidates.map((c) => {
          const Art = c.isSealed ? BoxArt : CardArt;
          const name = stripTrailingCardNumber(c.name, c.cardNumber);
          return (
            <ListRow
              key={c.id}
              media={
                <span className="sd-pick-art">
                  <Art imageUrl={c.imageUrl} name={name} seed={c.id} />
                </span>
              }
              title={name}
              sub={[c.cardSet, c.cardNumber].filter(Boolean).join(", ")}
              right={c.priceCents != null ? fmtCents(c.priceCents) : undefined}
              onClick={() => onPick({ id: c.id, name: c.name, image_url: c.imageUrl, card_set: c.cardSet })}
            />
          );
        })
      )}
    </>
  );
}

/** A free account's wishlist, as something worth watching. */
function WishlistShelf({ userId }: { userId: string }) {
  const data = useWishlistData(userId);
  const rows = [...data.singles, ...data.sealed];
  if (rows.length === 0) return null;
  return (
    <Shelf
      title="From your wishlist"
      sub={purchasesAllowed() ? "You could be watching these" : "Still saved, with today’s prices"}
    >
      {rows.map((r) => {
        const Tile = r.isSealed ? BoxTile : CardTile;
        return (
          <Tile
            key={r.cardId}
            name={r.name}
            imageUrl={r.imageUrl}
            seed={r.cardId}
            to={`/card/${r.cardId}`}
            price={r.currentPriceCents != null ? fmtCents(r.currentPriceCents) : undefined}
          />
        );
      })}
    </Shelf>
  );
}
