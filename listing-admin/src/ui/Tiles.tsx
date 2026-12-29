import type { ReactNode } from "react";
import { Link, type LinkProps, type To } from "react-router-dom";
import CardImage from "../CardImage";
import { cx } from "./cx";
import { IconCheck, IconPlus } from "./icons";
import { SectionHead } from "./Layout";

/** The owned mark: a triangle with a check in the top left corner of any art. */
export function OwnedCheck({ label = "In your collection" }: { label?: string }) {
  return (
    <span className="cx-owned">
      <IconCheck size={18} strokeWidth={4} />
      <span className="cx-sr">{label}</span>
    </span>
  );
}

type ArtProps = {
  imageUrl?: string | null;
  name: string;
  /** Card id, so the fallback picture is always the same one. */
  seed?: string | null;
  owned?: boolean;
  loading?: "lazy" | "eager";
  className?: string;
  /** Drawn over the picture, clipped to its corners. */
  overlay?: ReactNode;
};

/** Card art on its own: 63:88, real corner radius, full colour, no frame. */
export function CardArt({ imageUrl, name, seed, owned, loading, className, overlay }: ArtProps) {
  return (
    <span className={cx("cx-art", className)}>
      <CardImage
        imageUrl={imageUrl}
        name={name}
        seed={seed}
        alt=""
        loading={loading}
        imgClassName="cx-art-img"
        wrapperClassName="cx-art-img"
      />
      {overlay}
      {owned && <OwnedCheck />}
    </span>
  );
}

/** Box or pack art on white. Card-shaped by default; `square` for a page of boxes only. */
export function BoxArt({ square, className, ...art }: ArtProps & { square?: boolean }) {
  return <CardArt {...art} className={cx("cx-art--box", square && "cx-art--square", className)} />;
}

type TileProps = {
  name: string;
  imageUrl?: string | null;
  seed?: string | null;
  /** Where the tile goes. Leave out for a tile that only opens something. */
  to?: To;
  /** Instead of `to`. */
  onOpen?: () => void;
  /** Extra props for the link, e.g. the card prefetch handlers. */
  linkProps?: Omit<LinkProps, "to" | "className" | "children">;
  owned?: boolean;
  /** Shown as "×2" after the name when above 1. */
  quantity?: number;
  price?: ReactNode;
  /** Muted line between the name and price: finish, set. */
  sub?: ReactNode;
  /** Under the price: a <Delta>, "Save $300". */
  extra?: ReactNode;
  /** Shows the round + button. Hidden when `owned` unless `action` is set. */
  onAdd?: () => void;
  /** Replaces the + button, e.g. a <Stepper>. */
  action?: ReactNode;
  loading?: "lazy" | "eager";
};

function Tile({ art, ...p }: TileProps & { art: ReactNode }) {
  const label = (
    <>
      {p.name}
      {p.quantity != null && p.quantity > 1 && <span className="cx-tile-qty"> ×{p.quantity}</span>}
    </>
  );
  const action =
    p.action ??
    (p.onAdd && !p.owned ? (
      <button type="button" className="cx-add" aria-label={`Add ${p.name}`} onClick={p.onAdd}>
        <span className="cx-add-dot">
          <IconPlus size={20} strokeWidth={2.4} />
        </span>
      </button>
    ) : null);
  return (
    <div className="cx-tile">
      <div className="cx-tile-art">
        {art}
        {action != null && <div className="cx-tile-action">{action}</div>}
      </div>
      <div className="cx-tile-text">
        {/* The link covers the whole tile (::after); the action sits above it. */}
        {p.to != null ? (
          <Link {...p.linkProps} to={p.to} className="cx-tile-link">
            {label}
          </Link>
        ) : p.onOpen ? (
          <button type="button" className="cx-tile-link" onClick={p.onOpen}>
            {label}
          </button>
        ) : (
          <span className="cx-tile-name">{label}</span>
        )}
        {p.sub != null && <span className="cx-tile-sub">{p.sub}</span>}
        {p.price != null && <span className="cx-tile-price">{p.price}</span>}
        {p.extra != null && <span className="cx-tile-extra">{p.extra}</span>}
      </div>
    </div>
  );
}

/** A card with its name and price. The whole tile is one link. */
export function CardTile(props: TileProps) {
  const { imageUrl, name, seed, owned, loading } = props;
  return <Tile {...props} art={<CardArt {...{ imageUrl, name, seed, owned, loading }} />} />;
}

/** A box or pack. Same height as a card tile, so the two can share a shelf. */
export function BoxTile({ square, ...props }: TileProps & { square?: boolean }) {
  const { imageUrl, name, seed, owned, loading } = props;
  return <Tile {...props} art={<BoxArt {...{ imageUrl, name, seed, owned, loading, square }} />} />;
}

/** A titled row of tiles that swipes sideways. Children are tiles. */
export function Shelf({
  title,
  sub,
  seeAll,
  children,
}: {
  title?: string;
  sub?: ReactNode;
  seeAll?: { to: To; label?: string };
  children: ReactNode;
}) {
  return (
    <section className="cx-shelf" aria-label={title}>
      {title != null && (
        <SectionHead
          title={title}
          sub={sub}
          link={
            seeAll && {
              to: seeAll.to,
              label: seeAll.label ?? "See all",
              srLabel: `${seeAll.label ?? "See all"}: ${title}`,
            }
          }
        />
      )}
      <div className="cx-shelf-row">{children}</div>
    </section>
  );
}

/** Tiles in columns: 3 on phones (or `phoneCols={2}`), as many as fit above that. */
export function TileGrid({ phoneCols = 3, children }: { phoneCols?: 2 | 3; children: ReactNode }) {
  return <div className={cx("cx-grid", phoneCols === 2 && "cx-grid--2")}>{children}</div>;
}
