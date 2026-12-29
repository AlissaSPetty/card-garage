// The rendered pages live on the public-pages satellite; in dev, fall back to
// the markdown copies in listing-admin/public/legal/.
const PUBLIC_SITE = (import.meta.env.VITE_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
export const TERMS_URL = PUBLIC_SITE ? `${PUBLIC_SITE}/terms` : "/legal/TERMS_OF_SERVICE.md";
export const PRIVACY_URL = PUBLIC_SITE ? `${PUBLIC_SITE}/privacy` : "/legal/PRIVACY_POLICY.md";
export const PRICE_METHODOLOGY_URL = `${PUBLIC_SITE}/how-we-calculate-prices`;
