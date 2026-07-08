export type SlugSource = {
  name: string;
  card_set: string | null;
  card_number: string | null;
};

/**
 * Canonical URL slug for a card page: "{name} {set} {number}" lowercased,
 * ASCII-folded, hyphenated. Purely cosmetic — routing is by card id; a request
 * with a stale/wrong slug gets 301-redirected to the canonical one.
 */
export function cardSlug(card: SlugSource): string {
  const raw = [card.name, card.card_set ?? "", card.card_number ?? ""].join(" ");
  const slug = raw
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "card";
}

export function cardPath(card: SlugSource & { id: string }): string {
  return `/card/${card.id}/${cardSlug(card)}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: string | undefined): v is string {
  return v != null && UUID_RE.test(v);
}
