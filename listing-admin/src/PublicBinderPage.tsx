import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";
import { signInPath } from "./authRedirect";
import { isSingleCard } from "./catalogKind";
import { chunkedIn, ROWS_PAGE_SIZE } from "./idChunks";
import { countLine } from "./binders/model";
import { fmtCents } from "./priceFormat";
import { writeActiveCollectionId } from "./activeCollection";
import { useMyCollections } from "./useMyCollections";
import {
  binderErrorMessage,
  useCancelJoinRequest,
  useMyJoinBlock,
  useMyJoinRequest,
  useRequestCollaboration,
} from "./useBinder";
import {
  BoxTile,
  Btn,
  CardTile,
  EmptyState,
  ErrorState,
  Hero,
  Note,
  Page,
  SkeletonTiles,
  TileGrid,
} from "./ui";
import "./binders.css";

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
 * The button adapts to the viewer (BinderAccessActions): the owner gets the
 * settings, a member opens it, a signed-in visitor asks to join (the owner
 * answers in BinderSettingsPage, issue #57), and signed out it signs in first.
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
  rarity: string | null;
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
  const out: HoldingRow[] = [];
  for (let from = 0; ; from += ROWS_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("user_collection_cards")
      .select("pokemon_card_image_id, card_type, quantity")
      .eq("collection_id", collectionId)
      .gt("quantity", 0)
      .order("id")
      .range(from, from + ROWS_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as HoldingRow[];
    out.push(...rows);
    if (rows.length < ROWS_PAGE_SIZE) return out;
  }
}

async function fetchCardDetails(ids: string[]): Promise<CardRow[]> {
  if (ids.length === 0) return [];
  return chunkedIn(ids, async (chunk) => {
    const { data, error } = await supabase
      .from("pokemon_card_images")
      .select("id, name, card_number, rarity, image_url, tcgplayer_price_cents")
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

  if (token && headerQuery.isLoading) {
    return (
      <Page hero={<Hero title="Shared binder" sub="Loading…" />}>
        <SkeletonTiles count={6} label="Loading binder" />
      </Page>
    );
  }

  if (headerQuery.isError) {
    return (
      <Page hero={<Hero title="Shared binder" />}>
        <ErrorState title="This binder didn’t load" onRetry={() => void headerQuery.refetch()}>
          Check your connection and try again.
        </ErrorState>
      </Page>
    );
  }

  const binder = headerQuery.data;
  if (binder == null) {
    return (
      <Page
        hero={
          <Hero
            title="We can’t find that binder"
            sub="The link may be wrong, or the owner made the binder private."
          >
            {session ? (
              <Btn variant="hero" to="/collection">
                Go to my collection
              </Btn>
            ) : (
              <Btn variant="hero" to={signInPath(`/b/${token}`)}>
                Sign in
              </Btn>
            )}
          </Hero>
        }
      />
    );
  }

  const tiles = binderTiles(holdingsQuery.data ?? [], cardsQuery.data ?? []);
  const isLoading = holdingsQuery.isLoading || (cardIds.length > 0 && cardsQuery.isLoading);
  const failed = holdingsQuery.isError || cardsQuery.isError;
  const counts = { cards: 0, boxes: 0 };
  for (const t of tiles) counts[t.isBox ? "boxes" : "cards"] += t.quantity;

  return (
    <Page
      hero={
        <Hero
          title={binder.name}
          sub={isLoading || failed ? "Shared with you" : `${countLine(counts)}, shared with you`}
        >
          <BinderAccessActions session={session} binder={binder} token={token} />
        </Hero>
      }
    >
      {isLoading ? (
        <SkeletonTiles count={6} label="Loading cards" />
      ) : failed ? (
        <ErrorState
          title="The cards didn’t load"
          onRetry={() => {
            void holdingsQuery.refetch();
            void cardsQuery.refetch();
          }}
        />
      ) : tiles.length === 0 ? (
        <EmptyState title="Nothing in it yet">Cards show up here once they’re added.</EmptyState>
      ) : (
        <TileGrid>
          {tiles.map(({ card, quantity, versions, isBox }) => {
            const Tile = isBox ? BoxTile : CardTile;
            return (
              <Tile
                key={card.id}
                name={card.name}
                imageUrl={card.image_url}
                seed={card.id}
                to={`/card/${card.id}`}
                quantity={quantity}
                sub={versions || undefined}
                price={card.tcgplayer_price_cents != null ? fmtCents(card.tcgplayer_price_cents) : undefined}
              />
            );
          })}
        </TileGrid>
      )}
      <Note>
        This page shows the cards, versions and today’s prices.
      </Note>
    </Page>
  );
}

type BinderTile = {
  card: CardRow;
  quantity: number;
  /** Named only when it says something: "Holofoil", "Normal, Reverse Holofoil". */
  versions: string;
  isBox: boolean;
};

/** One tile per card, all its versions added up, most valuable first. */
function binderTiles(holdings: HoldingRow[], cards: CardRow[]): BinderTile[] {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const rows = new Map<string, { card: CardRow; quantity: number; finishes: HoldingRow[] }>();
  for (const h of holdings) {
    const card = byId.get(h.pokemon_card_image_id);
    if (!card) continue;
    const row = rows.get(card.id) ?? { card, quantity: 0, finishes: [] };
    row.quantity += h.quantity;
    row.finishes.push(h);
    rows.set(card.id, row);
  }
  return [...rows.values()]
    .map(({ card, quantity, finishes }) => {
      const names = finishes.sort((a, b) => b.quantity - a.quantity).map((h) => h.card_type);
      return {
        card,
        quantity,
        versions: names.every((n) => n === "Normal") ? "" : names.join(", "),
        isBox: !isSingleCard(card),
      };
    })
    .sort(
      (a, b) =>
        (b.card.tcgplayer_price_cents ?? -1) - (a.card.tcgplayer_price_cents ?? -1) ||
        a.card.name.localeCompare(b.card.name),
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
      <Btn variant="hero" to={signInPath(`/b/${token}`)}>
        Ask to join
      </Btn>
    );
  }

  if (isOwner || isMember) {
    return (
      <Btn
        variant="hero"
        to={isOwner ? "/collection/binder" : "/collection"}
        onClick={() => writeActiveCollectionId(binder.id)}
      >
        {isOwner ? "Binder settings" : "Open this binder"}
      </Btn>
    );
  }

  // Either read is still in flight. Render nothing rather than briefly offering
  // "Ask to join" to someone who already has a pending request or is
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
      <AskNote
        title="Request sent"
        error={error}
        actions={
          pendingRow != null && (
            <button
              type="button"
              className="cx-link bn-ask-act"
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
              {cancel.isPending ? "Canceling…" : "Cancel request"}
            </button>
          )
        }
      >
        We’ll let the owner know. You can add cards once they say yes.
      </AskNote>
    );
  }

  // Declined — or blocked, after repeated declines or an explicit owner block
  // (20261066000000). BOTH render identically: a plain statement of what
  // happened and NO button.
  //
  // Two deliberate choices here. (1) No button: the previous version dropped
  // straight back to a bare "Ask to join", so from the requester's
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
      <AskNote title="Not this time">
        The owner declined your request. You can still look at the cards.
      </AskNote>
    );
  }

  return (
    <div className="bn-ask">
      <Btn
        variant="hero"
        busy={request.isPending}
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
        {request.isPending ? "Asking…" : "Ask to join"}
      </Btn>
      {error && (
        <p className="cx-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function AskNote({
  title,
  children,
  actions,
  error,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  error?: string | null;
}) {
  return (
    <div className="bn-ask" role="status">
      <div className="cx-note">
        <h2 className="cx-h2">{title}</h2>
        <p className="bn-tight">{children}</p>
        {actions}
        {error && (
          <p className="cx-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
