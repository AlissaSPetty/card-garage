import type { ReactNode } from "react";
import { EBAY_LINK_REL, ebayAffiliateUrl } from "../ebayAffiliate";
import { EBAY_DISCLOSURE } from "../ebayDisclosure";
import { useAddCard } from "../addCard";
import { publicAppOrigin } from "../nativePlatform";
import { setPath } from "../setPath";
import { useSignInPrompt } from "../SignInPrompt";
import { useToast } from "../toast";
import {
  ArtViewer,
  BackTrail,
  Btn,
  ConfidenceBars,
  cx,
  Hero,
  IconShare,
  IconStar,
  Segmented,
  Stepper,
  type Crumb,
} from "../ui";
import { onlyAt } from "../ProductTile";
import { useToggleWatchlist, useWatchlist } from "../useWatchlist";
import type { CardView, Listing } from "./cardView";
import { price, type SoldView } from "./model";

export const GRADED = "Graded";

/** The versions printed on foil, so their picture shines. */
export const isFoil = (version: string) => version === "Holo" || version === "Reverse Holo";
export type Grade = { company: string; grade: string };

export function useWishlist(view: CardView) {
  const userId = view.session?.user?.id;
  const watched = useWatchlist(userId).data?.has(view.card.id) ?? false;
  const toggle = useToggleWatchlist(userId);
  const { addToast } = useToast();
  const prompt = useSignInPrompt("Save it to your wishlist", "Sign in and we’ll bring you back here.");
  return {
    watched,
    prompt: prompt.element,
    onToggle: () => {
      if (!userId) return prompt.open();
      if (toggle.isPending) return;
      toggle.mutate(
        { cardId: view.card.id, watched },
        { onError: () => addToast("Your wishlist didn’t save. Try again.") },
      );
    },
  };
}

function useShare(view: CardView) {
  const { addToast } = useToast();
  return async () => {
    // The iPhone app runs on capacitor://localhost, which nobody else can open.
    const url = `${publicAppOrigin()}/card/${view.card.id}`;
    try {
      if (typeof navigator.share === "function") await navigator.share({ title: view.name, url });
      else {
        await navigator.clipboard.writeText(url);
        addToast("Link copied");
      }
    } catch (e) {
      // Closing the share sheet isn't an error.
      if (!(e instanceof DOMException && e.name === "AbortError")) addToast("The link didn’t copy. Try again.");
    }
  };
}

/** Wishlist and share. */
export function HeroIcons({ view }: { view: CardView }) {
  const wish = useWishlist(view);
  const share = useShare(view);
  return (
    <>
      <div className="cp-side">
        <button type="button" className="cp-icon" aria-label="Wishlist" aria-pressed={wish.watched} onClick={wish.onToggle}>
          <IconStar size={24} filled={wish.watched} />
        </button>
        <button type="button" className="cp-icon" aria-label="Share" onClick={() => void share()}>
          <IconShare size={24} />
        </button>
      </div>
      {wish.prompt}
    </>
  );
}

/** The art. A graded copy sits in its case. `icons` go to its right on phones. */
export function CardArtBlock({
  view,
  grade = null,
  icons = false,
  foil = false,
  sweep,
}: {
  view: CardView;
  grade?: Grade | null;
  icons?: boolean;
  foil?: boolean;
  /** See ArtViewer. */
  sweep?: number;
}) {
  const { card, sealed, name } = view;
  const art = <ArtViewer imageUrl={card.image_url} name={name} seed={card.id} box={sealed} foil={foil} sweep={sweep} />;
  return (
    <div className={cx("cp-art", sealed && "cp-art--box")}>
      {grade ? (
        <div className="cp-slab">
          <p className="cp-slab-label">
            {grade.company} <b>{grade.grade}</b>
          </p>
          {art}
        </div>
      ) : (
        art
      )}
      {icons && <HeroIcons view={view} />}
    </div>
  );
}

export function HeroFrame({
  view,
  art,
  crumbs,
  children,
}: {
  view: CardView;
  art: ReactNode;
  crumbs?: Crumb[];
  children?: ReactNode;
}) {
  const { card, name, place, sealed, setName } = view;
  const store = sealed ? onlyAt(card.name) : null;
  return (
    <Hero
      className="cp-hero"
      trail={
        <BackTrail
          crumbs={
            crumbs ?? [
              { label: "Sets", to: "/sets" },
              ...(card.card_set && setName ? [{ label: setName, to: setPath(card.card_set, card.series) }] : []),
            ]
          }
        />
      }
    >
      {art}
      <h1 className="cx-h1 cp-name">{name}</h1>
      {place && <p className="cx-hero-sub cp-place">{place}</p>}
      {store && (
        <p className="cp-place">
          <span className="cp-pill">Only at {store}</span>
        </p>
      )}
      {children}
    </Hero>
  );
}

export function VersionTabs({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  if (options.length < 2) return null;
  return (
    <Segmented
      label="Version"
      value={value}
      onChange={onChange}
      options={options.map((o) => ({ value: o, label: o }))}
      className="cp-versions-tabs"
    />
  );
}

/** "$88.03 / TCGplayer price" and the stepper. */
export function BigPrice({ value, label, action }: { value: ReactNode; label: ReactNode; action?: ReactNode }) {
  return (
    <div className="cp-big">
      <p>
        <b>{value}</b>
        <span>{label}</span>
      </p>
      {action}
    </div>
  );
}

export function HeroStepper({ view, finish, grade }: { view: CardView; finish?: string; grade?: Grade }) {
  const { openAdd, addGraded, removeOne, canAdd } = useAddCard();
  const { card, name, ownedRaw, ownedGraded } = view;
  const count = grade
    ? (ownedGraded.find((g) => g.company === grade.company && g.grade === grade.grade)?.quantity ?? 0)
    : ownedRaw(finish!);
  return (
    <Stepper
      label={`${name}, ${grade ? `${grade.company} ${grade.grade}` : finish}`}
      value={count}
      disabled={!canAdd}
      onChange={(n) => {
        if (n < count) removeOne(card, grade ?? { finish: finish! });
        else if (grade) addGraded(card, grade);
        else openAdd(card, finish);
      }}
    />
  );
}

/** "eBay sales $87.25" with how sure we are, or why there is no figure. */
export function SoldLine({ sold, loading, onWhy }: { sold: SoldView; loading: boolean; onWhy: () => void }) {
  if (loading) return null;
  const pill =
    sold.is === "unchecked"
      ? "Not checked yet"
      : sold.is !== "sold"
        ? "None yet"
        : sold.off
          ? "Looks off"
          : sold.settling
            ? "Still settling"
            : null;
  return (
    <div className="cp-sold">
      <span>
        {sold.is === "sold" && sold.lastSale ? "Last eBay sale" : "eBay sales"}
        {sold.is === "sold" && (
          <>
            {" "}
            <b>{price(sold.cents)}</b>
          </>
        )}
      </span>
      {pill && sold.is !== "sold" && <span className="cp-pill">{pill}</span>}
      {pill && sold.is === "sold" && (
        <button type="button" className="cp-pill cp-pill--tap" aria-haspopup="dialog" onClick={onWhy}>
          {pill}
        </button>
      )}
      {sold.is === "sold" && !pill && <ConfidenceBars level={sold.level} onClick={onWhy} />}
    </div>
  );
}

/** One listing opens eBay, more open the full list. */
export function EbayButton({ listings, all }: { listings: Listing[]; all: string }) {
  if (listings.length === 0) return null;
  const from = `from ${price(listings[0].price_cents)}`;
  const one = listings.length === 1;
  return (
    <div className="cp-ebay">
      {one ? (
        <Btn href={ebayAffiliateUrl(listings[0].href, "card")} target="_blank" rel={EBAY_LINK_REL}>
          See it on eBay {from}
        </Btn>
      ) : (
        <Btn to={all}>
          See {listings.length} on eBay {from}
        </Btn>
      )}
      <p className="cx-sub">{EBAY_DISCLOSURE}</p>
    </div>
  );
}

/** For a card on the wishlist, or a visitor: found it, or want it. */
export function FoundOrWant({ view, finish }: { view: CardView; finish: string | undefined }) {
  const { openAdd, canAdd } = useAddCard();
  const wish = useWishlist(view);
  return (
    <div className="cp-found">
      {canAdd && (
        <Btn onClick={() => openAdd(view.card, finish)}>I found this one</Btn>
      )}
      <Btn variant="outline" icon={<IconStar size={20} filled={wish.watched} />} aria-pressed={wish.watched} onClick={wish.onToggle}>
        {wish.watched ? "On your wishlist" : "Add to wishlist"}
      </Btn>
      {wish.prompt}
    </div>
  );
}
