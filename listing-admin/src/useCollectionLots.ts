import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import {
  collectionKeyPart,
  PERSONAL_COLLECTION_TARGET,
  type CollectionTarget,
} from "./activeCollection";
import {
  collectionKey,
  userCollectionQueryKey,
  type CollectionQuantities,
} from "./useCollection";
import {
  gradedKey,
  userGradedCollectionQueryKey,
  type GradedCollectionQuantities,
} from "./useGradedCollection";

/**
 * Client-side ceiling on a single lot's price paid — the DB column only
 * enforces `price_cents >= 0` (no upper CHECK exists), so this exists purely
 * to catch fat-finger entry (e.g. typing cents as whole dollars) before it
 * ever reaches the RPC. $100,000/copy comfortably covers legitimate PSA 10
 * vintage grails while still catching typos.
 */
export const MAX_LOT_PRICE_CENTS = 100_000_00;

export type CollectionLot = {
  id: string;
  card_type: string;
  quantity: number;
  /** Null = an unpriced quick-add row (see useQuickAdjustLot) — never rendered as "$0.00". */
  price_cents: number | null;
  acquired_at: string;
  /** Set (with grade) on graded-purchase lots — graded-cards Phase 4. */
  grading_company: string | null;
  grade: string | null;
  /**
   * Market value when the lot was created, captured for every lot by the
   * before-insert trigger (20260923000000, widened by 20261003010000). It is
   * NOT a cost basis — a copy is usually not acquired at market — and exists
   * only to express what the holding has done since it was added.
   */
  market_value_at_add_cents: number | null;
  market_value_at_add_source: "blend" | "graded" | "raw_estimate" | null;
  /**
   * When that value was measured. Later than acquired_at on rows stamped by
   * 20260923000000's one-time backfill (which could only read today's price)
   * and on lots added with a backdated acquired_at; in both cases the value
   * describes when it was recorded, so no since-added figure follows from it.
   */
  market_value_at_add_captured_at: string | null;
};



/**
 * Cost-basis lots have no binder write path yet. `collection_add_lot()`
 * (restated by 20261035000000) REFUSES a non-personal target with ZB030,
 * deliberately: its owned-quantity leg is `collection_adjust_quantity()`,
 * which is personal-scoped, so a binder target would split the lot from the
 * quantity it is supposed to account for — the exact divergence
 * `collection_backfill_unlotted_lots()` exists to repair. Binder adds are
 * therefore quantity-only until the binder lot RPC ships.
 */
export const LOT_BINDER_UNSUPPORTED =
  "Purchase prices can only be logged in your personal collection for now. Cards added to a shared binder are tracked as quantities.";

/** Postgres error code `collection_add_lot()` raises on a non-personal target. */
const ERR_LOT_NOT_PERSONAL = "ZB030";
/** Postgres error code `binder_adjust_quantity()` / `binder_graded_adjust_quantity()`
 *  raise on a personal target. */
const ERR_PERSONAL_COLLECTION = "ZB042";

export function lotsKey(
  userId: string | undefined,
  cardId: string,
  collectionId: string | null,
) {
  return [
    "collection-lots",
    userId ?? "anonymous",
    collectionKeyPart(collectionId),
    cardId,
  ] as const;
}

/** Query options, so a caller outside a hook can `fetchQuery` the same cache entry. */
export function collectionLotsQuery(
  userId: string | undefined,
  cardId: string,
  collectionId: string | null = null,
) {
  return {
    queryKey: lotsKey(userId, cardId, collectionId),
    queryFn: async (): Promise<CollectionLot[]> => {
      let query = supabase
        .from("user_collection_card_lots")
        .select(
          "id, card_type, quantity, price_cents, acquired_at, grading_company, grade, market_value_at_add_cents, market_value_at_add_source, market_value_at_add_captured_at",
        )
        .eq("pokemon_card_image_id", cardId);
      // Explicit scoping is required now that RLS on this table is
      // member-or-public (20261036000000) rather than owner-only: without a
      // filter the read returns the caller's lots from EVERY collection they
      // can see, including public binders. Null restores the pre-binder
      // owner-scoped read that the old RLS used to apply implicitly.
      query = collectionId == null
        ? query.eq("user_id", userId as string)
        : query.eq("collection_id", collectionId);
      const { data, error } = await query
        .order("acquired_at", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as CollectionLot[];
    },
  };
}

export function useCollectionLots(
  userId: string | undefined,
  cardId: string,
  collectionId: string | null = null,
) {
  return useQuery({
    ...collectionLotsQuery(userId, cardId, collectionId),
    enabled: Boolean(userId && cardId),
  });
}

export type NewCollectionLot = {
  card_type: string;
  quantity: number;
  /**
   * Null = "no purchase price logged". Legal since migration 20260923000000,
   * which stamps the card's market value at add onto the row instead, so an
   * un-priced import/add still lands as a real dated lot (it previously had to
   * fall back to a bare quantity bump with no lot row at all).
   */
  price_cents: number | null;
  acquired_at: string;
  /** Both set → a graded-purchase lot; the owned count adjusts the graded holding. */
  grading_company?: string;
  grade?: string;
};

/**
 * Non-hook write path shared by useAddCollectionLot (single-card, hook-scoped)
 * and any caller that needs to write lots for many different card ids in one
 * pass (the dashboard's price-paid popover, the CSV importer) without
 * mounting a `useCollectionLots(userId, cardId)` hook per row.
 *
 * Delegates to the collection_add_lot() RPC (migration 20260801000000) so the
 * lot insert and the raw/graded quantity bump happen in ONE transaction —
 * previously these were two separate calls with the second's result never
 * checked, so a failed quantity-adjust silently left an orphaned lot. The RPC
 * derives the owner from auth.uid() server-side, so the `_userId` param is no
 * longer read here — kept in the signature so every call site (CSV import,
 * price-paid popover, SetCompletionPage) needs no change.
 */
export async function addCollectionLot(
  _userId: string,
  cardId: string,
  lot: NewCollectionLot,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
): Promise<void> {
  // Same logged-out guard as useCollectionAdjust's mutationFn.
  if (!_userId) throw new Error("Sign in to track your collection.");
  // `binderId` (not `collectionId`) is passed on purpose: null means "my
  // personal collection" to the RPC, and the RPC — not this client — is the
  // authority on whether a given id is personal. That also makes the call
  // correct when `binderId` is optimistically set during the membership-list
  // load window and turns out to name the personal collection after all.
  const { error } = await supabase.rpc("collection_add_lot", {
    p_card_id: cardId,
    p_card_type: lot.card_type,
    p_quantity: lot.quantity,
    p_price_cents: lot.price_cents,
    p_acquired_at: lot.acquired_at,
    p_grading_company: lot.grading_company ?? null,
    p_grade: lot.grade ?? null,
    p_collection_id: target.binderId,
  });
  if (error) {
    if ((error as { code?: string }).code === ERR_LOT_NOT_PERSONAL) {
      throw new Error(LOT_BINDER_UNSUPPORTED);
    }
    throw error;
  }
}

export function useAddCollectionLot(
  userId: string | undefined,
  cardId: string,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
) {
  const qc = useQueryClient();
  const { collectionId } = target;
  return useMutation({
    // addCollectionLot throws "Sign in…" on a falsy userId (logged-out guard).
    mutationFn: (lot: NewCollectionLot) =>
      addCollectionLot(userId ?? "", cardId, lot, target),
    onSuccess: () => {
      if (!userId) return;
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId, collectionId) });
      void qc.invalidateQueries({ queryKey: ["portfolio-valuation-lots", userId] });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId, collectionId) });
      void qc.invalidateQueries({
        queryKey: userGradedCollectionQueryKey(userId, collectionId),
      });
    },
  });
}

/**
 * Delegates to the collection_delete_lot() RPC (migration 20260801000000),
 * which reads the lot's card_type/quantity/grading_company/grade itself and
 * deletes the lot + decrements the matching raw/graded holding in ONE
 * transaction — the caller no longer needs to (and cannot accidentally)
 * pass stale lot fields for the decrement.
 */
export function useDeleteCollectionLot(
  userId: string | undefined,
  cardId: string,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
) {
  const qc = useQueryClient();
  const { collectionId } = target;
  return useMutation({
    // No collection argument: the RPC deletes by (id, user_id = auth.uid()),
    // so it already reaches exactly the caller's own rows in any collection
    // they OWN and refuses everyone else's. Only the caches it invalidates
    // need to know which collection is on screen.
    mutationFn: async (lot: { id: string }) => {
      const { error } = await supabase.rpc("collection_delete_lot", { p_lot_id: lot.id });
      if (error) throw error;
    },
    onSuccess: () => {
      if (!userId) return;
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId, collectionId) });
      void qc.invalidateQueries({ queryKey: ["portfolio-valuation-lots", userId] });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId, collectionId) });
      void qc.invalidateQueries({
        queryKey: userGradedCollectionQueryKey(userId, collectionId),
      });
    },
  });
}

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

export type QuickAdjustLotVars = {
  cardId: string;
  cardType: string;
  /** Always ±1 from the stepper. */
  delta: number;
  gradingCompany?: string;
  grade?: string;
  /** Write here instead of the active collection (an Undo goes where the add went). */
  target?: CollectionTarget;
};

type QuickAdjustContext = {
  previousLots?: CollectionLot[];
  previousQty?: CollectionQuantities;
  previousGradedQty?: GradedCollectionQuantities;
};

/**
 * Backs the collection stepper's plain +/- (no price entered) on
 * CardDetailPage. Delegates to collection_quick_adjust_lot() (migration
 * 20260829000000), which finds-or-creates a single unpriced lot row dated
 * today per (card, finish)/(card, grading holding) and increments/decrements
 * it, plus adjusts the matching raw/graded owned quantity — all in one
 * transaction. This keeps the "My Collection" lot list in sync with the
 * stepper count instead of the two silently diverging (see the RPC's
 * migration comment). Optimistic updates touch both the lots cache and the
 * matching raw/graded quantity cache so the UI updates immediately, same as
 * useCollectionAdjust/useGradedCollectionAdjust.
 *
 * **On a shared binder this becomes a quantity-only write.**
 * `collection_quick_adjust_lot()` takes no collection argument and resolves
 * the caller's PERSONAL collection, so calling it while a binder is active
 * would silently file the card in the wrong place. There is no binder lot RPC
 * yet, so the raw path routes to `binder_adjust_quantity()` instead — the
 * binder gains the quantity, just with no lot row behind it (the owner can
 * materialise those later via the existing backfill, which is already
 * per-collection). Graded routes the same way to
 * `binder_graded_adjust_quantity()` (20261117000000): quantity-only, no lot
 * row, no optimistic lot row.
 */
export function useQuickAdjustLot(
  userId: string | undefined,
  cardId: string,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
) {
  const qc = useQueryClient();
  // Read per call: an Undo can come after switching to another binder.
  const at = (vars: QuickAdjustLotVars) => vars.target ?? target;
  return useMutation<void, Error, QuickAdjustLotVars, QuickAdjustContext>({
    mutationFn: async (vars) => {
      if (!userId) throw new Error("Sign in to track your collection.");
      const { binderId } = at(vars);
      const personalCall = () =>
        supabase.rpc("collection_quick_adjust_lot", {
          p_card_id: vars.cardId,
          p_card_type: vars.cardType,
          p_delta: vars.delta,
          p_grading_company: vars.gradingCompany ?? null,
          p_grade: vars.grade ?? null,
        });
      if (!binderId) {
        const { error } = await personalCall();
        if (error) throw error;
        return;
      }
      const { error } = vars.gradingCompany
        ? await supabase.rpc("binder_graded_adjust_quantity", {
            p_collection_id: binderId,
            p_card_id: vars.cardId,
            p_company: vars.gradingCompany,
            p_grade: vars.grade ?? null,
            p_delta: vars.delta,
          })
        : await supabase.rpc("binder_adjust_quantity", {
            p_collection_id: binderId,
            p_card_id: vars.cardId,
            p_card_type: vars.cardType,
            p_delta: vars.delta,
          });
      // Same ZB042 recovery as useCollectionAdjust: `binderId` can be
      // optimistically set to the personal collection's id during the
      // membership-list load window, or by a V1 localStorage value.
      if (error) {
        if ((error as { code?: string }).code !== ERR_PERSONAL_COLLECTION) throw error;
        const retry = await personalCall();
        if (retry.error) throw retry.error;
      }
    },
    onMutate: async (vars) => {
      if (!userId) return {};
      const { collectionId, binderId } = at(vars);
      const lKey = lotsKey(userId, cardId || vars.cardId, collectionId);
      await qc.cancelQueries({ queryKey: lKey });
      const previousLots = qc.getQueryData<CollectionLot[]>(lKey);
      const today = todayDateString();
      // A binder write creates no lot row (see the header note), so an
      // optimistic one would paint a line the refetch then removes.
      if (!binderId) qc.setQueryData<CollectionLot[]>(lKey, (old) => {
        // Off the card page the list may never have loaded: don't cache a
        // one-line list as if it were complete.
        if (!old && !cardId) return old;
        const list = old ? [...old] : [];
        const idx = list.findIndex(
          (l) =>
            l.price_cents == null &&
            l.acquired_at === today &&
            (vars.gradingCompany
              ? l.grading_company === vars.gradingCompany && l.grade === vars.grade
              : l.grading_company == null && l.card_type === vars.cardType),
        );
        if (idx === -1) {
          if (vars.delta > 0) {
            list.unshift({
              id: `optimistic-quick-${vars.cardType}-${vars.gradingCompany ?? ""}-${vars.grade ?? ""}`,
              card_type: vars.cardType,
              quantity: vars.delta,
              price_cents: null,
              acquired_at: today,
              grading_company: vars.gradingCompany ?? null,
              grade: vars.grade ?? null,
              // The captured value is computed server-side by the insert
              // trigger; it arrives on the onSettled refetch.
              market_value_at_add_cents: null,
              market_value_at_add_source: null,
              market_value_at_add_captured_at: null,
            });
          }
          // A decrement with no existing row is a no-op here — the frontend
          // disables "-" in that case, and the RPC itself would reject it.
          return list;
        }
        const nextQty = list[idx].quantity + vars.delta;
        if (nextQty <= 0) list.splice(idx, 1);
        else list[idx] = { ...list[idx], quantity: nextQty };
        return list;
      });

      let previousQty: CollectionQuantities | undefined;
      let previousGradedQty: GradedCollectionQuantities | undefined;
      if (vars.gradingCompany) {
        const gKey = userGradedCollectionQueryKey(userId, collectionId);
        await qc.cancelQueries({ queryKey: gKey });
        previousGradedQty = qc.getQueryData<GradedCollectionQuantities>(gKey);
        qc.setQueryData<GradedCollectionQuantities>(gKey, (old) => {
          const next = { ...(old ?? {}) };
          const k = gradedKey(vars.cardId, vars.gradingCompany!, vars.grade!);
          const qty = Math.max(0, (next[k] ?? 0) + vars.delta);
          if (qty === 0) delete next[k];
          else next[k] = qty;
          return next;
        });
      } else {
        const cKey = userCollectionQueryKey(userId, collectionId);
        await qc.cancelQueries({ queryKey: cKey });
        previousQty = qc.getQueryData<CollectionQuantities>(cKey);
        qc.setQueryData<CollectionQuantities>(cKey, (old) => {
          const next = { ...(old ?? {}) };
          const k = collectionKey(vars.cardId, vars.cardType);
          const qty = Math.max(0, (next[k] ?? 0) + vars.delta);
          if (qty === 0) delete next[k];
          else next[k] = qty;
          return next;
        });
      }

      return { previousLots, previousQty, previousGradedQty };
    },
    onError: (_err, vars, ctx) => {
      if (!userId) return;
      const { collectionId } = at(vars);
      if (ctx?.previousLots !== undefined) {
        qc.setQueryData(lotsKey(userId, cardId || vars.cardId, collectionId), ctx.previousLots);
      }
      if (vars.gradingCompany) {
        if (ctx?.previousGradedQty !== undefined) {
          qc.setQueryData(userGradedCollectionQueryKey(userId, collectionId), ctx.previousGradedQty);
        }
      } else if (ctx?.previousQty !== undefined) {
        qc.setQueryData(userCollectionQueryKey(userId, collectionId), ctx.previousQty);
      }
    },
    onSettled: (_data, _error, vars) => {
      if (!userId) return;
      const { collectionId } = at(vars);
      // When called from the dashboard, cardId is "" — fall back to vars.cardId
      // so the right card's lot cache gets invalidated on the detail page too.
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId || vars.cardId, collectionId) });
      void qc.invalidateQueries({ queryKey: ["portfolio-valuation-lots", userId] });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId, collectionId) });
      void qc.invalidateQueries({ queryKey: userGradedCollectionQueryKey(userId, collectionId) });
    },
  });
}

export type SetLotPriceVars = { id: string; priceCents: number };

/**
 * Backs "click to edit" on a logged line's price (CardDetailPage's Owned
 * section, both raw finish and graded rows) — lets a user add a price to a
 * quick-added/unpriced line after the fact, or correct an existing priced
 * line, without deleting and re-adding it. Delegates to
 * collection_set_lot_price() (migration 20260831000000), a plain price
 * update by lot id; no raw/graded owned-quantity side effect (price doesn't
 * feed those tables), so only the lots cache needs an optimistic update.
 */
export function useSetLotPrice(
  userId: string | undefined,
  cardId: string,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
) {
  const qc = useQueryClient();
  // Edits address a lot by id and the RPC scopes to `user_id = auth.uid()`, so
  // no collection argument is needed — only the caches must know which
  // collection's lot list is on screen.
  const { collectionId } = target;
  return useMutation<void, Error, SetLotPriceVars, { previousLots?: CollectionLot[] }>({
    mutationFn: async ({ id, priceCents }) => {
      if (!userId) throw new Error("Sign in to track your collection.");
      const { error } = await supabase.rpc("collection_set_lot_price", {
        p_lot_id: id,
        p_price_cents: priceCents,
      });
      if (error) throw error;
    },
    onMutate: async ({ id, priceCents }) => {
      if (!userId) return {};
      const lKey = lotsKey(userId, cardId, collectionId);
      await qc.cancelQueries({ queryKey: lKey });
      const previousLots = qc.getQueryData<CollectionLot[]>(lKey);
      qc.setQueryData<CollectionLot[]>(lKey, (old) => {
        if (!old) return old;
        return old.map((l) => (l.id === id ? { ...l, price_cents: priceCents } : l));
      });
      return { previousLots };
    },
    onError: (_err, _vars, ctx) => {
      if (!userId) return;
      if (ctx?.previousLots !== undefined) {
        qc.setQueryData(lotsKey(userId, cardId, collectionId), ctx.previousLots);
      }
    },
    onSettled: () => {
      if (!userId) return;
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId, collectionId) });
      void qc.invalidateQueries({ queryKey: ["portfolio-valuation-lots", userId] });
    },
  });
}

export type SetLotDateVars = { id: string; acquiredAt: string };

/**
 * Backs "click to edit" on a logged line's acquired date (CardDetailPage's
 * Owned section, both raw finish and graded rows) — the companion to
 * useSetLotPrice. Lets a user correct the date on any lot (notably the
 * backfilled quantity-only holdings, materialized with today's date by
 * collection_backfill_unlotted_lots since their original acquisition date
 * isn't recoverable) without deleting and re-adding it. Delegates to
 * collection_set_lot_date() (migration 20260904000000), a plain date update
 * by lot id; no raw/graded owned-quantity side effect, so only the lots cache
 * needs an optimistic update.
 */
export function useSetLotDate(
  userId: string | undefined,
  cardId: string,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
) {
  const qc = useQueryClient();
  const { collectionId } = target;
  return useMutation<void, Error, SetLotDateVars, { previousLots?: CollectionLot[] }>({
    mutationFn: async ({ id, acquiredAt }) => {
      if (!userId) throw new Error("Sign in to track your collection.");
      const { error } = await supabase.rpc("collection_set_lot_date", {
        p_lot_id: id,
        p_acquired_at: acquiredAt,
      });
      if (error) throw error;
    },
    onMutate: async ({ id, acquiredAt }) => {
      if (!userId) return {};
      const lKey = lotsKey(userId, cardId, collectionId);
      await qc.cancelQueries({ queryKey: lKey });
      const previousLots = qc.getQueryData<CollectionLot[]>(lKey);
      qc.setQueryData<CollectionLot[]>(lKey, (old) => {
        if (!old) return old;
        return old.map((l) => (l.id === id ? { ...l, acquired_at: acquiredAt } : l));
      });
      return { previousLots };
    },
    onError: (_err, _vars, ctx) => {
      if (!userId) return;
      if (ctx?.previousLots !== undefined) {
        qc.setQueryData(lotsKey(userId, cardId, collectionId), ctx.previousLots);
      }
    },
    onSettled: () => {
      if (!userId) return;
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId, collectionId) });
      void qc.invalidateQueries({ queryKey: ["portfolio-valuation-lots", userId] });
    },
  });
}

export type ReduceLotVars = {
  id: string;
  amount: number;
  /** For a hook mounted without a card (AddCardProvider): whose lot this is. */
  cardId?: string;
};

type ReduceLotContext = {
  previousLots?: CollectionLot[];
  previousQty?: CollectionQuantities;
  previousGradedQty?: GradedCollectionQuantities;
};

/**
 * Backs the "x" on a quick-added (unpriced) line item in CardDetailPage's
 * collection panel: removes `amount` units from a specific lot by id
 * (deleting the row entirely when `amount` reaches its quantity), via
 * collection_reduce_lot_quantity() (migration 20260830000000). Unlike
 * useQuickAdjustLot — which only ever touches TODAY's unpriced row for a
 * finish/holding — this targets one exact lot row regardless of its date, so
 * it also works on older unpriced lines and supports removing a chosen
 * amount from a >1-quantity line rather than only the whole thing.
 */
export function useReduceLotQuantity(
  userId: string | undefined,
  cardId: string,
  target: CollectionTarget = PERSONAL_COLLECTION_TARGET,
) {
  const qc = useQueryClient();
  const { collectionId } = target;
  return useMutation<void, Error, ReduceLotVars, ReduceLotContext>({
    mutationFn: async ({ id, amount }) => {
      if (!userId) throw new Error("Sign in to track your collection.");
      const { error } = await supabase.rpc("collection_reduce_lot_quantity", {
        p_lot_id: id,
        p_amount: amount,
      });
      if (error) throw error;
    },
    onMutate: async ({ id, amount, cardId: varCardId }) => {
      if (!userId) return {};
      const forCard = cardId || varCardId || "";
      const lKey = lotsKey(userId, forCard, collectionId);
      await qc.cancelQueries({ queryKey: lKey });
      const previousLots = qc.getQueryData<CollectionLot[]>(lKey);
      const target = previousLots?.find((l) => l.id === id);
      qc.setQueryData<CollectionLot[]>(lKey, (old) => {
        const list = old ? [...old] : [];
        const idx = list.findIndex((l) => l.id === id);
        if (idx === -1) return list;
        const nextQty = list[idx].quantity - amount;
        if (nextQty <= 0) list.splice(idx, 1);
        else list[idx] = { ...list[idx], quantity: nextQty };
        return list;
      });

      let previousQty: CollectionQuantities | undefined;
      let previousGradedQty: GradedCollectionQuantities | undefined;
      if (target) {
        if (target.grading_company != null && target.grade != null) {
          const gKey = userGradedCollectionQueryKey(userId, collectionId);
          await qc.cancelQueries({ queryKey: gKey });
          previousGradedQty = qc.getQueryData<GradedCollectionQuantities>(gKey);
          qc.setQueryData<GradedCollectionQuantities>(gKey, (old) => {
            const next = { ...(old ?? {}) };
            const k = gradedKey(forCard, target.grading_company!, target.grade!);
            const qty = Math.max(0, (next[k] ?? 0) - amount);
            if (qty === 0) delete next[k];
            else next[k] = qty;
            return next;
          });
        } else {
          const cKey = userCollectionQueryKey(userId, collectionId);
          await qc.cancelQueries({ queryKey: cKey });
          previousQty = qc.getQueryData<CollectionQuantities>(cKey);
          qc.setQueryData<CollectionQuantities>(cKey, (old) => {
            const next = { ...(old ?? {}) };
            const k = collectionKey(forCard, target.card_type);
            const qty = Math.max(0, (next[k] ?? 0) - amount);
            if (qty === 0) delete next[k];
            else next[k] = qty;
            return next;
          });
        }
      }

      return { previousLots, previousQty, previousGradedQty };
    },
    onError: (_err, vars, ctx) => {
      if (!userId) return;
      if (ctx?.previousLots !== undefined) {
        qc.setQueryData(lotsKey(userId, cardId || vars.cardId || "", collectionId), ctx.previousLots);
      }
      if (ctx?.previousGradedQty !== undefined) {
        qc.setQueryData(userGradedCollectionQueryKey(userId, collectionId), ctx.previousGradedQty);
      }
      if (ctx?.previousQty !== undefined) {
        qc.setQueryData(userCollectionQueryKey(userId, collectionId), ctx.previousQty);
      }
    },
    onSettled: (_data, _err, vars) => {
      if (!userId) return;
      void qc.invalidateQueries({ queryKey: lotsKey(userId, cardId || vars.cardId || "", collectionId) });
      void qc.invalidateQueries({ queryKey: ["portfolio-valuation-lots", userId] });
      void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId, collectionId) });
      void qc.invalidateQueries({ queryKey: userGradedCollectionQueryKey(userId, collectionId) });
    },
  });
}
