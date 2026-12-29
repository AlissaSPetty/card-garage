import { useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { BoxArt, CardArt } from "./Tiles";
import { IconClose } from "./icons";
import { useModalLayer } from "./modalLayer";

/**
 * The big art on a card or box page. Tap it to see it full screen; tap anywhere,
 * the X or Esc to go back. There is no separate expand icon.
 */
export function ArtViewer({
  imageUrl,
  fullUrl,
  name,
  seed,
  owned,
  box = false,
  foil = false,
  sweep = 0,
}: {
  imageUrl?: string | null;
  /** A larger file for full screen. Defaults to `imageUrl`. */
  fullUrl?: string | null;
  name: string;
  seed?: string | null;
  owned?: boolean;
  /** Box or pack: square, on white. */
  box?: boolean;
  /** A holo version: the card shines under the mouse. */
  foil?: boolean;
  /** Raise it to run one band of light across a foil card. */
  sweep?: number;
}) {
  const [open, setOpen] = useState(false);
  const art = { imageUrl, name, seed, owned, loading: "eager" as const };
  const picture = box ? (
    <BoxArt {...art} square />
  ) : (
    <CardArt {...art} overlay={foil && imageUrl ? <Foil sweep={sweep} /> : undefined} />
  );
  if (!imageUrl) return <div className="cx-artview">{picture}</div>;
  return (
    <>
      <button
        type="button"
        className="cx-artview cx-artview--tap"
        aria-label={`See ${name} full screen`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        onPointerMove={foil ? followPointer : undefined}
      >
        {picture}
      </button>
      {open &&
        createPortal(
          <FullArt src={fullUrl ?? imageUrl} name={name} box={box} onClose={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}

/** Where the mouse is on the card, as -50 to 50 from its middle. Set on the element: no re-render per move. */
function followPointer(e: PointerEvent<HTMLElement>) {
  if (e.pointerType === "touch") return;
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  el.style.setProperty("--foil-x", String(((e.clientX - r.left) / r.width) * 100 - 50));
  el.style.setProperty("--foil-y", String(((e.clientY - r.top) / r.height) * 100 - 50));
}

function Foil({ sweep }: { sweep: number }) {
  return (
    <span className="cx-foil" aria-hidden="true">
      <span className="cx-foil-rainbow" />
      <span className="cx-foil-glare" />
      {/* A new key starts the animation again. */}
      {sweep > 0 && <span key={sweep} className="cx-foil-sweep" />}
    </span>
  );
}

function FullArt({
  src,
  name,
  box,
  onClose,
}: {
  src: string;
  name: string;
  box: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalLayer(ref, onClose);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={name}
      tabIndex={-1}
      className="cx-full"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <img src={src} alt={name} className={box ? "cx-full-img cx-full-img--box" : "cx-full-img"} />
      <button type="button" className="cx-full-x" aria-label="Close">
        <IconClose size={26} />
      </button>
    </div>
  );
}
