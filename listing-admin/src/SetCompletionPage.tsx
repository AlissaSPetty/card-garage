import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import ThemeToggle from "./ThemeToggle";
import CardImage from "./CardImage";
import CollectionQuantityStepper from "./CollectionQuantityStepper";
import { fetchCardsForSet, type SetCompletionCardRow } from "./pokemonDashboardGridFetch";
import {
  collectionKey,
  useCollectionAdjust,
  useCollectionQuantities,
  userCollectionQueryKey,
} from "./useCollection";
import { addCollectionLot } from "./useCollectionLots";
import { tcgplayerActiveFinishes } from "./tcgFinishScope";
import { useSignInRedirect } from "./authRedirect";
import { useSignInPrompt } from "./SignInPrompt";

type Props = {
  /** null = logged-out visitor (public browsing, 2026-07-16). */
  session: Session | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  onSignOut: () => void;
};

type OwnedFilter = "all" | "owned" | "missing";

/** Mirrors CardDetailPage.tsx's rarity tiers so the two completion views agree. */
const RARITY_TIERS: Array<{ label: string; set: ReadonlySet<string> }> = [
  {
    label: "SIR",
    set: new Set(["Special Illustration Rare", "Illustration Rare", "Hyper Rare"]),
  },
  {
    label: "UR",
    set: new Set(["Ultra Rare", "Double Rare", "Shiny Ultra Rare"]),
  },
  {
    label: "RARE",
    set: new Set([
      "Rare", "Holo Rare", "Secret Rare", "Shiny Holo Rare", "Shiny Rare",
      "ACE SPEC Rare", "Amazing Rare", "Rainbow Rare", "Rare BREAK", "Rare Ace",
      "Radiant Rare", "Prism Rare", "Classic Collection",
    ]),
  },
  { label: "CMN", set: new Set(["Common", "Uncommon"]) },
];

/** "ME04: Chaos Rising" -> "Chaos Rising" — mirrors CardDetailPage.tsx. */
function stripSetCodePrefix(name: string): string {
  return name.replace(/^[A-Za-z0-9]{2,6}:\s+/, "");
}

function formatCardNumberDisplay(n: string | null | undefined): string {
  if (n == null) return "—";
  const t = n.trim();
  if (!t) return "—";
  const m = t.match(/^(\d{1,4})\s*\/\s*(\d{1,4})$/);
  if (m) return `${m[1]}/${m[2]}`;
  return t;
}

function fmtCents(cents: number | null): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toFixed(2)}`;
}

export default function SetCompletionPage({ session, theme, setTheme, onSignOut }: Props) {
  const userId = session?.user?.id;
  const redirectToSignIn = useSignInRedirect();
  // Logged-out stepper clicks open an anchored "Sign in →" popover in place
  // (same pattern as PokemonDashboard) instead of redirecting.
  const collectionSignInPrompt = useSignInPrompt("Sign in to track your collection.");
  const stepperRequireAuth = userId ? undefined : collectionSignInPrompt.open;
  const [searchParams] = useSearchParams();
  const series = searchParams.get("series") ?? "";
  const cardSet = (searchParams.get("set") ?? "").trim();
  const [ownedFilter, setOwnedFilter] = useState<OwnedFilter>("all");
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const cardsQuery = useQuery({
    queryKey: ["set-completion-cards", series, cardSet],
    queryFn: () => fetchCardsForSet({ series, card_set: cardSet }),
    enabled: Boolean(cardSet),
    staleTime: 1000 * 60 * 5,
  });

  const collectionQuantities = useCollectionQuantities(userId);
  const collectionAdjust = useCollectionAdjust(userId);
  const addLotMutation = useMutation({
    mutationFn: (vars: { cardId: string; cardType: string; quantity: number; priceCents: number; acquiredAt: string }) =>
      addCollectionLot(userId ?? "", vars.cardId, {
        card_type: vars.cardType,
        quantity: vars.quantity,
        price_cents: vars.priceCents,
        acquired_at: vars.acquiredAt,
      }),
    onSuccess: () => {
      if (userId) void queryClient.invalidateQueries({ queryKey: userCollectionQueryKey(userId) });
    },
    onError: (e: Error) => setError(e.message),
  });
  /** Mirrors PokemonDashboard.tsx's handleAddWithPrice. */
  const handleAddWithPrice = useCallback(
    (cardId: string, cardType: string, opts: { quantity: number; priceCents: number | null; acquiredAt: string }) => {
      if (opts.priceCents == null) {
        collectionAdjust.mutate(
          { cardId, cardType, delta: opts.quantity },
          { onError: (e) => setError(e.message) },
        );
        return;
      }
      addLotMutation.mutate({ cardId, cardType, quantity: opts.quantity, priceCents: opts.priceCents, acquiredAt: opts.acquiredAt });
    },
    [collectionAdjust, addLotMutation],
  );

  const ownedCardIds = useMemo(
    () => new Set(Object.keys(collectionQuantities.data ?? {}).map((k) => k.split("::")[0])),
    [collectionQuantities.data],
  );

  const cards = cardsQuery.data ?? [];

  const stats = useMemo(() => {
    const total = cards.length;
    const ownedCards = cards.filter((c) => ownedCardIds.has(c.id));
    const owned = ownedCards.length;
    const tiers = RARITY_TIERS.map((tier) => {
      const tierCards = cards.filter((c) => c.rarity != null && tier.set.has(c.rarity));
      const tierOwned = tierCards.filter((c) => ownedCardIds.has(c.id)).length;
      return { label: tier.label, owned: tierOwned, total: tierCards.length };
    }).filter((t) => t.total > 0);
    return { total, owned, tiers };
  }, [cards, ownedCardIds]);

  const visibleCards = useMemo(() => {
    if (ownedFilter === "owned") return cards.filter((c) => ownedCardIds.has(c.id));
    if (ownedFilter === "missing") return cards.filter((c) => !ownedCardIds.has(c.id));
    return cards;
  }, [cards, ownedCardIds, ownedFilter]);

  const percent = stats.total > 0 ? (stats.owned / stats.total) * 100 : 0;
  const isLoading = cardsQuery.isLoading || collectionQuantities.isLoading;
  const setDisplayName = cardSet ? stripSetCodePrefix(cardSet) : "";

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <Link to="/" className="app-title-link">
            Pokemon Cards
          </Link>
        </div>
        <nav className="app-header-right">
          <Link to="/collection" className="header-nav-link">
            Collection
          </Link>
          <Link to="/alerts" className="header-nav-link">
            Alerts
          </Link>
          <Link to="/billing" className="header-nav-link">
            Billing
          </Link>
          {session ? (
            <button className="sign-out-button" onClick={onSignOut}>
              Sign out
            </button>
          ) : (
            <button className="sign-out-button" onClick={redirectToSignIn}>
              Sign in
            </button>
          )}
          <ThemeToggle theme={theme} setTheme={setTheme} />
        </nav>
      </header>

      <main className="billing-page">
        {!cardSet ? (
          <p className="text-muted">No set specified.</p>
        ) : (
          <>
            <Link
              to={`/?${series ? `series=${encodeURIComponent(series)}&` : ""}set=${encodeURIComponent(cardSet)}`}
              className="text-muted text-sm"
              style={{ display: "inline-block", marginBottom: 6 }}
            >
              ← Back to catalog
            </Link>
            <h1 className="billing-page-title">{setDisplayName} — Set Completion</h1>
            {series && <p className="text-muted" style={{ marginTop: -8 }}>{series}</p>}
            {error && <p className="error">{error}</p>}

            {isLoading ? (
              <p className="text-muted">Loading…</p>
            ) : stats.total === 0 ? (
              <p className="text-muted">No cards found for this set.</p>
            ) : (
              <>
                <div className="cd-set-completion" style={{ maxWidth: 480, marginBottom: "1.25rem" }}>
                  <div className="cd-set-completion-head">
                    <span className="cd-collection-heading">Overall</span>
                    <span className="cd-set-completion-fraction">
                      {stats.owned}/{stats.total}
                    </span>
                  </div>
                  <div className="cd-set-completion-bar">
                    <div className="cd-set-completion-fill" style={{ width: `${percent.toFixed(1)}%` }} />
                  </div>
                  <p className="cd-set-completion-sub">{percent.toFixed(1)}% complete</p>

                  {stats.tiers.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
                      {stats.tiers.map((t) => (
                        <div key={t.label}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.62rem" }}>
                            <span className="cd-set-completion-chip-label">{t.label}</span>
                            <span className="text-muted">{t.owned}/{t.total}</span>
                          </div>
                          <div className="cd-set-completion-bar">
                            <div
                              className="cd-set-completion-fill"
                              style={{ width: `${t.total > 0 ? ((t.owned / t.total) * 100).toFixed(1) : 0}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="db-view-toggle" style={{ marginBottom: 12 }}>
                  <button
                    className={ownedFilter === "all" ? "active" : ""}
                    onClick={() => setOwnedFilter("all")}
                  >
                    All ({stats.total})
                  </button>
                  <button
                    className={ownedFilter === "owned" ? "active" : ""}
                    onClick={() => setOwnedFilter("owned")}
                  >
                    Owned ({stats.owned})
                  </button>
                  <button
                    className={ownedFilter === "missing" ? "active" : ""}
                    onClick={() => setOwnedFilter("missing")}
                  >
                    Missing ({stats.total - stats.owned})
                  </button>
                </div>

                <div className="db-card-grid">
                  {visibleCards.map((card: SetCompletionCardRow) => {
                    const owned = ownedCardIds.has(card.id);
                    const finishes = tcgplayerActiveFinishes({
                      tcgplayer_prices_by_finish: card.tcgplayer_prices_by_finish,
                      tcgplayer_price_cents: card.tcgplayer_price_cents,
                    });
                    return (
                      <div key={card.id} className="db-card-tile" style={{ opacity: owned ? 1 : 0.55 }}>
                        <Link to={`/card/${card.id}`} className="db-card-tile-link">
                          <div className="db-card-art">
                            <CardImage
                              imageUrl={card.image_url}
                              name={card.name}
                              seed={card.id}
                              imgClassName="db-card-art-img"
                            />
                            {owned && (
                              <div className="db-owned-badge-sm" style={{ position: "absolute", top: 6, left: 6 }}>
                                Owned
                              </div>
                            )}
                          </div>
                          <div className="db-card-body">
                            <div className="db-card-name-row">
                              <span className="db-card-name">{card.name}</span>
                            </div>
                            <div className="db-card-sub">
                              {formatCardNumberDisplay(card.card_number)}
                              {card.rarity ? ` · ${card.rarity}` : ""}
                            </div>
                            <div className="db-card-sub">{fmtCents(card.tcgplayer_price_cents)}</div>
                          </div>
                        </Link>
                        {finishes.length > 0 && (
                          <div className="db-card-stepper-row" onClick={(e) => e.stopPropagation()}>
                            {finishes.map((finish) => (
                              <div key={finish} className="db-card-stepper-item">
                                <span className="db-card-stepper-lbl">
                                  {finish === "Reverse Holo" ? "R.H." : finish}
                                </span>
                                <CollectionQuantityStepper
                                  quantity={collectionQuantities.data?.[collectionKey(card.id, finish)] ?? 0}
                                  finishLabel={`${card.name} ${finish}`}
                                  onAdjust={(delta) =>
                                    collectionAdjust.mutate(
                                      { cardId: card.id, cardType: finish, delta },
                                      { onError: (e) => setError(e.message) },
                                    )
                                  }
                                  onAddWithPrice={(opts) => handleAddWithPrice(card.id, finish, opts)}
                                  onRequireAuth={stepperRequireAuth}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {visibleCards.length === 0 && (
                  <p className="text-muted">No cards match this filter.</p>
                )}
              </>
            )}
          </>
        )}
      </main>
      {collectionSignInPrompt.element}
    </div>
  );
}
