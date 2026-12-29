import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { useActiveCollection, type CollectionTarget } from "../activeCollection";
import { collectionKey, useCollectionAdjust, useCollectionQuantities } from "../useCollection";
import {
  gradedKey,
  parseGradedKey,
  useGradedCollectionAdjust,
  useGradedCollectionQuantities,
} from "../useGradedCollection";
import {
  addCollectionLot,
  collectionLotsQuery,
  useQuickAdjustLot,
  useReduceLotQuantity,
  type CollectionLot,
} from "../useCollectionLots";
import { useCollectionCapabilities } from "../useCollectionCapabilities";
import { collectionWriteGate } from "../collectionWriteGate";
import { collectionStepperFinishes } from "../tcgFinishScope";
import { useSubscriptionTier } from "../useSubscriptionTier";
import { SignInSheet } from "../SignInPrompt";
import { supabase } from "../supabaseClient";
import { useToast } from "../toast";
import { DetailsSheet, GradedSheet, VersionSheet, cardTitle, type NewCopies } from "./AddSheets";
import { RemoveCopySheet } from "./CopySheets";
import { copyLabel, isGraded, pickCopyToRemove, type CopyKind } from "./copies";
import { clearPendingAdd, savePendingAdd, takePendingAdd, type PendingAdd } from "./pendingAdd";

/**
 * The one way to add a card or a box, from any page. Mounted once in App, so
 * every page behaves the same: signed out asks to sign in, one version adds
 * straight away, several versions ask which one, and an archived binder refuses.
 */

/** What a caller must know about a card. Every catalog row already has these. */
export type AddCardTarget = {
  id: string;
  name: string;
  image_url?: string | null;
  card_set?: string | null;
  card_number?: string | null;
  rarity?: string | null;
  /** Leave out when the caller's row doesn't have it: it is looked up before adding. */
  tcgplayer_prices_by_finish?: Record<string, unknown> | null;
  tcgplayer_price_cents?: number | null;
};

export type AddCardApi = {
  /**
   * Handle a tap on "+". Opens a sheet when a choice is needed. Pass `finish`
   * when the version is already picked (the card page).
   */
  openAdd: (card: AddCardTarget, finish?: string) => void;
  /**
   * Take one copy away: the "−" of a stepper. Asks first when the copy has a
   * price saved. `kind` defaults to the card's first version.
   */
  removeOne: (card: AddCardTarget, kind?: CopyKind) => void;
  /** The sheet with a "− 2 +" per version, for a "−" that could mean several. */
  openVersions: (card: AddCardTarget) => void;
  /** Add one graded copy of a known grade (a stepper on that grade). */
  addGraded: (card: AddCardTarget, grade: { company: string; grade: string }) => void;
  /** The sheet with version, count, price paid and date. */
  openDetails: (card: AddCardTarget, finish?: string) => void;
  /** The sheet for a graded copy. */
  openGraded: (card: AddCardTarget, grade?: { company: string; grade: string }) => void;
  /** Copies owned in the active binder: every version plus graded. */
  quantityOf: (cardId: string) => number;
  /** False while an archived binder is active: hide the + buttons. */
  canAdd: boolean;
};

const AddCardContext = createContext<AddCardApi | null>(null);

const nothing = () => {};
/** Inert outside the provider (isolated component tests), so tiles still render. */
const INERT: AddCardApi = {
  openAdd: nothing,
  removeOne: nothing,
  openVersions: nothing,
  addGraded: nothing,
  openDetails: nothing,
  openGraded: nothing,
  quantityOf: () => 0,
  canAdd: true,
};

export function useAddCard(): AddCardApi {
  return useContext(AddCardContext) ?? INERT;
}

type OpenSheet =
  | { is: "signin"; want: PendingAdd }
  | { is: "versions"; card: AddCardTarget }
  | { is: "details"; card: AddCardTarget; finish?: string }
  | { is: "graded"; card: AddCardTarget; grade?: { company: string; grade: string } }
  | { is: "remove"; card: AddCardTarget; lot: CollectionLot; owned: number };

const VERSION_COLUMNS =
  "id, name, image_url, card_set, card_number, rarity, tcgplayer_prices_by_finish, tcgplayer_price_cents";

/** Without its prices per version, a holo-only card would be saved as "Normal". */
async function withVersions(card: AddCardTarget): Promise<AddCardTarget> {
  if (card.tcgplayer_prices_by_finish !== undefined) return card;
  const { data, error } = await supabase
    .from("pokemon_card_images")
    .select(VERSION_COLUMNS)
    .eq("id", card.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? (data as AddCardTarget) : { ...card, tcgplayer_prices_by_finish: null };
}

const isAuthPage = (path: string) => path === "/auth" || path === "/reset-password";

export function AddCardProvider({
  session,
  children,
}: {
  session: Session | null;
  children: ReactNode;
}) {
  const userId = session?.user?.id;
  const qc = useQueryClient();
  const active = useActiveCollection(userId);
  const { tier } = useSubscriptionTier(userId);
  const caps = useCollectionCapabilities(active.collection, tier, false);
  const gate = collectionWriteGate(caps, caps.canWriteCards, active.collection?.name);
  const raw = useCollectionQuantities(userId, active.collectionId);
  const graded = useGradedCollectionQuantities(userId, active.collectionId);
  const quickAdd = useQuickAdjustLot(userId, "", active);
  const reduceLot = useReduceLotQuantity(userId, "", active);
  const adjustRaw = useCollectionAdjust(userId, active);
  const adjustGraded = useGradedCollectionAdjust(userId, active);
  const { addToast } = useToast();
  const { pathname } = useLocation();
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const close = useCallback(() => setSheet(null), []);

  const canSavePrice = active.binderId == null;
  const place = active.isPersonal ? "My Collection" : (active.collection?.name ?? "this binder");

  const totals = useMemo(() => {
    const out = new Map<string, number>();
    const bump = (id: string, n: number) => out.set(id, (out.get(id) ?? 0) + n);
    for (const [key, n] of Object.entries(raw.data ?? {})) bump(key.split("::")[0], n);
    for (const [key, n] of Object.entries(graded.data ?? {})) {
      const id = parseGradedKey(key)?.cardId;
      if (id) bump(id, n);
    }
    return out;
  }, [raw.data, graded.data]);

  const ownedOf = (cardId: string, kind: CopyKind) =>
    isGraded(kind)
      ? (graded.data?.[gradedKey(cardId, kind.company, kind.grade)] ?? 0)
      : (raw.data?.[collectionKey(cardId, kind.finish)] ?? 0);

  // Writes still on their way. Taking a copy away waits for them, so it never
  // works from a list that is missing the copy just added.
  const inFlight = useRef<Promise<unknown>>(Promise.resolve());
  const track = <T,>(p: Promise<T>): Promise<T> => {
    inFlight.current = Promise.allSettled([inFlight.current, p]);
    return p;
  };

  /** True when a write can go ahead; otherwise says why not. */
  const allowed = (want: PendingAdd): boolean => {
    if (!userId) {
      setSheet({ is: "signin", want });
      return false;
    }
    if (gate.blocked) {
      if (gate.note) addToast(gate.note);
      return false;
    }
    return true;
  };

  const changeByOne = (cardId: string, kind: CopyKind, delta: 1 | -1, target?: CollectionTarget) =>
    quickAdd.mutateAsync({
      cardId,
      // A graded row's version is a placeholder the database ignores.
      cardType: isGraded(kind) ? "Normal" : kind.finish,
      delta,
      ...(isGraded(kind) ? { gradingCompany: kind.company, grade: kind.grade } : {}),
      ...(target ? { target } : {}),
    });

  const addOne = async (card: AddCardTarget, kind: CopyKind, say: boolean) => {
    const name = cardTitle(card);
    const target = { collectionId: active.collectionId, binderId: active.binderId };
    try {
      await track(changeByOne(card.id, kind, 1));
    } catch {
      addToast(`${name} wasn’t added. Try again.`);
      return;
    }
    if (!say) return;
    const what = isGraded(kind) || collectionStepperFinishes(card).length > 1
      ? `${name}, ${copyLabel(kind)},`
      : name;
    addToast(`${what} added to ${place}`, {
      label: "Undo",
      onClick: () =>
        void track(changeByOne(card.id, kind, -1, target)).then(
          () => addToast(`${name} taken out again`),
          () => addToast(`${name} is still in ${place}. Try again.`),
        ),
    });
  };

  const openAdd = async (card: AddCardTarget, finish?: string) => {
    if (!allowed({ card, kind: "add", finish })) return;
    let full: AddCardTarget;
    try {
      full = await withVersions(card);
    } catch {
      addToast(`${cardTitle(card)} wasn’t added. Try again.`);
      return;
    }
    const finishes: string[] = collectionStepperFinishes(full);
    if (finish) await addOne(full, { finish }, true);
    else if (finishes.length > 1) setSheet({ is: "versions", card: full });
    else await addOne(full, { finish: finishes[0] }, true);
  };

  const openForm = async (card: AddCardTarget, next: (full: AddCardTarget) => OpenSheet) => {
    try {
      setSheet(next(await withVersions(card)));
    } catch {
      addToast("That didn’t open. Try again.");
    }
  };

  const removeOne = async (card: AddCardTarget, wanted?: CopyKind) => {
    if (!allowed({ card, kind: "add" })) return;
    const before = inFlight.current;
    const work = (async () => {
      await before;
      const kind = wanted ?? { finish: collectionStepperFinishes(await withVersions(card))[0] };
      const owned = latest.current.ownedOf(card.id, kind);
      // Another binder only keeps counts.
      const lots = active.isPersonal
        ? await qc.fetchQuery(collectionLotsQuery(userId, card.id, active.collectionId))
        : [];
      const pick = pickCopyToRemove(lots, owned, kind);
      if (pick?.from === "ask") {
        setSheet({ is: "remove", card, lot: pick.lot, owned });
      } else if (pick?.from === "lot") {
        await reduceLot.mutateAsync({ id: pick.lot.id, amount: 1, cardId: card.id });
      } else if (pick?.from === "count") {
        await (isGraded(kind)
          ? adjustGraded.mutateAsync({ cardId: card.id, ...kind, delta: -1 })
          : adjustRaw.mutateAsync({ cardId: card.id, cardType: kind.finish, delta: -1 }));
      }
    })();
    try {
      await track(work);
    } catch {
      addToast(`${cardTitle(card)} wasn’t changed. Try again.`);
    }
  };

  const saveCopies = async (card: AddCardTarget, copies: NewCopies) => {
    const { kind, quantity, paid } = copies;
    const by = isGraded(kind) ? { grading_company: kind.company, grade: kind.grade } : {};
    if (paid) {
      await track(
        addCollectionLot(
          userId ?? "",
          card.id,
          {
            card_type: isGraded(kind) ? "Normal" : kind.finish,
            quantity,
            price_cents: paid.cents,
            acquired_at: paid.day,
            ...by,
          },
          active,
        ),
      );
      void qc.invalidateQueries({ queryKey: collectionLotsQuery(userId, card.id, active.collectionId).queryKey });
      void raw.refetch();
      void graded.refetch();
    } else if (isGraded(kind)) {
      await track(adjustGraded.mutateAsync({ cardId: card.id, ...kind, delta: quantity }));
    } else {
      await track(adjustRaw.mutateAsync({ cardId: card.id, cardType: kind.finish, delta: quantity }));
    }
    close();
    const name = cardTitle(card);
    addToast(
      quantity > 1
        ? `${quantity} copies of ${name} added to ${place}`
        : `${name}${isGraded(kind) ? `, ${copyLabel(kind)},` : ""} added to ${place}`,
    );
  };

  // The functions above read this render's state. Handing out stable wrappers
  // keeps every tile in the app from re-rendering when a count changes.
  const fns = { openAdd, removeOne, openForm, allowed, addOne, ownedOf };
  const latest = useRef(fns);
  useLayoutEffect(() => {
    latest.current = fns;
  });

  // Going back must not leave a sheet over the page before.
  useEffect(() => setSheet(null), [pathname]);

  // Back from signing up or in: add the card they asked for, once.
  const ready = Boolean(userId) && !active.isResolving && !isAuthPage(pathname);
  useEffect(() => {
    if (!ready) return;
    const want = takePendingAdd();
    if (!want) return;
    if (want.kind === "add") void latest.current.openAdd(want.card, want.finish);
    else if (latest.current.allowed(want)) {
      void latest.current.openForm(want.card, (card) =>
        want.kind === "graded" ? { is: "graded", card } : { is: "details", card, finish: want.finish },
      );
    }
  }, [ready]);
  // Left the sign-in pages without an account: they changed their mind, and the
  // next person to sign in here must not get the card.
  useEffect(() => {
    if (!userId && !isAuthPage(pathname)) clearPendingAdd();
  }, [userId, pathname]);

  const canAdd = !gate.blocked;
  const api = useMemo<AddCardApi>(
    () => ({
      openAdd: (card, finish) => void latest.current.openAdd(card, finish),
      removeOne: (card, kind) => void latest.current.removeOne(card, kind),
      openVersions: (card) => {
        if (latest.current.allowed({ card, kind: "add" })) {
          void latest.current.openForm(card, (full) => ({ is: "versions", card: full }));
        }
      },
      addGraded: (card, grade) => {
        if (latest.current.allowed({ card, kind: "graded" })) void latest.current.addOne(card, grade, true);
      },
      openDetails: (card, finish) => {
        if (latest.current.allowed({ card, kind: "details", finish })) {
          void latest.current.openForm(card, (full) => ({ is: "details", card: full, finish }));
        }
      },
      openGraded: (card, grade) => {
        if (latest.current.allowed({ card, kind: "graded" })) {
          void latest.current.openForm(card, (full) => ({ is: "graded", card: full, grade }));
        }
      },
      quantityOf: (id) => totals.get(id) ?? 0,
      canAdd,
    }),
    [totals, canAdd],
  );

  return (
    <AddCardContext.Provider value={api}>
      {children}
      <SignInSheet
        open={sheet?.is === "signin"}
        onClose={close}
        title="Save it to your collection"
        onLeave={() => sheet?.is === "signin" && savePendingAdd(sheet.want)}
      >
        {sheet?.is === "signin" &&
          `Make a free account and we’ll add ${cardTitle(sheet.want.card)} for you.`}
      </SignInSheet>
      {sheet?.is === "versions" && (
        <VersionSheet
          card={sheet.card}
          quantityOf={(finish) => ownedOf(sheet.card.id, { finish })}
          onAdd={(finish) => void addOne(sheet.card, { finish }, false)}
          onRemove={(finish) => void removeOne(sheet.card, { finish })}
          onDetails={canSavePrice ? () => setSheet({ is: "details", card: sheet.card }) : undefined}
          onGraded={() => setSheet({ is: "graded", card: sheet.card })}
          onClose={close}
        />
      )}
      {sheet?.is === "details" && (
        <DetailsSheet
          card={sheet.card}
          initialFinish={sheet.finish}
          canSavePrice={canSavePrice}
          place={place}
          onSave={(copies) => saveCopies(sheet.card, copies)}
          onClose={close}
        />
      )}
      {sheet?.is === "graded" && (
        <GradedSheet
          card={sheet.card}
          initial={sheet.grade}
          canSavePrice={canSavePrice}
          onSave={(copies) => saveCopies(sheet.card, copies)}
          onClose={close}
        />
      )}
      {sheet?.is === "remove" && (
        <RemoveCopySheet
          name={cardTitle(sheet.card)}
          lot={sheet.lot}
          amount={1}
          owned={sheet.owned}
          onRemove={async () => {
            await track(reduceLot.mutateAsync({ id: sheet.lot.id, amount: 1, cardId: sheet.card.id }));
            close();
          }}
          onClose={close}
        />
      )}
    </AddCardContext.Provider>
  );
}
