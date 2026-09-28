import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import type { Theme } from "./theme";
import CardImage from "./CardImage";
import CollectionQuantityStepper from "./CollectionQuantityStepper";
import { fetchCardsForSet, type SetCompletionCardRow } from "./pokemonDashboardGridFetch";
import { collectionKey, useCollectionQuantities } from "./useCollection";
import { useQuickAdjustLot } from "./useCollectionLots";
import { useActiveCollection } from "./activeCollection";
import { useCollectionCapabilities } from "./useCollectionCapabilities";
import { collectionWriteGate } from "./collectionWriteGate";
import { useSubscriptionTier } from "./useSubscriptionTier";
import { useIsOperator } from "./useIsOperator";
import { collectionStepperFinishes } from "./tcgFinishScope";
import { useSignInPrompt } from "./SignInPrompt";
import { useSetImages } from "./useSetImages";
import CatalogSearchSortBar from "./CatalogSearchSortBar";
import { filterAndSortSetCards, SET_GRID_DEFAULT_SORT } from "./setCardFilter";
import type { CardSortOption } from "./pokemonDashboardGridFetch";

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

export default function SetCompletionPage({ session }: Props) {
  const userId = session?.user?.id;
  // Logged-out stepper clicks open an anchored "Sign in →" popover in place
  // (same pattern as PokemonDashboard) instead of redirecting.
  const collectionSignInPrompt = useSignInPrompt("Sign in to track your collection.");
  const stepperRequireAuth = userId ? undefined : collectionSignInPrompt.open;
  const [searchParams] = useSearchParams();
  const series = searchParams.get("series") ?? "";
  const cardSet = (searchParams.get("set") ?? "").trim();
  const [ownedFilter, setOwnedFilter] = useState<OwnedFilter>("all");
  // The same search + sort a collector gets on the dashboard and /search, but
  // client-side: this page already loads every card in the set (for the
  // completion count), so there is nothing to re-query — see setCardFilter.ts.
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<CardSortOption>(SET_GRID_DEFAULT_SORT);
  const [error, setError] = useState<string | null>(null);

  const cardsQuery = useQuery({
    queryKey: ["set-completion-cards", series, cardSet],
    // No series argument: card_set identifies a set on its own (see
    // pokemonDashboardGridFetch.ts). `series` stays in the URL and in the query
    // key — it is still displayed under the heading, and existing links carry it.
    queryFn: () => fetchCardsForSet({ card_set: cardSet }),
    enabled: Boolean(cardSet),
    staleTime: 1000 * 60 * 5,
  });

  // Set completion is measured against — and added to — the app's active
  // collection (collaborative binders), not always the personal one.
  const activeCollection = useActiveCollection(userId);
  const collectionQuantities = useCollectionQuantities(userId, activeCollection.collectionId);
  // Inline +/- buttons write lot rows (with date) so they show on card detail.
  const quickAdjustLot = useQuickAdjustLot(userId, "", activeCollection);
  // Same archived-binder refusal the dashboard/search steppers show. Not in
  // the §4 brief, but this page's steppers write to the SAME active collection,
  // and leaving one grid live while the others refuse reads as a bug.
  const { tier } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const collectionCaps = useCollectionCapabilities(activeCollection.collection, tier, isOperator);
  const cardWriteGate = collectionWriteGate(
    collectionCaps,
    collectionCaps.canWriteCards,
    activeCollection.collection?.name ?? null,
  );

  const ownedCardIds = useMemo(
    () => new Set(Object.keys(collectionQuantities.data ?? {}).map((k) => k.split("::")[0])),
    [collectionQuantities.data],
  );

  const cards = cardsQuery.data ?? [];

  const setImageKeys = useMemo(() => (cardSet ? [cardSet] : []), [cardSet]);
  const logoUrl = useSetImages(setImageKeys).get(cardSet)?.logoUrl;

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

  // Search + sort run over the loaded set; the owned filter then narrows the
  // searched result. The All/Owned/Missing counts reflect the SEARCH-scoped
  // view (so the toggle matches what is on screen), while the completion box
  // above always measures the whole set.
  const searchedCards = useMemo(
    () => filterAndSortSetCards(cards, { search, sort }),
    [cards, search, sort],
  );
  const searchedOwned = useMemo(
    () => searchedCards.filter((c) => ownedCardIds.has(c.id)).length,
    [searchedCards, ownedCardIds],
  );
  const visibleCards = useMemo(() => {
    if (ownedFilter === "owned") return searchedCards.filter((c) => ownedCardIds.has(c.id));
    if (ownedFilter === "missing") return searchedCards.filter((c) => !ownedCardIds.has(c.id));
    return searchedCards;
  }, [searchedCards, ownedCardIds, ownedFilter]);

  const percent = stats.total > 0 ? (stats.owned / stats.total) * 100 : 0;
  const isLoading = cardsQuery.isLoading || collectionQuantities.isLoading;
  const setDisplayName = cardSet ? stripSetCodePrefix(cardSet) : "";

  return (
    <div className="app-shell">
      <main className="billing-page cg-set-checklist-page">
        {!cardSet ? (
          <p className="text-muted">No set specified.</p>
        ) : (
          <>
            <Link
              to="/"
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
                    {logoUrl && <img src={logoUrl} alt={cardSet} className="cd-set-logo" />}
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

                <CatalogSearchSortBar
                  search={search}
                  onSearchChange={setSearch}
                  sort={sort}
                  onSortChange={setSort}
                  searchPlaceholder={`Search ${setDisplayName || "this set"} — name or number`}
                  idPrefix="set-completion-search"
                />

                <div className="db-view-toggle" style={{ marginBottom: 12 }}>
                  <button
                    className={ownedFilter === "all" ? "active" : ""}
                    onClick={() => setOwnedFilter("all")}
                  >
                    All ({searchedCards.length})
                  </button>
                  <button
                    className={ownedFilter === "owned" ? "active" : ""}
                    onClick={() => setOwnedFilter("owned")}
                  >
                    Owned ({searchedOwned})
                  </button>
                  <button
                    className={ownedFilter === "missing" ? "active" : ""}
                    onClick={() => setOwnedFilter("missing")}
                  >
                    Missing ({searchedCards.length - searchedOwned})
                  </button>
                </div>

                <div className="db-card-grid">
                  {visibleCards.map((card: SetCompletionCardRow) => {
                    const owned = ownedCardIds.has(card.id);
                    const finishes = collectionStepperFinishes({
                      tcgplayer_prices_by_finish: card.tcgplayer_prices_by_finish,
                      tcgplayer_price_cents: card.tcgplayer_price_cents,
                    });
                    return (
                      <div key={card.id} className="db-card-tile">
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
                                  {finish}
                                </span>
                                <CollectionQuantityStepper
                                  inlineButtons
                                  quantity={collectionQuantities.data?.[collectionKey(card.id, finish)] ?? 0}
                                  finishLabel={`${card.name} ${finish}`}
                                  disabled={cardWriteGate.blocked}
                                  disabledTitle={cardWriteGate.reason ?? undefined}
                                  onAdjust={(delta) =>
                                    quickAdjustLot.mutate(
                                      { cardId: card.id, cardType: finish, delta },
                                      { onError: (e) => setError(e.message) },
                                    )
                                  }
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
