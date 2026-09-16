import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import CardImage from "./CardImage";
import { IconChevronLeft, IconChevronRight } from "./ui/icons";
import { stripTrailingCardNumber, fmtCents } from "./catalogTile";

export type TopSetCard = {
  id: string;
  name: string;
  imageUrl: string | null;
  cardNumber: string | null;
  priceCents: number | null;
};

export function LatestSetCarousel({
  cards,
  setLabel,
  label = "Top cards",
}: {
  cards: TopSetCard[];
  setLabel: string;
  label?: string;
}) {
  const viewportRef = useRef<HTMLUListElement>(null);
  const [page, setPage] = useState(0);
  const [pageCount, setPageCount] = useState(1);

  const measure = useCallback(() => {
    const el = viewportRef.current;
    if (!el || el.clientWidth === 0) return;
    const pages = Math.max(1, Math.round(el.scrollWidth / el.clientWidth));
    setPageCount(pages);
    setPage(Math.min(pages - 1, Math.round(el.scrollLeft / el.clientWidth)));
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    measure();
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [measure, cards.length]);

  const goToPage = useCallback(
    (p: number) => {
      const el = viewportRef.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(p, pageCount - 1));
      el.scrollTo({ left: clamped * el.clientWidth, behavior: "smooth" });
    },
    [pageCount],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") { e.preventDefault(); goToPage(page + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); goToPage(page - 1); }
    else if (e.key === "Home") { e.preventDefault(); goToPage(0); }
    else if (e.key === "End") { e.preventDefault(); goToPage(pageCount - 1); }
  };

  return (
    <div className="cg-home-lsc" role="group" aria-label={`${label} in ${setLabel}`}>
      <div className="cg-home-lsc-head">
        <span className="cg-home-lsc-label">{label}</span>
        <div className="cg-home-lsc-nav">
          <button
            type="button"
            className="cg-home-lsc-arrow"
            aria-label="Previous cards"
            disabled={page <= 0}
            onClick={() => goToPage(page - 1)}
          >
            <IconChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="cg-home-lsc-arrow"
            aria-label="Next cards"
            disabled={page >= pageCount - 1}
            onClick={() => goToPage(page + 1)}
          >
            <IconChevronRight size={16} />
          </button>
        </div>
      </div>
      <ul
        className="cg-home-lsc-track"
        ref={viewportRef}
        tabIndex={0}
        aria-label={`${label} in ${setLabel}, page ${page + 1} of ${pageCount}`}
        onKeyDown={onKeyDown}
      >
        {cards.map((c, i) => (
          <li key={c.id} className="cg-home-lsc-item">
            <Link to={`/card/${c.id}`} className="cg-home-lsc-link">
              <span className="cg-home-lsc-rank" aria-hidden="true">#{i + 1}</span>
              <span className="cg-home-lsc-art">
                <CardImage imageUrl={c.imageUrl} name={c.name} seed={c.id} />
              </span>
              <span className="cg-home-lsc-name">
                {stripTrailingCardNumber(c.name, c.cardNumber)}
              </span>
              <span className="cg-home-lsc-number">{c.cardNumber ?? "—"}</span>
              <span className="cg-home-lsc-price">
                {c.priceCents != null ? fmtCents(c.priceCents) : "—"}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {pageCount > 1 && (
        <div className="cg-home-lsc-dots" role="group" aria-label="Carousel pages">
          {Array.from({ length: pageCount }).map((_, i) => (
            <button
              key={i}
              type="button"
              className={`cg-home-lsc-dot${i === page ? " is-active" : ""}`}
              aria-label={`Go to page ${i + 1} of ${pageCount}`}
              aria-current={i === page ? "true" : undefined}
              onClick={() => goToPage(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
