import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabaseClient";
import { Btn, CardArt, Checkbox, Chip, ChipRow, Field, Segmented, Sheet, SkeletonList, Unlock, ErrorState } from "../ui";
import { useCreateAlert, useDeleteAlert, useUserAlerts, type AlertSubscription } from "../useAlerts";
import { useSubscriptionTier } from "../useSubscriptionTier";
import { useIsOperator } from "../useIsOperator";
import { alertCapForTier, tierAllowsAlerts } from "../tierConfig";
import { useActiveCollection } from "../activeCollection";
import { useCollectionCapabilities } from "../useCollectionCapabilities";
import { collectionWriteGate } from "../collectionWriteGate";
import { signInPath } from "../authRedirect";
import { purchasesAllowed } from "../nativePlatform";
import { fmtCents } from "../priceFormat";
import { tcgplayerActiveFinishes, type TcgFinish } from "../tcgFinishScope";
import { stripTrailingCardNumber, tcgcsvPricesForFinish, tcgPrimaryCents } from "../catalogTile";
import { inLaunchWeek, priceDiscoveryPhase } from "../priceDiscovery";
import { isSingleCard } from "../catalogKind";
import { isRealSoldSource } from "../soldCompSource";
import {
  GRADED_SUMMARY_SELECT,
  gradedDisplayPriceCents,
  sortGradedSummaries,
  type GradedSummaryRow,
} from "../gradedSummaries";
import { useAlertCardData } from "./useAlertCardData";
import { costBasisKey } from "./useAlertsData";
import { alertLabel, friendlyAlertError, priceSuggestions, seriesValuesFor } from "./alertsModel";
import { useSessionUser } from "./useSessionUser";
import { useTrialAvailable } from "./useTrialAvailable";
import "../alerts.css";

/** Shown while the card is in presale or launch week: the evaluators pause until day 8. */
export const ALERT_LAUNCH_WEEK_HINT = "Alerts for this card start after its launch week (day 8).";

/** Grades offered before "More grades". */
const GRADES_SHOWN = 2;

export type AlertSheetCard = {
  id: string;
  name: string;
  image_url?: string | null;
  card_set?: string | null;
};

type Props = {
  card: AlertSheetCard;
  open: boolean;
  onClose: () => void;
  /** Shows "Change" beside the card (the alerts page, where a card is picked first). */
  onChangeCard?: () => void;
};

/**
 * Make, see and remove price alerts for one card or box. Self-contained: it reads
 * the session, plan, prices and existing alerts itself.
 */
export function AlertSheet({ card, open, onClose, onChangeCard }: Props) {
  return (
    <Sheet open={open} onClose={onClose} title="New alert">
      <AlertSheetBody card={card} onClose={onClose} onChangeCard={onChangeCard} />
    </Sheet>
  );
}

type CardRow = {
  card_number: string | null;
  card_set: string | null;
  rarity: string | null;
  image_url: string | null;
  tcgplayer_price_cents: number | null;
  tcgplayer_prices_by_finish: Record<string, unknown> | null;
  set_release_date: string | null;
};

function AlertSheetBody({ card, onClose, onChangeCard }: Omit<Props, "open">) {
  const location = useLocation();
  const { user, ready } = useSessionUser();
  const userId = user?.id;
  const { tier, tierReady } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const trial = useTrialAvailable(userId);
  const allowed = tierAllowsAlerts(tier) || isOperator;

  const head = (set: string | null | undefined, image: string | null | undefined, number?: string | null) => {
    const name = stripTrailingCardNumber(card.name, number);
    return (
      <div className="sd-sheet-card">
        <span className="sd-sheet-art">
          <CardArt imageUrl={image} name={name} seed={card.id} />
        </span>
        <span className="cx-row-main">
          <span className="cx-row-title">{name}</span>
          {set && <span className="cx-row-sub">{set}</span>}
        </span>
        {onChangeCard && (
          <button type="button" className="cx-link sd-tap" onClick={onChangeCard}>
            Change
          </button>
        )}
      </div>
    );
  };

  if (!ready || (userId && !tierReady)) {
    return (
      <>
        {head(card.card_set, card.image_url)}
        <SkeletonList count={3} />
      </>
    );
  }
  if (!userId) {
    return (
      <>
        {head(card.card_set, card.image_url)}
        <p className="cx-sub">Sign in to set price alerts.</p>
        <Btn block to={signInPath(location.pathname + location.search)}>
          Sign in
        </Btn>
      </>
    );
  }
  return (
    <AlertForm
      card={card}
      userId={userId}
      head={head}
      allowed={allowed}
      cap={isOperator ? null : alertCapForTier(tier)}
      tier={tier}
      isOperator={isOperator}
      trial={trial}
      onClose={onClose}
    />
  );
}

function AlertForm({
  card,
  userId,
  head,
  allowed,
  cap,
  tier,
  isOperator,
  trial,
  onClose,
}: {
  card: AlertSheetCard;
  userId: string;
  head: (set: string | null | undefined, image: string | null | undefined, number?: string | null) => React.ReactNode;
  allowed: boolean;
  cap: number | null;
  tier: ReturnType<typeof useSubscriptionTier>["tier"];
  isOperator: boolean;
  trial: boolean;
  onClose: () => void;
}) {
  const alerts = useUserAlerts(userId);
  const createAlert = useCreateAlert(userId);
  const deleteAlert = useDeleteAlert(userId);
  const active = useActiveCollection(userId);
  const caps = useCollectionCapabilities(active.collection, tier, isOperator);
  const gate = collectionWriteGate(caps, caps.canWriteAlerts, active.collection?.name);
  const data = useAlertCardData(userId, [card.id]);

  const cardQuery = useQuery({
    queryKey: ["alert-sheet-card", card.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pokemon_card_images")
        .select("card_number, card_set, rarity, image_url, tcgplayer_price_cents, tcgplayer_prices_by_finish, set_release_date")
        .eq("id", card.id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data as CardRow | null;
    },
  });

  // Graded prices are paid-only (RLS), and only a grade with data can fire.
  const gradedQuery = useQuery({
    queryKey: ["alert-sheet-graded", card.id],
    enabled: allowed,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("graded_card_sold_summaries")
        .select(GRADED_SUMMARY_SELECT)
        .eq("pokemon_card_image_id", card.id);
      if (error) throw new Error(error.message);
      return sortGradedSummaries((data ?? []) as GradedSummaryRow[]);
    },
  });

  const [choice, setChoice] = useState<string | null>(null);
  const [allGrades, setAllGrades] = useState(false);
  const [side, setSide] = useState<"down" | "up">("down");
  const [unit, setUnit] = useState<"dollar" | "percent">("dollar");
  const [value, setValue] = useState("");
  const [movers, setMovers] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const row = cardQuery.data ?? null;
  const top = head(row?.card_set ?? card.card_set, row?.image_url ?? card.image_url, row?.card_number);

  if (cardQuery.isError || alerts.isError) {
    return (
      <>
        {top}
        <ErrorState
          title="This didn’t load"
          onRetry={() => {
            void cardQuery.refetch();
            void alerts.refetch();
          }}
        />
      </>
    );
  }
  if (cardQuery.isPending || alerts.isPending) {
    return (
      <>
        {top}
        <SkeletonList count={3} />
      </>
    );
  }

  const all = alerts.data ?? [];
  const mine = all.filter((a) => a.pokemon_card_image_id === card.id);
  const atCap = cap != null && all.length >= cap;
  const hasMovers = mine.some((a) => a.alert_kind === "hot_mover_enter");

  const sealed = row ? !isSingleCard(row) : false;
  const activeFinishes = row && !sealed ? tcgplayerActiveFinishes(row) : [];
  const finishes: string[] = activeFinishes.length > 0 ? activeFinishes : ["Normal"];
  const grades = (gradedQuery.data ?? []).map((g) => ({
    key: `graded::${g.grading_company}::${g.grade}`,
    label: `${g.grading_company} ${g.grade}`,
    row: g,
  }));
  const picked = choice ?? finishes[0];
  const grade = grades.find((g) => g.key === picked);

  const tcgCents = grade
    ? null
    : (tcgPrimaryCents(tcgcsvPricesForFinish(row?.tcgplayer_prices_by_finish ?? null, picked as TcgFinish)) ??
      row?.tcgplayer_price_cents ??
      null);
  const comp = data.soldByKey.get(`${card.id}::${picked}`);
  const soldCents = grade
    ? gradedDisplayPriceCents(grade.row)
    : comp && isRealSoldSource(comp.source)
      ? comp.averagePriceCents
      : null;
  const nowCents = soldCents ?? tcgCents;
  const percent = unit === "percent" && !grade;
  const amount = parseFloat(value);
  // A percent is a one-off snapshot of today's TCGplayer price; the alert stores dollars.
  const targetCents =
    !(amount > 0)
      ? null
      : percent
        ? tcgCents == null
          ? null
          : Math.round(tcgCents * (1 + ((side === "down" ? -1 : 1) * amount) / 100))
        : Math.round(amount * 100);

  let hint: string | undefined;
  if (percent) {
    hint =
      tcgCents == null
        ? "There’s no TCGplayer price to work from."
        : targetCents != null && targetCents > 0
          ? `TCGplayer has it at ${fmtCents(tcgCents)} now, so we’ll use ${fmtCents(targetCents)}.`
          : `TCGplayer has it at ${fmtCents(tcgCents)} now.`;
  } else if (nowCents != null) {
    const lead = soldCents != null ? `It’s selling for ${fmtCents(soldCents)} now` : `TCGplayer has it at ${fmtCents(nowCents)} now`;
    const diff = targetCents != null && nowCents > 0 ? Math.round(((targetCents - nowCents) / nowCents) * 100) : 0;
    hint = diff === 0 ? `${lead}.` : `${lead}, so that’s ${Math.abs(diff)}% ${diff < 0 ? "less" : "more"}.`;
  }

  const suggestions =
    grade || percent
      ? []
      : priceSuggestions(side, seriesValuesFor(data.history, card.id, picked), data.costBasisByKey.get(costBasisKey(card.id, picked)) ?? null);

  const releasePaused = inLaunchWeek(priceDiscoveryPhase(row?.set_release_date ?? null, sealed));
  // Room for both only when the cap allows two more.
  const offerMovers = !hasMovers && (cap == null || cap - all.length > 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (percent && tcgCents == null) return setError("There’s no TCGplayer price to work from.");
    if (value.trim() === "" && !movers) return setError("Enter a price.");
    if (value.trim() !== "" && !(amount > 0)) return setError(percent ? "Enter a percent above 0." : "Enter a price above $0.");
    if (targetCents != null && targetCents <= 0) return setError("That drop would go to $0. Try a smaller percent.");
    setError(null);
    try {
      if (targetCents != null) {
        await createAlert.mutateAsync({
          cardId: card.id,
          cardType: grade ? "Normal" : picked,
          alertKind: grade
            ? side === "up" ? "graded_sold_above" : "graded_sold_below"
            : side === "up" ? "sold_above" : "sold_below",
          thresholdCents: targetCents,
          gradingCompany: grade?.row.grading_company,
          grade: grade?.row.grade,
        });
      }
      if (movers && offerMovers) {
        await createAlert.mutateAsync({ cardId: card.id, cardType: "Normal", alertKind: "hot_mover_enter" });
      }
      onClose();
    } catch (err) {
      setError(friendlyAlertError(err instanceof Error ? err.message : "That didn’t save. Try again."));
    }
  };

  const existing = mine.length > 0 && (
    <div className="sd-sheet-mine">
      <h3 className="sd-label">Your alerts for this card</h3>
      <ChipRow label="Your alerts for this card">
        {mine.map((a: AlertSubscription) => (
          <Chip
            key={a.id}
            removeLabel={`Remove alert: ${alertLabel(a)}`}
            onRemove={() => deleteAlert.mutate({ alertId: a.id })}
          >
            {alertLabel(a)}
          </Chip>
        ))}
      </ChipRow>
    </div>
  );

  if (!allowed) {
    return (
      <>
        {top}
        {existing}
        <Unlock nativeNote="Price alerts come with a paid plan." title="Never miss a price" trialAvailable={trial}>
          {purchasesAllowed()
            ? "Pick a card and a price. We’ll email you as soon as it gets there, up to 25 alerts at once."
            : undefined}
        </Unlock>
      </>
    );
  }

  return (
    <>
      {top}
      {existing}
      {gate.blocked ? (
        <p className="cx-sub" role="status">
          {gate.note ?? "This collection is read-only, so new alerts are paused here."} Switch collections in the header
          to add one.
        </p>
      ) : atCap ? (
        <p className="cx-sub" role="status">
          You’ve used all {cap} alerts.{" "}
          <Link to="/alerts" className="cx-link" onClick={onClose}>
            Manage alerts
          </Link>
          {purchasesAllowed() && (
            <>
              {" or "}
              <Link to="/settings#set-sec-plan" className="cx-link">
                upgrade
              </Link>{" "}
              for more
            </>
          )}
          .
        </p>
      ) : (
        <form onSubmit={submit} noValidate>
          {finishes.length + grades.length > 1 && (
            <>
              <h3 className="sd-label">Which one?</h3>
              <ChipRow label="Which one?">
                {finishes.map((f) => (
                  <Chip key={f} pressed={picked === f} onClick={() => setChoice(f)}>
                    {f}
                  </Chip>
                ))}
                {(allGrades ? grades : grades.slice(0, GRADES_SHOWN)).map((g) => (
                  <Chip
                    key={g.key}
                    pressed={picked === g.key}
                    onClick={() => {
                      setChoice(g.key);
                      setUnit("dollar");
                    }}
                  >
                    {g.label}
                  </Chip>
                ))}
                {!allGrades && grades.length > GRADES_SHOWN && (
                  <Chip onClick={() => setAllGrades(true)}>More grades</Chip>
                )}
              </ChipRow>
            </>
          )}
          <h3 className="sd-label">Email me when it</h3>
          <Segmented
            label="Email me when it"
            value={side}
            onChange={setSide}
            options={[
              { value: "down", label: "Drops to" },
              { value: "up", label: "Rises to" },
            ]}
          />
          <div className="sd-price-row">
            <Field
              label={percent ? (side === "down" ? "Drop" : "Rise") : "Price"}
              prefix={percent ? undefined : "$"}
              suffix={percent ? "%" : undefined}
              inputMode="decimal"
              autoComplete="off"
              placeholder={percent ? "10" : nowCents != null ? (nowCents / 100).toFixed(2) : undefined}
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/[^0-9.]/g, ""))}
            />
            {!grade && (
              <Segmented
                label="Price as"
                value={unit}
                onChange={(u) => {
                  setUnit(u);
                  setValue("");
                }}
                options={[
                  { value: "dollar", label: "$" },
                  { value: "percent", label: "%" },
                ]}
              />
            )}
          </div>
          {hint && <p className="cx-hint">{hint}</p>}
          {suggestions.length > 0 && (
            <ChipRow label="Suggested prices">
              {suggestions.map((s) => (
                <Chip key={s.label} onClick={() => setValue((s.cents / 100).toFixed(2))}>
                  {s.label} {fmtCents(s.cents)}
                </Chip>
              ))}
            </ChipRow>
          )}
          {offerMovers && (
            <Checkbox checked={movers} onChange={setMovers}>
              Also tell me if it joins the 24 biggest card movers
            </Checkbox>
          )}
          {releasePaused && (
            <p className="cx-hint" role="note">
              {ALERT_LAUNCH_WEEK_HINT}
            </p>
          )}
          {error && (
            <p className="cx-error" role="alert">
              {error}
            </p>
          )}
          <Btn type="submit" block busy={createAlert.isPending}>
            {createAlert.isPending ? "Saving…" : "Save alert"}
          </Btn>
        </form>
      )}
    </>
  );
}
