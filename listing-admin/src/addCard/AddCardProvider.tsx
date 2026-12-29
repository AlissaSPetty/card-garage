import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { useActiveCollection } from "../activeCollection";
import { useCollectionQuantities } from "../useCollection";
import { useGradedCollectionQuantities, parseGradedKey } from "../useGradedCollection";
import { useQuickAdjustLot } from "../useCollectionLots";
import { useCollectionCapabilities } from "../useCollectionCapabilities";
import { collectionWriteGate } from "../collectionWriteGate";
import { collectionStepperFinishes } from "../tcgFinishScope";
import { useSubscriptionTier } from "../useSubscriptionTier";
import { signInPath } from "../authRedirect";
import { useToast } from "../toast";

/**
 * The one way to add a card or a box from a tile's + button. Mounted once in App,
 * so every page behaves the same: signed out asks to sign in, one version adds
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
  tcgplayer_prices_by_finish?: Record<string, unknown> | null;
  tcgplayer_price_cents?: number | null;
};

export type AddCardApi = {
  /** Handle a tap on "+". Opens a sheet when a choice is needed. */
  openAdd: (card: AddCardTarget) => void;
  /** Copies owned in the active binder: every version plus graded. */
  quantityOf: (cardId: string) => number;
  /** False while an archived binder is active: hide the + buttons. */
  canAdd: boolean;
};

const AddCardContext = createContext<AddCardApi | null>(null);

/** Inert outside the provider (isolated component tests), so tiles still render. */
const INERT: AddCardApi = { openAdd: () => {}, quantityOf: () => 0, canAdd: true };

export function useAddCard(): AddCardApi {
  return useContext(AddCardContext) ?? INERT;
}

export function AddCardProvider({
  session,
  children,
}: {
  session: Session | null;
  children: ReactNode;
}) {
  const userId = session?.user?.id;
  const active = useActiveCollection(userId);
  const { tier } = useSubscriptionTier(userId);
  const caps = useCollectionCapabilities(active.collection, tier, false);
  const gate = collectionWriteGate(caps, caps.canWriteCards, active.collection?.name);
  const raw = useCollectionQuantities(userId, active.collectionId);
  const graded = useGradedCollectionQuantities(userId, active.collectionId);
  const adjust = useQuickAdjustLot(userId, "", active);
  const { addToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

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

  const { mutate } = adjust;
  const openAdd = useCallback(
    (card: AddCardTarget) => {
      if (!userId) {
        navigate(signInPath(location.pathname + location.search));
        return;
      }
      if (gate.blocked) {
        if (gate.note) addToast(gate.note);
        return;
      }
      mutate(
        { cardId: card.id, cardType: collectionStepperFinishes(card)[0], delta: 1 },
        {
          onSuccess: () => addToast(`${card.name} added`),
          onError: () => addToast(`${card.name} wasn’t added. Try again.`),
        },
      );
    },
    [userId, gate.blocked, gate.note, navigate, location, mutate, addToast],
  );

  const api = useMemo<AddCardApi>(
    () => ({ openAdd, quantityOf: (id) => totals.get(id) ?? 0, canAdd: !gate.blocked }),
    [openAdd, totals, gate.blocked],
  );
  return <AddCardContext.Provider value={api}>{children}</AddCardContext.Provider>;
}
