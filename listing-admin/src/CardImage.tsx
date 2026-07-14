import { useState } from "react";
import { cardGradient } from "./cardArt";

type CardImageProps = {
  imageUrl?: string | null;
  name?: string | null;
  /** Secondary hash input (usually the card id) used when name is missing. */
  seed?: string | null;
  alt?: string;
  loading?: "lazy" | "eager";
  /** Applied to the <img> when a real image renders. */
  imgClassName?: string;
  /** Appended to "db-grad-art" on the fallback wrapper. */
  wrapperClassName?: string;
  /** Appended to "db-grad-art-ini" on the fallback initial. */
  iniClassName?: string;
  /** Whether the fallback shows the uppercase name banner. Default true. */
  showName?: boolean;
};

/**
 * Renders card/sealed-product artwork with a deterministic gradient+initial
 * fallback — used both when image_url is missing and when a stored URL 404s
 * (onError), which nothing in the codebase handled before this component.
 */
export default function CardImage({
  imageUrl,
  name,
  seed,
  alt,
  loading = "lazy",
  imgClassName,
  wrapperClassName,
  iniClassName,
  showName = true,
}: CardImageProps) {
  const [hasError, setHasError] = useState(false);

  if (imageUrl && !hasError) {
    return (
      <img
        src={imageUrl}
        alt={alt ?? name ?? ""}
        loading={loading}
        className={imgClassName}
        onError={() => setHasError(true)}
      />
    );
  }

  return (
    <div
      className={`db-grad-art${wrapperClassName ? ` ${wrapperClassName}` : ""}`}
      style={{ background: cardGradient(name, seed) }}
      aria-hidden="true"
    >
      <span className={`db-grad-art-ini${iniClassName ? ` ${iniClassName}` : ""}`}>
        {name?.charAt(0)?.toUpperCase() ?? "?"}
      </span>
      {showName && name && <div className="db-grad-art-name">{name.toUpperCase()}</div>}
    </div>
  );
}
