import { useState } from "react";
import { stripSetCodePrefix } from "../catalogTile";
import { useSetImages } from "../useSetImages";
import { cx } from "./cx";

/**
 * A set's logo, always centred, or its name in the heading font when there is
 * no logo (normal: about a third of sets have none).
 *
 * In a list, call `useSetImages(allSets)` once and pass each `logoUrl` (null for
 * none); without it every logo runs its own query.
 */
export function SetLogo({
  cardSet,
  logoUrl,
  size = "md",
}: {
  cardSet: string;
  /** undefined: look it up here. null: known to have no logo. */
  logoUrl?: string | null;
  /** `lg` tops a set's page, `md` sits in a Hero, `tile` is the small white tile in a list. */
  size?: "lg" | "md" | "tile";
}) {
  const found = useSetImages(logoUrl === undefined ? [cardSet] : []);
  const url = logoUrl === undefined ? found.get(cardSet)?.logoUrl : logoUrl;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const name = stripSetCodePrefix(cardSet);
  return (
    <span className={cx("cx-logo", `cx-logo--${size}`)}>
      {url && url !== failedUrl ? (
        <img src={url} alt={name} onError={() => setFailedUrl(url)} />
      ) : (
        <span className="cx-logo-name">{name}</span>
      )}
    </span>
  );
}
