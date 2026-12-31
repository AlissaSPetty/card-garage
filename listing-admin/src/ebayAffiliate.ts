import { isNativeApp } from "./nativePlatform";

/** Our eBay Partner Network campaign. Public: it is visible in every link. */
const CAMPAIGN_ID = "5339297039";

/** Where the link was clicked. Shows up as the Sub ID (customid) in eBay's reports. */
export type EbayLinkPlace = "home" | "deals" | "card" | "listings" | "wishlist";

/**
 * No `noreferrer` on paid links, so eBay can see that the click came from our site.
 * Browsers send only the origin across sites.
 */
export const EBAY_LINK_REL = "noopener nofollow sponsored";

/**
 * Adds eBay Partner Network tracking to a US listing link. Any page using this
 * must show EBAY_DISCLOSURE beside the links. The iPhone app gets the plain
 * link: eBay has to approve a mobile app in writing first.
 * Format: https://developer.ebay.com/api-docs/buy/static/ref-epn-link.html
 */
export function ebayAffiliateUrl(href: string, place: EbayLinkPlace): string {
  if (isNativeApp()) return href;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  // The rotation ID below is for ebay.com only.
  if (url.protocol !== "https:" || !/^(www\.)?ebay\.com$/.test(url.hostname)) return href;
  const tracking = {
    mkevt: "1",
    mkcid: "1",
    mkrid: "711-53200-19255-0",
    campid: CAMPAIGN_ID,
    toolid: "10001",
    customid: place,
  };
  for (const [key, value] of Object.entries(tracking)) url.searchParams.set(key, value);
  return url.toString();
}
