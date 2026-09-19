import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";
import { signInPath } from "./authRedirect";
import { fmtDollars } from "./collection/collectionMetrics";
import { chunkedIn } from "./idChunks";
import { writeActiveCollectionId } from "./activeCollection";
import { useMyCollections } from "./useMyCollections";
import {
  binderErrorMessage,
  useCancelJoinRequest,
  useMyJoinBlock,
  useMyJoinRequest,
  useRequestCollaboration,
} from "./useBinder";

/**
 * PublicBinderPage — `/b/:token`
 *
 * Renders a public binder's holdings for anyone (anon or signed-in).
 * The `share_token` is the access key: any public binder can be browsed here;
 * a private binder returns not-found.
 *
 * Deliberately does NOT fetch user_collection_card_lots (cost basis is personal;
 * the RLS note in 20261036000000 flags that lots expose price_cents).
 * Holdings show quantities and catalog prices only.
 *
 * The header action adapts to the viewer (BinderAccessActions): anon → sign in;
 * owner → manage; existing member → open; a signed-in non-member → "Request to
 * collaborate", which files a real request the owner approves/rejects in
 * BinderManagePanel (issue #57).
 */

type BinderHeader = {
  id: string;
  name: string;
  visibility: string;
  owner_user_id: string;
};

type HoldingRow = {
  pokemon_card_image_id: string;
  card_type: string;
  quantity: number;
};

type CardRow = {
  id: string;
  name: string;
  card_number: string | null;
  card_set: string | null;
  image_url: string | null;
  tcgplayer_price_cents: number | null;
};

async function fetchBinderByToken(token: string): Promise<BinderHeader | null> {
  // Archived binders are excluded server-side (D11): an archived-but-public
  // binder must render the generic unavailable state, never its holdings. The
  // `.is("archived_at", null)` filter means the row simply doesn't come back —
  // no private/archived data (holdings, lots, cost) is ever queried past this.
  const { data, error } = await supabase
    .from("user_collections")
    .select("id, name, visibility, user_id")
    .eq("share_token", token)
    .eq("visibility", "public")
    .is("archived_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    id: data.id,
    name: data.name,
    visibility: data.visibility,
    owner_user_id: data.user_id,
  };
}

async function fetchBinderHoldings(collectionId: string): Promise<HoldingRow[]> {
  const { data, error } = await supabase
    .from("user_collection_cards")
    .select("pokemon_card_image_id, card_type, quantity")
    .eq("collection_id", collectionId)
    .gt("quantity", 0);
  if (error) throw new Error(error.message);
  return (data ?? []) as HoldingRow[];
}

async function fetchCardDetails(ids: string[]): Promise<CardRow[]> {
  if (ids.length === 0) return [];
  return chunkedIn(ids, async (chunk) => {
    const { data, error } = await supabase
      .from("pokemon_card_images")
      .select("id, name, card_number, card_set, image_url, tcgplayer_price_cents")
      .in("id", chunk);
    if (error) throw new Error(error.message);
    return (data ?? []) as CardRow[];
  });
}

export default function PublicBinderPage({ session }: { session: Session | null }) {
  const { token = "" } = useParams<{ token: string }>();

  const headerQuery = useQuery({
    queryKey: ["public-binder-header", token],
    queryFn: () => fetchBinderByToken(token),
    enabled: Boolean(token),
    staleTime: 60_000,
  });

  const binderId = headerQuery.data?.id ?? null;

  const holdingsQuery = useQuery({
    queryKey: ["public-binder-holdings", binderId],
    queryFn: () => fetchBinderHoldings(binderId!),
    enabled: Boolean(binderId),
    staleTime: 30_000,
  });

  const cardIds = [...new Set((holdingsQuery.data ?? []).map((h) => h.pokemon_card_image_id))];

  const cardsQuery = useQuery({
    queryKey: ["public-binder-cards", cardIds.slice().sort().join(",")],
    queryFn: () => fetchCardDetails(cardIds),
    enabled: cardIds.length > 0,
    staleTime: 300_000,
  });

  if (!token) {
    return (
      <div className="app-shell cg-cd cg-pub-binder">
        <p className="text-muted">Invalid binder link.</p>
      </div>
    );
  }

  if (headerQuery.isLoading) {
    return (
      <div className="app-shell cg-cd cg-pub-binder">
        <p className="text-muted">Loading binder…</p>
      </div>
    );
  }

  if (headerQuery.isError || headerQuery.data == null) {
    return (
      <div className="app-shell cg-cd cg-pub-binder">
        <h1 className="cg-pub-binder-title">Binder not found</h1>
        <p className="text-muted">
          This binder doesn&apos;t exist, is private, or the link has changed.
        </p>
        {session ? (
          <Link className="cg-cd-btn cg-cd-btn--ghost" to="/collection">
            Go to my collection
          </Link>
        ) : (
          <Link className="cg-cd-btn cg-cd-btn--ghost" to={signInPath(`/b/${token}`)}>
            Sign in →
          </Link>
        )}
      </div>
    );
  }

  const binder = headerQuery.data;
  const holdings = holdingsQuery.data ?? [];
  const cardMap = new Map<string, CardRow>(
    (cardsQuery.data ?? []).map((c) => [c.id, c]),
  );

  // Aggregate: sum quantities across finishes per card, keep highest-quantity finish for display.
  type AggCard = { card: CardRow; totalQty: number; primaryFinish: string; primaryQty: number };
  const aggMap = new Map<string, AggCard>();
  for (const h of holdings) {
    const card = cardMap.get(h.pokemon_card_image_id);
    if (!card) continue;
    const existing = aggMap.get(h.pokemon_card_image_id);
    if (!existing) {
      aggMap.set(h.pokemon_card_image_id, {
        card,
        totalQty: h.quantity,
        primaryFinish: h.card_type,
        primaryQty: h.quantity,
      });
    } else {
      existing.totalQty += h.quantity;
      // Track the finish with the most copies for the type badge.
      if (h.quantity > existing.primaryQty) {
        existing.primaryFinish = h.card_type;
        existing.primaryQty = h.quantity;
      }
    }
  }

  const rows = [...aggMap.values()].sort((a, b) =>
    a.card.name.localeCompare(b.card.name),
  );

  const totalCards = rows.reduce((s, r) => s + r.totalQty, 0);

  return (
    <div className="app-shell cg-cd cg-pub-binder">
      <div className="cg-pub-binder-header">
        <div className="cg-pub-binder-meta">
          <h1 className="cg-pub-binder-title">{binder.name}</h1>
          <span className="cg-pub-binder-count">
            {totalCards} {totalCards === 1 ? "card" : "cards"} · {rows.length}{" "}
            {rows.length === 1 ? "unique" : "unique"}
          </span>
        </div>
        <div className="cg-pub-binder-actions">
          <BinderAccessActions session={session} binder={binder} token={token} />
        </div>
      </div>

      {holdingsQuery.isLoading || (cardIds.length > 0 && cardsQuery.isLoading) ? (
        <p className="text-muted" aria-live="polite">Loading cards…</p>
      ) : rows.length === 0 ? (
        <p className="text-muted">This binder is empty.</p>
      ) : (
        <div className="cg-pub-binder-grid">
          {rows.map(({ card, totalQty, primaryFinish }) => (
            <Link
              key={card.id}
              className="cg-pub-binder-card"
              to={`/card/${card.id}/${encodeURIComponent(
                card.name.toLowerCase().replace(/\s+/g, "-"),
              )}`}
            >
              {card.image_url ? (
                <img
                  className="cg-pub-binder-img"
                  src={card.image_url}
                  alt={card.name}
                  loading="lazy"
                />
              ) : (
                <div className="cg-pub-binder-img cg-pub-binder-img--placeholder" aria-hidden />
              )}
              <div className="cg-pub-binder-info">
                <span className="cg-pub-binder-name">{card.name}</span>
                <span className="cg-pub-binder-sub">
                  {card.card_set}
                  {card.card_number ? ` · #${card.card_number}` : ""}
                </span>
                <div className="cg-pub-binder-row">
                  <span className="cg-pub-binder-qty">×{totalQty}</span>
                  {primaryFinish && primaryFinish !== "Normal" && (
                    <span className="cg-pub-binder-finish">{primaryFinish}</span>
                  )}
                  {card.tcgplayer_price_cents != null && (
                    <span className="cg-pub-binder-price">
                      {fmtDollars(card.tcgplayer_price_cents)}
                    </span>
                  )}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The single header action, adapted to the viewer's relationship to this
 * (always public — the fetch enforces it) binder. Kept as its own component so
 * the request/membership hooks below run unconditionally; the parent renders it
 * once the binder header is known.
 */
function BinderAccessActions({
  session,
  binder,
  token,
}: {
  session: Session | null;
  binder: BinderHeader;
  token: string;
}) {
  const userId = session?.user.id;
  const { data: collections } = useMyCollections(userId);
  const isOwner = userId != null && binder.owner_user_id === userId;
  const isMember = (collections ?? []).some((c) => c.id === binder.id);

  const [requested, setRequested] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only a signed-in non-member ever needs the request state; skip both reads
  // for owners/collaborators (and anon).
  const needsRequestState = Boolean(session) && !isOwner && !isMember;
  const myRequest = useMyJoinRequest(binder.id, userId, needsRequestState);
  const myBlock = useMyJoinBlock(binder.id, userId, needsRequestState);
  const request = useRequestCollaboration(userId);
  const cancel = useCancelJoinRequest(userId);

  if (!session) {
    return (
      <Link className="cg-cd-btn cg-cd-btn--primary" to={signInPath(`/b/${token}`)}>
        Sign in →
      </Link>
    );
  }

  if (isOwner) {
    return (
      <Link
        className="cg-cd-btn cg-cd-btn--ghost"
        to="/collection"
        onClick={() => writeActiveCollectionId(binder.id)}
      >
        Manage binder →
      </Link>
    );
  }

  if (isMember) {
    return (
      <Link
        className="cg-cd-btn cg-cd-btn--ghost"
        to="/collection"
        onClick={() => writeActiveCollectionId(binder.id)}
      >
        Open binder →
      </Link>
    );
  }

  // Either read is still in flight. Render nothing rather than briefly offering
  // "Request to collaborate" to someone who already has a pending request or is
  // blocked — the reads resolve a moment later and replace it, so the button is
  // not just wrong but un-clickable in practice (the server answers ZB080 /
  // ZB085). A disabled query reports isLoading false, so this only ever gates
  // the signed-in non-member case the queries are enabled for.
  if (myRequest.isLoading || myBlock.isLoading) return null;

  const latest = myRequest.data;
  const pendingRow = latest?.status === "pending" ? latest : null;
  const pending = requested || pendingRow != null;

  if (pending) {
    return (
      <div className="cg-pub-binder-request">
        <span className="cg-pub-binder-request-note" role="status">
          Request sent — waiting for the owner to approve.
        </span>
        {pendingRow != null && (
          <button
            type="button"
            className="cg-cd-btn cg-cd-btn--ghost"
            disabled={cancel.isPending}
            onClick={() => {
              setError(null);
              cancel.mutate(
                { requestId: pendingRow.id, collectionId: binder.id },
                {
                  onSuccess: () => setRequested(false),
                  onError: (err) => setError(binderErrorMessage(err)),
                },
              );
            }}
          >
            {cancel.isPending ? "Cancelling…" : "Cancel request"}
          </button>
        )}
        {error && (
          <span className="cg-pub-binder-request-error" role="alert">
            {error}
          </span>
        )}
      </div>
    );
  }

  // Declined — or blocked, after repeated declines or an explicit owner block
  // (20261066000000). BOTH render identically: a plain statement of what
  // happened and NO button.
  //
  // Two deliberate choices here. (1) No button: the previous version dropped
  // straight back to a bare "Request to collaborate", so from the requester's
  // side the request had simply vanished and re-clicking was the reasonable
  // reading — saying what happened is what stops the page looking broken, and
  // once it is said, re-asking is not something the UI should invite. (2) The
  // blocked case is NOT called out. It shares this exact copy rather than
  // "not accepting further requests from you", so a requester cannot tell a
  // single decline from a standing block — nothing here reads as an accusation,
  // and nobody learns they have been shut out in a way that invites a
  // workaround. The server still refuses a blocked pair (ZB085) regardless.
  if (myBlock.data?.blocked_at != null || (!pending && latest?.status === "rejected")) {
    return (
      <div className="cg-pub-binder-request">
        <span className="cg-pub-binder-request-note" role="status">
          The owner declined your request.
        </span>
      </div>
    );
  }

  return (
    <div className="cg-pub-binder-request">
      <button
        type="button"
        className="cg-cd-btn cg-cd-btn--primary"
        disabled={request.isPending}
        onClick={() => {
          setError(null);
          request.mutate(
            { collectionId: binder.id },
            {
              onSuccess: () => setRequested(true),
              onError: (err) => setError(binderErrorMessage(err)),
            },
          );
        }}
      >
        {request.isPending ? "Sending…" : "Request to collaborate →"}
      </button>
      {error && (
        <span className="cg-pub-binder-request-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
